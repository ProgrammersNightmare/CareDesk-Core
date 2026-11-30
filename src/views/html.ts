export function escapeHtml(value: unknown): string {
    const safe = value === null || value === undefined ? "" : String(value);
    return safe
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}