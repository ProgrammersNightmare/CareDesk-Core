export type BusinessType = "clinic" | "chemist" | "dispensary" | "hospital";

export type RequestStatus = "pending" | "confirmed" | "completed" | "cancelled";

export interface BusinessOffering {
    name: string;
    description: string;
    turnaroundLabel: string;
}

export interface BusinessConfig {
    businessType: BusinessType;
    businessName: string;
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
    hours: string;
    requestLabel: string;
    offerings: BusinessOffering[];
}

export function normalizeBusinessType(raw: unknown): BusinessType {
    if (raw === "chemist") return "chemist";
    if (raw === "dispensary") return "dispensary";
    if (raw === "hospital") return "hospital";
    return "clinic";
}