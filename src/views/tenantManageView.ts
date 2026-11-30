import type {
    CareerApplicationRecord,
    CareerJobRecord,
    RbacPermission,
    RoleDefinition,
    TenantThemeSettings,
} from "../services/rbacAndManageService.js";
import { RBAC_PERMISSIONS } from "../services/rbacAndManageService.js";
import type { BusinessType } from "../types/business.js";
import { escapeHtml } from "./html.js";

export interface ManageOfferingItem {
    id: number;
    name: string;
    description: string;
    turnaround_label: string;
    image_path: string;
}

export interface ManageOtcItem {
    id: number;
    name: string;
    summary: string;
    note: string;
    image_path: string;
}

export interface ManageBlogItem {
    id: number;
    title: string;
    tag: string;
    excerpt: string;
    body: string;
    image_path: string;
}

function normalizeBasePath(basePath?: string): string {
    const raw = (basePath ?? "").trim();
    if (!raw || raw === "/") return "";
    return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

export function renderTenantManagePage(params: {
    basePath?: string;
    businessType: BusinessType;
    businessName: string;
    isWhiteLabelActive: boolean;
    currentStaffName: string;
    currentRoleLabel: string;
    permissions: RbacPermission[];
    themeSettings: TenantThemeSettings;
    roles: RoleDefinition[];
    offerings: ManageOfferingItem[];
    otcItems: ManageOtcItem[];
    blogPosts: ManageBlogItem[];
    jobs: CareerJobRecord[];
    applications: CareerApplicationRecord[];
    notice?: string | null;
    error?: string | null;
}): string {
    const {
        basePath,
        businessName,
        isWhiteLabelActive,
        currentStaffName,
        currentRoleLabel,
        permissions,
        themeSettings,
        roles,
        offerings,
        otcItems,
        blogPosts,
        jobs,
        applications,
        notice,
        error,
    } = params;

    const prefix = normalizeBasePath(basePath);
    const homeHref = prefix || "/";
    const manageHref = `${prefix}/manage`;
    const staffHref = `${prefix}/staff`;
    const portalHref = `${prefix}/portal`;

    const can = (p: RbacPermission) => permissions.includes(p);

    const permissionCheckboxes = RBAC_PERMISSIONS.map(
        (perm) => `
        <label class="perm-check">
            <input type="checkbox" name="permissions" value="${escapeHtml(perm)}" />
            <span>${escapeHtml(perm)}</span>
        </label>`
    ).join("\n");

    const rolesHtml = roles
        .map((r) => {
            const chips =
                r.permissions.length > 0
                    ? r.permissions.map((p) => `<span class="chip">${escapeHtml(p)}</span>`).join(" ")
                    : `<span class="muted">No permissions assigned</span>`;

            const permEditor =
                can("manage_roles") && !r.is_system
                    ? `
                <form method="POST" action="${escapeHtml(manageHref)}/roles/${r.id}/permissions" class="inline-perm-form">
                    <div class="perm-grid-compact">
                        ${RBAC_PERMISSIONS.map(
                            (p) => `
                            <label class="perm-check-sm">
                                <input type="checkbox" name="permissions" value="${escapeHtml(p)}" ${
                                    r.permissions.includes(p) ? "checked" : ""
                                } />
                                <span>${escapeHtml(p)}</span>
                            </label>`
                        ).join("")}
                    </div>
                    <button type="submit" class="btn-secondary btn-sm">Update Role Permissions</button>
                </form>`
                    : "";

            return `
            <div class="list-row">
                <div>
                    <strong>${escapeHtml(r.label)}</strong>
                    <span class="tag-pill">${r.is_system ? "System Role" : "Custom Role"}</span>
                    <div class="muted">${escapeHtml(r.description)}</div>
                    <div class="chips-wrap">${chips}</div>
                    ${permEditor}
                </div>
            </div>`;
        })
        .join("\n");

    const blogListHtml =
        blogPosts.length === 0
            ? `<p class="muted">No blog posts yet. Add your first health or care article above.</p>`
            : blogPosts
                  .map(
                      (p) => `
            <div class="list-row">
                <div>
                    <strong>${escapeHtml(p.title)}</strong> <span class="tag-pill">${escapeHtml(p.tag)}</span>
                    <div class="muted">${escapeHtml(p.excerpt)}</div>
                </div>
                ${
                    can("manage_blog")
                        ? `<form method="POST" action="${escapeHtml(manageHref)}/blog/${p.id}/delete" style="margin:0;">
                            <button type="submit" class="btn-danger btn-sm">Delete</button>
                        </form>`
                        : ""
                }
            </div>`
                  )
                  .join("\n");

    const offeringsListHtml =
        offerings.length === 0
            ? `<p class="muted">No custom services listed yet.</p>`
            : offerings
                  .map(
                      (o) => `
            <div class="list-row">
                <div>
                    <strong>${escapeHtml(o.name)}</strong> &middot; <span class="accent-text">${escapeHtml(o.turnaround_label)}</span>
                    <div class="muted">${escapeHtml(o.description)}</div>
                </div>
                ${
                    can("manage_catalog")
                        ? `<form method="POST" action="${escapeHtml(manageHref)}/offerings/${o.id}/delete" style="margin:0;">
                            <button type="submit" class="btn-danger btn-sm">Remove</button>
                        </form>`
                        : ""
                }
            </div>`
                  )
                  .join("\n");

    const otcListHtml =
        otcItems.length === 0
            ? `<p class="muted">No OTC items listed yet.</p>`
            : otcItems
                  .map(
                      (item) => `
            <div class="list-row">
                <div>
                    <strong>${escapeHtml(item.name)}</strong> &middot; <span class="accent-text">${escapeHtml(item.note)}</span>
                    <div class="muted">${escapeHtml(item.summary)}</div>
                </div>
                ${
                    can("manage_catalog")
                        ? `<form method="POST" action="${escapeHtml(manageHref)}/otc/${item.id}/delete" style="margin:0;">
                            <button type="submit" class="btn-danger btn-sm">Remove</button>
                        </form>`
                        : ""
                }
            </div>`
                  )
                  .join("\n");

    const jobsListHtml =
        jobs.length === 0
            ? `<p class="muted">No open roles posted yet.</p>`
            : jobs
                  .map(
                      (j) => `
            <div class="list-row">
                <div>
                    <strong>${escapeHtml(j.title)}</strong>
                    <span class="tag-pill">${escapeHtml(j.department)} &middot; ${escapeHtml(j.location_type)}</span>
                    <span class="status-pill ${j.is_open ? "open-pill" : "closed-pill"}">${j.is_open ? "Open" : "Closed"}</span>
                    <div class="muted">${escapeHtml(j.summary)}</div>
                </div>
                ${
                    can("manage_careers")
                        ? `<div class="row-actions">
                            <form method="POST" action="${escapeHtml(manageHref)}/careers/${j.id}/toggle" style="margin:0;">
                                <input type="hidden" name="is_open" value="${j.is_open ? "0" : "1"}" />
                                <button type="submit" class="btn-secondary btn-sm">${j.is_open ? "Close Role" : "Reopen"}</button>
                            </form>
                            <form method="POST" action="${escapeHtml(manageHref)}/careers/${j.id}/delete" style="margin:0;">
                                <button type="submit" class="btn-danger btn-sm">Delete</button>
                            </form>
                        </div>`
                        : ""
                }
            </div>`
                  )
                  .join("\n");

    const appsListHtml =
        applications.length === 0
            ? `<p class="muted">No career applications submitted yet.</p>`
            : applications
                  .map(
                      (a) => `
            <div class="list-row">
                <div>
                    <strong>${escapeHtml(a.applicant_name)}</strong> &rarr; <span class="accent-text">${escapeHtml(a.job_title)}</span>
                    <div class="muted">Phone: ${escapeHtml(a.applicant_phone)}${
                        a.applicant_email ? ` &middot; Email: ${escapeHtml(a.applicant_email)}` : ""
                    }</div>
                    ${a.cover_note ? `<div class="note-quote">${escapeHtml(a.cover_note)}</div>` : ""}
                </div>
            </div>`
                  )
                  .join("\n");

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Workspace Manager &amp; RBAC — ${escapeHtml(businessName)}</title>
    <style>
        :root {
            --bg: ${escapeHtml(themeSettings.secondary_color)};
            --surface: #ffffff;
            --ink: #0f172a;
            --muted: #475569;
            --accent: ${escapeHtml(themeSettings.primary_color)};
            --action: ${escapeHtml(themeSettings.action_color)};
            --footer-bg: ${escapeHtml(themeSettings.footer_color)};
            --border: #e2e8f0;
        }
        *, *::before, *::after { box-sizing: border-box; }
        body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); line-height: 1.5; }
        .topnav { background: var(--accent); color: #ffffff; padding: 13px 24px; position: sticky; top: 0; z-index: 20; }
        .topnav-inner { max-width: 1160px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
        .brand { color: #ffffff; text-decoration: none; font-weight: 700; }
        .nav-links { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
        .nav-links a { color: #ffffff; text-decoration: none; font-size: 0.88rem; font-weight: 600; }
        .nav-links a:hover { text-decoration: underline; }
        .wrap { max-width: 1160px; margin: 24px auto; padding: 0 20px 64px; display: grid; gap: 22px; }
        .banner { background: var(--surface); border: 1px solid var(--border); border-left: 4px solid var(--accent); border-radius: 8px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
        .notice { background: #f0fdfa; border: 1px solid #99f6e4; color: #115e59; padding: 12px 16px; border-radius: 6px; font-weight: 600; }
        .error { background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; padding: 12px 16px; border-radius: 6px; font-weight: 600; }
        .panel { background: var(--surface); border: 1px solid var(--border); border-top: 3px solid var(--accent); border-radius: 8px; padding: 20px 22px; display: grid; gap: 16px; }
        h2 { margin: 0; font-size: 1.16rem; color: var(--accent); }
        h3 { margin: 0 0 6px; font-size: 1rem; }
        .muted { color: var(--muted); font-size: 0.88rem; margin: 0; }
        .accent-text { color: var(--accent); font-weight: 700; }
        form.grid-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; align-items: end; }
        form.stack-form { display: grid; gap: 12px; }
        label { display: grid; gap: 5px; font-size: 0.86rem; font-weight: 600; }
        input, select, textarea { width: 100%; padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 6px; font: inherit; background: #f8fafc; color: var(--ink); }
        input[type="color"] { padding: 3px; height: 40px; cursor: pointer; }
        button { background: var(--action); color: #ffffff; border: none; border-radius: 6px; padding: 9px 15px; font: inherit; font-size: 0.88rem; font-weight: 700; cursor: pointer; width: fit-content; }
        button:hover { opacity: 0.94; }
        .btn-secondary { background: #f0fdfa; color: #0f766e; border: 1px solid #99f6e4; }
        .btn-danger { background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
        .btn-sm { padding: 6px 11px; font-size: 0.8rem; }
        .row-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
        .list-stack { display: grid; gap: 10px; }
        .list-row { border: 1px solid var(--border); border-radius: 6px; padding: 12px 14px; background: #f8fafc; display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; flex-wrap: wrap; }
        .tag-pill { display: inline-block; background: #e2e8f0; color: #334155; font-size: 0.72rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; margin-left: 6px; }
        .status-pill { display: inline-block; font-size: 0.72rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; margin-left: 6px; }
        .open-pill { background: #dcfce7; color: #166534; }
        .closed-pill { background: #fee2e2; color: #991b1b; }
        .chips-wrap { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
        .chip { background: #f0fdfa; color: #0f766e; border: 1px solid #99f6e4; font-size: 0.72rem; font-weight: 700; padding: 2px 8px; border-radius: 4px; }
        .perm-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 8px; margin-top: 6px; }
        .perm-grid-compact { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
        .perm-check, .perm-check-sm { display: flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 600; cursor: pointer; }
        .perm-check input, .perm-check-sm input { width: auto; }
        .inline-perm-form { margin-top: 10px; padding-top: 10px; border-top: 1px dashed #cbd5e1; }
        .note-quote { margin-top: 6px; padding: 8px 10px; background: #ffffff; border-left: 3px solid var(--accent); font-size: 0.84rem; }
        footer { background: var(--footer-bg); color: #e2e8f0; padding: 24px; font-size: 0.84rem; }
        .footer-inner { max-width: 1160px; margin: 0 auto; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    </style>
</head>
<body>
    <nav class="topnav">
        <div class="topnav-inner">
            <a class="brand" href="${escapeHtml(manageHref)}">${escapeHtml(businessName)} — Visual Studio &amp; RBAC</a>
            <div class="nav-links">
                <a href="${escapeHtml(homeHref)}">Live Site</a>
                <a href="${escapeHtml(staffHref)}">Staff Desk</a>
                <a href="${escapeHtml(portalHref)}">Portal</a>
            </div>
        </div>
    </nav>

    <main class="wrap">
        <section class="banner">
            <div>
                <strong>Signed in:</strong> ${escapeHtml(currentStaffName)} (${escapeHtml(currentRoleLabel)})
                <div class="muted">
                    No-code tenant customization: ${
                        isWhiteLabelActive
                            ? "Active subscription — custom colors, tagline, hero, catalog, blog, and careers are live."
                            : "Subscription expired — custom white-label theme is reset to default until renewed."
                    }
                </div>
            </div>
            <div class="row-actions">
                <a href="${escapeHtml(homeHref)}" class="btn-secondary" style="text-decoration:none;padding:8px 12px;border-radius:6px;font-weight:700;font-size:0.86rem;">Preview Storefront</a>
            </div>
        </section>

        ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ""}
        ${error ? `<div class="error" role="alert">${escapeHtml(error)}</div>` : ""}

        ${
            can("manage_theme")
                ? `
        <section class="panel" id="theme-panel">
            <h2>1. Visual Theme &amp; Brand Look (IT Studio)</h2>
            <p class="muted">Controlled by IT: customize brand colors, tagline, and hero media without touching code.</p>
            <form method="POST" action="${escapeHtml(manageHref)}/theme" class="grid-form">
                <label>Custom Tagline
                    <input type="text" name="tagline" value="${escapeHtml(themeSettings.tagline)}" placeholder="e.g. Honest Pharmacy &amp; Fast Care" />
                </label>
                <label>Primary Accent Color
                    <input type="color" name="primary_color" value="${escapeHtml(themeSettings.primary_color)}" />
                </label>
                <label>Page Background Color
                    <input type="color" name="secondary_color" value="${escapeHtml(themeSettings.secondary_color)}" />
                </label>
                <label>Action Button Color
                    <input type="color" name="action_color" value="${escapeHtml(themeSettings.action_color)}" />
                </label>
                <label>Footer Background Color
                    <input type="color" name="footer_color" value="${escapeHtml(themeSettings.footer_color)}" />
                </label>
                <label>Hero Image Path or URL
                    <input type="text" name="hero_image_url" value="${escapeHtml(themeSettings.hero_image_url)}" />
                </label>
                <div class="row-actions">
                    <button type="submit">Save Visual Theme</button>
                </div>
            </form>
            <form method="POST" action="${escapeHtml(manageHref)}/theme/reset" style="margin:0;">
                <button type="submit" class="btn-secondary btn-sm">Reset Theme to Default</button>
            </form>
        </section>`
                : ""
        }

        ${
            can("manage_roles")
                ? `
        <section class="panel" id="roles-panel">
            <h2>2. RBAC &amp; Custom Roles (Admin Control)</h2>
            <p class="muted">Controlled by Admin: create custom roles, configure permissions, and assign staff in the Staff Desk.</p>
            <form method="POST" action="${escapeHtml(manageHref)}/roles" class="stack-form">
                <div class="grid-form">
                    <label>New Role Name
                        <input type="text" name="label" required minlength="2" placeholder="e.g. Content Editor or Pharmacist Lead" />
                    </label>
                    <label>Role Description
                        <input type="text" name="description" placeholder="What this role handles in the workspace" />
                    </label>
                </div>
                <div>
                    <div style="font-size:0.86rem;font-weight:700;">Allowed Permissions for New Role:</div>
                    <div class="perm-grid">${permissionCheckboxes}</div>
                </div>
                <button type="submit">Create Role &amp; Save to Database</button>
            </form>
            <div class="list-stack">${rolesHtml}</div>
        </section>`
                : ""
        }

        ${
            can("manage_blog")
                ? `
        <section class="panel" id="blog-panel">
            <h2>3. Health &amp; Care Blog Manager</h2>
            <form method="POST" action="${escapeHtml(manageHref)}/blog" class="stack-form">
                <div class="grid-form">
                    <label>Article Title
                        <input type="text" name="title" required minlength="2" placeholder="Safe Antibiotic &amp; OTC Use" />
                    </label>
                    <label>Category Tag
                        <input type="text" name="tag" value="Care Guide" placeholder="Care Guide" />
                    </label>
                </div>
                <label>Short Excerpt
                    <input type="text" name="excerpt" required minlength="4" placeholder="Key takeaways for patients and customers." />
                </label>
                <label>Full Article Body
                    <textarea name="body" rows="3" required minlength="4" placeholder="Write clear, helpful guidance for visitors..."></textarea>
                </label>
                <button type="submit">Publish Blog Post</button>
            </form>
            <div class="list-stack">${blogListHtml}</div>
        </section>`
                : ""
        }

        ${
            can("manage_catalog")
                ? `
        <section class="panel" id="catalog-panel">
            <h2>4. Services &amp; OTC Catalog Manager</h2>
            <div class="grid-form" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start;">
                <form method="POST" action="${escapeHtml(manageHref)}/offerings" class="stack-form">
                    <h3>Add Service Offering</h3>
                    <label>Service Name
                        <input type="text" name="name" required minlength="2" placeholder="Blood Pressure &amp; Sugar Check" />
                    </label>
                    <label>Turnaround / Schedule Note
                        <input type="text" name="turnaround_label" value="Same-day · Walk-in or booked" />
                    </label>
                    <label>Description
                        <textarea name="description" rows="2" required minlength="3" placeholder="Brief summary of the service"></textarea>
                    </label>
                    <button type="submit">Add Service</button>
                </form>

                <form method="POST" action="${escapeHtml(manageHref)}/otc" class="stack-form">
                    <h3>Add OTC Item</h3>
                    <label>OTC Item Name
                        <input type="text" name="name" required minlength="2" placeholder="Oral Rehydration Salts" />
                    </label>
                    <label>Counter Note
                        <input type="text" name="note" value="Ask pharmacist at counter" />
                    </label>
                    <label>Summary
                        <textarea name="summary" rows="2" required minlength="3" placeholder="Non-prescription item details"></textarea>
                    </label>
                    <button type="submit">Add OTC Item</button>
                </form>
            </div>
            <h3>Current Services</h3>
            <div class="list-stack">${offeringsListHtml}</div>
            <h3>Current OTC Items</h3>
            <div class="list-stack">${otcListHtml}</div>
        </section>`
                : ""
        }

        ${
            can("manage_careers")
                ? `
        <section class="panel" id="careers-panel">
            <h2>5. Careers &amp; Open Roles Manager</h2>
            <form method="POST" action="${escapeHtml(manageHref)}/careers" class="stack-form">
                <div class="grid-form">
                    <label>Role Title
                        <input type="text" name="title" required minlength="2" placeholder="Pharmacy Technician" />
                    </label>
                    <label>Department
                        <input type="text" name="department" value="Dispensing" />
                    </label>
                    <label>Schedule / Type
                        <input type="text" name="location_type" value="Full-time · On-site" />
                    </label>
                </div>
                <label>Role Summary
                    <textarea name="summary" rows="2" required minlength="4" placeholder="Responsibilities and requirements"></textarea>
                </label>
                <button type="submit">Post Open Role</button>
            </form>
            <h3>Open &amp; Past Roles</h3>
            <div class="list-stack">${jobsListHtml}</div>
            <h3>Submitted Career Inquiries / Applications (${applications.length})</h3>
            <div class="list-stack">${appsListHtml}</div>
        </section>`
                : ""
        }
    </main>

    <footer>
        <div class="footer-inner">
            <span><strong>${escapeHtml(businessName)}</strong> &middot; Workspace Manager</span>
            <span>CareDesk Core</span>
        </div>
    </footer>
</body>
</html>`;
}