import type { DatabaseSync } from "node:sqlite";
import type { RequestStatus } from "../types/business.js";
import { normalizePhoneToE164 } from "./patientService.js";

export interface ServiceRequestRecord {
    updated_by: string;
    id: number;
    business_id: number;
    customer_name: string;
    customer_phone: string;
    offering_name: string;
    preferred_date: string;
    notes: string | null;
    status: RequestStatus;
    staff_notes: string | null;
    follow_up_of_id: number | null;
    created_at: string;
    updated_at: string;
}

export interface CreateRequestInput {
    customer_name: string;
    customer_phone: string;
    offering_name: string;
    preferred_date: string;
    notes?: string | null;
    follow_up_of_id?: number | null;
}

export const VALID_REQUEST_STATUSES = new Set<RequestStatus>([
    "pending",
    "confirmed",
    "completed",
    "cancelled",
]);

const TERMINAL_STATUSES = new Set<RequestStatus>(["completed", "cancelled"]);

function normalizeStatus(raw: unknown): RequestStatus {
    if (raw === "confirmed") return "confirmed";
    if (raw === "completed") return "completed";
    if (raw === "cancelled") return "cancelled";
    return "pending";
}

function normalizeRequestRow(raw: Record<string, unknown>): ServiceRequestRecord {
    return {
        updated_by: String(raw.updated_by ?? ""),
        id: Number(raw.id),
        business_id: Number(raw.business_id ?? 1),
        customer_name: String(raw.customer_name ?? ""),
        customer_phone: String(raw.customer_phone ?? ""),
        offering_name: String(raw.offering_name ?? ""),
        preferred_date: String(raw.preferred_date ?? ""),
        notes: raw.notes === null || raw.notes === undefined ? null : String(raw.notes),
        status: normalizeStatus(raw.status),
        staff_notes:
            raw.staff_notes === null || raw.staff_notes === undefined
                ? null
                : String(raw.staff_notes),
        follow_up_of_id:
            raw.follow_up_of_id === null || raw.follow_up_of_id === undefined
                ? null
                : Number(raw.follow_up_of_id),
        created_at: String(raw.created_at ?? ""),
        updated_at: String(raw.updated_at ?? ""),
    };
}

export function validateCreateRequest(
    body: unknown,
    options: { allowWalkInNoPhone?: boolean } = {}
): { ok: true; data: CreateRequestInput } | { ok: false; error: string } {
    if (!body || typeof body !== "object") {
        return { ok: false, error: "Request body must be a valid object." };
    }

    const raw = body as Record<string, unknown>;
    const customerName = typeof raw.customer_name === "string" ? raw.customer_name.trim() : "";
    const rawPhone = typeof raw.customer_phone === "string" ? raw.customer_phone.trim() : "";
    const offeringName = typeof raw.offering_name === "string" ? raw.offering_name.trim() : "";
    const preferredDate = typeof raw.preferred_date === "string" ? raw.preferred_date.trim() : "";
    const rawNotes = typeof raw.notes === "string" ? raw.notes.trim() : "";
    const rawFollowUp = raw.follow_up_of_id;

    if (customerName.length < 2) {
        return { ok: false, error: "Customer name must be at least 2 characters." };
    }

    let customerPhone = "";
    if (!rawPhone && options.allowWalkInNoPhone) {
        customerPhone = "WALK-IN-NO-PHONE";
    } else {
        const normalized = normalizePhoneToE164(rawPhone);
        if (!normalized) {
            return {
                ok: false,
                error: "Enter a valid phone number (for example +254712345678 or 0712345678).",
            };
        }
        customerPhone = normalized;
    }

    if (!offeringName) {
        return { ok: false, error: "Please select a service or inquiry option." };
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate)) {
        return { ok: false, error: "Preferred date must be in YYYY-MM-DD format." };
    }

    let followUpId: number | null = null;
    if (rawFollowUp !== undefined && rawFollowUp !== null && String(rawFollowUp).trim() !== "") {
        const parsed = Number(rawFollowUp);
        if (!Number.isInteger(parsed) || parsed <= 0) {
            return { ok: false, error: "Follow-up reference ID must be a positive integer." };
        }
        followUpId = parsed;
    }

    return {
        ok: true,
        data: {
            customer_name: customerName,
            customer_phone: customerPhone,
            offering_name: offeringName,
            preferred_date: preferredDate,
            notes: rawNotes || null,
            follow_up_of_id: followUpId,
        },
    };
}

export class RequestService {
    constructor(
        private readonly db: DatabaseSync,
        private readonly businessType = "clinic"
    ) {}

    private logAudit(
        businessId: number,
        requestId: number,
        action: string,
        actorName: string,
        details?: string
    ): void {
        this.db
            .prepare(
                `INSERT INTO request_audit_logs (business_id, request_id, action, actor_name, details)
                 VALUES (?, ?, ?, ?, ?)`
            )
            .run(businessId, requestId, action, actorName, details ?? null);
    }

    getById(businessId: number, id: number): ServiceRequestRecord | null {
        const row = this.db
            .prepare("SELECT * FROM service_requests WHERE business_id = ? AND id = ? LIMIT 1")
            .get(businessId, id) as Record<string, unknown> | undefined;
        return row ? normalizeRequestRow(row) : null;
    }

    listRequests(businessId: number, status?: RequestStatus): ServiceRequestRecord[] {
        if (status) {
            const rows = this.db
                .prepare(
                    `SELECT * FROM service_requests
                     WHERE business_id = ? AND status = ?
                     ORDER BY id DESC`
                )
                .all(businessId, status) as Array<Record<string, unknown>>;
            return rows.map(normalizeRequestRow);
        }
        const rows = this.db
            .prepare(
                `SELECT * FROM service_requests
                 WHERE business_id = ?
                 ORDER BY id DESC`
            )
            .all(businessId) as Array<Record<string, unknown>>;
        return rows.map(normalizeRequestRow);
    }

