import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export interface PatientRecord {
    id: number;
    business_id: number;
    full_name: string;
    phone_e164: string;
    pin_reset_allowed: boolean;
    created_at: string;
}

export interface PatientSession {
    businessId: number;
    patientId: number;
    phoneE164: string;
    fullName: string;
    exp: number;
}

const PIN_REGEX = /^[0-9]{6,8}$/;

export function isValidPinFormat(pin: string): boolean {
    return PIN_REGEX.test(pin.trim());
}

export function normalizePhoneToE164(raw: string): string | null {
    const cleaned = raw.trim().replace(/[\s\-().]/g, "");
    if (!cleaned) return null;

    if (cleaned.startsWith("+")) {
        const digits = cleaned.slice(1);
        if (!/^\d{8,15}$/.test(digits)) return null;
        return `+${digits}`;
    }

    if (cleaned.startsWith("00")) {
        const digits = cleaned.slice(2);
        if (!/^\d{8,15}$/.test(digits)) return null;
        return `+${digits}`;
    }

    // Kenya local format 07XXXXXXXX or 01XXXXXXXX
    if (/^0[17]\d{8}$/.test(cleaned)) {
        return `+254${cleaned.slice(1)}`;
    }

    // Kenya without leading + (2547XXXXXXXX / 2541XXXXXXXX)
    if (/^254[17]\d{8}$/.test(cleaned)) {
        return `+${cleaned}`;
    }

    // General international digits without +
    if (/^\d{9,15}$/.test(cleaned)) {
        return `+${cleaned}`;
    }

    return null;
}

function normalizeNameForCompare(name: string): string {
    return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function toBase64Url(input: string): string {
    return Buffer.from(input, "utf-8")
        .toString("base64")
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/g, "");
}

function fromBase64Url(input: string): string {
    const normalized = input.replaceAll("-", "+").replaceAll("_", "/");
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + "=".repeat(padLength);
    return Buffer.from(padded, "base64").toString("utf-8");
}

export class PatientService {
    constructor(
        private readonly db: DatabaseSync,
        private readonly signingSecret: string
    ) {}

    hashPin(plainPin: string): string {
        const clean = plainPin.trim();
        const salt = crypto.randomBytes(16).toString("hex");
        const derived = crypto.scryptSync(clean, salt, 32).toString("hex");
        return `${salt}:${derived}`;
    }

    verifyPin(plainPin: string, storedHash: string): boolean {
        const clean = plainPin.trim();
        if (!clean || !storedHash || !storedHash.includes(":")) return false;
        const [salt, expectedHex] = storedHash.split(":");
        if (!salt || !expectedHex) return false;
        const derived = crypto.scryptSync(clean, salt, 32).toString("hex");
        const a = Buffer.from(derived, "hex");
        const b = Buffer.from(expectedHex, "hex");
        if (a.length !== b.length) return false;
        return crypto.timingSafeEqual(a, b);
    }

    private generatePin(length = 6): string {
        const clamped = Math.min(8, Math.max(6, Math.floor(length)));
        const min = 10 ** (clamped - 1);
        const max = 10 ** clamped;
        return String(crypto.randomInt(min, max));
    }

    private claimMatchingRequests(businessId: number, phoneE164: string): number {
        const rows = this.db
            .prepare("SELECT id, customer_phone FROM service_requests WHERE business_id = ?")
            .all(businessId) as Array<{ id: number; customer_phone: string }>;

        let count = 0;
        const updateStmt = this.db.prepare(
            "UPDATE service_requests SET customer_phone = ? WHERE id = ? AND business_id = ?"
        );

        for (const row of rows) {
            const norm = normalizePhoneToE164(String(row.customer_phone ?? ""));
            if (norm === phoneE164) {
                count += 1;
                if (row.customer_phone !== phoneE164) {
                    updateStmt.run(phoneE164, Number(row.id), businessId);
                }
            }
        }
        return count;
    }

