import type { BusinessType } from "../types/business.js";
import { getThemeTokens } from "./theme.js";
import { escapeHtml } from "./html.js";

function normalizeBasePath(basePath?: string): string {
    const raw = (basePath ?? "").trim();
    if (!raw || raw === "/") return "";
    return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

export function renderStaffLockPage(params: {
    basePath?: string;
    businessType: BusinessType;
    businessName: string;
    errorMessage?: string | null;
}): string {
    const { basePath, businessType, businessName, errorMessage } = params;
    const prefix = normalizeBasePath(basePath);
    const homeHref = prefix || "/";
    const portalHref = `${prefix}/portal`;
    const unlockHref = `${prefix}/staff/unlock`;
    const theme = getThemeTokens(businessType);
    const errorHtml = errorMessage
        ? `<div class="error" role="alert">${escapeHtml(errorMessage)}</div>`
        : "";

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Staff Desk Locked - ${escapeHtml(businessName)}</title>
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
            min-height: 100vh;
            display: grid;
            grid-template-rows: auto 1fr;
        }
        .topbar {
            background: var(--accent);
            color: #ffffff;
            padding: 14px 24px;
            border-bottom: 1px solid var(--accent-hover);
        }
        .topbar-inner {
            max-width: 960px;
            margin: 0 auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            flex-wrap: wrap;
        }
        .brand { font-weight: 700; font-size: 0.98rem; }
        .top-links { display: flex; gap: 16px; }
        .top-links a { color: #ffffff; text-decoration: none; font-size: 0.86rem; font-weight: 600; }
        .top-links a:hover { text-decoration: underline; }
        .main-wrap {
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px 16px;
        }
        .card {
            width: 100%;
            max-width: 400px;
            background: var(--surface);
            border: 1px solid var(--border);
            border-top: 4px solid var(--accent);
            border-radius: 8px;
            padding: 28px;
        }
        .badge {
            display: inline-block;
            background: var(--accent-soft);
            color: var(--accent);
            border: 1px solid #99f6e4;
            font-size: 0.72rem;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            padding: 3px 9px;
            border-radius: 999px;
        }
        h1 { margin: 10px 0 6px; font-size: 1.3rem; color: var(--accent); }
        .muted { color: var(--muted); font-size: 0.9rem; margin: 0 0 18px; }
        label { display: grid; gap: 6px; font-size: 0.9rem; font-weight: 600; margin-bottom: 14px; }
        input {
            width: 100%;
            padding: 10px 12px;
            border: 1px solid var(--border-strong);
            border-radius: 6px;
            background: var(--bg);
            color: var(--ink);
            font: inherit;
            letter-spacing: 0.08em;
        }
        input:focus {
            outline: 2px solid var(--accent);
            outline-offset: 1px;
            border-color: var(--accent);
            background: var(--surface);
        }
        button {
            width: 100%;
            background: var(--action);
            color: #ffffff;
            border: none;
            border-radius: 6px;
            padding: 11px 16px;
            font: inherit;
            font-weight: 700;
            cursor: pointer;
        }
        button:hover { background: var(--action-hover); }
        .error {
            background: var(--action-soft);
            border: 1px solid #fed7aa;
            color: #9a3412;
            border-radius: 6px;
            padding: 10px 12px;
            font-size: 0.86rem;
            font-weight: 600;
            margin-bottom: 14px;
        }
    </style>
</head>
<body>
    <header class="topbar">
        <div class="topbar-inner">
            <span class="brand">${escapeHtml(businessName)}</span>
            <div class="top-links">
                <a href="${escapeHtml(homeHref)}">Home</a>
                <a href="${escapeHtml(portalHref)}">Patient Portal</a>
            </div>
        </div>
    </header>
    <div class="main-wrap">
        <main class="card">
            <span class="badge">Staff Desk</span>
            <h1>Staff PIN Required</h1>
            <p class="muted">Enter your staff PIN to open patient folders, log counter entries, and update statuses.</p>
            ${errorHtml}
            <form method="POST" action="${escapeHtml(unlockHref)}">
                <label>
                    Staff PIN
                    <input type="password" name="passkey" required autofocus autocomplete="off" placeholder="Enter your PIN" />
                </label>
                <button type="submit">Unlock Staff Desk</button>
            </form>
        </main>
    </div>
</body>
</html>`;
}