    listRequestsForPatient(
        businessId: number,
        _patientId: number,
        phoneE164: string
    ): ServiceRequestRecord[] {
        const allForBusiness = this.listRequests(businessId);
        return allForBusiness.filter((item) => {
            if (item.customer_phone === phoneE164) return true;
            const norm = normalizePhoneToE164(item.customer_phone);
            return norm === phoneE164;
        });
    }

    createRequest(
        businessId: number,
        input: CreateRequestInput,
        actorName?: string
    ): ServiceRequestRecord {
        let validParentId: number | null = null;
        if (input.follow_up_of_id) {
            const parent = this.getById(businessId, input.follow_up_of_id);
            if (!parent) {
                throw new Error("Referenced follow-up record was not found in this business.");
            }
            validParentId = parent.id;
        }

        const recordedBy = (actorName || "").trim();
        const inserted = this.db
            .prepare(
                `INSERT INTO service_requests (
                    business_id, customer_name, customer_phone, offering_name, preferred_date, notes, status, updated_by, follow_up_of_id
                ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
            )
            .run(
                businessId,
                input.customer_name,
                input.customer_phone,
                input.offering_name,
                input.preferred_date,
                input.notes ?? null,
                recordedBy,
                validParentId
            );

        const newId = Number(inserted.lastInsertRowid);
        this.logAudit(
            businessId,
            newId,
            "created",
            recordedBy || input.customer_name,
            input.offering_name
        );

        return this.getById(businessId, newId)!;
    }

    appendStaffNote(
        businessId: number,
        id: number,
        note: string,
        staffName: string
    ):
        | { ok: true; record: ServiceRequestRecord }
        | { ok: false; reason: "not_found" | "locked" | "empty" } {
        const clean = note.trim();
        if (!clean) {
            return { ok: false, reason: "empty" };
        }

        const existing = this.getById(businessId, id);
        if (!existing) {
            return { ok: false, reason: "not_found" };
        }

        if (TERMINAL_STATUSES.has(existing.status)) {
            return { ok: false, reason: "locked" };
        }

        const stamp = new Date().toISOString().replace("T", " ").slice(0, 16);
        const line = `[${stamp} · ${staffName}] ${clean}`;
        const combined = existing.staff_notes ? `${existing.staff_notes}\n${line}` : line;

        this.db
            .prepare(
                `UPDATE service_requests
                 SET staff_notes = ?, updated_by = ?, updated_at = datetime('now')
                 WHERE id = ? AND business_id = ?`
            )
            .run(combined, staffName, id, businessId);

        this.logAudit(businessId, id, "note_added", staffName, clean);
        return { ok: true, record: this.getById(businessId, id)! };
    }

    updateStatus(
        businessId: number,
        id: number,
        nextStatus: RequestStatus,
        staffName: string
    ): { ok: true; record: ServiceRequestRecord } | { ok: false; reason: "not_found" | "locked" } {
        const existing = this.getById(businessId, id);
        if (!existing) {
            return { ok: false, reason: "not_found" };
        }

        if (TERMINAL_STATUSES.has(existing.status)) {
            return { ok: false, reason: "locked" };
        }

        this.db
            .prepare(
                `UPDATE service_requests
                 SET status = ?, updated_by = ?, updated_at = datetime('now')
                 WHERE id = ? AND business_id = ?`
            )
            .run(nextStatus, staffName, id, businessId);

        this.logAudit(businessId, id, `status_${nextStatus}`, staffName);
        return { ok: true, record: this.getById(businessId, id)! };
    }

    getThreadCode(businessId: number, id: number): string {
        const root = this.findThreadRoot(businessId, id);
        const prefix = this.businessType === "chemist" ? "RX" : "VISIT";
        return `${prefix}-${String(root.id).padStart(4, "0")}`;
    }

    private findThreadRoot(businessId: number, id: number): ServiceRequestRecord {
        let current = this.getById(businessId, id);
        if (!current) {
            throw new Error(`Record #${id} not found`);
        }

        const visited = new Set<number>([current.id]);
        while (current.follow_up_of_id) {
            if (visited.has(current.follow_up_of_id)) break;
            const parent = this.getById(businessId, current.follow_up_of_id);
            if (!parent) break;
            visited.add(parent.id);
            current = parent;
        }
        return current;
    }

    getChronologicalThread(businessId: number, id: number): ServiceRequestRecord[] {
        const root = this.findThreadRoot(businessId, id);
        const all = this.listRequests(businessId);
        const byParent = new Map<number, ServiceRequestRecord[]>();

        for (const item of all) {
            if (item.follow_up_of_id) {
                const list = byParent.get(item.follow_up_of_id) || [];
                list.push(item);
                byParent.set(item.follow_up_of_id, list);
            }
        }

        const result: ServiceRequestRecord[] = [];
        const queue: ServiceRequestRecord[] = [root];
        const seen = new Set<number>();

        while (queue.length > 0) {
            const node = queue.shift()!;
            if (seen.has(node.id)) continue;
            seen.add(node.id);
            result.push(node);
            const children = (byParent.get(node.id) || []).sort((a, b) => {
                if (a.preferred_date !== b.preferred_date) {
                    return a.preferred_date.localeCompare(b.preferred_date);
                }
                return a.id - b.id;
            });
            queue.push(...children);
        }

        return result;
    }
}