    registerPatient(
        businessId: number,
        input: { fullName: string; rawPhone: string }
    ):
        | { ok: true; patient: PatientRecord; generatedPin: string; claimedCount: number }
        | { ok: false; error: string } {
        const fullName = input.fullName.trim().replace(/\s+/g, " ");
        if (fullName.length < 2) {
            return { ok: false, error: "Enter your full name (at least 2 characters)." };
        }

        const phoneE164 = normalizePhoneToE164(input.rawPhone);
        if (!phoneE164) {
            return {
                ok: false,
                error: "Enter a valid phone number (e.g. +254712345678 or 0712345678).",
            };
        }

        const existing = this.db
            .prepare("SELECT id FROM patients WHERE business_id = ? AND phone_e164 = ? LIMIT 1")
            .get(businessId, phoneE164) as { id: number } | undefined;

        if (existing) {
            return {
                ok: false,
                error: "This phone number already has a portal account here. Sign in with your PIN or use Reset PIN.",
            };
        }

        const generatedPin = this.generatePin(6);
        const pinHash = this.hashPin(generatedPin);

        const inserted = this.db
            .prepare(
                `INSERT INTO patients (business_id, full_name, phone_e164, pin_hash, pin_reset_allowed)
                 VALUES (?, ?, ?, ?, 0)`
            )
            .run(businessId, fullName, phoneE164, pinHash);

        const patientId = Number(inserted.lastInsertRowid);
        const claimedCount = this.claimMatchingRequests(businessId, phoneE164);

        const row = this.db
            .prepare("SELECT * FROM patients WHERE id = ? AND business_id = ?")
            .get(patientId, businessId) as Record<string, unknown>;

        return {
            ok: true,
            generatedPin,
            claimedCount,
            patient: {
                id: Number(row.id),
                business_id: Number(row.business_id),
                full_name: String(row.full_name),
                phone_e164: String(row.phone_e164),
                pin_reset_allowed: Number(row.pin_reset_allowed ?? 0) === 1,
                created_at: String(row.created_at ?? ""),
            },
        };
    }

    authenticatePatient(
        businessId: number,
        rawPhone: string,
        pin: string
    ): { ok: true; session: PatientSession } | { ok: false; error: string } {
        const phoneE164 = normalizePhoneToE164(rawPhone);
        if (!phoneE164) {
            return {
                ok: false,
                error: "Enter a valid phone number (e.g. +254712345678 or 0712345678).",
            };
        }

        const cleanPin = pin.trim();
        if (!cleanPin) {
            return { ok: false, error: "Enter your 6 to 8 digit portal PIN." };
        }
        if (!isValidPinFormat(cleanPin)) {
            return { ok: false, error: "Portal PIN must be 6 to 8 digits." };
        }

        const row = this.db
            .prepare("SELECT * FROM patients WHERE business_id = ? AND phone_e164 = ? LIMIT 1")
            .get(businessId, phoneE164) as Record<string, unknown> | undefined;

        if (!row) {
            return {
                ok: false,
                error: "No portal account found for this phone number. Create one below first.",
            };
        }

        if (!this.verifyPin(cleanPin, String(row.pin_hash ?? ""))) {
            return {
                ok: false,
                error: "Incorrect PIN. Try again or use Reset PIN below.",
            };
        }

        return {
            ok: true,
            session: {
                businessId,
                patientId: Number(row.id),
                phoneE164: String(row.phone_e164),
                fullName: String(row.full_name),
                exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
            },
        };
    }

    setCustomPin(
        businessId: number,
        patientId: number,
        input: { currentPin: string; newPin: string }
    ):
        | { ok: true; pin: string; fullName: string; phoneE164: string; claimedCount: number }
        | { ok: false; error: string } {
        const currentPin = input.currentPin.trim();
        const newPin = input.newPin.trim();

        if (!isValidPinFormat(currentPin)) {
            return { ok: false, error: "Enter your current 6 to 8 digit PIN." };
        }
        if (!isValidPinFormat(newPin)) {
            return { ok: false, error: "New PIN must be 6 to 8 numeric digits." };
        }

        const row = this.db
            .prepare("SELECT * FROM patients WHERE id = ? AND business_id = ? LIMIT 1")
            .get(patientId, businessId) as Record<string, unknown> | undefined;

        if (!row) {
            return { ok: false, error: "Portal account not found." };
        }

        if (!this.verifyPin(currentPin, String(row.pin_hash ?? ""))) {
            return { ok: false, error: "Your current PIN is incorrect." };
        }

        const newHash = this.hashPin(newPin);
        this.db
            .prepare("UPDATE patients SET pin_hash = ?, pin_reset_allowed = 0 WHERE id = ? AND business_id = ?")
            .run(newHash, patientId, businessId);

        const phoneE164 = String(row.phone_e164);
        const claimedCount = this.claimMatchingRequests(businessId, phoneE164);

        return {
            ok: true,
            pin: newPin,
            fullName: String(row.full_name),
            phoneE164,
            claimedCount,
        };
    }

    flagPatientPinResetByStaff(
        businessId: number,
        rawPhone: string
    ): { ok: true; fullName: string; phoneE164: string } | { ok: false; error: string } {
        const phoneE164 = normalizePhoneToE164(rawPhone);
        if (!phoneE164) {
            return { ok: false, error: "Enter a valid patient/customer phone number." };
        }

        const row = this.db
            .prepare("SELECT id, full_name FROM patients WHERE business_id = ? AND phone_e164 = ? LIMIT 1")
            .get(businessId, phoneE164) as { id: number; full_name: string } | undefined;

        if (!row) {
            return {
                ok: false,
                error: `No portal account found for ${phoneE164}. Ask them to create their portal PIN first.`,
            };
        }

        this.db
            .prepare("UPDATE patients SET pin_reset_allowed = 1 WHERE id = ? AND business_id = ?")
            .run(Number(row.id), businessId);

        return {
            ok: true,
            fullName: String(row.full_name),
            phoneE164,
        };
    }

