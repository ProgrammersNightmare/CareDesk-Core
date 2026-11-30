import type { BusinessType } from "../types/business.js";

export interface ThemeTokens {
    bg: string;
    surface: string;
    surfaceMuted: string;
    ink: string;
    muted: string;
    accent: string;
    accentHover: string;
    accentSoft: string;
    action: string;
    actionHover: string;
    actionSoft: string;
    border: string;
    borderStrong: string;
}

const CLINIC_THEME: ThemeTokens = {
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

const PHARMACY_THEME: ThemeTokens = {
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

export function getThemeTokens(businessType: BusinessType): ThemeTokens {
    return businessType === "clinic" ? CLINIC_THEME : PHARMACY_THEME;
}