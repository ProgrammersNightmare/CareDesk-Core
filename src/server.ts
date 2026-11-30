import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import {
    createBusinessDatabase,
    normalizeSubscriptionPlan,
    normalizeSubscriptionTier,
} from "./db/database.js";
import { registerManageAndCareersRoutes } from "./manageAndNavPatch.js";
import { ContentService } from "./services/contentService.js";
import { LoginGuardService } from "./services/loginGuardService.js";
import {
    normalizePhoneToE164,
    PatientService,
    type PatientSession,
} from "./services/patientService.js";
import { RbacAndManageService } from "./services/rbacAndManageService.js";
import {
    RequestService,
    VALID_REQUEST_STATUSES,
    validateCreateRequest,
} from "./services/requestService.js";
import {
    StaffAuthService,
    type StaffRole,
    type StaffSession,
} from "./services/staffAuthService.js";
import { TenantService, type ResolvedTenant } from "./services/tenantService.js";
import { normalizeBusinessType, type BusinessConfig, type RequestStatus } from "./types/business.js";
import { renderCounterReceiptPage, type ReceiptThreadEntry } from "./views/counterReceiptView.js";
import { renderPatientPortalPage, type IssuedAccessSheet } from "./views/patientPortalView.js";
import { renderStaffLockPage } from "./views/staffLockView.js";
import { renderStaffPage } from "./views/staffView.js";
import { getThemeTokens } from "./views/theme.js";
import { escapeHtml } from "./views/html.js";

const app = express();
const port = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === "production";
const rawAdminPasskey = process.env.ADMIN_PASSKEY || process.env.STAFF_PASSKEY || "";
const rawStaffSecret = process.env.STAFF_SESSION_SECRET || "";
const rawPatientSecret = process.env.PATIENT_SESSION_SECRET || "";

const WEAK_SECRETS = new Set([
    "",
    "1234",
    "123456",
    "admin",
    "password",
    "secret",
    "caredesk-local-secret",
    "change-me",
]);

if (isProduction) {
    if (WEAK_SECRETS.has(rawAdminPasskey.trim()) || rawAdminPasskey.trim().length < 8) {
        throw new Error(
            "Production startup blocked: set a strong ADMIN_PASSKEY (at least 8 characters)."
        );
    }
    if (WEAK_SECRETS.has(rawStaffSecret.trim()) || rawStaffSecret.trim().length < 16) {
        throw new Error(
            "Production startup blocked: set a strong STAFF_SESSION_SECRET (at least 16 characters)."
        );
    }
    if (WEAK_SECRETS.has(rawPatientSecret.trim()) || rawPatientSecret.trim().length < 16) {
        throw new Error(
            "Production startup blocked: set a strong PATIENT_SESSION_SECRET (at least 16 characters)."
        );
    }
}

const adminPasskey = rawAdminPasskey.trim() || "1234";
const staffSecret = rawStaffSecret.trim() || `${adminPasskey}:staff-local-secret`;
const patientSecret = rawPatientSecret.trim() || `${adminPasskey}:patient-local-secret`;

app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use("/public", express.static(path.resolve(process.cwd(), "public")));

const configPath = path.resolve(process.cwd(), "config", "business.config.json");
const businessConfig = JSON.parse(fs.readFileSync(configPath, "utf-8")) as BusinessConfig;

const db = createBusinessDatabase(path.resolve(process.cwd(), "data", "caredesk.sqlite"));
const tenantService = new TenantService(db);
const contentService = new ContentService(db);
const rbacService = new RbacAndManageService(db);
const requestService = new RequestService(db, businessConfig.businessType);
const staffAuthService = new StaffAuthService(db, staffSecret);
const patientService = new PatientService(db, patientSecret);
const loginGuard = new LoginGuardService({
    maxFailures: 5,
    windowMinutes: 10,
    lockoutMinutes: 15,
});

const defaultBusiness = tenantService.getDefaultBusiness();
contentService.ensureSeededForBusiness(defaultBusiness.id, defaultBusiness.business_type);
rbacService.ensureTenantDefaults(defaultBusiness.id, defaultBusiness.business_type);

let pendingPinNotice: {
    businessId: number;
    staffName: string;
    pin: string;
    action: "created" | "reset";
} | null = null;

let pendingAccessSheet: {
    businessId: number;
    sheet: IssuedAccessSheet;
} | null = null;

let pendingWalkInNotice: {
    businessId: number;
    message: string;
} | null = null;

let pendingSuperNotice: string | null = null;

function isHttpsRequest(req: Request): boolean {
    if (req.secure) return true;
    const xfProto = req.header("x-forwarded-proto");
    if (xfProto && xfProto.split(",")[0]?.trim().toLowerCase() === "https") {
        return true;
    }
    return false;
}

function getClientIp(req: Request): string {
    const forwarded = req.header("x-forwarded-for");
    if (forwarded) {
        const first = forwarded.split(",")[0]?.trim();
        if (first) return first;
    }
    return req.socket?.remoteAddress || req.ip || "unknown";
}

function cookieOptions(req: Request) {
    return {
        httpOnly: true,
        sameSite: "lax" as const,
        secure: isHttpsRequest(req),
        path: "/",
    };
}

function parseCookies(req: Request): Record<string, string> {
    const header = req.headers.cookie;
    if (!header) return {};
    const pairs = header.split(";");
    const result: Record<string, string> = {};
    for (const part of pairs) {
        const idx = part.indexOf("=");
        if (idx === -1) continue;
        const key = part.slice(0, idx).trim();
        const val = decodeURIComponent(part.slice(idx + 1).trim());
        result[key] = val;
    }
    return result;
}

function pickFallbackSlug(req: Request): string {
    const cookies = parseCookies(req);
    const cookieSlug = (cookies.caredesk_active_slug || "").trim();
    if (cookieSlug && !cookieSlug.startsWith(":") && tenantService.getBusinessBySlug(cookieSlug)) {
        return cookieSlug;
    }
    if (tenantService.getBusinessBySlug("ctech")) {
        return "ctech";
    }
    return tenantService.listAllBusinesses()[0]?.slug || defaultBusiness.slug;
}

function rememberActiveSlug(req: Request, res: Response, slug: string): void {
    const clean = slug.trim();
    if (!clean || clean.startsWith(":")) return;
    const cookies = parseCookies(req);
    if (cookies.caredesk_active_slug !== clean) {
        res.cookie("caredesk_active_slug", clean, cookieOptions(req));
    }
}

