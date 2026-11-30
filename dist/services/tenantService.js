import { getTierQuotas, normalizeBusinessRow, normalizeSubscriptionPlan, normalizeSubscriptionStatus, normalizeSubscriptionTier, } from "../db/database.js";
const RESERVED_SLUGS = new Set([
    "www",
    "api",
    "app",
    "admin",
    "superadmin",
    "staff",
    "portal",
    "c",
    "public",
    "health",
    "register",
    "pricing",
    "login",
    "support",
    "mail",
    "billing",
]);
export function sanitizeSlug(raw) {
    return raw
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .replace(/-{2,}/g, "-")
        .slice(0, 48);
}
function parseSqlUtcDate(value) {
    const normalized = value.includes("T") ? value : value.replace(" ", "T") + "Z";
    const parsed = new Date(normalized);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
function getPlanDurationDays(plan) {
    if (plan === "yearly")
        return 365;
    if (plan === "quarterly")
        return 90;
    return 30;
}
function normalizeSubscriptionRow(raw) {
    return {
        id: Number(raw.id),
        business_id: Number(raw.business_id),
        tier: normalizeSubscriptionTier(raw.tier),
        plan: normalizeSubscriptionPlan(raw.plan),
        status: normalizeSubscriptionStatus(raw.status),
        starts_at: String(raw.starts_at ?? ""),
        expires_at: String(raw.expires_at ?? ""),
        grace_ends_at: String(raw.grace_ends_at ?? ""),
        monthly_visit_limit: Number(raw.monthly_visit_limit ?? 150),
        staff_limit: Number(raw.staff_limit ?? 2),
        updated_at: String(raw.updated_at ?? ""),
    };
}
export class TenantService {
    db;
    rootDomain;
    constructor(db, rootDomain = (process.env.ROOT_DOMAIN || "caredesk.co.ke").toLowerCase().trim()) {
        this.db = db;
        this.rootDomain = rootDomain;
    }
    extractSubdomainSlug(hostHeader) {
        if (!hostHeader)
            return null;
        const hostOnly = hostHeader.split(":")[0]?.toLowerCase().trim() || "";
        if (!hostOnly || hostOnly === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(hostOnly)) {
            return null;
        }
        if (hostOnly.endsWith(".localhost")) {
            const sub = hostOnly.slice(0, -".localhost".length);
            if (!sub || RESERVED_SLUGS.has(sub))
                return null;
            return sanitizeSlug(sub);
        }
        const suffix = `.${this.rootDomain}`;
        if (hostOnly.endsWith(suffix)) {
            const sub = hostOnly.slice(0, -suffix.length);
            if (!sub || sub.includes(".") || RESERVED_SLUGS.has(sub)) {
                return null;
            }
            return sanitizeSlug(sub);
        }
        return null;
    }
    getBusinessBySlug(slug) {
        const clean = sanitizeSlug(slug);
        if (!clean)
            return null;
        const row = this.db
            .prepare("SELECT * FROM businesses WHERE slug = ? AND is_active = 1 LIMIT 1")
            .get(clean);
        return row ? normalizeBusinessRow(row) : null;
    }
    getBusinessById(id) {
        const row = this.db
            .prepare("SELECT * FROM businesses WHERE id = ? LIMIT 1")
            .get(id);
        return row ? normalizeBusinessRow(row) : null;
    }
    getDefaultBusiness() {
        const fallback = this.getBusinessBySlug("default-care");
        if (fallback)
            return fallback;
        const first = this.db
            .prepare("SELECT * FROM businesses WHERE is_active = 1 ORDER BY id ASC LIMIT 1")
            .get();
        if (!first) {
            throw new Error("No active tenant businesses exist in the database.");
        }
        return normalizeBusinessRow(first);
    }
    listAllBusinesses() {
        const rows = this.db
            .prepare(`SELECT
                    b.*,
                    COALESCE(s.status, 'expired') AS subscription_status,
                    COALESCE(s.expires_at, '') AS expires_at,
                    COALESCE(s.plan, 'monthly') AS plan
                 FROM businesses b
                 LEFT JOIN subscriptions s ON s.business_id = b.id
                 ORDER BY b.id DESC`)
            .all();
        return rows.map((r) => ({
            ...normalizeBusinessRow(r),
            subscription_status: String(r.subscription_status ?? "expired"),
            expires_at: String(r.expires_at ?? ""),
            plan: String(r.plan ?? "monthly"),
        }));
    }
    getMonthlyVisitCount(businessId) {
        const row = this.db
            .prepare(`SELECT COUNT(*) AS cnt
                 FROM service_requests
                 WHERE business_id = ?
                   AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')`)
            .get(businessId);
        return Number(row?.cnt ?? 0);
    }
    resolveTenantContext(business, basePath = "") {
        const rawSub = this.db
            .prepare("SELECT * FROM subscriptions WHERE business_id = ? LIMIT 1")
            .get(business.id);
        let sub;
        if (!rawSub) {
            const quotas = getTierQuotas(business.tier);
            this.db
                .prepare(`INSERT INTO subscriptions (
                        business_id, tier, plan, status, starts_at, expires_at, grace_ends_at, monthly_visit_limit, staff_limit
                    ) VALUES (?, ?, 'monthly', 'expired', datetime('now'), datetime('now', '-1 day'), datetime('now', '-1 day'), ?, ?)`)
                .run(business.id, business.tier, quotas.monthlyVisitLimit, quotas.staffLimit);
            const createdSub = this.db
                .prepare("SELECT * FROM subscriptions WHERE business_id = ? LIMIT 1")
                .get(business.id);
            sub = normalizeSubscriptionRow(createdSub);
        }
        else {
            sub = normalizeSubscriptionRow(rawSub);
        }
        const now = new Date();
        const expiresAt = parseSqlUtcDate(sub.expires_at);
        const graceEndsAt = parseSqlUtcDate(sub.grace_ends_at);
        let effectiveStatus = "active";
        if (now.getTime() > graceEndsAt.getTime()) {
            effectiveStatus = "expired";
        }
        else if (now.getTime() > expiresAt.getTime()) {
            effectiveStatus = "grace";
        }
        if (sub.status !== effectiveStatus) {
            this.db
                .prepare("UPDATE subscriptions SET status = ?, updated_at = datetime('now') WHERE id = ?")
                .run(effectiveStatus, sub.id);
            sub = { ...sub, status: effectiveStatus };
        }
        const msLeft = expiresAt.getTime() - now.getTime();
        const daysRemaining = Math.max(0, Math.ceil(msLeft / (1000 * 60 * 60 * 24)));
        const monthlyVisitsUsed = this.getMonthlyVisitCount(business.id);
        const monthlyVisitLimit = sub.monthly_visit_limit;
        const monthlyBufferLimit = Math.ceil(monthlyVisitLimit * 1.15);
        const isNearQuota = monthlyVisitsUsed >= Math.floor(monthlyVisitLimit * 0.8);
        const isOverQuota = monthlyVisitsUsed >= monthlyBufferLimit;
        const isWhiteLabelActive = effectiveStatus === "active" || effectiveStatus === "grace";
        const canWriteNewRecords = isWhiteLabelActive && !isOverQuota;
        const displayName = isWhiteLabelActive
            ? business.name
            : "CareDesk Care Portal (Subscription Expired)";
        return {
            business,
            subscription: sub,
            effectiveStatus,
            displayName,
            isWhiteLabelActive,
            canWriteNewRecords,
            monthlyVisitsUsed,
            monthlyVisitLimit,
            monthlyBufferLimit,
            isNearQuota,
            isOverQuota,
            daysRemaining,
            basePath,
        };
    }
    createTenant(input) {
        const cleanName = input.name.trim();
        if (cleanName.length < 2) {
            throw new Error("Business name must be at least 2 characters.");
        }
        const baseSlug = sanitizeSlug(input.slug || cleanName);
        if (!baseSlug || baseSlug.length < 2 || RESERVED_SLUGS.has(baseSlug)) {
            throw new Error("Choose a valid, non-reserved business URL slug (at least 2 characters).");
        }
        const existing = this.getBusinessBySlug(baseSlug);
        if (existing) {
            throw new Error(`The slug "${baseSlug}" is already taken. Choose another name or slug.`);
        }
        const requestLabel = input.businessType === "chemist" ? "Medication / Counter Inquiry" : "Service";
        const quotas = getTierQuotas(input.tier);
        const durationDays = getPlanDurationDays(input.plan);
        const graceDays = durationDays + 4;
        const inserted = this.db
            .prepare(`INSERT INTO businesses (
                    slug, name, business_type, tier, phone, whatsapp, email, address, hours, request_label, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
            .run(baseSlug, cleanName, input.businessType, input.tier, input.phone.trim(), (input.whatsapp || input.phone).trim(), (input.email || "").trim(), input.address.trim(), (input.hours || "Mon - Sat: 8:00 AM - 6:00 PM").trim(), requestLabel);
        const businessId = Number(inserted.lastInsertRowid);
        this.db
            .prepare(`INSERT INTO subscriptions (
                    business_id, tier, plan, status, starts_at, expires_at, grace_ends_at, monthly_visit_limit, staff_limit
                ) VALUES (
                    ?, ?, ?, 'active',
                    datetime('now'),
                    datetime('now', '+' || ? || ' days'),
                    datetime('now', '+' || ? || ' days'),
                    ?, ?
                )`)
            .run(businessId, input.tier, input.plan, String(durationDays), String(graceDays), quotas.monthlyVisitLimit, quotas.staffLimit);
        const business = this.getBusinessById(businessId);
        const rawSub = this.db
            .prepare("SELECT * FROM subscriptions WHERE business_id = ? LIMIT 1")
            .get(businessId);
        return { business, subscription: normalizeSubscriptionRow(rawSub) };
    }
    renewOrChangePlan(businessId, tier, plan) {
        const quotas = getTierQuotas(tier);
        const durationDays = getPlanDurationDays(plan);
        const graceDays = durationDays + 4;
        this.db
            .prepare("UPDATE businesses SET tier = ?, is_active = 1 WHERE id = ?")
            .run(tier, businessId);
        this.db
            .prepare(`UPDATE subscriptions
                 SET tier = ?,
                     plan = ?,
                     status = 'active',
                     starts_at = datetime('now'),
                     expires_at = datetime('now', '+' || ? || ' days'),
                     grace_ends_at = datetime('now', '+' || ? || ' days'),
                     monthly_visit_limit = ?,
                     staff_limit = ?,
                     updated_at = datetime('now')
                 WHERE business_id = ?`)
            .run(tier, plan, String(durationDays), String(graceDays), quotas.monthlyVisitLimit, quotas.staffLimit, businessId);
        const rawSub = this.db
            .prepare("SELECT * FROM subscriptions WHERE business_id = ? LIMIT 1")
            .get(businessId);
        return normalizeSubscriptionRow(rawSub);
    }
    forceExpireSubscription(businessId) {
        this.db
            .prepare(`UPDATE subscriptions
                 SET status = 'expired',
                     expires_at = datetime('now', '-5 days'),
                     grace_ends_at = datetime('now', '-1 day'),
                     updated_at = datetime('now')
                 WHERE business_id = ?`)
            .run(businessId);
    }
    updateBusinessProfile(businessId, updates) {
        const cleanName = updates.name.trim();
        if (cleanName.length < 2) {
            throw new Error("Business name must be at least 2 characters.");
        }
        const requestLabel = updates.businessType === "chemist" ? "Medication / Counter Inquiry" : "Service";
        this.db
            .prepare(`UPDATE businesses
                 SET name = ?,
                     business_type = ?,
                     phone = ?,
                     whatsapp = ?,
                     email = ?,
                     address = ?,
                     hours = ?,
                     request_label = ?
                 WHERE id = ?`)
            .run(cleanName, updates.businessType, updates.phone.trim(), updates.whatsapp.trim(), updates.email.trim(), updates.address.trim(), updates.hours.trim(), requestLabel, businessId);
        return this.getBusinessById(businessId);
    }
}
//# sourceMappingURL=tenantService.js.map