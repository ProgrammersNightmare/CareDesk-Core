const CLINIC_THEME = {
    bg: "#F8FAFC",
    surface: "#FFFFFF",
    surfaceMuted: "#F1F5F9",
    ink: "#0F172A",
    muted: "#475569",
    accent: "#0F766E",
    accentHover: "#115E59",
    accentSoft: "#F0FDFA",
    action: "#F97316",
    actionHover: "#EA580C",
    actionSoft: "#FFF7ED",
    border: "#E2E8F0",
    borderStrong: "#CBD5E1",
};
const PHARMACY_THEME = {
    bg: "#F8FAFC",
    surface: "#FFFFFF",
    surfaceMuted: "#F1F5F9",
    ink: "#0F172A",
    muted: "#475569",
    accent: "#0F766E",
    accentHover: "#115E59",
    accentSoft: "#F0FDFA",
    action: "#F97316",
    actionHover: "#EA580C",
    actionSoft: "#FFF7ED",
    border: "#E2E8F0",
    borderStrong: "#CBD5E1",
};
export function getThemeTokens(businessType) {
    return businessType === "clinic" ? CLINIC_THEME : PHARMACY_THEME;
}
//# sourceMappingURL=theme.js.map