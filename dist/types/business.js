export function normalizeBusinessType(raw) {
    if (raw === "chemist")
        return "chemist";
    if (raw === "dispensary")
        return "dispensary";
    if (raw === "hospital")
        return "hospital";
    return "clinic";
}
//# sourceMappingURL=business.js.map