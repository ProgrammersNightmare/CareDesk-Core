import type { StaffUserRecord } from "../services/staffAuthService.js";
import type { BusinessType } from "../types/business.js";
import { getThemeTokens } from "./theme.js";
import { escapeHtml } from "./html.js";

export interface StaffRequestRow {
    id: number;
    thread_code?: string;
    business_type?: string;
    follow_up_of_id?: number | null;
    customer_name: string;
    customer_phone: string;
    offering_name: string;
    preferred_date: string;
    notes: string | null;
    staff_notes?: string | null;
    status: string;
    updated_by?: string | null;
    created_at: string;
}

export interface StaffRoleOption {
    key: string;
    label: string;
}

function formatPhoneLabel(phone: string): string {
    return phone === "WALK-IN-NO-PHONE" ? "No phone (walk-in)" : phone;
}

function normalizeBasePath(basePath?: string): string {
    const raw = (basePath ?? "").trim();
    if (!raw || raw === "/") return "";
    return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

function safeInlineJson(value: unknown): string {
    return JSON.stringify(value).replaceAll("<", "\\u003c");
}

export function renderStaffPage(params: {
    basePath?: string;
    businessType: BusinessType;
    businessName: string;
    offerings: Array<{ id: string; name: string }>;
    currentStaffName: string;
    currentStaffRole: "admin" | "attendant";
    requests: StaffRequestRow[];
    staffMembers: StaffUserRecord[];
    availableRoles?: StaffRoleOption[];
    activeFilter: string;
    issuedPinNotice?: { staffName: string; pin: string; action: "created" | "reset" } | null;
    staffError?: string | null;
    walkInNotice?: string | null;
}): string {
    const {
        basePath,
        businessType,
        businessName,
        offerings,
        currentStaffName,
        currentStaffRole,
        requests,
        staffMembers,
        availableRoles,
        activeFilter,
        issuedPinNotice,
        staffError,
        walkInNotice,
    } = params;
    const prefix = normalizeBasePath(basePath);
    const storefrontHref = prefix || "/";
    const staffHref = `${prefix}/staff`;
    const theme = getThemeTokens(businessType);
    const todayIso = new Date().toISOString().slice(0, 10);
    const offeringOptionsHtml = offerings
        .map((o) => `<option value="${escapeHtml(o.name)}">${escapeHtml(o.name)}</option>`)
        .join("");

    const rolesToRender: StaffRoleOption[] =
        availableRoles && availableRoles.length > 0
            ? availableRoles
            : [
                  { key: "attendant", label: "Attendant" },
                  { key: "admin", label: "Admin" },
              ];
    const hasAttendantDefault = rolesToRender.some(
        (r) => r.key.trim().toLowerCase() === "attendant"
    );
    const roleOptionsHtml = rolesToRender
        .map((r, idx) => {
            const normKey = r.key.trim().toLowerCase();
            const isSelected = hasAttendantDefault ? normKey === "attendant" : idx === 0;
            return `<option value="${escapeHtml(r.key)}"${isSelected ? " selected" : ""}>${escapeHtml(r.label)}</option>`;
        })
        .join("\n                ");

    const folderMap = new Map<
        string,
        {
            key: string;
            name: string;
            phone: string;
            visits: StaffRequestRow[];
        }
    >();
    for (const r of requests) {
        const folderKey = `${r.customer_name.trim().toLowerCase()}||${r.customer_phone.trim()}`;
        const existing = folderMap.get(folderKey);
        if (existing) {
            existing.visits.push(r);
        } else {
            folderMap.set(folderKey, {
                key: folderKey,
                name: r.customer_name,
                phone: r.customer_phone,
                visits: [r],
            });
        }
    }
    const folders = Array.from(folderMap.values()).map((folder) => {
        const sortedVisits = [...folder.visits].sort((a, b) => {
            if (a.preferred_date !== b.preferred_date) {
                return a.preferred_date.localeCompare(b.preferred_date);
            }
            return a.id - b.id;
        });
        const latestVisit = sortedVisits[sortedVisits.length - 1]!;
        const followUpCount = Math.max(0, sortedVisits.length - 1);
        return {
            ...folder,
            sortedVisits,
            latestVisit,
            followUpCount,
        };
    });
    const namePhoneCount = new Map<string, number>();
    for (const f of folders) {
        const cleanName = f.name.trim().toLowerCase();
        namePhoneCount.set(cleanName, (namePhoneCount.get(cleanName) ?? 0) + 1);
    }
    const counts = {
        all: folders.length,
        pending: folders.filter((f) => f.latestVisit.status === "pending").length,
        confirmed: folders.filter((f) => f.latestVisit.status === "confirmed").length,
        completed: folders.filter((f) => f.latestVisit.status === "completed").length,
        cancelled: folders.filter((f) => f.latestVisit.status === "cancelled").length,
    };
    const visibleFolders =
        activeFilter === "all"
            ? folders
            : folders.filter((f) => f.latestVisit.status === activeFilter);
    const serializedFoldersJson = safeInlineJson(
        folders.map((f) => ({
            key: f.key,
            name: f.name,
            phone: f.phone,
            phoneLabel: formatPhoneLabel(f.phone),
            hasNameCollision: (namePhoneCount.get(f.name.trim().toLowerCase()) ?? 0) > 1,
            visits: f.sortedVisits.map((v) => ({
                id: v.id,
                customer_name: v.customer_name,
                customer_phone: v.customer_phone,
                phoneLabel: formatPhoneLabel(v.customer_phone),
                offering_name: v.offering_name,
                preferred_date: v.preferred_date,
                notes: v.notes || "",
                staff_notes: v.staff_notes || "",
                status: v.status,
                updated_by: v.updated_by || "-",
                follow_up_of_id: v.follow_up_of_id ?? null,
            })),
        }))
    );
    const rowsHtml =
        visibleFolders.length === 0
            ? `<tr><td colspan="6" class="empty">No patient folders in this view. Try switching tabs above or logging a visit in Counter Intake.</td></tr>`
            : visibleFolders
                  .map((f) => {
                      const latest = f.latestVisit;
                      const isLocked = latest.status === "completed" || latest.status === "cancelled";
                      const phoneLabel = formatPhoneLabel(f.phone);
                      const hasCollision = (namePhoneCount.get(f.name.trim().toLowerCase()) ?? 0) > 1;
                      const rawPhoneForFollowUp =
                          f.phone === "WALK-IN-NO-PHONE" ? "" : f.phone;
                      const searchText = [
                          f.name,
                          phoneLabel,
                          ...f.sortedVisits.map(
                              (v) => `${v.offering_name} ${v.preferred_date} ${v.notes ?? ""} ${v.staff_notes ?? ""}`
                          ),
                      ]
                          .join(" ")
                          .toLowerCase();
                      return `
                <tr data-search="${escapeHtml(searchText)}" data-folder-key="${escapeHtml(f.key)}">
                    <td class="col-folder">
                        <button type="button" class="folder-btn" data-open-folder="${escapeHtml(f.key)}">
                            <span class="folder-name">${escapeHtml(f.name)}</span>
                            ${
                                hasCollision
                                    ? `<span class="phone-tag">${escapeHtml(phoneLabel)}</span>`
                                    : `<span class="sub-phone">${escapeHtml(phoneLabel)}</span>`
                            }
                        </button>
                    </td>
                    <td class="col-visits">
                        <span class="action-counter">${escapeHtml(f.sortedVisits.length)} ${f.sortedVisits.length === 1 ? "visit" : "visits"}</span>
                        ${
                            f.followUpCount > 0
                                ? `<span class="muted"> · ${escapeHtml(f.followUpCount)} follow-up${f.followUpCount === 1 ? "" : "s"} inside</span>`
                                : ""
                        }
                    </td>
                    <td class="col-service">${escapeHtml(latest.offering_name)}</td>
                    <td class="col-date">${escapeHtml(latest.preferred_date)}</td>
                    <td class="col-status"><span class="badge badge-${escapeHtml(latest.status)}">${escapeHtml(latest.status)}</span></td>
                    <td class="col-actions">
                        <div class="action-row">
                            <button type="button" class="btn btn-open" data-open-folder="${escapeHtml(f.key)}">Open Folder</button>
                            <button
                                type="button"
                                class="btn btn-followup"
                                data-followup-id="${escapeHtml(latest.id)}"
                                data-followup-name="${escapeHtml(f.name)}"
                                data-followup-phone="${escapeHtml(rawPhoneForFollowUp)}"
                                data-followup-offering="${escapeHtml(latest.offering_name)}"
                            >+ Follow-Up</button>
                            <a class="slip-link" href="${escapeHtml(prefix)}/staff/receipt/${escapeHtml(latest.id)}" target="_blank" rel="noopener">Slip</a>
                            ${
                                !isLocked && latest.status !== "confirmed"
                                    ? `<button type="button" class="btn btn-confirm" data-id="${escapeHtml(latest.id)}" data-status="confirmed">Confirm</button>`
                                    : ""
                            }
                            ${
                                !isLocked
                                    ? `<button type="button" class="btn btn-complete" data-id="${escapeHtml(latest.id)}" data-status="completed">Complete</button>`
                                    : ""
                            }
                        </div>
                    </td>
                </tr>`;
                  })
                  .join("");
    const tabs = ["all", "pending", "confirmed", "completed", "cancelled"] as const;
    const tabsHtml = tabs
        .map((tab) => {
            const activeClass = activeFilter === tab ? "tab active" : "tab";
            const label = tab.charAt(0).toUpperCase() + tab.slice(1);
            return `<a class="${activeClass}" href="${escapeHtml(staffHref)}?status=${tab}">${label} <span>${counts[tab]}</span></a>`;
        })
        .join("");
    const staffRowsHtml =
        staffMembers.length === 0
            ? `<tr><td colspan="4" class="empty">No staff accounts created yet.</td></tr>`
            : staffMembers
                  .map(
                      (member) => `
                <tr>
                    <td><strong>${escapeHtml(member.name)}</strong></td>
                    <td>${escapeHtml(member.role)}</td>
                    <td>
                        <span class="badge ${member.active ? "badge-completed" : "badge-cancelled"}">
                            ${member.active ? "active" : "disabled"}
                        </span>
                    </td>
                    <td>
                        <div class="action-row">
                            <form method="POST" action="${escapeHtml(prefix)}/staff/users/${escapeHtml(member.id)}/reset-pin" style="margin:0;">
                                <button type="submit" class="btn btn-confirm">Reset PIN</button>
                            </form>
                            <form method="POST" action="${escapeHtml(prefix)}/staff/users/${escapeHtml(member.id)}/toggle" style="margin:0;">
                                <input type="hidden" name="active" value="${member.active ? "0" : "1"}" />
                                <button type="submit" class="btn ${member.active ? "btn-cancel" : "btn-complete"}">
                                    ${member.active ? "Disable" : "Enable"}
                                </button>
                            </form>
                        </div>
                    </td>
                </tr>`
                  )
                  .join("");
    const pinBannerHtml = issuedPinNotice
        ? `
        <div class="notice-box" role="status">
            <strong>${issuedPinNotice.action === "created" ? "New Staff PIN Issued" : "PIN Reset"} for ${escapeHtml(issuedPinNotice.staffName)}:</strong>
            <span class="pin-code">${escapeHtml(issuedPinNotice.pin)}</span>
            <span class="muted"> · Share this PIN directly with the staff member; next step: have them unlock the desk at ${escapeHtml(staffHref)}.</span>
        </div>`
        : "";
    const staffErrorHtml = staffError
        ? `<div class="error-banner">${escapeHtml(staffError)} — Next step: check the highlighted fields above and try saving again.</div>`
        : "";
    const walkInNoticeHtml = walkInNotice
        ? `<div class="notice-box" role="status">${escapeHtml(walkInNotice)}</div>`
        : "";
    const adminPanelHtml =
        currentStaffRole === "admin"
            ? `
        <section class="card panel">
            <h2>Staff Access &amp; PINs</h2>
            <p class="muted">Generate unique PINs for staff at the desk.</p>
            ${pinBannerHtml}
            ${staffErrorHtml}
            <form class="add-staff-form" method="POST" action="${escapeHtml(prefix)}/staff/users">
                <input
                    type="text"
                    name="name"
                    required
                    minlength="2"
                    maxlength="80"
                    placeholder="Staff full name"
                />
                <select name="role" aria-label="Staff role">
                ${roleOptionsHtml}
                </select>
                <button type="submit" class="action-btn">Generate PIN</button>
            </form>
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Staff Member</th>
                            <th>Role</th>
                            <th>Status</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>${staffRowsHtml}</tbody>
                </table>
            </div>
        </section>`
            : "";
    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Staff Desk - ${escapeHtml(businessName)}</title>
    <style>
        :root {
            --bg: ${theme.bg};
            --surface: ${theme.surface};
            --surface-muted: ${theme.surfaceMuted};
            --ink: ${theme.ink};
            --muted: ${theme.muted};
            --accent: ${theme.accent};
            --accent-hover: ${theme.accentHover};
            --accent-soft: ${theme.accentSoft};
            --action: ${theme.action};
            --action-hover: ${theme.actionHover};
            --action-soft: ${theme.actionSoft};
            --border: ${theme.border};
            --border-strong: ${theme.borderStrong};
        }
        *, *::before, *::after { box-sizing: border-box; }
        body {
            margin: 0;
            font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            background: var(--bg);
            color: var(--ink);
            -webkit-font-smoothing: antialiased;
        }
        .topbar {
            background: var(--accent);
            color: #ffffff;
            border-bottom: 1px solid var(--accent-hover);
            padding: 16px 28px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 16px;
            flex-wrap: wrap;
        }
        .topbar h1 {
            margin: 0;
            font-size: 1.08rem;
            font-weight: 700;
            display: flex;
            align-items: center;
            gap: 10px;
            flex-wrap: wrap;
        }
        .staff-tag {
            background: rgba(255, 255, 255, 0.16);
            color: #ffffff;
            border: 1px solid rgba(255, 255, 255, 0.32);
            border-radius: 999px;
            padding: 2px 10px;
            font-size: 0.75rem;
            font-weight: 700;
        }
        .topbar-actions { display: flex; align-items: center; gap: 16px; }
        .topbar a { color: #ffffff; text-decoration: none; font-weight: 600; font-size: 0.88rem; }
        .topbar a:hover { text-decoration: underline; }
        .lock-btn {
            padding: 7px 14px;
            border: 1px solid rgba(255, 255, 255, 0.35);
            border-radius: 6px;
            background: rgba(255, 255, 255, 0.12);
            color: #ffffff;
            font: inherit;
            font-size: 0.82rem;
            font-weight: 600;
            cursor: pointer;
        }
        .lock-btn:hover { background: rgba(255, 255, 255, 0.22); }
        .container {
            max-width: 1220px;
            margin: 24px auto;
            padding: 0 24px 64px;
            display: grid;
            gap: 20px;
        }
        .card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 8px;
        }
        .panel { padding: 20px 24px; }
        .counter-box { border-top: 3px solid var(--accent); }
        h2 { margin: 0 0 4px; font-size: 1.02rem; font-weight: 700; color: var(--accent); }
        .muted { color: var(--muted); font-size: 0.82rem; }
        .action-counter {
            display: inline-block;
            background: var(--action-soft);
            color: var(--action-hover);
            border: 1px solid #fed7aa;
            border-radius: 999px;
            padding: 2px 9px;
            font-size: 0.78rem;
            font-weight: 700;
        }
        .feedback-banner {
            display: none;
            padding: 11px 14px;
            border-radius: 6px;
            font-size: 0.86rem;
            font-weight: 600;
            border: 1px solid var(--border-strong);
            background: var(--surface);
        }
        .feedback-info {
            background: var(--accent-soft);
            border-color: #99f6e4;
            color: var(--accent-hover);
        }
        .feedback-success {
            background: #f0fdf4;
            border-color: #bbf7d0;
            color: #166534;
        }
        .feedback-error {
            background: var(--action-soft);
            border-color: #fed7aa;
            color: #9a3412;
        }
        .followup-target-banner {
            margin-top: 12px;
            padding: 10px 14px;
            border-radius: 6px;
            background: var(--action-soft);
            color: #9a3412;
            border: 1px solid #fed7aa;
            font-size: 0.84rem;
            font-weight: 600;
            display: none;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
        }
        .walkin-form {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
            gap: 10px;
            margin-top: 14px;
            align-items: center;
        }
        .toolbar {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 14px;
            flex-wrap: wrap;
        }
        .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
        .tab {
            padding: 7px 13px;
            border: 1px solid var(--border-strong);
            border-radius: 6px;
            background: var(--surface);
            color: var(--ink);
            text-decoration: none;
            font-size: 0.84rem;
            font-weight: 600;
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }
        .tab span {
            font-size: 0.74rem;
            padding: 1px 6px;
            border-radius: 999px;
            background: var(--surface-muted);
            color: var(--muted);
        }
        .tab:hover { background: var(--surface-muted); }
        .tab.active {
            background: var(--accent);
            border-color: var(--accent);
            color: #ffffff;
        }
        .tab.active span {
            background: var(--action);
            color: #ffffff;
        }
        .search-wrap {
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 280px;
            flex: 1;
            max-width: 400px;
        }
        input, select {
            padding: 8px 12px;
            border: 1px solid var(--border-strong);
            border-radius: 6px;
            background: var(--surface);
            color: var(--ink);
            font: inherit;
            font-size: 0.86rem;
        }
        .search-input { width: 100%; }
        input:focus, select:focus {
            outline: 2px solid var(--accent);
            outline-offset: 1px;
            border-color: var(--accent);
        }
        .clear-btn {
            padding: 8px 11px;
            border: 1px solid var(--border-strong);
            border-radius: 6px;
            background: var(--surface);
            color: var(--muted);
            font: inherit;
            font-size: 0.8rem;
            font-weight: 600;
            cursor: pointer;
            white-space: nowrap;
        }
        .clear-btn:hover { background: var(--surface-muted); color: var(--ink); }
        .folder-drawer {
            display: none;
            padding: 20px 24px;
            border-left: 4px solid var(--accent);
        }
        .folder-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 14px;
            flex-wrap: wrap;
            padding-bottom: 14px;
            border-bottom: 1px solid var(--border);
        }
        .folder-title { margin: 0; font-size: 1.15rem; font-weight: 700; color: var(--accent); }
        .folder-controls {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
        }
        .folder-matches {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
            margin-top: 12px;
        }
        .match-pill {
            padding: 5px 10px;
            border-radius: 999px;
            border: 1px solid var(--border-strong);
            background: var(--surface);
            color: var(--ink);
            font-size: 0.78rem;
            font-weight: 600;
            cursor: pointer;
        }
        .match-pill.active {
            background: var(--accent);
            border-color: var(--accent);
            color: #ffffff;
        }
        .visit-list {
            display: grid;
            gap: 12px;
            margin-top: 16px;
        }
        .visit-card {
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 14px 16px;
            background: var(--surface);
        }
        .visit-top {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 10px;
            flex-wrap: wrap;
            margin-bottom: 6px;
        }
        .visit-date { font-weight: 700; font-size: 0.92rem; font-variant-numeric: tabular-nums; }
        .visit-service { font-weight: 600; color: var(--accent); font-size: 0.88rem; }
        .visit-body { font-size: 0.86rem; margin-top: 4px; }
        .staff-note-log {
            margin-top: 8px;
            background: var(--surface-muted);
            border-left: 2px solid var(--accent);
            padding: 7px 10px;
            border-radius: 4px;
            font-size: 0.8rem;
            white-space: pre-line;
        }
        .note-entry { display: flex; gap: 8px; margin-top: 10px; align-items: center; }
        .note-input { flex: 1; padding: 6px 10px; font-size: 0.82rem; }
        .table-card { overflow-x: auto; }
        table {
            width: 100%;
            border-collapse: collapse;
            text-align: left;
            font-size: 0.88rem;
            min-width: 880px;
        }
        th, td {
            padding: 13px 16px;
            border-bottom: 1px solid var(--border);
            vertical-align: middle;
        }
        th {
            background: var(--surface-muted);
            font-weight: 700;
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: var(--muted);
        }
        tbody tr:nth-child(even) { background: var(--bg); }
        tbody tr:hover { background: var(--surface-muted); }
        .folder-btn {
            background: none;
            border: none;
            padding: 0;
            text-align: left;
            cursor: pointer;
            font: inherit;
            color: inherit;
            display: flex;
            flex-direction: column;
            gap: 2px;
        }
        .folder-name { font-weight: 700; font-size: 0.92rem; color: var(--accent); }
        .folder-btn:hover .folder-name { text-decoration: underline; }
        .sub-phone { font-size: 0.8rem; color: var(--muted); }
        .phone-tag {
            display: inline-block;
            width: fit-content;
            font-size: 0.75rem;
            font-weight: 700;
            background: var(--accent-soft);
            color: var(--accent);
            padding: 1px 7px;
            border-radius: 4px;
        }
        .col-service { font-weight: 600; }
        .col-date { white-space: nowrap; font-variant-numeric: tabular-nums; }
        .empty { text-align: center; color: var(--muted); padding: 32px; }
        .badge {
            display: inline-block;
            padding: 3px 8px;
            border-radius: 999px;
            font-size: 0.7rem;
            font-weight: 700;
            text-transform: uppercase;
        }
        .badge-pending { background: var(--action-soft); color: #9a3412; border: 1px solid #fed7aa; }
        .badge-confirmed { background: var(--accent-soft); color: var(--accent); border: 1px solid #99f6e4; }
        .badge-completed { background: #dcfce7; color: #166534; }
        .badge-cancelled { background: #fee2e2; color: #991b1b; }
        .action-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
        .slip-link {
            padding: 5px 9px;
            border: 1px solid var(--border-strong);
            border-radius: 5px;
            background: var(--surface);
            color: var(--ink);
            text-decoration: none;
            font-size: 0.78rem;
            font-weight: 600;
        }
        .slip-link:hover { background: var(--accent-soft); color: var(--accent); }
        .btn {
            padding: 5px 9px;
            border: 1px solid var(--border-strong);
            border-radius: 5px;
            background: var(--surface);
            font-size: 0.78rem;
            font-weight: 600;
            cursor: pointer;
        }
        .btn-open { border-color: var(--border-strong); color: var(--ink); }
        .btn-followup { border-color: var(--action); color: #9a3412; background: var(--action-soft); }
        .btn-confirm { border-color: var(--accent); color: var(--accent); }
        .btn-complete { border-color: #166534; color: #166534; }
        .btn-cancel { border-color: #dc2626; color: #b91c1c; }
        .btn-note { border-color: var(--accent); color: var(--accent); }
        .btn:hover:not(:disabled) { background: var(--surface-muted); }
        .btn:disabled { opacity: 0.6; cursor: wait; }
        .add-staff-form { display: flex; gap: 10px; flex-wrap: wrap; margin: 12px 0 16px; }
        .add-staff-form input { min-width: 220px; flex: 1; }
        .action-btn {
            background: var(--action);
            color: #ffffff;
            border: none;
            border-radius: 6px;
            padding: 8px 15px;
            font: inherit;
            font-size: 0.85rem;
            font-weight: 700;
            cursor: pointer;
        }
        .action-btn:hover { background: var(--action-hover); }
        .notice-box {
            margin-top: 12px;
            padding: 10px 14px;
            border-radius: 6px;
            background: var(--accent-soft);
            border: 1px solid #99f6e4;
            font-size: 0.85rem;
        }
        .pin-code {
            margin-left: 8px;
            padding: 2px 8px;
            border-radius: 4px;
            background: var(--surface);
            border: 1px solid var(--border-strong);
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-weight: 700;
        }
        .error-banner {
            margin-top: 12px;
            padding: 10px 12px;
            border-radius: 6px;
            background: var(--action-soft);
            border: 1px solid #fed7aa;
            color: #9a3412;
            font-size: 0.85rem;
            font-weight: 600;
        }
        .table-wrap { border: 1px solid var(--border); border-radius: 6px; overflow-x: auto; }
    </style>
</head>
<body>
    <header class="topbar">
        <div>
            <h1>
                <span>${escapeHtml(businessName)}</span>
                <span class="staff-tag">${escapeHtml(currentStaffName)} &middot; ${escapeHtml(currentStaffRole)}</span>
            </h1>
        </div>
        <div class="topbar-actions">
            <a href="${escapeHtml(storefrontHref)}">Storefront &rarr;</a>
            <form method="POST" action="${escapeHtml(prefix)}/staff/lock" style="margin:0;">
                <button class="lock-btn" type="submit">Lock Desk</button>
            </form>
        </div>
    </header>
    <main class="container">
        <div id="action-feedback" class="feedback-banner" role="status" aria-live="polite"></div>
        <section id="counter-intake-section" class="card panel counter-box">
            <h2>Counter Intake &amp; Follow-Up</h2>
            <p class="muted">Enter a name to start a new folder or pick a folder below to log a dated follow-up. Phone is optional for walk-ins.</p>
            <div id="followup-target-banner" class="followup-target-banner" role="status">
                <span id="followup-target-text"></span>
                <button id="clear-followup-btn" class="clear-btn" type="button">Clear Link</button>
            </div>
            ${walkInNoticeHtml}
            <form id="walkin-form" class="walkin-form" method="POST" action="${escapeHtml(prefix)}/staff/walk-in">
                <input id="walkin-followup-id" type="hidden" name="follow_up_of_id" value="" />
                <input id="walkin-name" type="text" name="customer_name" required minlength="2" maxlength="120" placeholder="Patient full name" />
                <input id="walkin-phone" type="tel" name="customer_phone" placeholder="Phone (optional for walk-in)" />
                <select id="walkin-offering" name="offering_name" required>${offeringOptionsHtml}</select>
                <input id="walkin-date" type="date" name="preferred_date" required value="${escapeHtml(todayIso)}" />
                <input id="walkin-notes" type="text" name="notes" maxlength="1000" placeholder="Visit note or reason" />
                <button id="walkin-submit-btn" type="submit" class="action-btn">Save Visit</button>
            </form>
        </section>
        <div id="folder-toolbar" class="toolbar">
            <div class="tabs">${tabsHtml}</div>
            <div class="search-wrap">
                <input
                    id="staff-search"
                    class="search-input"
                    type="search"
                    placeholder="Find folder by name or phone..."
                    aria-label="Search patient folders"
                />
                <button id="clear-search" class="clear-btn" type="button">Clear</button>
            </div>
        </div>
        <section id="folder-drawer" class="card folder-drawer" aria-live="polite">
            <div class="folder-header">
                <div>
                    <h2 id="folder-title" class="folder-title"></h2>
                    <div id="folder-subtitle" class="muted"></div>
                </div>
                <div class="folder-controls">
                    <input
                        id="folder-date-search"
                        type="date"
                        aria-label="Search visits by date inside folder"
                    />
                    <button id="folder-date-reset" class="clear-btn" type="button">All Dates</button>
                    <button id="close-folder-btn" class="clear-btn" type="button">Back to All Folders</button>
                </div>
            </div>
            <div id="folder-matches" class="folder-matches"></div>
            <div id="folder-visits" class="visit-list"></div>
        </section>
        <div id="folders-table-card" class="card table-card">
            <table>
                <thead>
                    <tr>
                        <th>Name Folder</th>
                        <th>History</th>
                        <th>Latest Service</th>
                        <th>Latest Date</th>
                        <th>Status</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody id="requests-tbody">${rowsHtml}</tbody>
            </table>
        </div>
        ${adminPanelHtml}
    </main>
    <script>
        const ALL_FOLDERS = ${serializedFoldersJson};
        const API_PREFIX = ${safeInlineJson(prefix)};
        const STAFF_HREF = ${safeInlineJson(staffHref)};
        const feedbackEl = document.getElementById("action-feedback");
        const searchInput = document.getElementById("staff-search");
        const clearBtn = document.getElementById("clear-search");
        const tbody = document.getElementById("requests-tbody");
        const folderToolbar = document.getElementById("folder-toolbar");
        const foldersTableCard = document.getElementById("folders-table-card");
        const folderDrawer = document.getElementById("folder-drawer");
        const folderTitle = document.getElementById("folder-title");
        const folderSubtitle = document.getElementById("folder-subtitle");
        const folderMatches = document.getElementById("folder-matches");
        const folderVisits = document.getElementById("folder-visits");
        const folderDateInput = document.getElementById("folder-date-search");
        const folderDateResetBtn = document.getElementById("folder-date-reset");
        const closeFolderBtn = document.getElementById("close-folder-btn");
        const followUpBanner = document.getElementById("followup-target-banner");
        const followUpBannerText = document.getElementById("followup-target-text");
        const clearFollowUpBtn = document.getElementById("clear-followup-btn");
        const followUpIdInput = document.getElementById("walkin-followup-id");
        const walkInNameInput = document.getElementById("walkin-name");
        const walkInPhoneInput = document.getElementById("walkin-phone");
        const walkInOfferingSelect = document.getElementById("walkin-offering");
        const walkInNotesInput = document.getElementById("walkin-notes");
        const walkInSubmitBtn = document.getElementById("walkin-submit-btn");
        const counterSection = document.getElementById("counter-intake-section");
        let activeFolderKey = null;
        function setFeedback(kind, message) {
            if (!message) {
                feedbackEl.style.display = "none";
                feedbackEl.textContent = "";
                return;
            }
            feedbackEl.className = "feedback-banner feedback-" + kind;
            feedbackEl.textContent = message;
            feedbackEl.style.display = "block";
        }
        function escapeText(val) {
            return String(val ?? "")
                .replaceAll("&", "&amp;")
                .replaceAll("<", "&lt;")
                .replaceAll(">", "&gt;")
                .replaceAll('"', "&quot;");
        }
        function syncFolderTableRow(folder) {
            if (!folder || !folder.visits.length) return;
            const latest = folder.visits[folder.visits.length - 1];
            const row = tbody.querySelector('tr[data-folder-key="' + CSS.escape(folder.key) + '"]');
            if (!row) return;
            const statusCell = row.querySelector(".col-status");
            const dateCell = row.querySelector(".col-date");
            if (dateCell) dateCell.textContent = latest.preferred_date;
            if (statusCell) {
                statusCell.innerHTML =
                    '<span class="badge badge-' +
                    escapeText(latest.status) +
                    '">' +
                    escapeText(latest.status) +
                    "</span>";
            }
        }
        function renderFolderVisits(target) {
            const selectedDate = folderDateInput.value.trim();
            const filteredVisits = selectedDate
                ? target.visits.filter((v) => v.preferred_date === selectedDate)
                : target.visits;
            if (filteredVisits.length === 0) {
                folderVisits.innerHTML =
                    '<div class="empty">No visits recorded on ' +
                    escapeText(selectedDate) +
                    ' in this folder. Next step: click "All Dates" or log a visit above.</div>';
                return;
            }
            folderVisits.innerHTML = filteredVisits
                .map((v) => {
                    const locked = v.status === "completed" || v.status === "cancelled";
                    const rawPhone = v.customer_phone === "WALK-IN-NO-PHONE" ? "" : v.customer_phone;
                    return (
                        '<article class="visit-card">' +
                        '<div class="visit-top">' +
                        '<div><span class="visit-date">' +
                        escapeText(v.preferred_date) +
                        '</span> · <span class="visit-service">' +
                        escapeText(v.offering_name) +
                        "</span></div>" +
                        '<div class="action-row">' +
                        '<span class="badge badge-' +
                        escapeText(v.status) +
                        '">' +
                        escapeText(v.status) +
                        "</span>" +
                        '<button type="button" class="btn btn-followup" data-followup-id="' +
                        escapeText(v.id) +
                        '" data-followup-name="' +
                        escapeText(v.customer_name) +
                        '" data-followup-phone="' +
                        escapeText(rawPhone) +
                        '" data-followup-offering="' +
                        escapeText(v.offering_name) +
                        '">+ Follow-Up</button>' +
                        '<a class="slip-link" href="' +
                        escapeText(API_PREFIX) +
                        "/staff/receipt/" +
                        escapeText(v.id) +
                        '" target="_blank" rel="noopener">Slip</a>' +
                        (!locked && v.status !== "confirmed"
                            ? '<button type="button" class="btn btn-confirm" data-id="' +
                              escapeText(v.id) +
                              '" data-status="confirmed">Confirm</button>'
                            : "") +
                        (!locked
                            ? '<button type="button" class="btn btn-complete" data-id="' +
                              escapeText(v.id) +
                              '" data-status="completed">Complete</button>' +
                              '<button type="button" class="btn btn-cancel" data-id="' +
                              escapeText(v.id) +
                              '" data-status="cancelled">Cancel</button>'
                            : "") +
                        "</div>" +
                        "</div>" +
                        '<div class="visit-body"><strong>Entry:</strong> ' +
                        escapeText(v.notes || "-") +
                        ' <span class="muted">· Staff: ' +
                        escapeText(v.updated_by) +
                        "</span></div>" +
                        (v.staff_notes
                            ? '<div class="staff-note-log">' + escapeText(v.staff_notes) + "</div>"
                            : "") +
                        (!locked
                            ? '<div class="note-entry">' +
                              '<input type="text" class="note-input" data-note-input="' +
                              escapeText(v.id) +
                              '" maxlength="500" placeholder="Add care or dispensing note..." />' +
                              '<button type="button" class="btn btn-note" data-note-id="' +
                              escapeText(v.id) +
                              '">Save Note</button>' +
                              "</div>"
                            : '<div class="muted" style="margin-top:6px;">Finalized (read-only) — Next step: click "+ Follow-Up" to log a new visit.</div>') +
                        "</article>"
                    );
                })
                .join("");
        }
        function renderFolder(folderKey) {
            const target = ALL_FOLDERS.find((f) => f.key === folderKey);
            if (!target) {
                folderDrawer.style.display = "none";
                foldersTableCard.style.display = "";
                folderToolbar.style.display = "";
                activeFolderKey = null;
                return;
            }
            activeFolderKey = target.key;
            foldersTableCard.style.display = "none";
            folderToolbar.style.display = "none";
            const sameNameFolders = ALL_FOLDERS.filter(
                (f) => f.name.trim().toLowerCase() === target.name.trim().toLowerCase()
            );
            folderTitle.textContent = target.name + " (" + target.phoneLabel + ")";
            folderSubtitle.textContent =
                sameNameFolders.length > 1
                    ? "Multiple people share this name — select a phone number below to filter."
                    : "Chronological visits sorted by date (" + target.visits.length + " total)";
            if (sameNameFolders.length > 1) {
                folderMatches.innerHTML = sameNameFolders
                    .map(
                        (m) =>
                            '<button type="button" class="match-pill ' +
                            (m.key === target.key ? "active" : "") +
                            '" data-switch-folder="' +
                            escapeText(m.key) +
                            '">' +
                            escapeText(m.phoneLabel) +
                            " (" +
                            m.visits.length +
                            ")</button>"
                    )
                    .join("");
            } else {
                folderMatches.innerHTML = "";
            }
            renderFolderVisits(target);
            folderDrawer.style.display = "block";
            folderDrawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        folderDateInput.addEventListener("change", () => {
            const target = ALL_FOLDERS.find((f) => f.key === activeFolderKey);
            if (target) renderFolderVisits(target);
        });
        folderDateResetBtn.addEventListener("click", () => {
            folderDateInput.value = "";
            const target = ALL_FOLDERS.find((f) => f.key === activeFolderKey);
            if (target) renderFolderVisits(target);
        });
        closeFolderBtn.addEventListener("click", () => {
            folderDrawer.style.display = "none";
            foldersTableCard.style.display = "";
            folderToolbar.style.display = "";
            activeFolderKey = null;
            folderDateInput.value = "";
            setFeedback("", "");
        });
        function clearFollowUpMode() {
            followUpIdInput.value = "";
            followUpBanner.style.display = "none";
            followUpBannerText.textContent = "";
            walkInSubmitBtn.textContent = "Save Visit";
        }
        clearFollowUpBtn.addEventListener("click", clearFollowUpMode);
        function applySearchFilter() {
            const query = searchInput.value.trim().toLowerCase();
            const dataRows = Array.from(tbody.querySelectorAll("tr[data-search]"));
            const existingNoMatch = document.getElementById("no-search-match");
            if (dataRows.length === 0) return;
            let matches = 0;
            for (const row of dataRows) {
                const haystack = row.getAttribute("data-search") || "";
                const show = !query || haystack.includes(query);
                row.style.display = show ? "" : "none";
                if (show) matches += 1;
            }
            if (matches === 0) {
                if (!existingNoMatch) {
                    const tr = document.createElement("tr");
                    tr.id = "no-search-match";
                    tr.innerHTML =
                        '<td colspan="6" class="empty">No matching folders found for "' +
                        escapeText(query) +
                        '". Next step: click Clear or enter the name in Counter Intake to start a new folder.</td>';
                    tbody.appendChild(tr);
                }
            } else if (existingNoMatch) {
                existingNoMatch.remove();
            }
        }
        searchInput.addEventListener("input", applySearchFilter);
        clearBtn.addEventListener("click", () => {
            searchInput.value = "";
            applySearchFilter();
            searchInput.focus();
        });
        document.addEventListener("click", async (event) => {
            const target = event.target instanceof Element ? event.target.closest("button") : null;
            if (!(target instanceof HTMLButtonElement)) return;
            if (target.dataset.openFolder) {
                renderFolder(target.dataset.openFolder);
                return;
            }
            if (target.dataset.switchFolder) {
                renderFolder(target.dataset.switchFolder);
                return;
            }
            if (target.dataset.followupId) {
                const refId = target.dataset.followupId;
                const patientName = target.dataset.followupName || "";
                const patientPhone = target.dataset.followupPhone || "";
                const offering = target.dataset.followupOffering || "";
                followUpIdInput.value = refId;
                walkInNameInput.value = patientName;
                walkInPhoneInput.value = patientPhone;
                if (offering) {
                    for (const opt of Array.from(walkInOfferingSelect.options)) {
                        if (opt.value === offering) {
                            walkInOfferingSelect.value = offering;
                            break;
                        }
                    }
                }
                walkInNotesInput.value = "";
                walkInSubmitBtn.textContent = "Save Follow-Up";
                followUpBannerText.textContent =
                    "Adding a dated follow-up inside " + patientName + "'s folder.";
                followUpBanner.style.display = "flex";
                setFeedback(
                    "info",
                    "Follow-up mode active for " +
                        patientName +
                        ". Next step: enter the visit date and reason, then click Save Follow-Up."
                );
                counterSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
                walkInNotesInput.focus();
                return;
            }
            if (target.dataset.noteId) {
                const id = Number(target.dataset.noteId);
                const inputEl = document.querySelector('input[data-note-input="' + id + '"]');
                const noteText = inputEl instanceof HTMLInputElement ? inputEl.value.trim() : "";
                if (!noteText) {
                    setFeedback(
                        "error",
                        "Nothing was saved because the note box is empty. Next step: type a care or dispensing note in the box next to Save Note."
                    );
                    if (inputEl instanceof HTMLInputElement) inputEl.focus();
                    return;
                }
                target.disabled = true;
                setFeedback("info", "Saving note...");
                try {
                    const res = await fetch(API_PREFIX + "/api/requests/" + id + "/notes", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ note: noteText }),
                    });
                    if (res.status === 401) {
                        window.location.href = STAFF_HREF;
                        return;
                    }
                    const data = await res.json();
                    if (!res.ok) {
                        setFeedback(
                            "error",
                            (data.error || "Could not save note.") +
                                " Next step: if the visit is already completed or cancelled, start a + Follow-Up instead."
                        );
                        target.disabled = false;
                        return;
                    }
                    for (const f of ALL_FOLDERS) {
                        const v = f.visits.find((item) => item.id === id);
                        if (v) {
                            v.staff_notes = data.request.staff_notes || "";
                            v.updated_by = data.request.updated_by || v.updated_by;
                            syncFolderTableRow(f);
                        }
                    }
                    const openFolder = ALL_FOLDERS.find((f) => f.key === activeFolderKey);
                    if (openFolder) {
                        renderFolderVisits(openFolder);
                    }
                    setFeedback(
                        "success",
                        "Note saved to visit #" +
                            id +
                            ". Next step: add another note, update status, or print Slip."
                    );
                } catch {
                    setFeedback(
                        "error",
                        "Network error while saving note. Next step: check your connection and click Save Note again."
                    );
                    target.disabled = false;
                }
                return;
            }
            if (!target.dataset.id) return;
            const id = Number(target.dataset.id);
            const status = target.dataset.status;
            const prevLabel = target.textContent || "Update";
            target.disabled = true;
            setFeedback("info", "Updating visit #" + id + " to " + status + "...");
            try {
                const res = await fetch(API_PREFIX + "/api/requests/" + id + "/status", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ status }),
                });
                if (res.status === 401) {
                    window.location.href = STAFF_HREF;
                    return;
                }
                const data = await res.json();
                if (!res.ok) {
                    setFeedback(
                        "error",
                        (data.error || "Could not update status.") +
                            " Next step: if this visit is already completed or cancelled, it is locked; use + Follow-Up for new care."
                    );
                    target.textContent = prevLabel;
                    target.disabled = false;
                    return;
                }
                for (const f of ALL_FOLDERS) {
                    const v = f.visits.find((item) => item.id === id);
                    if (v) {
                        v.status = data.request.status;
                        v.updated_by = data.request.updated_by || v.updated_by;
                        syncFolderTableRow(f);
                    }
                }
                const openFolder = ALL_FOLDERS.find((f) => f.key === activeFolderKey);
                if (openFolder) {
                    renderFolderVisits(openFolder);
                } else {
                    window.location.reload();
                }
                const nextHint =
                    status === "confirmed"
                        ? "Next step: add care/dispensing notes or click Complete when finished."
                        : status === "completed"
                          ? "Visit is now completed and locked. Next step: print Slip or click + Follow-Up if another visit is needed."
                          : "Visit marked cancelled. Next step: log a new visit or + Follow-Up if rebooked.";
                setFeedback("success", "Visit #" + id + " marked as " + status + ". " + nextHint);
            } catch {
                setFeedback(
                    "error",
                    "Network error while updating status. Next step: check connection and click " +
                        prevLabel +
                        " again."
                );
                target.textContent = prevLabel;
                target.disabled = false;
            }
        });
    </script>
</body>
</html>`;
}