    resetPatientPinWithGeneratedCode(
        businessId: number,
        input: { fullName: string; rawPhone: string }
    ):
        | { ok: true; session: PatientSession; generatedPin: string; claimedCount: number }
        | { ok: false; error: string } {
        const submittedName = normalizeNameForCompare(input.fullName);
        if (submittedName.length < 2) {
            return { ok: false, error: "Enter your full name to verify your identity." };
        }

        const phoneE164 = normalizePhoneToE164(input.rawPhone);
        if (!phoneE164) {
            return {
                ok: false,
                error: "Enter a valid phone number (e.g. +254712345678 or 0712345678).",
            };
        }

        const row = this.db
            .prepare("SELECT * FROM patients WHERE business_id = ? AND phone_e164 = ? LIMIT 1")
            .get(businessId, phoneE164) as Record<string, unknown> | undefined;

        if (!row) {
            const requests = this.db
                .prepare("SELECT customer_name, customer_phone FROM service_requests WHERE business_id = ?")
                .all(businessId) as Array<{ customer_name: string; customer_phone: string }>;

            const matchedReq = requests.find((r) => {
                const normP = normalizePhoneToE164(String(r.customer_phone ?? ""));
                const normN = normalizeNameForCompare(String(r.customer_name ?? ""));
                return normP === phoneE164 && normN === submittedName;
            });

            if (matchedReq) {
                const created = this.registerPatient(businessId, {
                    fullName: String(matchedReq.customer_name),
                    rawPhone: phoneE164,
                });
                if (created.ok) {
                    return {
                        ok: true,
                        generatedPin: created.generatedPin,
                        claimedCount: created.claimedCount,
                        session: {
                            businessId,
                            patientId: created.patient.id,
                            phoneE164: created.patient.phone_e164,
                            fullName: created.patient.full_name,
                            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
                        },
                    };
                }
            }

            return {
                ok: false,
                error: "No portal account matches this phone number. Use Create Portal PIN to register.",
            };
        }

        const storedName = normalizeNameForCompare(String(row.full_name ?? ""));
        if (storedName !== submittedName) {
            return {
                ok: false,
                error: "The full name does not match the name registered with this phone number.",
            };
        }

        const generatedPin = this.generatePin(6);
        const pinHash = this.hashPin(generatedPin);
        const patientId = Number(row.id);

        this.db
            .prepare(
                `UPDATE patients
                 SET pin_hash = ?, pin_reset_allowed = 0
                 WHERE id = ? AND business_id = ?`
            )
            .run(pinHash, patientId, businessId);

        const claimedCount = this.claimMatchingRequests(businessId, phoneE164);

        return {
            ok: true,
            generatedPin,
            claimedCount,
            session: {
                businessId,
                patientId,
                phoneE164: String(row.phone_e164),
                fullName: String(row.full_name),
                exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
            },
        };
    }

    signSession(session: PatientSession): string {
        const payload = toBase64Url(JSON.stringify(session));
        const sig = crypto
            .createHmac("sha256", this.signingSecret)
            .update(payload)
            .digest("hex");
        return `${payload}.${sig}`;
    }

    verifySession(token: string | undefined, expectedBusinessId: number): PatientSession | null {
        if (!token || !token.includes(".")) return null;
        const [payload, sig] = token.split(".");
        if (!payload || !sig) return null;

        const expectedSig = crypto
            .createHmac("sha256", this.signingSecret)
            .update(payload)
            .digest("hex");

        const a = Buffer.from(sig, "utf-8");
        const b = Buffer.from(expectedSig, "utf-8");
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

        try {
            const parsed = JSON.parse(fromBase64Url(payload)) as Partial<PatientSession>;
            if (
                typeof parsed.businessId !== "number" ||
                parsed.businessId !== expectedBusinessId ||
                typeof parsed.patientId !== "number" ||
                typeof parsed.exp !== "number" ||
                parsed.exp < Math.floor(Date.now() / 1000)
            ) {
                return null;
            }
            return {
                businessId: parsed.businessId,
                patientId: parsed.patientId,
                phoneE164: String(parsed.phoneE164 ?? ""),
                fullName: String(parsed.fullName ?? ""),
                exp: parsed.exp,
            };
        } catch {
            return null;
        }
    }
}