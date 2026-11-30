import type { Request, Response } from "express";
import {
    RBAC_PERMISSIONS,
    RbacAndManageService,
    type RbacPermission,
} from "./services/rbacAndManageService.js";
import { renderTenantManagePage } from "./views/tenantManageView.js";

function getScopedPermissions(
    rbacService: RbacAndManageService,
    businessId: number,
    role: string
): RbacPermission[] {
    const cleanRole = String(role ?? "").trim().toLowerCase();
    const rawPerms = rbacService.getRolePermissions(businessId, cleanRole);

    if (cleanRole === "admin") {
        return rawPerms.filter((p) => p !== "manage_theme");
    }

    if (cleanRole === "it") {
        return rawPerms.filter((p) => p !== "manage_roles" && p !== "manage_staff");
    }

    return rawPerms;
}

export function renderTopNavDropdowns(params: {
    homeHref: string;
    portalHref: string;
    staffHref: string;
    manageHref: string;
    displayName: string;
    ctaHref?: string;
    ctaLabel?: string;
}): string {
    const {
        homeHref,
        portalHref,
        staffHref,
        manageHref,
        displayName,
        ctaHref = "#other-request",
        ctaLabel = "Other Services",
    } = params;

    return `
    <nav class="topnav" aria-label="Primary Navigation">
        <div class="topnav-inner">
            <a class="brand-mark" href="${homeHref}">${displayName}</a>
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
                        <a href="${portalHref}">My Health &amp; Visit Portal</a>
                        <a href="${staffHref}">Staff Desk</a>
                        <a href="${manageHref}">Visual Studio &amp; RBAC</a>
                    </div>
                </details>
                <a class="nav-cta" href="${ctaHref}">${ctaLabel}</a>
            </div>
        </div>
    </nav>`;
}

export const TOP_NAV_DROPDOWN_CSS = `
.nav-dd { position: relative; }
.nav-dd-trigger { list-style: none; cursor: pointer; color: #ffffff; font-size: 0.88rem; font-weight: 600; padding: 4px 2px; }
.nav-dd-trigger::-webkit-details-marker { display: none; }
.nav-dd-trigger:hover { text-decoration: underline; }
.nav-dd-menu { position: absolute; top: calc(100% + 8px); left: 0; min-width: 210px; background: #ffffff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 0; display: grid; z-index: 50; }
.nav-dd-menu a { color: #0f172a; text-decoration: none; padding: 8px 14px; font-size: 0.86rem; font-weight: 600; }
.nav-dd-menu a:hover { background: #f1f5f9; }
`;

