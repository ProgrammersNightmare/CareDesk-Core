import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type StaffRole = "admin" | "attendant" | "it" | (string & {});

export interface StaffUserRecord {
    active: any;
    id: number;
    business_id: number;
    name: string;
    role: StaffRole;
    is_active: boolean;
    created_at: string;
}

export interface StaffSession {
    businessId: number;
    staffId: number;
    name: string;
    role: StaffRole;
    exp: number;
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

function normalizeRole(raw: unknown): StaffRole {
    const cleaned = String(raw ?? "")
        .trim()
        .toLowerCase();
    return cleaned || "attendant";
}

export class StaffAuthService {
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

    generateUniquePin(businessId: number): string {
        const existingHashes = (
            this.db
                .prepare("SELECT pin_hash FROM staff_users WHERE business_id = ?")
                .all(businessId) as Array<{ pin_hash: string }>
        ).map((r) => r.pin_hash);

        for (let attempt = 0; attempt < 80; attempt += 1) {
            const candidate = String(crypto.randomInt(1000, 10000));
            const collides = existingHashes.some((h) => this.verifyPin(candidate, h));
            if (!collides) return candidate;
        }
        return String(crypto.randomInt(10000, 99999));
    }

    listStaffMembers(businessId: number): StaffUserRecord[] {
        const rows = this.db
            .prepare(
                `SELECT id, business_id, name, role, is_active, created_at
                 FROM staff_users
                 WHERE business_id = ?
                 ORDER BY id ASC`
            )
            .all(businessId) as Array<Record<string, unknown>>;

        return rows.map((row) => ({
            id: Number(row.id),
            business_id: Number(row.business_id),
            name: String(row.name ?? ""),
            role: normalizeRole(row.role),
            is_active: Number(row.is_active) === 1,
            active: Number(row.is_active) === 1,
            created_at: String(row.created_at ?? ""),
        }));
    }

    createStaffMember(
        businessId: number,
        name: string,
        role: StaffRole,
        staffLimit: number
    ): { staff: StaffUserRecord; plainPin: string } {
        const cleanName = name.trim();
        if (cleanName.length < 2) {
            throw new Error("Staff name must be at least 2 characters.");
        }

        const cleanRole = normalizeRole(role);

        const activeCountRow = this.db
            .prepare(
                "SELECT COUNT(*) AS cnt FROM staff_users WHERE business_id = ? AND is_active = 1"
            )
            .get(businessId) as { cnt: number };

        if (Number(activeCountRow?.cnt ?? 0) >= staffLimit) {
            throw new Error(
                `Active staff limit (${staffLimit}) reached for this subscription tier. Upgrade tier or deactivate an inactive account.`
            );
        }

        const plainPin = this.generateUniquePin(businessId);
        const pinHash = this.hashPin(plainPin);

        const inserted = this.db
            .prepare(
                `INSERT INTO staff_users (business_id, name, role, pin_hash, is_active)
                 VALUES (?, ?, ?, ?, 1)`
            )
            .run(businessId, cleanName, cleanRole, pinHash);

        const id = Number(inserted.lastInsertRowid);
        const row = this.db
            .prepare("SELECT * FROM staff_users WHERE id = ? AND business_id = ?")
            .get(id, businessId) as Record<string, unknown>;

        return {
            plainPin,
            staff: {
                id: Number(row.id),
                business_id: Number(row.business_id),
                name: String(row.name),
                role: normalizeRole(row.role),
                is_active: Number(row.is_active) === 1,
                created_at: String(row.created_at ?? ""),
                active: Number(row.is_active) === 1,
            },
        };
    }

    resetStaffPin(
        businessId: number,
        staffId: number
    ): { staff: StaffUserRecord; plainPin: string } | null {
        const existing = this.db
            .prepare("SELECT * FROM staff_users WHERE id = ? AND business_id = ?")
            .get(staffId, businessId) as Record<string, unknown> | undefined;
        if (!existing) return null;

        const plainPin = this.generateUniquePin(businessId);
        const pinHash = this.hashPin(plainPin);

        this.db
            .prepare("UPDATE staff_users SET pin_hash = ? WHERE id = ? AND business_id = ?")
            .run(pinHash, staffId, businessId);

        return {
            plainPin,
            staff: {
                id: Number(existing.id),
                business_id: Number(existing.business_id),
                name: String(existing.name),
                role: normalizeRole(existing.role),
                is_active: Number(existing.is_active) === 1,
                created_at: String(existing.created_at ?? ""),
                active: Number(existing.is_active) === 1,
            },
        };
    }

    setStaffActive(businessId: number, staffId: number, isActive: boolean): boolean {
        const res = this.db
            .prepare("UPDATE staff_users SET is_active = ? WHERE id = ? AND business_id = ?")
            .run(isActive ? 1 : 0, staffId, businessId);
        return Number(res.changes ?? 0) > 0;
    }

    authenticateByPin(
        businessId: number,
        submittedPin: string,
        fallbackAdminPasskey: string
    ): { ok: true; session: StaffSession } | { ok: false } {
        const cleanPin = submittedPin.trim();
        if (!cleanPin) return { ok: false };

        const activeStaff = this.db
            .prepare(
                `SELECT id, business_id, name, role, pin_hash
                 FROM staff_users
                 WHERE business_id = ? AND is_active = 1
                 ORDER BY id ASC`
            )
            .all(businessId) as Array<Record<string, unknown>>;

        for (const row of activeStaff) {
            const hash = String(row.pin_hash ?? "");
            if (this.verifyPin(cleanPin, hash)) {
                return {
                    ok: true,
                    session: {
                        businessId,
                        staffId: Number(row.id),
                        name: String(row.name ?? "Staff"),
                        role: normalizeRole(row.role),
                        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12,
                    },
                };
            }
        }

        const cleanMaster = fallbackAdminPasskey.trim();
        if (cleanMaster && cleanPin === cleanMaster) {
            const firstAdmin = activeStaff.find((s) => normalizeRole(s.role) === "admin");
            return {
                ok: true,
                session: {
                    businessId,
                    staffId: firstAdmin ? Number(firstAdmin.id) : 0,
                    name: firstAdmin ? String(firstAdmin.name) : "Admin",
                    role: "admin",
                    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12,
                },
            };
        }

        return { ok: false };
    }

    signSession(session: StaffSession): string {
        const payload = toBase64Url(JSON.stringify(session));
        const sig = crypto
            .createHmac("sha256", this.signingSecret)
            .update(payload)
            .digest("hex");
        return `${payload}.${sig}`;
    }

    verifySession(token: string | undefined, expectedBusinessId: number): StaffSession | null {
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
            const parsed = JSON.parse(fromBase64Url(payload)) as Partial<StaffSession>;
            if (
                typeof parsed.businessId !== "number" ||
                parsed.businessId !== expectedBusinessId ||
                typeof parsed.exp !== "number" ||
                parsed.exp < Math.floor(Date.now() / 1000)
            ) {
                return null;
            }
            return {
                businessId: parsed.businessId,
                staffId: Number(parsed.staffId ?? 0),
                name: String(parsed.name ?? "Staff"),
                role: normalizeRole(parsed.role),
                exp: parsed.exp,
            };
        } catch {
            return null;
        }
    }
}