function normalizeTenantBasePath(tenant: ResolvedTenant, prefix: string): string {
    const raw = (tenant.basePath ?? "").trim();
    if (!raw || raw.includes(":slug") || (prefix.includes(":slug") && raw === prefix)) {
        return `/c/${tenant.business.slug}`;
    }
    return raw === "/" ? "" : raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

function resolvePostLoginRedirect(basePath: string, role: string): string {
    const prefix = basePath === "/" ? "" : basePath;
    const cleanRole = String(role ?? "").trim().toLowerCase();
    if (cleanRole === "admin") {
        return `${prefix}/manage#roles-panel`;
    }
    if (cleanRole === "it") {
        return `${prefix}/manage#theme-panel`;
    }
    return `${prefix}/staff`;
}

// Automatically rewrite literal "/c/:slug/..." URLs to the active workspace slug
app.use((req: Request, res: Response, next: NextFunction) => {
    const match = req.path.match(/^\/c\/:slug(\/.*)?$/);
    if (!match) {
        next();
        return;
    }
    const targetSlug = pickFallbackSlug(req);
    const rest = match[1] || "";
    const queryIdx = req.originalUrl.indexOf("?");
    const search = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : "";
    res.redirect(302, `/c/${encodeURIComponent(targetSlug)}${rest}${search}`);
});

function getAuthenticatedStaff(req: Request, businessId: number): StaffSession | null {
    const cookies = parseCookies(req);
    const cookieSession = staffAuthService.verifySession(cookies.caredesk_staff_auth, businessId);
    if (cookieSession) {
        return cookieSession;
    }
    const headerKey = req.header("x-staff-passkey");
    if (typeof headerKey === "string" && headerKey.trim()) {
        const result = staffAuthService.authenticateByPin(businessId, headerKey, adminPasskey);
        return result.ok ? result.session : null;
    }
    return null;
}

function getAuthenticatedPatient(req: Request, businessId: number): PatientSession | null {
    const cookies = parseCookies(req);
    return patientService.verifySession(cookies.caredesk_patient_auth, businessId);
}

function isSuperAdminAuthenticated(req: Request): boolean {
    const cookies = parseCookies(req);
    const token = cookies.caredesk_super_auth;
    if (!token) return false;
    const parts = token.split(".");
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    if (!payload || !sig) return false;
    const decoded = Buffer.from(
        payload.replaceAll("-", "+").replaceAll("_", "/"),
        "base64"
    ).toString("utf-8");
    try {
        const parsed = JSON.parse(decoded) as { staffId?: number; exp?: number };
        if (parsed.staffId !== -1 || typeof parsed.exp !== "number") return false;
        if (parsed.exp < Math.floor(Date.now() / 1000)) return false;
        const expected = staffAuthService.signSession({
            businessId: 0,
            staffId: -1,
            name: "SuperAdmin",
            role: "admin",
            exp: parsed.exp,
        });
        return expected.split(".")[1] === sig;
    } catch {
        return false;
    }
}

function resolveRequestTenant(
    req: Request,
    slugParam?: string,
    basePath = "",
    options: { fallbackToCookieOrDefault?: boolean } = {}
): ResolvedTenant | null {
    if (slugParam !== undefined) {
        const cleanSlug = slugParam.trim();
        if (!cleanSlug || cleanSlug.startsWith(":")) {
            return null;
        }
        const bySlug = tenantService.getBusinessBySlug(cleanSlug);
        if (!bySlug) return null;
        contentService.ensureSeededForBusiness(bySlug.id, bySlug.business_type);
        rbacService.ensureTenantDefaults(bySlug.id, bySlug.business_type);
        const resolved = tenantService.resolveTenantContext(bySlug, basePath || `/c/${bySlug.slug}`);
        return {
            ...resolved,
            basePath: normalizeTenantBasePath(resolved, basePath),
        };
    }

    const subSlug = tenantService.extractSubdomainSlug(req.header("host"));
    if (subSlug) {
        const bySub = tenantService.getBusinessBySlug(subSlug);
        if (!bySub) return null;
        contentService.ensureSeededForBusiness(bySub.id, bySub.business_type);
        rbacService.ensureTenantDefaults(bySub.id, bySub.business_type);
        const resolved = tenantService.resolveTenantContext(bySub, "");
        return {
            ...resolved,
            basePath: normalizeTenantBasePath(resolved, ""),
        };
    }

    if (options.fallbackToCookieOrDefault) {
        const fallbackSlug = pickFallbackSlug(req);
        const byFallback = tenantService.getBusinessBySlug(fallbackSlug) || defaultBusiness;
        contentService.ensureSeededForBusiness(byFallback.id, byFallback.business_type);
        rbacService.ensureTenantDefaults(byFallback.id, byFallback.business_type);
        const resolved = tenantService.resolveTenantContext(byFallback, `/c/${byFallback.slug}`);
        return {
            ...resolved,
            basePath: normalizeTenantBasePath(resolved, `/c/${byFallback.slug}`),
        };
    }

    return null;
}

function renderSaasLandingPage(errorMsg?: string): string {
    const theme = getThemeTokens("clinic");
    const businesses = tenantService.listAllBusinesses();
    const demoSlug = businesses[0]?.slug || "default-care";

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>CareDesk Core — White-Label Platform for Clinics, Chemists &amp; Hospitals</title>
    <style>
        :root {
            --bg: ${theme.bg};
            --surface: ${theme.surface};
            --ink: ${theme.ink};
            --muted: ${theme.muted};
            --accent: ${theme.accent};
            --accent-hover: ${theme.accentHover};
            --accent-soft: ${theme.accentSoft};
            --action: ${theme.action};
            --action-hover: ${theme.actionHover};
            --action-soft: ${theme.actionSoft};
            --border: ${theme.border};
        }
        * { box-sizing: border-box; }
        body {
            margin: 0;
            font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            background: var(--bg);
            color: var(--ink);
            line-height: 1.55;
        }
        .topnav {
            background: var(--accent);
            color: #fff;
            padding: 14px 24px;
            position: sticky;
            top: 0;
            z-index: 20;
        }
        .topnav-inner {
            max-width: 1140px;
            margin: 0 auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 16px;
            flex-wrap: wrap;
        }
        .brand { color: #fff; font-weight: 700; text-decoration: none; font-size: 1.05rem; }
        .nav-group { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
        .nav-group a { color: #fff; text-decoration: none; font-size: 0.9rem; font-weight: 600; }
        .btn-orange {
            background: var(--action);
            color: #fff !important;
            padding: 8px 14px;
            border-radius: 6px;
            font-weight: 700;
            text-decoration: none;
            display: inline-block;
        }
        .btn-orange:hover { background: var(--action-hover); }
        .hero {
            background: linear-gradient(110deg, #0f172a 0%, #0f766e 100%);
            color: #fff;
            padding: 64px 24px;
        }
        .hero-inner { max-width: 740px; margin: 0 auto; }
        .hero h1 { margin: 12px 0 14px; font-size: clamp(2rem, 4vw, 3rem); line-height: 1.12; }
        .hero p { color: #e2e8f0; font-size: 1.04rem; margin: 0 0 22px; }
        .container { max-width: 1140px; margin: 0 auto; padding: 48px 20px 64px; display: grid; gap: 48px; }
        h2 { margin: 0 0 8px; color: var(--accent); font-size: 1.4rem; }
        .sub { margin: 0 0 20px; color: var(--muted); }
        .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 20px; }
        .card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 8px;
            padding: 22px;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .price { font-size: 1.5rem; font-weight: 800; color: var(--accent); }
        ul.clean { margin: 0; padding-left: 18px; color: var(--ink); font-size: 0.92rem; }
        ul.clean li { margin-bottom: 6px; }
        .err { background: var(--action-soft); color: #9a3412; border: 1px solid #fed7aa; padding: 12px; border-radius: 6px; }
        footer {
            background: #090d16;
            color: #e2e8f0;
            border-top: 3px solid var(--accent);
            padding: 32px 24px;
            font-size: 0.86rem;
        }
        .footer-inner { max-width: 1140px; margin: 0 auto; display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
        footer a { color: #5eead4; text-decoration: none; }
    </style>
</head>
<body>
    <nav class="topnav">
        <div class="topnav-inner">
            <a class="brand" href="/">CareDesk Core</a>
            <div class="nav-group">
                <a href="#tiers">Pricing Tiers</a>
                <a href="/c/${escapeHtml(demoSlug)}">Live Demo Workspace</a>
                <a href="/superadmin">CEO Control Room</a>
                <a class="btn-orange" href="/register-clinic">Launch Your Clinic / Chemist</a>
            </div>
        </div>
    </nav>
    <header class="hero">
        <div class="hero-inner">
            <h1>Stop Babysitting Fragile Systems. Run Your Clinic, Chemist, or Hospital on One Clean Platform.</h1>
            <p>Each subscribed business gets its own isolated workspace, custom white-label identity, service and OTC catalog, health blog, patient portal, and staff desk—without heavy server overhead.</p>
            ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ""}
            <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:18px;">
                <a class="btn-orange" href="/register-clinic">Start Subscription</a>
                <a href="/c/${escapeHtml(demoSlug)}" style="color:#fff;border:1px solid rgba(255,255,255,0.45);padding:8px 14px;border-radius:6px;text-decoration:none;font-weight:700;">View Sample Clinic</a>
            </div>
        </div>
    </header>
    <main class="container">
        <section id="tiers">
            <h2>Subscription Tiers: Bronze, Silver &amp; Gold</h2>
            <p class="sub">Choose Monthly, Quarterly, or Yearly billing. When a subscription expires, custom white-label branding resets and new intake writes lock until renewed—while existing patient records remain accessible.</p>
            <div class="grid-3">
                <article class="card">
                    <h3>Bronze Tier</h3>
                    <div class="price">KES 1,200 / mo</div>
                    <p class="sub" style="margin:0;">3 Months: KES 3,000 &middot; Yearly: KES 9,600</p>
                    <ul class="clean">
                        <li>Up to <strong>150</strong> monthly visits/requests (+15% buffer)</li>
                        <li>Up to <strong>2</strong> active staff accounts (Admin + 1)</li>
                        <li>Isolated clinic/chemist front page, OTC, services &amp; blog</li>
                        <li>Patient/customer PIN portal &amp; counter slips</li>
                    </ul>
                </article>
                <article class="card" style="border-top:3px solid var(--accent);">
                    <h3>Silver Tier</h3>
                    <div class="price">KES 2,800 / mo</div>
                    <p class="sub" style="margin:0;">3 Months: KES 7,200 &middot; Yearly: KES 24,000</p>
                    <ul class="clean">
                        <li>Up to <strong>600</strong> monthly visits/requests (+15% buffer)</li>
                        <li>Up to <strong>6</strong> active staff accounts + optional IT/Editor role</li>
                        <li>Full white-label identity &amp; custom catalog/blog updates</li>
                        <li>Visit threads, follow-ups &amp; staff audit trail</li>
                    </ul>
                </article>
                <article class="card">
                    <h3>Gold Tier (High-Volume / Hospital)</h3>
                    <div class="price">KES 6,500 / mo</div>
                    <p class="sub" style="margin:0;">3 Months: KES 16,500 &middot; Yearly: KES 58,000</p>
                    <ul class="clean">
                        <li>Up to <strong>2,500</strong> monthly visits/requests (+15% buffer)</li>
                        <li>High-capacity staff &amp; role management</li>
                        <li>Built for busy clinics, dispensaries &amp; small hospitals</li>
                        <li>Priority onboarding &amp; scale path for large hospitals</li>
                    </ul>
                </article>
            </div>
        </section>
    </main>
    <footer>
        <div class="footer-inner">
            <span>&copy; 2026 CareDesk Core. All rights reserved.</span>
            <span><a href="/register-clinic">Register Business</a> &middot; <a href="/superadmin">Super-Admin</a></span>
        </div>
    </footer>
</body>
</html>`;
}

function renderRegisterClinicPage(errorMsg?: string): string {
    const theme = getThemeTokens("clinic");

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Register Business — CareDesk Core</title>
    <style>
        :root {
            --bg: ${theme.bg};
            --surface: ${theme.surface};
            --ink: ${theme.ink};
            --muted: ${theme.muted};
            --accent: ${theme.accent};
            --action: ${theme.action};
            --action-hover: ${theme.actionHover};
            --action-soft: ${theme.actionSoft};
            --border: ${theme.border};
        }
        * { box-sizing: border-box; }
        body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.5; }
        .topbar { background: var(--accent); color: #fff; padding: 14px 24px; }
        .topbar a { color: #fff; text-decoration: none; font-weight: 700; }
        .wrap { max-width: 640px; margin: 36px auto; padding: 0 20px; }
        form { background: var(--surface); border: 1px solid var(--border); border-top: 3px solid var(--accent); border-radius: 8px; padding: 24px; display: grid; gap: 14px; }
        h1 { margin: 0 0 6px; color: var(--accent); font-size: 1.4rem; }
        label { display: grid; gap: 5px; font-weight: 600; font-size: 0.9rem; }
        input, select { width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 6px; font: inherit; background: var(--bg); }
        button { background: var(--action); color: #fff; border: none; padding: 12px 18px; border-radius: 6px; font: inherit; font-weight: 700; cursor: pointer; width: fit-content; }
        button:hover { background: var(--action-hover); }
        .err { background: var(--action-soft); color: #9a3412; border: 1px solid #fed7aa; padding: 10px 12px; border-radius: 6px; font-weight: 600; }
    </style>
</head>
<body>
    <div class="topbar"><a href="/">&larr; Back to CareDesk Core</a></div>
    <div class="wrap">
        <form method="POST" action="/register-clinic">
            <h1>Create Isolated Clinic / Chemist Workspace</h1>
            <p style="margin:0;color:var(--muted);font-size:0.9rem;">Each business gets its own isolated records, white-label branding while subscribed, and starter services/OTC/blog items.</p>
            ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ""}
            <label>Business Name
                <input type="text" name="name" required minlength="2" placeholder="Meru Care Chemist" />
            </label>
            <label>URL Slug (used in /c/slug or slug.caredesk.co.ke)
                <input type="text" name="slug" placeholder="meru-care-chemist" />
            </label>
            <label>Category
                <select name="business_type">
                    <option value="clinic">Clinic</option>
                    <option value="chemist">Chemist / Pharmacy</option>
                    <option value="dispensary">Dispensary</option>
                    <option value="hospital">Hospital</option>
                </select>
            </label>
            <label>Subscription Tier
                <select name="tier">
                    <option value="bronze">Bronze — 150 visits/mo, 2 staff (KES 1,200/mo)</option>
                    <option value="silver">Silver — 600 visits/mo, 6 staff (KES 2,800/mo)</option>
                    <option value="gold">Gold — 2,500 visits/mo, High-volume/Hospital (KES 6,500/mo)</option>
                </select>
            </label>
            <label>Billing Cycle
                <select name="plan">
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly (3 Months)</option>
                    <option value="yearly">Yearly (12 Months)</option>
                </select>
            </label>
            <label>Phone Number
                <input type="tel" name="phone" required minlength="7" placeholder="+254712345678" />
            </label>
            <label>Location / Address
                <input type="text" name="address" required minlength="2" placeholder="Meru Town" />
            </label>
            <label>Initial Admin Name
                <input type="text" name="admin_name" required minlength="2" placeholder="Dr. / Owner Name" />
            </label>
            <label>Initial Admin PIN (6–8 Digits)
                <input type="password" name="admin_pin" required minlength="6" maxlength="8" pattern="[0-9]{6,8}" inputmode="numeric" placeholder="6 to 8 digits" />
            </label>
            <button type="submit">Create Workspace</button>
        </form>
    </div>
</body>
</html>`;
}

function renderSuperAdminPage(errorMsg?: string): string {
    const theme = getThemeTokens("clinic");
    const rows = tenantService.listAllBusinesses();
    const tableRows = rows
        .map(
            (b) => `
        <tr>
            <td><strong>${escapeHtml(b.name)}</strong><br><small style="color:#64748b;">slug: ${escapeHtml(b.slug)} &middot; <a href="/c/${escapeHtml(b.slug)}">/c/${escapeHtml(b.slug)}</a></small></td>
            <td>${escapeHtml(b.business_type)}</td>
            <td><strong>${escapeHtml(b.tier.toUpperCase())}</strong> (${escapeHtml(b.plan)})</td>
            <td>${escapeHtml(b.subscription_status)}<br><small>${escapeHtml(b.expires_at)}</small></td>
            <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <form method="POST" action="/superadmin/businesses/${b.id}/renew" style="display:inline-flex;gap:4px;">
                    <select name="tier" style="padding:4px;">
                        <option value="bronze" ${b.tier === "bronze" ? "selected" : ""}>Bronze</option>
                        <option value="silver" ${b.tier === "silver" ? "selected" : ""}>Silver</option>
                        <option value="gold" ${b.tier === "gold" ? "selected" : ""}>Gold</option>
                    </select>
                    <select name="plan" style="padding:4px;">
                        <option value="monthly" ${b.plan === "monthly" ? "selected" : ""}>Monthly</option>
                        <option value="quarterly" ${b.plan === "quarterly" ? "selected" : ""}>Quarterly</option>
                        <option value="yearly" ${b.plan === "yearly" ? "selected" : ""}>Yearly</option>
                    </select>
                    <button type="submit" style="padding:5px 9px;background:#0f766e;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:700;">Activate / Renew</button>
                </form>
                <form method="POST" action="/superadmin/businesses/${b.id}/expire" style="display:inline;">
                    <button type="submit" style="padding:5px 9px;background:#f97316;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:700;">Expire (Test Reset)</button>
                </form>
            </td>
        </tr>`
        )
        .join("\n");

    const notice = pendingSuperNotice;
    pendingSuperNotice = null;

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Super-Admin CEO Control Room — CareDesk Core</title>
    <style>
        :root { --bg: ${theme.bg}; --surface: ${theme.surface}; --ink: ${theme.ink}; --accent: ${theme.accent}; --border: ${theme.border}; }
        body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--ink); }
        .topbar { background: #090d16; color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; }
        .topbar a { color: #5eead4; text-decoration: none; font-weight: 700; }
        .wrap { max-width: 1180px; margin: 28px auto; padding: 0 20px; display: grid; gap: 20px; }
        table { width: 100%; border-collapse: collapse; background: var(--surface); border: 1px solid var(--border); }
        th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; font-size: 0.9rem; }
        th { background: #f1f5f9; }
        .box { background: var(--surface); border: 1px solid var(--border); padding: 18px; border-radius: 8px; }
    </style>
</head>
<body>
    <div class="topbar">
        <strong>CareDesk Core — Super-Admin Control Room</strong>
        <div style="display:flex;gap:16px;"><a href="/">SaaS Home</a><a href="/register-clinic">+ New Business</a></div>
    </div>
    <div class="wrap">
        ${notice ? `<div class="box" style="border-left:4px solid #0f766e;">${escapeHtml(notice)}</div>` : ""}
        ${errorMsg ? `<div class="box" style="border-left:4px solid #f97316;color:#9a3412;">${escapeHtml(errorMsg)}</div>` : ""}
        <div class="box">
            <h2 style="margin:0 0 12px;color:var(--accent);">Registered Tenants (${rows.length})</h2>
            <table>
                <thead>
                    <tr><th>Business</th><th>Category</th><th>Tier &amp; Plan</th><th>Subscription</th><th>Actions</th></tr>
                </thead>
                <tbody>${tableRows}</tbody>
            </table>
        </div>
    </div>
</body>
</html>`;
}

function requireSuperAdminOrUnlock(req: Request, res: Response, errorMsg?: string): boolean {
    if (isSuperAdminAuthenticated(req)) return true;
    const theme = getThemeTokens("clinic");
    res.status(errorMsg ? 401 : 200)
        .type("html")
        .send(`<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Super-Admin Unlock — CareDesk Core</title>
    <style>
        body { margin: 0; font-family: system-ui, sans-serif; background: ${theme.bg}; display: grid; place-items: center; min-height: 100vh; }
        form { background: #fff; border: 1px solid #e2e8f0; border-top: 3px solid #0f766e; padding: 24px; border-radius: 8px; width: 340px; display: grid; gap: 12px; }
        input { padding: 10px; border: 1px solid #cbd5e1; border-radius: 6px; font: inherit; }
        button { padding: 10px; background: #0f766e; color: #fff; border: none; border-radius: 6px; font-weight: 700; cursor: pointer; }
    </style>
</head>
<body>
    <form method="POST" action="/superadmin/unlock">
        <h2 style="margin:0;color:#0f766e;">Super-Admin Passkey</h2>
        ${errorMsg ? `<div style="color:#9a3412;font-size:0.88rem;font-weight:600;">${escapeHtml(errorMsg)}</div>` : ""}
        <input type="password" name="passkey" required placeholder="Enter admin passkey" />
        <button type="submit">Unlock Control Room</button>
    </form>
</body>
</html>`);
    return false;
}

function renderTenantLandingPage(tenant: ResolvedTenant, followUpId: number | null): string {
    const b = tenant.business;
    const theme = getThemeTokens(b.business_type);
    const customTheme = rbacService.getThemeSettings(
        b.id,
        b.business_type,
        tenant.isWhiteLabelActive
    );
    const jobs = rbacService.listCareerJobs(b.id, true);
    const isChemist = b.business_type === "chemist";

    const badgeText = tenant.isWhiteLabelActive
        ? `${b.business_type.toUpperCase()} · ${tenant.subscription.tier.toUpperCase()} PLAN`
        : "SUBSCRIPTION EXPIRED — WHITE-LABEL RESET";

    const heroHeadline = tenant.isWhiteLabelActive
        ? customTheme.tagline ||
          (isChemist
              ? "Trusted Medicines &amp; Clear Dispensing Care"
              : "Compassionate Care &amp; Clear Visit Records")
        : "Subscription Inactive — Renew to Restore Custom Branding";

    const heroSubcopy = tenant.isWhiteLabelActive
        ? `Welcome to ${escapeHtml(tenant.displayName)}. Browse OTC items, book specific services, and track your records in your personal portal.`
        : "This workspace's subscription has expired. Existing patient/customer records remain viewable in the portal, while new intake requests and custom white-label branding are paused until renewal.";

    const offerings = contentService.listOfferings(b.id);
    const otcItems = contentService.listOtcItems(b.id);
    const blogPosts = contentService.listBlogPosts(b.id);
    const serviceImages = ["/public/images/clinic-consult.jpg", "/public/images/diagnostics-care.jpg"];

    const offeringCardHtml = offerings
        .map((item, idx) => {
            const img = item.image_path || serviceImages[idx % serviceImages.length];
            return `
        <article class="card">
            <img class="card-img" src="${escapeHtml(img)}" alt="${escapeHtml(item.name)}" loading="lazy" />
            <div class="card-body">
                <h3>${escapeHtml(item.name)}</h3>
                <p class="muted">${escapeHtml(item.description)}</p>
                <p class="meta">${escapeHtml(item.turnaround_label)}</p>
                <button type="button" class="card-action-btn" data-select-offering="${escapeHtml(item.name)}" data-target-form="other-request">Book This Service</button>
            </div>
        </article>`;
        })
        .join("\n");

    const otcCardsHtml = otcItems
        .map((otc) => {
            const reqVal = `OTC Inquiry - ${otc.name}`;
            return `
        <article class="card">
            <img class="card-img" src="${escapeHtml(otc.image_path || "/public/images/otc-shelf.jpg")}" alt="${escapeHtml(otc.name)}" loading="lazy" />
            <div class="card-body">
                <h3>${escapeHtml(otc.name)}</h3>
                <p class="muted">${escapeHtml(otc.summary)}</p>
                <p class="meta">${escapeHtml(otc.note)}</p>
                <button type="button" class="card-action-btn" data-select-offering="${escapeHtml(reqVal)}" data-target-form="other-request">Ask About This OTC</button>
            </div>
        </article>`;
        })
        .join("\n");

    const blogCardsHtml = blogPosts
        .map(
            (post, idx) => `
        <article class="card">
            <img class="card-img" src="${escapeHtml(post.image_path || "/public/images/diagnostics-care.jpg")}" alt="${escapeHtml(post.title)}" loading="lazy" />
            <div class="card-body">
                <span class="mini-tag">${escapeHtml(post.tag)}</span>
                <h3>${escapeHtml(post.title)}</h3>
                <p class="muted">${escapeHtml(post.excerpt)}</p>
                <div class="article-full" id="post-${idx}-body" hidden>
                    <p class="article-text">${escapeHtml(post.body)}</p>
                </div>
                <button type="button" class="outline-btn toggle-article-btn" data-target="post-${idx}-body">Read Article</button>
            </div>
        </article>`
        )
        .join("\n");

    const jobsHtml =
        jobs.length === 0
            ? `<p class="muted">No open positions listed right now. Submit a general inquiry below if you would like to join ${escapeHtml(tenant.displayName)}.</p>`
            : jobs
                  .map(
                      (j) => `
                <article class="card">
                    <div class="card-body">
                        <span class="mini-tag">${escapeHtml(j.department)} &middot; ${escapeHtml(j.location_type)}</span>
                        <h3>${escapeHtml(j.title)}</h3>
                        <p class="muted">${escapeHtml(j.summary)}</p>
                    </div>
                </article>`
                  )
                  .join("\n");

    const jobOptions = jobs
        .map((j) => `<option value="${j.id}" data-title="${escapeHtml(j.title)}">${escapeHtml(j.title)}</option>`)
        .join("\n");

    const selectOptions = [
        ...offerings.map((o) => o.name),
        ...otcItems.map((o) => `OTC Inquiry - ${o.name}`),
        "Other Service / Custom Request (Not Listed Above)",
    ]
        .map(
            (optName) =>
                `<option value="${escapeHtml(optName)}"${
                    optName === "Other Service / Custom Request (Not Listed Above)" ? " selected" : ""
                }>${escapeHtml(optName)}</option>`
        )
        .join("\n");

    const prefix = tenant.basePath;
    const homeHref = prefix || "/";

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(tenant.displayName)}</title>
    <style>
        :root {
            --bg: ${escapeHtml(customTheme.secondary_color || theme.bg)};
            --surface: ${theme.surface};
            --ink: ${theme.ink};
            --muted: ${theme.muted};
            --accent: ${escapeHtml(customTheme.primary_color || theme.accent)};
            --accent-hover: ${theme.accentHover};
            --accent-soft: ${theme.accentSoft};
            --action: ${escapeHtml(customTheme.action_color || theme.action)};
            --action-hover: ${theme.actionHover};
            --action-soft: ${theme.actionSoft};
            --border: ${theme.border};
            --border-strong: ${theme.borderStrong};
            --footer-bg: ${escapeHtml(customTheme.footer_color || "#090d16")};
        }
        * { box-sizing: border-box; }
        html { scroll-behavior: smooth; }
        body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); line-height: 1.55; }
        .topnav { background: var(--accent); color: #fff; padding: 13px 24px; position: sticky; top: 0; z-index: 30; }
        .topnav-inner { max-width: 1140px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
        .brand-mark { color: #fff; text-decoration: none; font-weight: 700; font-size: 1.02rem; }
        .nav-links { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; }
        .nav-link { color: #fff; font-size: 0.88rem; font-weight: 600; text-decoration: none; }
        .nav-link:hover { text-decoration: underline; }
        .nav-dd { position: relative; }
        .nav-dd-trigger { list-style: none; cursor: pointer; color: #fff; font-size: 0.88rem; font-weight: 600; padding: 4px 2px; }
        .nav-dd-trigger::-webkit-details-marker { display: none; }
        .nav-dd-trigger:hover { text-decoration: underline; }
        .nav-dd-menu { position: absolute; top: calc(100% + 8px); left: 0; min-width: 215px; background: #fff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 0; display: grid; z-index: 50; }
        .nav-dd-menu a { color: #0f172a; text-decoration: none; padding: 8px 14px; font-size: 0.86rem; font-weight: 600; }
        .nav-dd-menu a:hover { background: #f1f5f9; }
        .nav-cta { background: var(--action); color: #fff; padding: 6px 12px; border-radius: 5px; text-decoration: none; font-size: 0.84rem; font-weight: 700; }
        .nav-cta:hover { background: var(--action-hover); }
        .hero-screen { position: relative; min-height: calc(100vh - 52px); display: flex; align-items: center; overflow: hidden; background: #0f172a; }
        .hero-photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 22%; }
        .hero-scrim { position: relative; z-index: 1; width: 100%; min-height: calc(100vh - 52px); display: flex; align-items: center; background: linear-gradient(90deg, rgba(15,23,42,0.86) 0%, rgba(15,118,110,0.72) 56%, rgba(15,23,42,0.42) 100%); padding: 48px 24px; }
        .hero-inner { max-width: 1140px; width: 100%; margin: 0 auto; color: #fff; }
        .hero-copy { max-width: 640px; }
        .badge { display: inline-block; background: rgba(240,253,250,0.16); border: 1px solid rgba(153,246,228,0.55); color: #f0fdfa; font-size: 0.76rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 4px 11px; border-radius: 999px; }
        .hero-copy h1 { margin: 14px 0 12px; font-size: clamp(2rem, 4vw, 3.1rem); line-height: 1.12; color: #fff; }
        .hero-copy p { margin: 0; font-size: 1.04rem; color: #f1f5f9; }
        .hero-cta-row { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 22px; }
        .cta-primary { background: var(--action); color: #fff; text-decoration: none; font-weight: 700; font-size: 0.94rem; padding: 11px 18px; border-radius: 6px; }
        .cta-secondary { background: rgba(255,255,255,0.14); color: #fff; border: 1px solid rgba(255,255,255,0.45); text-decoration: none; font-weight: 700; font-size: 0.94rem; padding: 10px 16px; border-radius: 6px; }
        .hero-meta { margin-top: 24px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,0.25); font-size: 0.88rem; color: #e2e8f0; }
        .container { max-width: 1140px; margin: 0 auto; padding: 44px 20px 64px; display: grid; gap: 44px; }
        h2 { margin: 0; font-size: 1.36rem; color: var(--accent); }
        .section-sub { margin: 4px 0 16px; color: var(--muted); font-size: 0.92rem; }
        h3 { margin: 8px 0 6px; font-size: 1.06rem; }
        .muted { color: var(--muted); margin: 0 0 8px; font-size: 0.9rem; }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(255px, 1fr)); gap: 18px; }
        .card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; }
        .card-img { width: 100%; height: 168px; object-fit: cover; object-position: center 25%; display: block; border-bottom: 1px solid var(--border); }
        .card-body { padding: 16px 18px 18px; display: flex; flex-direction: column; flex: 1; }
        .card-body .muted { flex: 1; }
        .meta { font-size: 0.84rem; color: var(--accent); font-weight: 700; margin: 10px 0 12px; }
        .card-action-btn { background: var(--action); color: #fff; border: none; border-radius: 6px; padding: 9px 14px; font: inherit; font-size: 0.88rem; font-weight: 700; cursor: pointer; width: fit-content; }
        .outline-btn { background: var(--accent-soft); color: var(--accent); border: 1px solid #99f6e4; border-radius: 6px; padding: 8px 12px; font: inherit; font-size: 0.86rem; font-weight: 700; cursor: pointer; width: fit-content; margin-top: 10px; }
        .mini-tag { display: inline-block; background: var(--accent-soft); color: var(--accent); font-size: 0.74rem; font-weight: 700; text-transform: uppercase; padding: 2px 8px; border-radius: 999px; width: fit-content; }
        .article-full { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); }
        .article-text { margin: 0; font-size: 0.88rem; }
        .about-box { background: var(--surface); border: 1px solid var(--border); border-left: 4px solid var(--accent); border-radius: 8px; padding: 24px; display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 24px; align-items: center; }
        .about-photo { width: 100%; height: 240px; object-fit: cover; object-position: center 22%; border-radius: 8px; }
        form.request-card { background: var(--surface); border: 1px solid var(--border); border-top: 3px solid var(--accent); border-radius: 8px; padding: 24px; display: grid; gap: 16px; }
        label { display: grid; gap: 6px; font-size: 0.92rem; font-weight: 600; }
        input, select, textarea { width: 100%; padding: 10px 12px; border: 1px solid var(--border-strong); border-radius: 6px; background: var(--bg); color: var(--ink); font: inherit; }
        button[type="submit"] { background: var(--action); color: #fff; border: none; border-radius: 6px; padding: 12px 20px; font: inherit; font-weight: 700; cursor: pointer; width: fit-content; }
        .status-box { display: none; padding: 11px 14px; border-radius: 6px; font-size: 0.9rem; font-weight: 600; }
        .status-ok { display: block; background: var(--accent-soft); color: var(--accent-hover); border: 1px solid #99f6e4; }
        .status-err { display: block; background: var(--action-soft); color: #9a3412; border: 1px solid #fed7aa; }
        .site-footer { background: var(--footer-bg); border-top: 3px solid var(--accent); padding: 36px 24px 24px; color: #f8fafc; }
        .footer-inner { max-width: 1140px; margin: 0 auto; display: grid; gap: 24px; }
        .footer-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 24px; }
        .footer-cols h3 { font-size: 0.96rem; color: #5eead4; margin: 0 0 10px; }
        .footer-cols .muted { color: #cbd5e1; }
        .footer-links { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; font-size: 0.88rem; }
        .footer-links a { color: #e2e8f0; text-decoration: none; }
        .footer-links a:hover { color: var(--action); text-decoration: underline; }
        .footer-policies { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; padding-top: 18px; border-top: 1px solid #1e293b; font-size: 0.84rem; color: #cbd5e1; }
        .footer-policies strong { color: #fff; }
        .footer-bottom { padding-top: 16px; border-top: 1px solid #1e293b; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 0.82rem; color: #94a3b8; }
    </style>
</head>
<body id="top">
    <nav class="topnav" aria-label="Primary Navigation">
        <div class="topnav-inner">
            <a class="brand-mark" href="${escapeHtml(homeHref)}">${escapeHtml(tenant.displayName)}</a>
            <div class="nav-links">
                <details class="nav-dd">
                    <summary class="nav-dd-trigger">Catalog &amp; Care</summary>
                    <div class="nav-dd-menu">
                        <a href="#services">Services Offered</a>
                        <a href="#otc">OTC Medications</a>
                        <a href="#blog">Health &amp; Care Blog</a>
                    </div>
                </details>
                <details class="nav-dd">
                    <summary class="nav-dd-trigger">Organization</summary>
                    <div class="nav-dd-menu">
                        <a href="#about">About Us</a>
                        <a href="#careers">Careers &amp; Open Roles</a>
                        <a href="#terms-section">Terms &amp; Policies</a>
                    </div>
                </details>
                <details class="nav-dd">
                    <summary class="nav-dd-trigger">Portals &amp; Desk</summary>
                    <div class="nav-dd-menu">
                        <a href="${escapeHtml(prefix)}/portal">My Health &amp; Visit Portal</a>
                        <a href="${escapeHtml(prefix)}/staff">Staff Desk</a>
                        <a href="${escapeHtml(prefix)}/manage">Visual Studio &amp; RBAC</a>
                    </div>
                </details>
                <a class="nav-cta" href="#other-request">Other Services</a>
            </div>
        </div>
    </nav>
    <header class="hero-screen">
        <img class="hero-photo" src="${escapeHtml(customTheme.hero_image_url || "/public/images/hero-care.png")}" alt="Care team and patient consultation" />
        <div class="hero-scrim">
            <div class="hero-inner">
                <div class="hero-copy">
                    <span class="badge">${escapeHtml(badgeText)}</span>
                    <h1>${heroHeadline}</h1>
                    <p>${heroSubcopy}</p>
                    <div class="hero-cta-row">
                        <a class="cta-primary" href="#services">Book a Service</a>
                        <a class="cta-secondary" href="#otc">Browse OTC</a>
                        <a class="cta-secondary" href="${escapeHtml(prefix)}/portal">My Health &amp; Visit Portal</a>
                    </div>
                    <div class="hero-meta">
                        <div><strong>Address:</strong> ${escapeHtml(b.address)} &middot; <strong>Hours:</strong> ${escapeHtml(b.hours)}</div>
                        <div><strong>Phone:</strong> ${escapeHtml(b.phone)} &middot; <strong>WhatsApp:</strong> ${escapeHtml(b.whatsapp)} &middot; <strong>Email:</strong> ${escapeHtml(b.email)}</div>
                    </div>
                </div>
            </div>
        </div>
    </header>
    <div class="container">
        <section id="otc">
            <h2>Over-the-Counter (OTC) Medications &amp; Care</h2>
            <p class="section-sub">Common non-prescription items and counter support. Select an item to send an inquiry.</p>
            <div class="grid">${otcCardsHtml}</div>
        </section>
        <section id="services">
            <h2>Services Offered</h2>
            <p class="section-sub">Choose a specific service below to pre-fill your booking request.</p>
            <div class="grid">${offeringCardHtml}</div>
        </section>
        <section id="blog">
            <h2>Health &amp; Care Blog</h2>
            <p class="section-sub">Practical notes on safe medication use, visit preparation, and routine care.</p>
            <div class="grid">${blogCardsHtml}</div>
        </section>
        <section id="about">
            <h2>About Us</h2>
            <p class="section-sub">Clear records, accessible support, and attentive counter and clinical care.</p>
            <div class="about-box">
                <div>
                    <h3>${escapeHtml(tenant.displayName)}</h3>
                    <p class="muted">Organized visit tracking, clear communication, and reliable care coordination.</p>
                    <ul style="margin:12px 0 0;padding-left:18px;font-size:0.9rem;">
                        <li><strong>Location:</strong> ${escapeHtml(b.address)}</li>
                        <li><strong>Operating Hours:</strong> ${escapeHtml(b.hours)}</li>
                        <li><strong>Direct Contact:</strong> ${escapeHtml(b.phone)} &middot; ${escapeHtml(b.email)}</li>
                    </ul>
                </div>
                <img class="about-photo" src="/public/images/clinic-consult.jpg" alt="Care provider and patient" loading="lazy" />
            </div>
        </section>
        <section id="careers">
            <h2>Careers &amp; Open Roles</h2>
            <p class="section-sub">Current opportunities and inquiries with ${escapeHtml(tenant.displayName)}.</p>
            <div class="grid">${jobsHtml}</div>
            <form id="career-apply-form" class="request-card" style="margin-top:18px;">
                <label>Role of Interest
                    <select id="career-job-select" name="job_select">
                        <option value="" data-title="General Application">General Application</option>
                        ${jobOptions}
                    </select>
                </label>
                <label>Full Name
                    <input type="text" name="applicant_name" required minlength="2" placeholder="Your full name" />
                </label>
                <label>Phone Number
                    <input type="tel" name="applicant_phone" required minlength="7" placeholder="+254712345678" />
                </label>
                <label>Email (Optional)
                    <input type="email" name="applicant_email" placeholder="you@example.com" />
                </label>
                <label>Short Note / Experience
                    <textarea name="cover_note" rows="2" placeholder="Briefly share your background and availability..."></textarea>
                </label>
                <button id="career-apply-btn" type="submit">Submit Career Inquiry</button>
                <div id="career-apply-status" class="status-box" role="status" aria-live="polite"></div>
            </form>
        </section>
        <section id="other-request">
            <h2>Other Services Not Listed Above</h2>
            <p class="section-sub">Use this form to book a selected service or submit a request for services not listed above.</p>
            <form id="request-form" class="request-card">
                <input type="hidden" name="follow_up_of_id" value="${followUpId ? escapeHtml(String(followUpId)) : ""}" />
                <label>Full Name
                    <input type="text" name="customer_name" required minlength="2" placeholder="Francis Mburu" />
                </label>
                <label>Phone Number
                    <input type="tel" name="customer_phone" required minlength="7" placeholder="+254712345678" />
                </label>
                <label>${escapeHtml(b.request_label)} / Service or Inquiry Type
                    <select id="offering-select" name="offering_name" required>${selectOptions}</select>
                </label>
                <label>Preferred Date
                    <input type="date" name="preferred_date" required />
                </label>
                <label>Details / Notes
                    <textarea id="notes-input" name="notes" rows="3" placeholder="Describe the service not listed above, medicine item, or preferred visit time"></textarea>
                </label>
                <button id="request-submit-btn" type="submit" ${tenant.canWriteNewRecords ? "" : "disabled"}>
                    ${tenant.canWriteNewRecords ? "Submit Request" : "Intake Paused (Subscription Inactive)"}
                </button>
                <div id="status-msg" class="status-box ${tenant.canWriteNewRecords ? "" : "status-err"}" role="status" aria-live="polite">
                    ${tenant.canWriteNewRecords ? "" : "New intake requests are currently paused because this workspace's subscription has expired or reached its monthly limit."}
                </div>
            </form>
        </section>
    </div>
    <footer id="footer" class="site-footer">
        <div class="footer-inner">
            <div class="footer-cols">
                <div>
                    <h3>${escapeHtml(tenant.displayName)}</h3>
                    <p class="muted">${escapeHtml(b.address)}</p>
                    <p class="muted">${escapeHtml(b.hours)}</p>
                    <p class="muted">${escapeHtml(b.phone)} &middot; ${escapeHtml(b.email)}</p>
                </div>
                <div>
                    <h3>Navigation</h3>
                    <ul class="footer-links">
                        <li><a href="${escapeHtml(homeHref)}">Top / Home</a></li>
                        <li><a href="#otc">OTC Medications</a></li>
                        <li><a href="#services">Services Offered</a></li>
                        <li><a href="#blog">Health Blog</a></li>
                        <li><a href="#about">About Us</a></li>
                        <li><a href="#careers">Careers</a></li>
                        <li><a href="${escapeHtml(prefix)}/manage">Visual Studio &amp; RBAC</a></li>
                        <li><a href="${escapeHtml(prefix)}/portal">My Health &amp; Visit Portal</a></li>
                        <li><a href="${escapeHtml(prefix)}/staff">Staff Desk</a></li>
                    </ul>
                </div>
                <div>
                    <h3>Policies &amp; Care Standards</h3>
                    <ul class="footer-links">
                        <li><a href="#terms-section">Terms &amp; Conditions</a></li>
                        <li><a href="#privacy-section">Privacy Policy</a></li>
                        <li><a href="#dispensing-section">OTC &amp; Dispensing Policy</a></li>
                    </ul>
                </div>
            </div>
            <div class="footer-policies">
                <div id="terms-section"><strong>Terms &amp; Conditions:</strong> Submitting an inquiry or booking request online registers your request with the desk and does not guarantee an immediate slot or emergency care.</div>
                <div id="privacy-section"><strong>Privacy Policy:</strong> Your name, phone number, visit requests, and care notes are kept for service coordination and portal access.</div>
                <div id="dispensing-section"><strong>OTC &amp; Care Notice:</strong> General information does not replace an in-person clinical or pharmacist consultation.</div>
            </div>
            <div class="footer-bottom">
                <span>&copy; 2026 ${escapeHtml(tenant.displayName)}. All rights reserved.</span>
                <span>Powered by CareDesk Core</span>
            </div>
        </div>
    </footer>
    <script>
        const form = document.getElementById("request-form");
        const submitBtn = document.getElementById("request-submit-btn");
        const statusMsg = document.getElementById("status-msg");
        const offeringSelect = document.getElementById("offering-select");
        const notesInput = document.getElementById("notes-input");
        const apiPrefix = ${JSON.stringify(prefix).replaceAll("<", "\\u003c")};
        function showStatus(kind, text) {
            statusMsg.className = "status-box " + (kind === "ok" ? "status-ok" : "status-err");
            statusMsg.textContent = text;
        }
        document.querySelectorAll("[data-select-offering]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const value = btn.getAttribute("data-select-offering") || "";
                const targetId = btn.getAttribute("data-target-form") || "other-request";
                if (value && offeringSelect) {
                    const exists = Array.from(offeringSelect.options).some((o) => o.value === value);
                    if (exists) {
                        offeringSelect.value = value;
                    } else if (notesInput) {
                        notesInput.value = notesInput.value ? notesInput.value + "\\nSelected: " + value : "Selected: " + value;
                    }
                }
                const targetEl = document.getElementById(targetId);
                if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
            });
        });
        document.querySelectorAll(".toggle-article-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                const targetId = btn.getAttribute("data-target");
                if (!targetId) return;
                const panel = document.getElementById(targetId);
                if (!panel) return;
                const willOpen = panel.hasAttribute("hidden");
                if (willOpen) {
                    panel.removeAttribute("hidden");
                    btn.textContent = "Hide Article";
                } else {
                    panel.setAttribute("hidden", "");
                    btn.textContent = "Read Article";
                }
            });
        });
        const careerForm = document.getElementById("career-apply-form");
        const careerBtn = document.getElementById("career-apply-btn");
        const careerStatus = document.getElementById("career-apply-status");
        const careerSelect = document.getElementById("career-job-select");
        if (careerForm && careerBtn && careerStatus) {
            careerForm.addEventListener("submit", async (event) => {
                event.preventDefault();
                careerBtn.disabled = true;
                careerStatus.className = "status-box status-ok";
                careerStatus.textContent = "Submitting your application...";
                const fd = new FormData(careerForm);
                const selectedOpt = careerSelect && careerSelect.options[careerSelect.selectedIndex];
                const jobTitle = selectedOpt ? (selectedOpt.getAttribute("data-title") || "General Application") : "General Application";
                const rawJobId = String(fd.get("job_select") || "");
                const payload = {
                    job_id: rawJobId ? Number(rawJobId) : null,
                    job_title: jobTitle,
                    applicant_name: String(fd.get("applicant_name") || ""),
                    applicant_phone: String(fd.get("applicant_phone") || ""),
                    applicant_email: String(fd.get("applicant_email") || ""),
                    cover_note: String(fd.get("cover_note") || ""),
                };
                try {
                    const res = await fetch(apiPrefix + "/careers/apply", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                        careerStatus.className = "status-box status-err";
                        careerStatus.textContent = data.error || "Could not submit application.";
                        careerBtn.disabled = false;
                        return;
                    }
                    careerForm.reset();
                    careerStatus.className = "status-box status-ok";
                    careerStatus.textContent = "Submitted! Reference #" + data.applicationId + " is now visible in Workspace Manager.";
                    careerBtn.disabled = false;
                } catch {
                    careerStatus.className = "status-box status-err";
                    careerStatus.textContent = "Network error while submitting application.";
                    careerBtn.disabled = false;
                }
            });
        }
        if (form && submitBtn && !submitBtn.disabled) {
            form.addEventListener("submit", async (event) => {
                event.preventDefault();
                submitBtn.disabled = true;
                showStatus("ok", "Sending your request to the desk...");
                const formData = new FormData(form);
                const rawFollowUp = String(formData.get("follow_up_of_id") || "").trim();
                const followUpNum = rawFollowUp ? Number(rawFollowUp) : null;
                const payload = {
                    customer_name: String(formData.get("customer_name") || ""),
                    customer_phone: String(formData.get("customer_phone") || ""),
                    offering_name: String(formData.get("offering_name") || ""),
                    preferred_date: String(formData.get("preferred_date") || ""),
                    notes: String(formData.get("notes") || "") || null,
                    follow_up_of_id: followUpNum && Number.isInteger(followUpNum) && followUpNum > 0 ? followUpNum : null,
                };
                try {
                    const res = await fetch(apiPrefix + "/api/requests", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                        showStatus("err", (data.error || "Could not submit request.") + " Next step: check your details and try again.");
                        submitBtn.disabled = false;
                        return;
                    }
                    showStatus("ok", "Received! Reference #" + data.request.id + " is now at the desk. Next step: open My Health & Visit Portal to link your phone with a PIN.");
                    form.reset();
                    submitBtn.disabled = false;
                } catch {
                    showStatus("err", "Network error while submitting request. Next step: check your connection and try again.");
                    submitBtn.disabled = false;
                }
            });
        }
    </script>
</body>
</html>`;
}

app.get("/health", (_req: Request, res: Response) => {
    const all = requestService.listRequests(defaultBusiness.id);
    const pendingCount = all.filter((item) => item.status === "pending").length;
    res.status(200).json({
        status: "ok",
        tenants: tenantService.listAllBusinesses().length,
        counts: { totalRequests: all.length, pendingRequests: pendingCount },
    });
});

app.get("/register-clinic", (_req: Request, res: Response) => {
    res.status(200).type("html").send(renderRegisterClinicPage());
});

app.post("/register-clinic", (req: Request, res: Response) => {
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const name = String(body.name ?? "").trim();
    const slug = String(body.slug ?? "").trim();
    const businessType = normalizeBusinessType(body.business_type);
    const tier = normalizeSubscriptionTier(body.tier);
    const plan = normalizeSubscriptionPlan(body.plan);
    const phone = String(body.phone ?? "").trim();
    const address = String(body.address ?? "").trim();
    const adminName = String(body.admin_name ?? "").trim();
    const adminPin = String(body.admin_pin ?? "").trim();

    if (adminName.length < 2 || !/^[0-9]{6,8}$/.test(adminPin)) {
        res.status(400)
            .type("html")
            .send(renderRegisterClinicPage("Enter an initial admin name (min 2 chars) and a 6 to 8 digit PIN."));
        return;
    }

    try {
        const created = tenantService.createTenant({
            name,
            slug,
            businessType,
            tier,
            plan,
            phone,
            address,
        });
        contentService.ensureSeededForBusiness(created.business.id, created.business.business_type);
        rbacService.ensureTenantDefaults(created.business.id, created.business.business_type);
        const pinHash = staffAuthService.hashPin(adminPin);
        db.prepare(
            "INSERT INTO staff_users (business_id, name, role, pin_hash, is_active) VALUES (?, ?, 'admin', ?, 1)"
        ).run(created.business.id, adminName, pinHash);
        rememberActiveSlug(req, res, created.business.slug);
        res.redirect(`/c/${created.business.slug}`);
    } catch (error) {
        const msg = error instanceof Error ? error.message : "Could not create workspace.";
        res.status(400).type("html").send(renderRegisterClinicPage(msg));
    }
});

app.get("/superadmin", (req: Request, res: Response) => {
    if (!requireSuperAdminOrUnlock(req, res)) return;
    res.status(200).type("html").send(renderSuperAdminPage());
});

app.post("/superadmin/unlock", (req: Request, res: Response) => {
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const submitted = String(body.passkey ?? "").trim();
    if (!adminPasskey || submitted !== adminPasskey) {
        requireSuperAdminOrUnlock(req, res, "Incorrect super-admin passkey.");
        return;
    }
    const token = staffAuthService.signSession({
        businessId: 0,
        staffId: -1,
        name: "SuperAdmin",
        role: "admin",
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12,
    });
    res.cookie("caredesk_super_auth", token, cookieOptions(req));
    res.redirect("/superadmin");
});

app.post("/superadmin/businesses/:id/renew", (req: Request, res: Response) => {
    if (!isSuperAdminAuthenticated(req)) {
        res.status(401).redirect("/superadmin");
        return;
    }
    const id = Number(req.params.id);
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const tier = normalizeSubscriptionTier(body.tier);
    const plan = normalizeSubscriptionPlan(body.plan);
    if (Number.isInteger(id) && id > 0 && tenantService.getBusinessById(id)) {
        tenantService.renewOrChangePlan(id, tier, plan);
        pendingSuperNotice = `Updated business #${id} to ${tier.toUpperCase()} (${plan}) — active and white-label branding restored.`;
    }
    res.redirect("/superadmin");
});

app.post("/superadmin/businesses/:id/expire", (req: Request, res: Response) => {
    if (!isSuperAdminAuthenticated(req)) {
        res.status(401).redirect("/superadmin");
        return;
    }
    const id = Number(req.params.id);
    if (Number.isInteger(id) && id > 0 && tenantService.getBusinessById(id)) {
        tenantService.forceExpireSubscription(id);
        pendingSuperNotice = `Expired subscription for business #${id} — white-label branding reset and new intake writes locked.`;
    }
    res.redirect("/superadmin");
});

function registerTenantRoutes(
    prefix: string,
    slugParam?: string,
    options: { fallbackToCookieOrDefault?: boolean } = {}
): void {
    const getTenant = (req: Request, res: Response, slugOverride?: string): ResolvedTenant | null => {
        const resolvedSlug =
            slugOverride ?? (slugParam ? String(req.params[slugParam] || "") : undefined);
        const tenant = resolveRequestTenant(req, resolvedSlug, prefix, options);
        if (!tenant) {
            const demoSlug = pickFallbackSlug(req);
            res.status(404)
                .type("html")
                .send(
                    `<h1>Workspace not found</h1><p>Open a valid workspace link such as <a href="/c/${escapeHtml(demoSlug)}">/c/${escapeHtml(demoSlug)}</a> or visit <a href="/">CareDesk Core</a>.</p>`
                );
            return null;
        }
        rememberActiveSlug(req, res, tenant.business.slug);
        return tenant;
    };

    registerManageAndCareersRoutes({
        app,
        prefix,
        getTenant: (req, res) => {
            const t = getTenant(req, res);
            if (!t) return null;
            return {
                business: { id: t.business.id, business_type: t.business.business_type },
                displayName: t.displayName,
                basePath: t.basePath,
                isWhiteLabelActive: t.isWhiteLabelActive,
            };
        },
        getAuthenticatedStaff,
        renderStaffLock: (basePath, businessType, businessName) =>
            renderStaffLockPage({ basePath, businessType, businessName }),
        rbacService,
        contentService,
    });

    app.get(`${prefix}/api/business`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        res.status(200).json({
            ...businessConfig,
            businessName: tenant.displayName,
            businessType: tenant.business.business_type,
            tier: tenant.business.tier,
            subscriptionStatus: tenant.effectiveStatus,
            canWriteNewRecords: tenant.canWriteNewRecords,
        });
    });

    app.get(`${prefix}/api/requests`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const rawStatus = typeof req.query.status === "string" ? req.query.status.trim() : "";
        if (rawStatus) {
            if (!VALID_REQUEST_STATUSES.has(rawStatus as RequestStatus)) {
                res.status(400).json({ error: "Invalid status filter." });
                return;
            }
            res.status(200).json({
                requests: requestService.listRequests(tenant.business.id, rawStatus as RequestStatus),
            });
            return;
        }
        res.status(200).json({ requests: requestService.listRequests(tenant.business.id) });
    });

    app.post(`${prefix}/api/requests`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!tenant.canWriteNewRecords) {
            res.status(402).json({
                error: "New intake requests are paused because this workspace's subscription is inactive or at monthly quota.",
            });
            return;
        }
        const validation = validateCreateRequest(req.body);
        if (!validation.ok) {
            res.status(400).json({ error: validation.error });
            return;
        }
        try {
            const created = requestService.createRequest(tenant.business.id, validation.data);
            res.status(201).json({ request: created });
        } catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : "Could not create request." });
        }
    });

    app.post(`${prefix}/api/requests/:id/notes`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff) {
            res.status(401).json({ error: "Staff PIN required." });
            return;
        }
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            res.status(400).json({ error: "Request ID must be a positive integer" });
            return;
        }
        const rawNote =
            req.body && typeof req.body === "object" && typeof (req.body as Record<string, unknown>).note === "string"
                ? ((req.body as Record<string, unknown>).note as string).trim()
                : "";
        if (!rawNote || rawNote.length > 500) {
            res.status(400).json({ error: "Note must be between 1 and 500 characters." });
            return;
        }
        const result = requestService.appendStaffNote(tenant.business.id, id, rawNote, staff.name);
        if (!result.ok) {
            if (result.reason === "not_found") {
                res.status(404).json({ error: "Request not found" });
                return;
            }
            if (result.reason === "locked") {
                res.status(409).json({ error: "This record is finalized and locked." });
                return;
            }
            res.status(400).json({ error: "Note cannot be empty." });
            return;
        }
        res.status(200).json({ request: result.record });
    });

    app.patch(`${prefix}/api/requests/:id/status`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff) {
            res.status(401).json({ error: "Staff PIN required." });
            return;
        }
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            res.status(400).json({ error: "Request ID must be a positive integer" });
            return;
        }
        const nextStatus =
            req.body && typeof req.body === "object" && typeof (req.body as Record<string, unknown>).status === "string"
                ? ((req.body as Record<string, unknown>).status as string).trim()
                : "";
        if (!VALID_REQUEST_STATUSES.has(nextStatus as RequestStatus)) {
            res.status(400).json({ error: "Invalid status." });
            return;
        }
        const updated = requestService.updateStatus(tenant.business.id, id, nextStatus as RequestStatus, staff.name);
        if (!updated.ok) {
            if (updated.reason === "not_found") {
                res.status(404).json({ error: "Request not found" });
                return;
            }
            res.status(409).json({ error: "This record is already finalized and cannot be altered." });
            return;
        }
        res.status(200).json({ request: updated.record });
    });

    app.get(`${prefix}/staff/receipt/:id`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff) {
            res.status(200)
                .type("html")
                .send(
                    renderStaffLockPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                    })
                );
            return;
        }
        const id = Number(req.params.id);
        const record = Number.isInteger(id) && id > 0 ? requestService.getById(tenant.business.id, id) : null;
        if (!record) {
            res.status(404).send("Record not found");
            return;
        }
        const recordThreadCode = requestService.getThreadCode(tenant.business.id, id);
        const threadEntries: ReceiptThreadEntry[] = requestService
            .getChronologicalThread(tenant.business.id, id)
            .map((item) => ({
                record: item,
                threadCode: requestService.getThreadCode(tenant.business.id, item.id),
            }));
        res.status(200)
            .type("html")
            .send(
                renderCounterReceiptPage({
                    basePath: tenant.basePath,
                    businessType: tenant.business.business_type,
                    businessName: tenant.displayName,
                    businessPhone: tenant.business.phone,
                    businessAddress: tenant.business.address,
                    businessHours: tenant.business.hours,
                    issuedByStaff: staff.name,
                    record,
                    recordThreadCode,
                    threadEntries,
                })
            );
    });

    app.get(`${prefix}/portal`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const patient = getAuthenticatedPatient(req, tenant.business.id);
        const records = patient
            ? requestService.listRequestsForPatient(tenant.business.id, patient.patientId, patient.phoneE164)
            : [];
        let sheet: IssuedAccessSheet | null = null;
        if (pendingAccessSheet && pendingAccessSheet.businessId === tenant.business.id) {
            sheet = pendingAccessSheet.sheet;
            pendingAccessSheet = null;
        }
        res.status(200)
            .type("html")
            .send(
                renderPatientPortalPage({
                    basePath: tenant.basePath,
                    businessType: tenant.business.business_type,
                    businessName: tenant.displayName,
                    businessPhone: tenant.business.phone,
                    businessAddress: tenant.business.address,
                    patient,
                    records,
                    issuedSheet: sheet,
                })
            );
    });

    app.get(`${prefix}/portal/reset-pin`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        res.redirect(`${tenant.basePath}/portal#reset-pin`);
    });

    app.post(`${prefix}/portal/register`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
        const result = patientService.registerPatient(tenant.business.id, {
            fullName: String(body.full_name ?? "").trim(),
            rawPhone: String(body.phone ?? "").trim(),
        });
        if (!result.ok) {
            res.status(400)
                .type("html")
                .send(
                    renderPatientPortalPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                        businessPhone: tenant.business.phone,
                        businessAddress: tenant.business.address,
                        patient: null,
                        records: [],
                        registerError: `${result.error} Next step: check your details or use Reset PIN.`,
                    })
                );
            return;
        }
        const session: PatientSession = {
            businessId: tenant.business.id,
            patientId: result.patient.id,
            phoneE164: result.patient.phone_e164,
            fullName: result.patient.full_name,
            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
        };
        pendingAccessSheet = {
            businessId: tenant.business.id,
            sheet: {
                pin: result.generatedPin,
                fullName: result.patient.full_name,
                phoneE164: result.patient.phone_e164,
                mode: "created",
                claimedCount: result.claimedCount,
            },
        };
        res.cookie("caredesk_patient_auth", patientService.signSession(session), cookieOptions(req));
        res.redirect(`${tenant.basePath}/portal#access-sheet`);
    });

    app.post(`${prefix}/portal/login`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
        const rawPhone = String(body.phone ?? "").trim();
        const pin = String(body.pin ?? "").trim();
        const ip = getClientIp(req);
        const normPhone = normalizePhoneToE164(rawPhone) || rawPhone;
        const guard = loginGuard.check("patient", ip, normPhone);
        if (!guard.allowed) {
            res.status(429)
                .set("Retry-After", String(guard.retryAfterSeconds))
                .type("html")
                .send(
                    renderPatientPortalPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                        businessPhone: tenant.business.phone,
                        businessAddress: tenant.business.address,
                        patient: null,
                        records: [],
                        loginError: `Too many failed PIN attempts. Next step: wait ${guard.retryAfterSeconds}s or reset your PIN.`,
                    })
                );
            return;
        }
        const auth = patientService.authenticatePatient(tenant.business.id, rawPhone, pin);
        if (!auth.ok) {
            const afterFail = loginGuard.recordFailure("patient", ip, normPhone);
            res.status(afterFail.allowed ? 401 : 429)
                .type("html")
                .send(
                    renderPatientPortalPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                        businessPhone: tenant.business.phone,
                        businessAddress: tenant.business.address,
                        patient: null,
                        records: [],
                        loginError: auth.error,
                    })
                );
            return;
        }
        loginGuard.recordSuccess("patient", ip, auth.session.phoneE164);
        res.cookie("caredesk_patient_auth", patientService.signSession(auth.session), cookieOptions(req));
        res.redirect(`${tenant.basePath}/portal`);
    });

    app.post(`${prefix}/portal/set-pin`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const patient = getAuthenticatedPatient(req, tenant.business.id);
        if (!patient) {
            res.redirect(`${tenant.basePath}/portal`);
            return;
        }
        const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
        const currentPin = String(body.current_pin ?? "").trim();
        const newPin = String(body.new_pin ?? "").trim();
        const result = patientService.setCustomPin(tenant.business.id, patient.patientId, {
            currentPin,
            newPin,
        });
        if (!result.ok) {
            const records = requestService.listRequestsForPatient(
                tenant.business.id,
                patient.patientId,
                patient.phoneE164
            );
            res.status(400)
                .type("html")
                .send(
                    renderPatientPortalPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                        businessPhone: tenant.business.phone,
                        businessAddress: tenant.business.address,
                        patient,
                        records,
                        customPinError: result.error,
                    })
                );
            return;
        }
        pendingAccessSheet = {
            businessId: tenant.business.id,
            sheet: {
                pin: result.pin,
                fullName: result.fullName,
                phoneE164: result.phoneE164,
                mode: "custom",
                claimedCount: result.claimedCount,
            },
        };
        res.redirect(`${tenant.basePath}/portal#access-sheet`);
    });

    app.post(`${prefix}/portal/reset-pin`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
        const reset = patientService.resetPatientPinWithGeneratedCode(tenant.business.id, {
            fullName: String(body.full_name ?? "").trim(),
            rawPhone: String(body.phone ?? "").trim(),
        });
        if (!reset.ok) {
            res.status(400)
                .type("html")
                .send(
                    renderPatientPortalPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                        businessPhone: tenant.business.phone,
                        businessAddress: tenant.business.address,
                        patient: null,
                        records: [],
                        resetError: reset.error,
                    })
                );
            return;
        }
        pendingAccessSheet = {
            businessId: tenant.business.id,
            sheet: {
                pin: reset.generatedPin,
                fullName: reset.session.fullName,
                phoneE164: reset.session.phoneE164,
                mode: "reset",
                claimedCount: reset.claimedCount,
            },
        };
        res.cookie("caredesk_patient_auth", patientService.signSession(reset.session), cookieOptions(req));
        res.redirect(`${tenant.basePath}/portal#access-sheet`);
    });

    app.post(`${prefix}/portal/logout`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        res.clearCookie("caredesk_patient_auth", { path: "/" });
        res.redirect(`${tenant.basePath}/portal`);
    });

    app.get(`${prefix}/staff/unlock`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (staff) {
            res.redirect(resolvePostLoginRedirect(tenant.basePath, staff.role));
            return;
        }
        res.status(200)
            .type("html")
            .send(
                renderStaffLockPage({
                    basePath: tenant.basePath,
                    businessType: tenant.business.business_type,
                    businessName: tenant.displayName,
                })
            );
    });

    app.post(`${prefix}/staff/unlock`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const submitted =
            req.body && typeof req.body === "object"
                ? String((req.body as Record<string, unknown>).passkey ?? "").trim()
                : "";
        const ip = getClientIp(req);
        const guard = loginGuard.check("staff", ip);
        if (!guard.allowed) {
            res.status(429)
                .type("html")
                .send(
                    renderStaffLockPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                        errorMessage: `Too many failed PIN attempts. Next step: wait ${guard.retryAfterSeconds}s.`,
                    })
                );
            return;
        }
        const auth = staffAuthService.authenticateByPin(tenant.business.id, submitted, adminPasskey);
        if (!auth.ok) {
            loginGuard.recordFailure("staff", ip);
            res.status(401)
                .type("html")
                .send(
                    renderStaffLockPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                        errorMessage: "Incorrect PIN. Next step: re-enter your staff PIN.",
                    })
                );
            return;
        }
        loginGuard.recordSuccess("staff", ip);
        res.cookie("caredesk_staff_auth", staffAuthService.signSession(auth.session), cookieOptions(req));
        res.redirect(resolvePostLoginRedirect(tenant.basePath, auth.session.role));
    });

    app.post(`${prefix}/staff/lock`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        res.clearCookie("caredesk_staff_auth", { path: "/" });
        res.redirect(`${tenant.basePath}/staff`);
    });

    app.post(`${prefix}/staff/walk-in`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff) {
            res.status(401).redirect(`${tenant.basePath}/staff`);
            return;
        }
        if (!tenant.canWriteNewRecords) {
            pendingWalkInNotice = {
                businessId: tenant.business.id,
                message: "Cannot log new walk-in: subscription is expired or monthly quota is reached.",
            };
            res.redirect(`${tenant.basePath}/staff`);
            return;
        }
        const validation = validateCreateRequest(req.body, { allowWalkInNoPhone: true });
        if (!validation.ok) {
            pendingWalkInNotice = {
                businessId: tenant.business.id,
                message: `${validation.error} Next step: verify name, date, and phone.`,
            };
            res.redirect(`${tenant.basePath}/staff`);
            return;
        }
        const created = requestService.createRequest(tenant.business.id, validation.data, staff.name);
        pendingWalkInNotice = {
            businessId: tenant.business.id,
            message: `Saved visit for ${created.customer_name} (${created.preferred_date}).`,
        };
        res.redirect(`${tenant.basePath}/staff`);
    });

    app.post(`${prefix}/staff/patient-reset`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff) {
            res.status(401).redirect(`${tenant.basePath}/staff`);
            return;
        }
        const rawPhone =
            req.body && typeof req.body === "object"
                ? String((req.body as Record<string, unknown>).phone ?? "").trim()
                : "";
        const flagged = patientService.flagPatientPinResetByStaff(tenant.business.id, rawPhone);
        pendingWalkInNotice = {
            businessId: tenant.business.id,
            message: flagged.ok
                ? `PIN reset approved for ${flagged.fullName} (${flagged.phoneE164}).`
                : flagged.error,
        };
        res.redirect(`${tenant.basePath}/staff`);
    });

    app.post(`${prefix}/staff/users`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff || String(staff.role).trim().toLowerCase() !== "admin") {
            res.status(403).redirect(`${tenant.basePath}/staff`);
            return;
        }
        const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
        const name = String(body.name ?? "").trim();
        const requestedRole = String(body.role ?? "").trim().toLowerCase();
        const tenantRoles = rbacService.listRoles(tenant.business.id);
        const allowedKeys = new Set(tenantRoles.map((r) => String(r.role_key).trim().toLowerCase()));
        if (!requestedRole || !allowedKeys.has(requestedRole)) {
            pendingWalkInNotice = {
                businessId: tenant.business.id,
                message: `Invalid role "${requestedRole}". Select a valid role from RBAC.`,
            };
            res.redirect(`${tenant.basePath}/staff`);
            return;
        }
        const role: StaffRole = requestedRole;
        try {
            const created = staffAuthService.createStaffMember(
                tenant.business.id,
                name,
                role,
                tenant.subscription.staff_limit
            );
            pendingPinNotice = {
                businessId: tenant.business.id,
                staffName: created.staff.name,
                pin: created.plainPin,
                action: "created",
            };
        } catch (error) {
            pendingWalkInNotice = {
                businessId: tenant.business.id,
                message: error instanceof Error ? error.message : "Could not add staff user.",
            };
        }
        res.redirect(`${tenant.basePath}/staff`);
    });

    app.post(`${prefix}/staff/users/:id/reset-pin`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff || String(staff.role).trim().toLowerCase() !== "admin") {
            res.status(403).redirect(`${tenant.basePath}/staff`);
            return;
        }
        const id = Number(req.params.id);
        if (Number.isInteger(id) && id > 0) {
            const reset = staffAuthService.resetStaffPin(tenant.business.id, id);
            if (reset) {
                pendingPinNotice = {
                    businessId: tenant.business.id,
                    staffName: reset.staff.name,
                    pin: reset.plainPin,
                    action: "reset",
                };
            }
        }
        res.redirect(`${tenant.basePath}/staff`);
    });

    app.post(`${prefix}/staff/users/:id/toggle`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff || String(staff.role).trim().toLowerCase() !== "admin") {
            res.status(403).redirect(`${tenant.basePath}/staff`);
            return;
        }
        const id = Number(req.params.id);
        const nextActive =
            req.body && typeof req.body === "object"
                ? String((req.body as Record<string, unknown>).active ?? "1") === "1"
                : true;
        if (Number.isInteger(id) && id > 0) {
            staffAuthService.setStaffActive(tenant.business.id, id, nextActive);
        }
        res.redirect(`${tenant.basePath}/staff`);
    });

    app.get(`${prefix}/staff`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff) {
            res.status(200)
                .type("html")
                .send(
                    renderStaffLockPage({
                        basePath: tenant.basePath,
                        businessType: tenant.business.business_type,
                        businessName: tenant.displayName,
                    })
                );
            return;
        }
        const normalizedRole = String(staff.role).trim().toLowerCase();
        const isAdminView = normalizedRole === "admin";
        const rawStatus =
            typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "all";
        const activeFilter =
            rawStatus !== "all" && VALID_REQUEST_STATUSES.has(rawStatus as RequestStatus)
                ? rawStatus
                : "all";
        const requests = requestService.listRequests(tenant.business.id);
        const staffMembers = isAdminView ? staffAuthService.listStaffMembers(tenant.business.id) : [];
        const availableRoles = rbacService.listRoles(tenant.business.id).map((r) => ({
            key: String(r.role_key),
            label: String(r.label),
        }));

        let pinNotice: { staffName: string; pin: string; action: "created" | "reset" } | null = null;
        if (isAdminView && pendingPinNotice && pendingPinNotice.businessId === tenant.business.id) {
            pinNotice = {
                staffName: pendingPinNotice.staffName,
                pin: pendingPinNotice.pin,
                action: pendingPinNotice.action,
            };
            pendingPinNotice = null;
        }

        let walkInMsg: string | null = null;
        if (pendingWalkInNotice && pendingWalkInNotice.businessId === tenant.business.id) {
            walkInMsg = pendingWalkInNotice.message;
            pendingWalkInNotice = null;
        }
        if (!tenant.canWriteNewRecords) {
            walkInMsg = walkInMsg
                ? `${walkInMsg} (Subscription inactive or monthly quota reached.)`
                : "Subscription inactive or monthly quota reached — new intake entries are locked until renewed/upgraded.";
        } else if (tenant.isNearQuota) {
            walkInMsg = walkInMsg
                ? `${walkInMsg} (Usage: ${tenant.monthlyVisitsUsed}/${tenant.monthlyVisitLimit} visits this month.)`
                : `Usage warning: ${tenant.monthlyVisitsUsed}/${tenant.monthlyVisitLimit} monthly visits used on ${tenant.subscription.tier.toUpperCase()} tier.`;
        }

        const offerings = contentService.listOfferings(tenant.business.id).map((o) => ({
            id: String(o.id),
            name: o.name,
            description: o.description,
            turnaroundLabel: o.turnaround_label,
        }));

        res.status(200)
            .type("html")
            .send(
                renderStaffPage({
                    basePath: tenant.basePath,
                    businessType: tenant.business.business_type,
                    businessName: tenant.displayName,
                    offerings,
                    currentStaffName: staff.name,
                    currentStaffRole: isAdminView ? "admin" : "attendant",
                    requests,
                    staffMembers,
                    availableRoles,
                    activeFilter,
                    issuedPinNotice: pinNotice,
                    walkInNotice: walkInMsg,
                } as Parameters<typeof renderStaffPage>[0])
            );
    });

    app.get(`${prefix}/`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const rawFollowUp = typeof req.query.follow_up_of === "string" ? req.query.follow_up_of.trim() : "";
        const parsed = Number(rawFollowUp);
        const followUpId =
            Number.isInteger(parsed) && parsed > 0 && requestService.getById(tenant.business.id, parsed)
                ? parsed
                : null;
        res.status(200).type("html").send(renderTenantLandingPage(tenant, followUpId));
    });
}

registerTenantRoutes("/c/:slug", "slug", { fallbackToCookieOrDefault: false });

app.get("/", (req: Request, res: Response) => {
    const subTenant = resolveRequestTenant(req, undefined, "", { fallbackToCookieOrDefault: false });
    if (subTenant) {
        rememberActiveSlug(req, res, subTenant.business.slug);
        const rawFollowUp = typeof req.query.follow_up_of === "string" ? req.query.follow_up_of.trim() : "";
        const parsed = Number(rawFollowUp);
        const followUpId =
            Number.isInteger(parsed) && parsed > 0 && requestService.getById(subTenant.business.id, parsed)
                ? parsed
                : null;
        res.status(200).type("html").send(renderTenantLandingPage(subTenant, followUpId));
        return;
    }
    res.status(200).type("html").send(renderSaasLandingPage());
});

app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Route not found" });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error("Unhandled server error:", err);
    res.status(500).json({ error: "Internal server error" });
});

const server = app.listen(port);

function shutdown(signal: string): void {
    console.log(`[caredesk-core] Received ${signal}. Shutting down...`);
    server.close(() => {
        db.close();
        process.exit(0);
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));