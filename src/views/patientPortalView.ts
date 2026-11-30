import type { PatientSession } from "../services/patientService.js";
import type { ServiceRequestRecord } from "../services/requestService.js";
import type { BusinessType } from "../types/business.js";
import { getThemeTokens } from "./theme.js";
import { escapeHtml } from "./html.js";

export interface IssuedAccessSheet {
    pin: string;
    fullName: string;
    phoneE164: string;
    mode: "created" | "reset" | "custom";
    claimedCount: number;
}

function normalizeBasePath(basePath?: string): string {
    const raw = (basePath ?? "").trim();
    if (!raw || raw === "/") return "";
    return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

const EYE_OPEN_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_CLOSED_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

export function renderPatientPortalPage(params: {
    basePath?: string;
    businessType: BusinessType;
    businessName: string;
    businessPhone: string;
    businessAddress: string;
    patient: PatientSession | null;
    records: ServiceRequestRecord[];
    issuedSheet?: IssuedAccessSheet | null;
    loginError?: string | null;
    registerError?: string | null;
    resetError?: string | null;
    customPinError?: string | null;
}): string {
    const {
        basePath,
        businessType,
        businessName,
        businessPhone,
        businessAddress,
        patient,
        records,
        issuedSheet,
        loginError,
        registerError,
        resetError,
        customPinError,
    } = params;
    const prefix = normalizeBasePath(basePath);
    const homeHref = prefix || "/";
    const portalHref = `${prefix}/portal`;
    const staffHref = `${prefix}/staff`;
    const followUpBaseHref = `${prefix}/`;
    const theme = getThemeTokens(businessType);
    const isClinic = businessType === "clinic";
    const subjectNoun = isClinic ? "Patient" : "Customer";

    const badgeLabel =
        issuedSheet?.mode === "custom"
            ? "Updated PIN Sheet (Custom PIN)"
            : issuedSheet?.mode === "reset"
              ? "New Reset PIN Sheet"
              : "New PIN Sheet";

    const recommendationText =
        issuedSheet?.mode === "custom"
            ? "Your custom PIN is now active. All details below—including your updated PIN—reflect your current account. Print or save this updated sheet."
            : "We strongly recommend keeping your system-generated 6-digit PIN. If you choose to create your own 6 to 8 digit PIN after signing in, your generated details and PIN sheet will update to show your new PIN.";

    const accessSheetHtml = issuedSheet
        ? `
        <section class="access-sheet" id="access-sheet" role="status" aria-live="polite">
            <div class="sheet-top">
                <span class="sheet-badge">${escapeHtml(badgeLabel)}</span>
                <button type="button" class="print-btn" onclick="window.print()">Print PIN Sheet</button>
            </div>
            <h2>${escapeHtml(businessName)} — ${escapeHtml(subjectNoun)} Portal PIN</h2>
            <p class="muted">${escapeHtml(recommendationText)}</p>
            <div class="sheet-grid">
                <div><strong>${escapeHtml(subjectNoun)} Name:</strong> ${escapeHtml(issuedSheet.fullName)}</div>
                <div><strong>Phone Number:</strong> ${escapeHtml(issuedSheet.phoneE164)}</div>
                <div class="pin-row">
                    <strong>Your PIN:</strong>
                    <span class="pin-value" id="sheet-pin-text" data-pin="${escapeHtml(issuedSheet.pin)}" data-shown="0">${escapeHtml("•".repeat(issuedSheet.pin.length))}</span>
                    <button type="button" class="eye-toggle-btn" data-pin-target="sheet-pin-text" aria-label="Show PIN" title="Show or hide PIN">${EYE_OPEN_SVG}</button>
                </div>
            </div>
            <p class="sheet-note">
                ${
                    issuedSheet.claimedCount > 0
                        ? `Linked ${escapeHtml(issuedSheet.claimedCount)} existing visit record(s) to your account. Next step: review your visit timeline below${patient ? " or set a custom 6–8 digit PIN if preferred." : "."}`
                        : `Account ready. Next step: submit a request on the Home page or review your visits below${patient ? " (or customize your PIN below if you prefer your own 6–8 digits)." : "."}`
                }
            </p>
        </section>`
        : "";

    const authSectionHtml = !patient
        ? `
        <div class="auth-grid">
            <section class="card">
                <h2>Sign In (${escapeHtml(subjectNoun)})</h2>
                <p class="muted">Enter your registered phone number and 6 to 8 digit PIN to view your visits and staff notes.</p>
                ${loginError ? `<div class="error" role="alert">${escapeHtml(loginError)}</div>` : ""}
                <form method="POST" action="${escapeHtml(portalHref)}/login">
                    <label>
                        Phone Number
                        <input type="tel" name="phone" required placeholder="+254712345678" />
                    </label>
                    <label>
                        Your PIN (6–8 Digits)
                        <div class="pin-input-group">
                            <input type="password" name="pin" required minlength="6" maxlength="8" pattern="[0-9]{6,8}" inputmode="numeric" autocomplete="current-password" placeholder="6 to 8 digits" />
                            <button type="button" class="eye-toggle-btn" aria-label="Show PIN" title="Show or hide PIN">${EYE_OPEN_SVG}</button>
                        </div>
                    </label>
                    <button type="submit">View My Records</button>
                </form>
            </section>

            <section class="card">
                <h2>First Time? Create PIN</h2>
                <p class="muted">Enter your name and phone number. The system generates a 6-digit PIN for you at the top of your screen, and you can customize it once signed in if you wish.</p>
                ${registerError ? `<div class="error" role="alert">${escapeHtml(registerError)}</div>` : ""}
                <form method="POST" action="${escapeHtml(portalHref)}/register">
                    <label>
                        Full Name
                        <input type="text" name="full_name" required minlength="2" placeholder="Francis Mburu" />
                    </label>
                    <label>
                        Phone Number
                        <input type="tel" name="phone" required minlength="7" placeholder="+254712345678" />
                    </label>
                    <button type="submit">Generate My PIN</button>
                </form>
            </section>
        </div>

        <section class="card reset-card" id="reset-pin">
            <h2>Forgot PIN? Generate a Fresh PIN</h2>
            <p class="muted">Confirm your registered full name and phone number to issue a new 6-digit system PIN immediately.</p>
            ${resetError ? `<div class="error" role="alert">${escapeHtml(resetError)}</div>` : ""}
            <form method="POST" action="${escapeHtml(portalHref)}/reset-pin" class="reset-form">
                <label>
                    Registered Full Name
                    <input type="text" name="full_name" required minlength="2" placeholder="Francis Mburu" />
                </label>
                <label>
                    Registered Phone Number
                    <input type="tel" name="phone" required minlength="7" placeholder="+254712345678" />
                </label>
                <button type="submit" class="secondary-btn">Issue New PIN</button>
            </form>
        </section>`
        : "";

    const customPinSectionHtml = patient
        ? `
        <section class="card custom-pin-card" id="custom-pin">
            <h2>Optional: Set Your Own PIN (6–8 Digits)</h2>
            <p class="muted">
                You started with a system-generated PIN, which is recommended for strong security. If you prefer your own PIN, enter your current PIN and choose 6 to 8 digits—your PIN sheet will update with your changed details.
            </p>
            ${customPinError ? `<div class="error" role="alert">${escapeHtml(customPinError)}</div>` : ""}
            <form method="POST" action="${escapeHtml(portalHref)}/set-pin" class="custom-pin-form">
                <label>
                    Current PIN
                    <div class="pin-input-group">
                        <input type="password" name="current_pin" required minlength="6" maxlength="8" pattern="[0-9]{6,8}" inputmode="numeric" autocomplete="current-password" placeholder="Current PIN" />
                        <button type="button" class="eye-toggle-btn" aria-label="Show current PIN" title="Show or hide PIN">${EYE_OPEN_SVG}</button>
                    </div>
                </label>
                <label>
                    New Custom PIN (6–8 Digits)
                    <div class="pin-input-group">
                        <input type="password" name="new_pin" required minlength="6" maxlength="8" pattern="[0-9]{6,8}" inputmode="numeric" autocomplete="new-password" placeholder="6 to 8 digits" />
                        <button type="button" class="eye-toggle-btn" aria-label="Show new PIN" title="Show or hide PIN">${EYE_OPEN_SVG}</button>
                    </div>
                </label>
                <button type="submit" class="secondary-btn">Save My PIN &amp; Update Sheet</button>
            </form>
        </section>`
        : "";

    const recordsSectionHtml = patient
        ? `
        <section class="card">
            <div class="portal-header">
                <div>
                    <h2>${escapeHtml(patient.fullName)}</h2>
                    <p class="muted">${escapeHtml(patient.phoneE164)} &middot; ${escapeHtml(records.length)} record(s) found</p>
                </div>
                <div class="portal-actions">
                    <a class="link-btn" href="${escapeHtml(followUpBaseHref)}?follow_up_of=${records[0] ? escapeHtml(records[0].id) : ""}">Request Follow-Up</a>
                    <form method="POST" action="${escapeHtml(portalHref)}/logout" style="margin:0;">
                        <button type="submit" class="secondary-btn">Sign Out</button>
                    </form>
                </div>
            </div>

            ${
                records.length === 0
                    ? `<p class="muted">No visit records linked yet. Next step: submit a request on the <a href="${escapeHtml(homeHref)}">Home page</a> using ${escapeHtml(patient.phoneE164)}.</p>`
                    : `<div class="records-list">
                        ${records
                            .map(
                                (r) => `
                            <article class="record-item">
                                <div class="record-top">
                                    <div>
                                        <strong>${escapeHtml(r.preferred_date)}</strong> &middot;
                                        <span class="service-label">${escapeHtml(r.offering_name)}</span>
                                    </div>
                                    <span class="badge badge-${escapeHtml(r.status)}">${escapeHtml(r.status)}</span>
                                </div>
                                <div class="record-detail"><strong>Your Note:</strong> ${escapeHtml(r.notes || "-")}</div>
                                ${
                                    r.staff_notes
                                        ? `<div class="staff-note"><strong>Care / Dispensing Note:</strong>\n${escapeHtml(r.staff_notes)}</div>`
                                        : `<div class="muted" style="margin-top:6px;">No staff notes added yet. Next step: check back after your visit or request a follow-up.</div>`
                                }
                            </article>`
                            )
                            .join("")}
                    </div>`
            }
        </section>`
        : "";

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(subjectNoun)} Portal - ${escapeHtml(businessName)}</title>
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
            line-height: 1.5;
        }
        .topnav {
            background: var(--accent);
            color: #ffffff;
            padding: 14px 24px;
            border-bottom: 1px solid var(--accent-hover);
        }
        .topnav-inner {
            max-width: 960px;
            margin: 0 auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            flex-wrap: wrap;
        }
        .brand { font-weight: 700; font-size: 1rem; }
        .nav-links { display: flex; gap: 16px; }
        .nav-links a { color: #ffffff; text-decoration: none; font-size: 0.88rem; font-weight: 600; }
        .nav-links a:hover { text-decoration: underline; }
        .container {
            max-width: 960px;
            margin: 24px auto;
            padding: 0 20px 64px;
            display: grid;
            gap: 20px;
        }
        .access-sheet {
            background: var(--surface);
            border: 2px solid var(--accent);
            border-radius: 8px;
            padding: 20px 24px;
        }
        .sheet-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; }
        .sheet-badge {
            background: var(--action-soft);
            color: #9a3412;
            border: 1px solid #fed7aa;
            font-size: 0.74rem;
            font-weight: 700;
            text-transform: uppercase;
            padding: 3px 9px;
            border-radius: 999px;
        }
        .sheet-grid {
            display: flex;
            gap: 20px;
            flex-wrap: wrap;
            align-items: center;
            margin: 12px 0;
            padding: 12px 14px;
            background: var(--bg);
            border-radius: 6px;
            border: 1px solid var(--border);
        }
        .pin-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .pin-value {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 1.05rem;
            font-weight: 700;
            background: var(--accent-soft);
            color: var(--accent);
            border: 1px solid #99f6e4;
            padding: 3px 10px;
            border-radius: 5px;
            letter-spacing: 0.08em;
        }
        .sheet-note { margin: 8px 0 0; font-size: 0.86rem; font-weight: 600; color: var(--accent-hover); }
        .auth-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
            gap: 20px;
        }
        .card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-top: 3px solid var(--accent);
            border-radius: 8px;
            padding: 22px;
        }
        h2 { margin: 0 0 6px; font-size: 1.1rem; color: var(--accent); }
        .muted { color: var(--muted); font-size: 0.88rem; margin: 0 0 14px; }
        form { display: grid; gap: 12px; }
        .reset-form, .custom-pin-form { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); align-items: end; }
        label { display: grid; gap: 5px; font-size: 0.88rem; font-weight: 600; }
        input {
            width: 100%;
            padding: 9px 11px;
            border: 1px solid var(--border-strong);
            border-radius: 6px;
            background: var(--bg);
            color: var(--ink);
            font: inherit;
        }
        input:focus {
            outline: 2px solid var(--accent);
            outline-offset: 1px;
            border-color: var(--accent);
            background: var(--surface);
        }
        .pin-input-group {
            display: flex;
            align-items: stretch;
            border: 1px solid var(--border-strong);
            border-radius: 6px;
            overflow: hidden;
            background: var(--bg);
        }
        .pin-input-group:focus-within {
            outline: 2px solid var(--accent);
            outline-offset: 1px;
            border-color: var(--accent);
            background: var(--surface);
        }
        .pin-input-group input {
            border: none;
            border-radius: 0;
            background: transparent;
            flex: 1;
        }
        .pin-input-group input:focus {
            outline: none;
            background: transparent;
        }
        .eye-toggle-btn {
            background: var(--surface-muted);
            color: var(--ink);
            border: none;
            border-left: 1px solid var(--border);
            border-radius: 0;
            padding: 0 11px;
            min-width: 40px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
        }
        .eye-toggle-btn:hover {
            background: var(--accent-soft);
            color: var(--accent);
        }
        .pin-row .eye-toggle-btn {
            border: 1px solid #99f6e4;
            border-radius: 5px;
            padding: 4px 8px;
            min-width: auto;
            background: var(--accent-soft);
            color: var(--accent);
        }
        button {
            background: var(--action);
            color: #ffffff;
            border: none;
            border-radius: 6px;
            padding: 10px 16px;
            font: inherit;
            font-weight: 700;
            cursor: pointer;
            width: fit-content;
        }
        button:hover { background: var(--action-hover); }
        .secondary-btn, .print-btn {
            background: var(--accent-soft);
            color: var(--accent);
            border: 1px solid #99f6e4;
        }
        .secondary-btn:hover, .print-btn:hover { background: #ccfbf1; }
        .link-btn {
            display: inline-block;
            background: var(--action);
            color: #ffffff;
            text-decoration: none;
            font-size: 0.86rem;
            font-weight: 700;
            padding: 9px 14px;
            border-radius: 6px;
        }
        .link-btn:hover { background: var(--action-hover); }
        .error {
            background: var(--action-soft);
            border: 1px solid #fed7aa;
            color: #9a3412;
            border-radius: 6px;
            padding: 10px 12px;
            font-size: 0.86rem;
            font-weight: 600;
            margin-bottom: 12px;
        }
        .portal-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 14px;
            flex-wrap: wrap;
            padding-bottom: 14px;
            border-bottom: 1px solid var(--border);
        }
        .portal-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
        .records-list { display: grid; gap: 12px; margin-top: 16px; }
        .record-item {
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 14px 16px;
            background: var(--bg);
        }
        .record-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
        .service-label { color: var(--accent); font-weight: 700; }
        .record-detail { margin-top: 8px; font-size: 0.9rem; }
        .staff-note {
            margin-top: 8px;
            padding: 10px 12px;
            border-radius: 6px;
            background: var(--surface);
            border-left: 3px solid var(--accent);
            font-size: 0.86rem;
            white-space: pre-line;
        }
        .badge {
            padding: 3px 8px;
            border-radius: 999px;
            font-size: 0.72rem;
            font-weight: 700;
            text-transform: uppercase;
        }
        .badge-pending { background: var(--action-soft); color: #9a3412; border: 1px solid #fed7aa; }
        .badge-confirmed { background: var(--accent-soft); color: var(--accent); border: 1px solid #99f6e4; }
        .badge-completed { background: #dcfce7; color: #166534; }
        .badge-cancelled { background: #fee2e2; color: #991b1b; }
        .footer-note { font-size: 0.82rem; color: var(--muted); }
        @media print {
            .topnav, .print-btn, .portal-actions, .reset-card, .custom-pin-card, .auth-grid, .eye-toggle-btn { display: none !important; }
            body { background: #ffffff; }
            .access-sheet { border: 1px solid #000000; }
        }
    </style>
</head>
<body>
    <header class="topnav">
        <div class="topnav-inner">
            <span class="brand">${escapeHtml(businessName)}</span>
            <div class="nav-links">
                <a href="${escapeHtml(homeHref)}">Home &amp; Request Form</a>
                <a href="${escapeHtml(staffHref)}">Staff Desk</a>
            </div>
        </div>
    </header>

    <main class="container">
        ${accessSheetHtml}
        ${authSectionHtml}
        ${customPinSectionHtml}
        ${recordsSectionHtml}
        <div class="footer-note">
            <strong>${escapeHtml(businessName)}</strong> &middot; ${escapeHtml(businessAddress)} &middot; ${escapeHtml(businessPhone)}
        </div>
    </main>

    <script>
        const EYE_OPEN = ${JSON.stringify(EYE_OPEN_SVG).replaceAll("<", "\\u003c")};
        const EYE_CLOSED = ${JSON.stringify(EYE_CLOSED_SVG).replaceAll("<", "\\u003c")};

        document.querySelectorAll(".pin-input-group .eye-toggle-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                const group = btn.closest(".pin-input-group");
                const input = group ? group.querySelector("input") : null;
                if (!input) return;
                const reveal = input.type === "password";
                input.type = reveal ? "text" : "password";
                btn.innerHTML = reveal ? EYE_CLOSED : EYE_OPEN;
                btn.setAttribute("aria-label", reveal ? "Hide PIN" : "Show PIN");
            });
        });

        document.querySelectorAll("[data-pin-target]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const targetId = btn.getAttribute("data-pin-target");
                const targetEl = targetId ? document.getElementById(targetId) : null;
                if (!targetEl) return;
                const pinValue = targetEl.getAttribute("data-pin") || "";
                const shown = targetEl.getAttribute("data-shown") === "1";
                if (shown) {
                    targetEl.textContent = "•".repeat(Math.max(6, pinValue.length));
                    targetEl.setAttribute("data-shown", "0");
                    btn.innerHTML = EYE_OPEN;
                    btn.setAttribute("aria-label", "Show PIN");
                } else {
                    targetEl.textContent = pinValue;
                    targetEl.setAttribute("data-shown", "1");
                    btn.innerHTML = EYE_CLOSED;
                    btn.setAttribute("aria-label", "Hide PIN");
                }
            });
        });
    </script>
</body>
</html>`;
}