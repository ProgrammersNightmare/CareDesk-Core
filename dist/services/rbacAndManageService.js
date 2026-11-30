import { getThemeTokens } from "../views/theme.js";
export const RBAC_PERMISSIONS = [
    "manage_theme",
    "manage_blog",
    "manage_catalog",
    "manage_careers",
    "manage_requests",
    "issue_receipts",
    "view_portal_resets",
    "manage_staff",
    "manage_roles",
];
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
export function normalizeHexColor(raw, fallback) {
    const val = String(raw ?? "").trim();
    if (HEX_COLOR_REGEX.test(val)) {
        return val.toLowerCase();
    }
    return fallback;
}
export function normalizeRoleKey(raw) {
    return raw
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 32);
}
const ADMIN_DEFAULT_PERMISSIONS = [
    "manage_blog",
    "manage_catalog",
    "manage_careers",
    "manage_requests",
    "issue_receipts",
    "view_portal_resets",
    "manage_staff",
    "manage_roles",
];
const IT_DEFAULT_PERMISSIONS = [
    "manage_theme",
    "manage_blog",
    "manage_catalog",
    "manage_careers",
    "manage_requests",
];
const ATTENDANT_DEFAULT_PERMISSIONS = [
    "manage_requests",
    "issue_receipts",
    "view_portal_resets",
];
export class RbacAndManageService {
    db;
    constructor(db) {
        this.db = db;
        this.ensureSchema();
    }
    ensureSchema() {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS tenant_roles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                business_id INTEGER NOT NULL,
                role_key TEXT NOT NULL,
                label TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                is_system INTEGER NOT NULL DEFAULT 0,
                permissions_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                UNIQUE(business_id, role_key)
            );