export function registerManageAndCareersRoutes(params: {
    app: {
        get: (path: string, handler: (req: Request, res: Response) => void) => void;
        post: (path: string, handler: (req: Request, res: Response) => void) => void;
    };
    prefix: string;
    getTenant: (req: Request, res: Response) => {
        business: { id: number; business_type: "clinic" | "chemist" | "dispensary" | "hospital" };
        displayName: string;
        basePath: string;
        isWhiteLabelActive: boolean;
    } | null;
    getAuthenticatedStaff: (
        req: Request,
        businessId: number
    ) => { name: string; role: string } | null;
    renderStaffLock: (basePath: string, businessType: "clinic" | "chemist" | "dispensary" | "hospital", businessName: string) => string;
    rbacService: RbacAndManageService;
    contentService: {
        listOfferings: (bId: number) => Array<{ id: number; name: string; description: string; turnaround_label: string; image_path: string }>;
        addOffering: (bId: number, input: { name: string; description: string; turnaroundLabel: string }) => unknown;
        deleteOffering: (bId: number, id: number) => unknown;
        listOtcItems: (bId: number) => Array<{ id: number; name: string; summary: string; note: string; image_path: string }>;
        addOtcItem: (bId: number, input: { name: string; summary: string; note: string }) => unknown;
        deleteOtcItem: (bId: number, id: number) => unknown;
        listBlogPosts: (bId: number) => Array<{ id: number; title: string; tag: string; excerpt: string; body: string; image_path: string }>;
        addBlogPost: (bId: number, input: { title: string; tag: string; excerpt: string; body: string }) => unknown;
        deleteBlogPost: (bId: number, id: number) => unknown;
    };
}): void {
    const {
        app,
        prefix,
        getTenant,
        getAuthenticatedStaff,
        renderStaffLock,
        rbacService,
        contentService,
    } = params;

    let flashNotice: { businessId: number; text: string } | null = null;
    let flashError: { businessId: number; text: string } | null = null;

    const hasScopedPerm = (req: Request, businessId: number, perm: RbacPermission): boolean => {
        const staff = getAuthenticatedStaff(req, businessId);
        if (!staff) return false;
        return getScopedPermissions(rbacService, businessId, staff.role).includes(perm);
    };

    const renderManage = (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const staff = getAuthenticatedStaff(req, tenant.business.id);
        if (!staff) {
            res.status(200)
                .type("html")
                .send(renderStaffLock(tenant.basePath, tenant.business.business_type, tenant.displayName));
            return;
        }
        rbacService.ensureTenantDefaults(tenant.business.id, tenant.business.business_type);
        const roles = rbacService.listRoles(tenant.business.id);
        const roleDef = roles.find(
            (r) => r.role_key === String(staff.role).trim().toLowerCase()
        );
        const perms = getScopedPermissions(rbacService, tenant.business.id, staff.role);

        const notice = flashNotice && flashNotice.businessId === tenant.business.id ? flashNotice.text : null;
        const error = flashError && flashError.businessId === tenant.business.id ? flashError.text : null;
        if (flashNotice && flashNotice.businessId === tenant.business.id) flashNotice = null;
        if (flashError && flashError.businessId === tenant.business.id) flashError = null;

        res.status(200)
            .type("html")
            .send(
                renderTenantManagePage({
                    basePath: tenant.basePath,
                    businessType: tenant.business.business_type,
                    businessName: tenant.displayName,
                    isWhiteLabelActive: tenant.isWhiteLabelActive,
                    currentStaffName: staff.name,
                    currentRoleLabel: roleDef?.label || staff.role,
                    permissions: perms,
                    themeSettings: rbacService.getThemeSettings(
                        tenant.business.id,
                        tenant.business.business_type,
                        tenant.isWhiteLabelActive
                    ),
                    roles,
                    offerings: contentService.listOfferings(tenant.business.id),
                    otcItems: contentService.listOtcItems(tenant.business.id),
                    blogPosts: contentService.listBlogPosts(tenant.business.id),
                    jobs: rbacService.listCareerJobs(tenant.business.id, false),
                    applications: rbacService.listCareerApplications(tenant.business.id),
                    notice,
                    error,
                })
            );
    };

    app.get(`${prefix}/manage`, renderManage);

    app.post(`${prefix}/manage/theme`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_theme")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const body = (req.body || {}) as Record<string, unknown>;
        rbacService.updateThemeSettings(tenant.business.id, tenant.business.business_type, {
            tagline: String(body.tagline ?? ""),
            primary_color: body.primary_color,
            secondary_color: body.secondary_color,
            action_color: body.action_color,
            footer_color: body.footer_color,
            hero_image_url: body.hero_image_url,
        });
        flashNotice = { businessId: tenant.business.id, text: "Saved custom visual theme for this workspace." };
        res.redirect(`${tenant.basePath}/manage#theme-panel`);
    });

    app.post(`${prefix}/manage/theme/reset`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_theme")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        rbacService.resetThemeToDefault(tenant.business.id, tenant.business.business_type);
        flashNotice = { businessId: tenant.business.id, text: "Reset visual theme to default colors." };
        res.redirect(`${tenant.basePath}/manage#theme-panel`);
    });

    app.post(`${prefix}/manage/roles`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_roles")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const body = (req.body || {}) as Record<string, unknown>;
        const rawPerms = body.permissions;
        const permList = (Array.isArray(rawPerms) ? rawPerms : rawPerms ? [rawPerms] : []).filter(
            (p): p is RbacPermission => (RBAC_PERMISSIONS as readonly string[]).includes(String(p))
        );
        const created = rbacService.createCustomRole(tenant.business.id, {
            label: String(body.label ?? ""),
            description: String(body.description ?? ""),
            permissions: permList,
        });
        if (!created.ok) {
            flashError = { businessId: tenant.business.id, text: created.error };
        } else {
            flashNotice = {
                businessId: tenant.business.id,
                text: `Created custom role "${created.role.label}" (${created.role.role_key}) in database.`,
            };
        }
        res.redirect(`${tenant.basePath}/manage#roles-panel`);
    });

    app.post(`${prefix}/manage/roles/:id/permissions`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_roles")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const roleId = Number(req.params.id);
        const role = rbacService.listRoles(tenant.business.id).find((r) => r.id === roleId);
        if (role && !role.is_system) {
            const rawPerms = ((req.body || {}) as Record<string, unknown>).permissions;
            const permList = (Array.isArray(rawPerms) ? rawPerms : rawPerms ? [rawPerms] : []).filter(
                (p): p is RbacPermission => (RBAC_PERMISSIONS as readonly string[]).includes(String(p))
            );
            rbacService.updateRolePermissions(tenant.business.id, role.role_key, permList);
            flashNotice = { businessId: tenant.business.id, text: `Updated permissions for ${role.label}.` };
        }
        res.redirect(`${tenant.basePath}/manage#roles-panel`);
    });

    app.post(`${prefix}/manage/blog`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_blog")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const body = (req.body || {}) as Record<string, unknown>;
        contentService.addBlogPost(tenant.business.id, {
            title: String(body.title ?? "").trim(),
            tag: String(body.tag ?? "Care Guide").trim() || "Care Guide",
            excerpt: String(body.excerpt ?? "").trim(),
            body: String(body.body ?? "").trim(),
        });
        flashNotice = { businessId: tenant.business.id, text: "Published blog post." };
        res.redirect(`${tenant.basePath}/manage#blog-panel`);
    });

    app.post(`${prefix}/manage/blog/:id/delete`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_blog")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        contentService.deleteBlogPost(tenant.business.id, Number(req.params.id));
        flashNotice = { businessId: tenant.business.id, text: "Removed blog post." };
        res.redirect(`${tenant.basePath}/manage#blog-panel`);
    });

    app.post(`${prefix}/manage/offerings`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_catalog")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const body = (req.body || {}) as Record<string, unknown>;
        contentService.addOffering(tenant.business.id, {
            name: String(body.name ?? "").trim(),
            description: String(body.description ?? "").trim(),
            turnaroundLabel: String(body.turnaround_label ?? "Same-day").trim(),
        });
        flashNotice = { businessId: tenant.business.id, text: "Added service offering." };
        res.redirect(`${tenant.basePath}/manage#catalog-panel`);
    });

    app.post(`${prefix}/manage/offerings/:id/delete`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_catalog")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        contentService.deleteOffering(tenant.business.id, Number(req.params.id));
        flashNotice = { businessId: tenant.business.id, text: "Removed service offering." };
        res.redirect(`${tenant.basePath}/manage#catalog-panel`);
    });

    app.post(`${prefix}/manage/otc`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_catalog")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const body = (req.body || {}) as Record<string, unknown>;
        contentService.addOtcItem(tenant.business.id, {
            name: String(body.name ?? "").trim(),
            summary: String(body.summary ?? "").trim(),
            note: String(body.note ?? "Ask pharmacist at counter").trim(),
        });
        flashNotice = { businessId: tenant.business.id, text: "Added OTC item." };
        res.redirect(`${tenant.basePath}/manage#catalog-panel`);
    });

    app.post(`${prefix}/manage/otc/:id/delete`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_catalog")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        contentService.deleteOtcItem(tenant.business.id, Number(req.params.id));
        flashNotice = { businessId: tenant.business.id, text: "Removed OTC item." };
        res.redirect(`${tenant.basePath}/manage#catalog-panel`);
    });

    app.post(`${prefix}/manage/careers`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_careers")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const body = (req.body || {}) as Record<string, unknown>;
        const created = rbacService.createCareerJob(tenant.business.id, {
            title: String(body.title ?? ""),
            department: String(body.department ?? "Operations"),
            location_type: String(body.location_type ?? "On-site"),
            summary: String(body.summary ?? ""),
        });
        if (!created.ok) {
            flashError = { businessId: tenant.business.id, text: created.error };
        } else {
            flashNotice = { businessId: tenant.business.id, text: `Posted open role: ${created.job.title}` };
        }
        res.redirect(`${tenant.basePath}/manage#careers-panel`);
    });

    app.post(`${prefix}/manage/careers/:id/toggle`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_careers")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        const nextOpen = String(((req.body || {}) as Record<string, unknown>).is_open ?? "0") === "1";
        rbacService.toggleCareerJob(tenant.business.id, Number(req.params.id), nextOpen);
        res.redirect(`${tenant.basePath}/manage#careers-panel`);
    });

    app.post(`${prefix}/manage/careers/:id/delete`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        if (!hasScopedPerm(req, tenant.business.id, "manage_careers")) {
            res.status(403).redirect(`${tenant.basePath}/manage`);
            return;
        }
        rbacService.deleteCareerJob(tenant.business.id, Number(req.params.id));
        res.redirect(`${tenant.basePath}/manage#careers-panel`);
    });

    app.post(`${prefix}/careers/apply`, (req: Request, res: Response) => {
        const tenant = getTenant(req, res);
        if (!tenant) return;
        const body = (req.body || {}) as Record<string, unknown>;
        const jobIdNum = Number(body.job_id);
        const submitted = rbacService.submitCareerApplication(tenant.business.id, {
            job_id: Number.isInteger(jobIdNum) && jobIdNum > 0 ? jobIdNum : null,
            job_title: String(body.job_title ?? "General Application"),
            applicant_name: String(body.applicant_name ?? ""),
            applicant_phone: String(body.applicant_phone ?? ""),
            applicant_email: String(body.applicant_email ?? ""),
            cover_note: String(body.cover_note ?? ""),
        });
        if (!submitted.ok) {
            res.status(400).json({ error: submitted.error });
            return;
        }
        res.status(201).json({ applicationId: submitted.id });
    });
}