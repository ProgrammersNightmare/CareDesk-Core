export function escapeHtml(value) {
    const safe = value === null || value === undefined ? "" : String(value);
    return safe
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}
//# sourceMappingURL=html.js.map