            CREATE TABLE IF NOT EXISTS tenant_theme_settings (
                business_id INTEGER PRIMARY KEY,
                tagline TEXT NOT NULL DEFAULT '',
                primary_color TEXT NOT NULL DEFAULT '#0f766e',
                secondary_color TEXT NOT NULL DEFAULT '#f8fafc',
                action_color TEXT NOT NULL DEFAULT '#f97316',
                footer_color TEXT NOT NULL DEFAULT '#090d16',
                hero_image_url TEXT NOT NULL DEFAULT '/public/images/hero-care.png',
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS career_jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                business_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                department TEXT NOT NULL DEFAULT 'Operations',
                location_type TEXT NOT NULL DEFAULT 'On-site',
                summary TEXT NOT NULL DEFAULT '',
                is_open INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS career_applications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                business_id INTEGER NOT NULL,
                job_id INTEGER,
                job_title TEXT NOT NULL,
                applicant_name TEXT NOT NULL,
                applicant_phone TEXT NOT NULL,
                applicant_email TEXT NOT NULL DEFAULT '',
                cover_note TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'new',
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
        `);
    }
    ensureTenantDefaults(businessId, businessType) {
        const defaults = [
            {
                role_key: "admin",
                label: "Admin",
                description: "Controls RBAC roles, staff accounts, operations, catalog, blog, and careers.",
                is_system: 1,
                permissions: ADMIN_DEFAULT_PERMISSIONS,
            },
            {
                role_key: "it",
                label: "IT Guy",
                description: "Controls Studio visual theme, hero settings, catalog, blog, and careers.",
                is_system: 1,
                permissions: IT_DEFAULT_PERMISSIONS,
            },
            {
                role_key: "attendant",
                label: "Attendant",
                description: "Handles intake requests, visit notes, status updates, receipts, and PIN reset flags.",
                is_system: 1,
                permissions: ATTENDANT_DEFAULT_PERMISSIONS,
            },
        ];
        const insertRole = this.db.prepare(`INSERT OR IGNORE INTO tenant_roles
             (business_id, role_key, label, description, is_system, permissions_json)
             VALUES (?, ?, ?, ?, ?, ?)`);
        for (const r of defaults) {
            insertRole.run(businessId, r.role_key, r.label, r.description, r.is_system, JSON.stringify(r.permissions));
        }
        const tokens = getThemeTokens(businessType);
        this.db
            .prepare(`INSERT OR IGNORE INTO tenant_theme_settings
                 (business_id, tagline, primary_color, secondary_color, action_color, footer_color, hero_image_url)
                 VALUES (?, '', ?, ?, ?, '#090d16', '/public/images/hero-care.png')`)
            .run(businessId, tokens.accent, tokens.bg, tokens.action);
        const existingJobs = this.db
            .prepare("SELECT COUNT(*) AS cnt FROM career_jobs WHERE business_id = ?")
            .get(businessId);
        if (Number(existingJobs?.cnt ?? 0) === 0) {
            const insertJob = this.db.prepare(`INSERT INTO career_jobs (business_id, title, department, location_type, summary, is_open)
                 VALUES (?, ?, ?, ?, ?, 1)`);
            if (businessType === "chemist") {
                insertJob.run(businessId, "Dispensing Pharmacist / Attendant", "Pharmacy Counter", "Full-time · On-site", "Assist walk-in customers with OTC guidance, prescription clarity, and stock/request follow-up.");
                insertJob.run(businessId, "Front Desk & Portal Coordinator", "Customer Care", "Shift-based · On-site", "Support customer inquiries, portal PIN onboarding, and accurate daily visit records.");
            }
            else {
                insertJob.run(businessId, "Outpatient Nurse / Care Attendant", "Clinical Care", "Full-time · On-site", "Support patient triage, consultation preparation, follow-up notes, and safe care coordination.");
                insertJob.run(businessId, "Reception & Patient Portal Officer", "Front Desk", "Shift-based · On-site", "Coordinate appointments, walk-in intake, counter slips, and patient portal access.");
            }
        }
    }
    listRoles(businessId) {
        const rows = this.db
            .prepare("SELECT * FROM tenant_roles WHERE business_id = ? ORDER BY is_system DESC, id ASC")
            .all(businessId);
        return rows.map((row) => {
            let perms = [];
            try {
                const parsed = JSON.parse(String(row.permissions_json ?? "[]"));
                if (Array.isArray(parsed)) {
                    perms = parsed.filter((p) => RBAC_PERMISSIONS.includes(String(p)));
                }
            }
            catch {
                perms = [];
            }
            return {
                id: Number(row.id),
                business_id: Number(row.business_id),
                role_key: String(row.role_key),
                label: String(row.label),
                description: String(row.description ?? ""),
                is_system: Number(row.is_system ?? 0) === 1,
                permissions: perms,
            };
        });
    }
    createCustomRole(businessId, input) {
        const cleanLabel = input.label.trim().replace(/\s+/g, " ");
        if (cleanLabel.length < 2) {
            return { ok: false, error: "Role title must be at least 2 characters." };
        }
        let key = normalizeRoleKey(cleanLabel);
        if (!key || key === "admin" || key === "it" || key === "attendant") {
            key = `${key || "custom_role"}_${Date.now().toString().slice(-4)}`;
        }
        const validPerms = Array.from(new Set(input.permissions.filter((p) => RBAC_PERMISSIONS.includes(p))));
        const cleanDesc = input.description.trim() ||
            `Custom role created by Admin with ${validPerms.length} permission(s).`;
        try {
            const inserted = this.db
                .prepare(`INSERT INTO tenant_roles
                     (business_id, role_key, label, description, is_system, permissions_json)
                     VALUES (?, ?, ?, ?, 0, ?)`)
                .run(businessId, key, cleanLabel, cleanDesc, JSON.stringify(validPerms));
            return {
                ok: true,
                role: {
                    id: Number(inserted.lastInsertRowid),
                    business_id: businessId,
                    role_key: key,
                    label: cleanLabel,
                    description: cleanDesc,
                    is_system: false,
                    permissions: validPerms,
                },
            };
        }
        catch {
            return { ok: false, error: "A role with that key already exists in this workspace." };
        }
    }
    updateRolePermissions(businessId, roleKey, permissions) {
        const cleanKey = normalizeRoleKey(roleKey);
        if (!cleanKey || cleanKey === "admin")
            return false;
        const validPerms = Array.from(new Set(permissions.filter((p) => RBAC_PERMISSIONS.includes(p))));
        const res = this.db
            .prepare("UPDATE tenant_roles SET permissions_json = ? WHERE business_id = ? AND role_key = ?")
            .run(JSON.stringify(validPerms), businessId, cleanKey);
        return Number(res.changes ?? 0) > 0;
    }
    getRolePermissions(businessId, roleKey) {
        const cleanKey = normalizeRoleKey(roleKey);
        if (cleanKey === "admin") {
            return [...ADMIN_DEFAULT_PERMISSIONS];
        }
        const roles = this.listRoles(businessId);
        const matched = roles.find((r) => r.role_key === cleanKey);
        if (matched) {
            return matched.permissions;
        }
        if (cleanKey === "it") {
            return [...IT_DEFAULT_PERMISSIONS];
        }
        return [...ATTENDANT_DEFAULT_PERMISSIONS];
    }
    hasPermission(businessId, roleKey, permission) {
        return this.getRolePermissions(businessId, roleKey).includes(permission);
    }
    getThemeSettings(businessId, businessType, isWhiteLabelActive) {
        const fallbackTokens = getThemeTokens(businessType);
        const defaultTheme = {
            business_id: businessId,
            tagline: "",
            primary_color: fallbackTokens.accent,
            secondary_color: fallbackTokens.bg,
            action_color: fallbackTokens.action,
            footer_color: "#090d16",
            hero_image_url: "/public/images/hero-care.png",
        };
        if (!isWhiteLabelActive) {
            return defaultTheme;
        }
        const row = this.db
            .prepare("SELECT * FROM tenant_theme_settings WHERE business_id = ? LIMIT 1")
            .get(businessId);
        if (!row) {
            return defaultTheme;
        }
        const rawHero = String(row.hero_image_url ?? "").trim();
        const safeHero = rawHero.startsWith("/public/") ||
            rawHero.startsWith("https://") ||
            rawHero.startsWith("http://")
            ? rawHero
            : "/public/images/hero-care.png";
        return {
            business_id: businessId,
            tagline: String(row.tagline ?? ""),
            primary_color: normalizeHexColor(row.primary_color, fallbackTokens.accent),
            secondary_color: normalizeHexColor(row.secondary_color, fallbackTokens.bg),
            action_color: normalizeHexColor(row.action_color, fallbackTokens.action),
            footer_color: normalizeHexColor(row.footer_color, "#090d16"),
            hero_image_url: safeHero,
        };
    }
    updateThemeSettings(businessId, businessType, input) {
        const fallback = getThemeTokens(businessType);
        const tagline = input.tagline.trim().slice(0, 180);
        const primaryColor = normalizeHexColor(input.primary_color, fallback.accent);
        const secondaryColor = normalizeHexColor(input.secondary_color, fallback.bg);
        const actionColor = normalizeHexColor(input.action_color, fallback.action);
        const footerColor = normalizeHexColor(input.footer_color, "#090d16");
        const rawHero = String(input.hero_image_url ?? "").trim();
        const heroUrl = rawHero.startsWith("/public/") ||
            rawHero.startsWith("https://") ||
            rawHero.startsWith("http://")
            ? rawHero.slice(0, 300)
            : "/public/images/hero-care.png";
        this.db
            .prepare(`INSERT INTO tenant_theme_settings
                 (business_id, tagline, primary_color, secondary_color, action_color, footer_color, hero_image_url, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
                 ON CONFLICT(business_id) DO UPDATE SET
                    tagline = excluded.tagline,
                    primary_color = excluded.primary_color,
                    secondary_color = excluded.secondary_color,
                    action_color = excluded.action_color,
                    footer_color = excluded.footer_color,
                    hero_image_url = excluded.hero_image_url,
                    updated_at = datetime('now')`)
            .run(businessId, tagline, primaryColor, secondaryColor, actionColor, footerColor, heroUrl);
        return {
            business_id: businessId,
            tagline,
            primary_color: primaryColor,
            secondary_color: secondaryColor,
            action_color: actionColor,
            footer_color: footerColor,
            hero_image_url: heroUrl,
        };
    }
    resetThemeToDefault(businessId, businessType) {
        const fallback = getThemeTokens(businessType);
        return this.updateThemeSettings(businessId, businessType, {
            tagline: "",
            primary_color: fallback.accent,
            secondary_color: fallback.bg,
            action_color: fallback.action,
            footer_color: "#090d16",
            hero_image_url: "/public/images/hero-care.png",
        });
    }
    listCareerJobs(businessId, onlyOpen = false) {
        const sql = onlyOpen
            ? "SELECT * FROM career_jobs WHERE business_id = ? AND is_open = 1 ORDER BY id DESC"
            : "SELECT * FROM career_jobs WHERE business_id = ? ORDER BY id DESC";
        const rows = this.db.prepare(sql).all(businessId);
        return rows.map((row) => ({
            id: Number(row.id),
            business_id: Number(row.business_id),
            title: String(row.title),
            department: String(row.department ?? "Operations"),
            location_type: String(row.location_type ?? "On-site"),
            summary: String(row.summary ?? ""),
            is_open: Number(row.is_open ?? 1) === 1,
            created_at: String(row.created_at ?? ""),
        }));
    }
    createCareerJob(businessId, input) {
        const title = input.title.trim().replace(/\s+/g, " ");
        if (title.length < 2) {
            return { ok: false, error: "Job title must be at least 2 characters." };
        }
        const department = input.department.trim() || "Operations";
        const locationType = input.location_type.trim() || "On-site";
        const summary = input.summary.trim() || "Role details available at the desk.";
        const res = this.db
            .prepare(`INSERT INTO career_jobs (business_id, title, department, location_type, summary, is_open)
                 VALUES (?, ?, ?, ?, ?, 1)`)
            .run(businessId, title, department, locationType, summary);
        const id = Number(res.lastInsertRowid);
        return {
            ok: true,
            job: {
                id,
                business_id: businessId,
                title,
                department,
                location_type: locationType,
                summary,
                is_open: true,
                created_at: new Date().toISOString(),
            },
        };
    }
    toggleCareerJob(businessId, jobId, isOpen) {
        const res = this.db
            .prepare("UPDATE career_jobs SET is_open = ? WHERE business_id = ? AND id = ?")
            .run(isOpen ? 1 : 0, businessId, jobId);
        return Number(res.changes ?? 0) > 0;
    }
    deleteCareerJob(businessId, jobId) {
        const res = this.db
            .prepare("DELETE FROM career_jobs WHERE business_id = ? AND id = ?")
            .run(businessId, jobId);
        return Number(res.changes ?? 0) > 0;
    }
    submitCareerApplication(businessId, input) {
        const name = input.applicant_name.trim().replace(/\s+/g, " ");
        const phone = input.applicant_phone.trim();
        const jobTitle = input.job_title.trim() || "General Application";
        if (name.length < 2) {
            return { ok: false, error: "Enter your full name." };
        }
        if (phone.length < 7) {
            return { ok: false, error: "Enter a valid phone number." };
        }
        const res = this.db
            .prepare(`INSERT INTO career_applications
                 (business_id, job_id, job_title, applicant_name, applicant_phone, applicant_email, cover_note, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'new')`)
            .run(businessId, input.job_id, jobTitle, name, phone, input.applicant_email.trim(), input.cover_note.trim());
        return { ok: true, id: Number(res.lastInsertRowid) };
    }
    listCareerApplications(businessId) {
        const rows = this.db
            .prepare("SELECT * FROM career_applications WHERE business_id = ? ORDER BY id DESC")
            .all(businessId);
        return rows.map((row) => ({
            id: Number(row.id),
            business_id: Number(row.business_id),
            job_id: row.job_id !== null && row.job_id !== undefined ? Number(row.job_id) : null,
            job_title: String(row.job_title),
            applicant_name: String(row.applicant_name),
            applicant_phone: String(row.applicant_phone),
            applicant_email: String(row.applicant_email ?? ""),
            cover_note: String(row.cover_note ?? ""),
            status: String(row.status ?? "new"),
            created_at: String(row.created_at ?? ""),
        }));
    }
}
//# sourceMappingURL=rbacAndManageService.js.map