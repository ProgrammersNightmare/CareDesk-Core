import type { BusinessType } from "../types/business.js";
import type { ServiceRequestRecord } from "../services/requestService.js";
import { getThemeTokens } from "./theme.js";
import { escapeHtml } from "./html.js";

export interface ReceiptThreadEntry {
    record: ServiceRequestRecord;
    threadCode: string;
}

function normalizeBasePath(basePath?: string): string {
    const raw = (basePath ?? "").trim();
    if (!raw || raw === "/") return "";
    return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

export function renderCounterReceiptPage(params: {
    basePath?: string;
    businessType: BusinessType;
    businessName: string;
    businessPhone: string;
    businessAddress: string;
    businessHours: string;
    issuedByStaff: string;
    record: ServiceRequestRecord;
    recordThreadCode: string;
    threadEntries: ReceiptThreadEntry[];
}): string {
    const {
        basePath,
        businessType,
        businessName,
        businessPhone,
        businessAddress,
        businessHours,
        issuedByStaff,
        record,
        threadEntries,
    } = params;
    const prefix = normalizeBasePath(basePath);
    const staffHref = `${prefix}/staff`;
    const theme = getThemeTokens(businessType);
    const isClinic = businessType === "clinic";
    const slipTitle = isClinic ? "Clinic Visit Slip" : "Pharmacy Service Slip";
    const stampLabel =
        record.status === "completed"
            ? isClinic
                ? "ATTENDED & VERIFIED"
                : "DISPENSED & VERIFIED"
            : isClinic
              ? "CLINIC RECORD"
              : "PHARMACY RECORD";
    const phoneDisplay =
        record.customer_phone === "WALK-IN-NO-PHONE"
            ? "No phone (walk-in)"
            : record.customer_phone;

    const historyItemsHtml = threadEntries
        .map(({ record: item }) => {
            const isCurrent = item.id === record.id;
            return `
            <div class="thread-node ${isCurrent ? "current-node" : ""}">
                <div class="node-top">
                    <div class="node-title">
                        <span class="visit-date">${escapeHtml(item.preferred_date)}</span>
                        <span class="visit-service">${escapeHtml(item.offering_name)}</span>
                        ${isCurrent ? `<span class="this-badge">Selected Visit</span>` : ""}
                    </div>
                    <div class="node-meta-right">
                        <span><strong>Status:</strong> ${escapeHtml(item.status.toUpperCase())}</span>
                        <span><strong>Staff:</strong> ${escapeHtml(item.updated_by || "-")}</span>
                    </div>
                </div>
                <div class="node-detail"><strong>Patient / Counter Note:</strong> ${escapeHtml(item.notes || "None")}</div>
                <div class="node-detail"><strong>Care / Dispensing Note:</strong> ${escapeHtml(item.staff_notes || "None")}</div>
            </div>
        `;
        })
        .join("\n");

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Slip - ${escapeHtml(record.customer_name)} - ${escapeHtml(businessName)}</title>
    <style>
        :root {
            --bg: ${theme.bg};
            --surface: ${theme.surface};
            --surface-muted: ${theme.surfaceMuted};
            --ink: ${theme.ink};
            --muted: ${theme.muted};
            --accent: ${theme.accent};
            --accent-soft: ${theme.accentSoft};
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
            -webkit-font-smoothing: antialiased;
        }
        .topbar {
            background: var(--surface);
            border-bottom: 1px solid var(--border);
            padding: 14px 22px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            flex-wrap: wrap;
        }
        .topbar a { color: var(--accent); text-decoration: none; font-weight: 600; font-size: 0.9rem; }
        .topbar a:hover { text-decoration: underline; }
        .print-btn {
            background: var(--accent);
            color: #ffffff;
            border: none;
            border-radius: 6px;
            padding: 9px 16px;
            font: inherit;
            font-size: 0.88rem;
            font-weight: 600;
            cursor: pointer;
        }
        .sheet {
            max-width: 760px;
            margin: 28px auto;
            padding: 0 18px 56px;
        }
        .slip {
            background: var(--surface);
            border: 1px solid var(--border-strong);
            border-top: 4px solid var(--accent);
            border-radius: 8px;
            padding: 26px;
            display: grid;
            gap: 18px;
        }
        .slip-head {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 16px;
            border-bottom: 1px solid var(--border);
            padding-bottom: 16px;
            flex-wrap: wrap;
        }
        .tag {
            display: inline-block;
            font-size: 0.72rem;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            background: var(--accent-soft);
            color: var(--accent);
            padding: 3px 9px;
            border-radius: 999px;
            margin-bottom: 6px;
        }
        h1 { margin: 0 0 4px; font-size: 1.35rem; letter-spacing: -0.01em; }
        h2 { margin: 0 0 10px; font-size: 1rem; font-weight: 700; }
        .muted { color: var(--muted); font-size: 0.84rem; margin: 2px 0 0; }
        .official-stamp {
            border: 2px solid var(--accent);
            border-radius: 6px;
            padding: 10px 14px;
            min-width: 210px;
            text-align: center;
            background: var(--surface);
        }
        .stamp-status {
            font-size: 0.74rem;
            font-weight: 800;
            letter-spacing: 0.06em;
            color: var(--accent);
            text-transform: uppercase;
            border-bottom: 1px dashed var(--border-strong);
            padding-bottom: 4px;
            margin-bottom: 5px;
        }
        .stamp-org { font-size: 0.86rem; font-weight: 800; color: var(--ink); }
        .stamp-sub { font-size: 0.75rem; color: var(--muted); font-variant-numeric: tabular-nums; margin-top: 2px; }
        .summary-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 12px;
            background: var(--surface-muted);
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 14px;
        }
        dt { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); font-weight: 700; }
        dd { margin: 3px 0 0; font-size: 0.92rem; font-weight: 700; }
        .thread-chain {
            display: grid;
            gap: 10px;
            border-left: 2px solid var(--border-strong);
            padding-left: 14px;
            margin-top: 8px;
        }
        .thread-node {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 12px 14px;
            font-size: 0.88rem;
        }
        .current-node {
            border-color: var(--accent);
            border-left: 4px solid var(--accent);
        }
        .node-top {
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 8px;
            margin-bottom: 6px;
        }
        .node-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .visit-date { font-weight: 800; color: var(--ink); font-variant-numeric: tabular-nums; }
        .visit-service { font-weight: 700; color: var(--accent); font-size: 0.88rem; }
        .this-badge {
            font-size: 0.7rem;
            font-weight: 700;
            text-transform: uppercase;
            background: var(--accent-soft);
            color: var(--accent);
            padding: 1px 7px;
            border-radius: 999px;
        }
        .node-meta-right {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
            font-size: 0.8rem;
            color: var(--muted);
            font-variant-numeric: tabular-nums;
        }
        .node-detail { margin-top: 4px; white-space: pre-line; font-size: 0.86rem; }
        .signoff-row {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 18px;
            border-top: 1px solid var(--border);
            padding-top: 16px;
        }
        .signoff-box {
            border-bottom: 1px solid var(--border-strong);
            padding-bottom: 6px;
            min-height: 44px;
            display: flex;
            flex-direction: column;
            justify-content: flex-end;
        }
        .signer-name { font-weight: 700; font-size: 0.9rem; }
        .foot {
            font-size: 0.8rem;
            color: var(--muted);
            display: flex;
            justify-content: space-between;
            gap: 10px;
            flex-wrap: wrap;
        }
        @media print {
            .topbar { display: none !important; }
            body { background: #ffffff; }
            .sheet { margin: 0; padding: 0; max-width: 100%; }
            .slip { border: 1px solid #000000; border-top: 4px solid #000000; }
        }
    </style>
</head>
<body>
    <header class="topbar">
        <a href="${escapeHtml(staffHref)}">&larr; Back to Staff Desk</a>
        <button type="button" class="print-btn" onclick="window.print()">Print Slip</button>
    </header>
    <main class="sheet">
        <article class="slip">
            <div class="slip-head">
                <div>
                    <span class="tag">${escapeHtml(slipTitle)}</span>
                    <h1>${escapeHtml(businessName)}</h1>
                    <p class="muted">${escapeHtml(businessAddress)} &middot; ${escapeHtml(businessPhone)}</p>
                    <p class="muted">Hours: ${escapeHtml(businessHours)}</p>
                </div>
                <div class="official-stamp" aria-label="Official stamp">
                    <div class="stamp-status">${escapeHtml(stampLabel)}</div>
                    <div class="stamp-org">${escapeHtml(businessName)}</div>
                    <div class="stamp-sub">${escapeHtml(record.preferred_date)} &middot; ${escapeHtml(record.status.toUpperCase())}</div>
                </div>
            </div>

            <dl class="summary-grid">
                <div>
                    <dt>Name</dt>
                    <dd>${escapeHtml(record.customer_name)}</dd>
                </div>
                <div>
                    <dt>Phone</dt>
                    <dd>${escapeHtml(phoneDisplay)}</dd>
                </div>
                <div>
                    <dt>Visit Date</dt>
                    <dd>${escapeHtml(record.preferred_date)}</dd>
                </div>
                <div>
                    <dt>Status</dt>
                    <dd>${escapeHtml(record.status.toUpperCase())}</dd>
                </div>
            </dl>

            <section>
                <h2>Visit History (${escapeHtml(threadEntries.length)} ${threadEntries.length === 1 ? "Entry" : "Entries"})</h2>
                <div class="thread-chain">${historyItemsHtml}</div>
            </section>

            <div class="signoff-row">
                <div>
                    <dt>Authorized / Handled By</dt>
                    <div class="signoff-box">
                        <span class="signer-name">${escapeHtml(record.updated_by || issuedByStaff)}</span>
                    </div>
                </div>
                <div>
                    <dt>Issued At Counter By</dt>
                    <div class="signoff-box">
                        <span class="signer-name">${escapeHtml(issuedByStaff)}</span>
                    </div>
                </div>
            </div>

            <div class="foot">
                <span>Ask for your record by name (and phone if needed) on future visits.</span>
                <span>Date: ${escapeHtml(record.preferred_date)}</span>
            </div>
        </article>
    </main>
</body>
</html>`;
}