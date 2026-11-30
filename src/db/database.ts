import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeBusinessType, type BusinessType } from "../types/business.js";

export type SubscriptionTier = "bronze" | "silver" | "gold";
export type SubscriptionPlan = "monthly" | "quarterly" | "yearly";
export type SubscriptionStatus = "active" | "grace" | "expired";

export interface BusinessRow {
    id: number;
    slug: string;
    name: string;
    business_type: BusinessType;
    tier: SubscriptionTier;
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
    hours: string;
    request_label: string;
    is_active: number;
    created_at: string;
}

export interface SubscriptionRow {
    id: number;
    business_id: number;
    tier: SubscriptionTier;
    plan: SubscriptionPlan;
    status: SubscriptionStatus;
    starts_at: string;
    expires_at: string;
    grace_ends_at: string;
    monthly_visit_limit: number;
    staff_limit: number;
    updated_at: string;
}

export interface TenantOfferingRow {
    id: number;
    business_id: number;
    name: string;
    description: string;
    turnaround_label: string;
    image_path: string;
    sort_order: number;
    is_active: number;
}

export interface TenantOtcRow {
    id: number;
    business_id: number;
    name: string;
    summary: string;
    note: string;
    image_path: string;
    sort_order: number;
    is_active: number;
}

export interface TenantBlogPostRow {
    id: number;
    business_id: number;
    tag: string;
    title: string;
    excerpt: string;
    body: string;
    image_path: string;
    is_published: number;
    created_at: string;
}

function hasColumn(db: DatabaseSync, tableName: string, columnName: string): boolean {
    const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    return columns.some((col) => col.name === columnName);
}

export function getTierQuotas(tier: SubscriptionTier): { monthlyVisitLimit: number; staffLimit: number } {
    if (tier === "gold") {
        return { monthlyVisitLimit: 2500, staffLimit: 999 };
    }
    if (tier === "silver") {
        return { monthlyVisitLimit: 600, staffLimit: 6 };
    }
    return { monthlyVisitLimit: 150, staffLimit: 2 };
}

export function normalizeSubscriptionTier(raw: unknown): SubscriptionTier {
    if (raw === "silver") return "silver";
    if (raw === "gold") return "gold";
    return "bronze";
}

export function normalizeSubscriptionPlan(raw: unknown): SubscriptionPlan {
    if (raw === "quarterly") return "quarterly";
    if (raw === "yearly") return "yearly";
    return "monthly";
}

export function normalizeSubscriptionStatus(raw: unknown): SubscriptionStatus {
    if (raw === "grace") return "grace";
    if (raw === "expired") return "expired";
    return "active";
}

export function normalizeBusinessRow(raw: Record<string, unknown>): BusinessRow {
    return {
        id: Number(raw.id),
        slug: String(raw.slug ?? ""),
        name: String(raw.name ?? ""),
        business_type: normalizeBusinessType(raw.business_type),
        tier: normalizeSubscriptionTier(raw.tier),
        phone: String(raw.phone ?? ""),
        whatsapp: String(raw.whatsapp ?? ""),
        email: String(raw.email ?? ""),
        address: String(raw.address ?? ""),
        hours: String(raw.hours ?? ""),
        request_label: String(raw.request_label ?? "Service"),
        is_active: Number(raw.is_active ?? 1),
        created_at: String(raw.created_at ?? ""),
    };
}

export function createBusinessDatabase(dbPath: string): DatabaseSync {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });

    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");

    db.exec(`
        CREATE TABLE IF NOT EXISTS businesses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            business_type TEXT NOT NULL DEFAULT 'clinic',
            tier TEXT NOT NULL DEFAULT 'bronze',
            phone TEXT NOT NULL DEFAULT '',
            whatsapp TEXT NOT NULL DEFAULT '',
            email TEXT NOT NULL DEFAULT '',
            address TEXT NOT NULL DEFAULT '',
            hours TEXT NOT NULL DEFAULT '',
            request_label TEXT NOT NULL DEFAULT 'Service',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS subscriptions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL UNIQUE,
            tier TEXT NOT NULL DEFAULT 'bronze',
            plan TEXT NOT NULL DEFAULT 'monthly',
            status TEXT NOT NULL DEFAULT 'active',
            starts_at TEXT NOT NULL DEFAULT (datetime('now')),
            expires_at TEXT NOT NULL,
            grace_ends_at TEXT NOT NULL,
            monthly_visit_limit INTEGER NOT NULL DEFAULT 150,
            staff_limit INTEGER NOT NULL DEFAULT 2,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS tenant_offerings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            turnaround_label TEXT NOT NULL DEFAULT 'Same-day consultation',
            image_path TEXT NOT NULL DEFAULT '/public/images/clinic-consult.jpg',
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS tenant_otc_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            summary TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT 'Counter guidance available',
            image_path TEXT NOT NULL DEFAULT '/public/images/otc-shelf.jpg',
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS tenant_blog_posts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL,
            tag TEXT NOT NULL DEFAULT 'Care Guide',
            title TEXT NOT NULL,
            excerpt TEXT NOT NULL,
            body TEXT NOT NULL,
            image_path TEXT NOT NULL DEFAULT '/public/images/diagnostics-care.jpg',
            is_published INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS service_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL DEFAULT 1,
            customer_name TEXT NOT NULL,
            customer_phone TEXT NOT NULL,
            offering_name TEXT NOT NULL,
            preferred_date TEXT NOT NULL,
            notes TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            staff_notes TEXT,
            updated_by TEXT NOT NULL DEFAULT '',
            follow_up_of_id INTEGER,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS staff_users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'attendant',
            pin_hash TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS patients (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL DEFAULT 1,
            full_name TEXT NOT NULL,
            phone_e164 TEXT NOT NULL,
            pin_hash TEXT NOT NULL,
            pin_reset_allowed INTEGER NOT NULL DEFAULT 0,
            pin_reset_required INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS request_audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business_id INTEGER NOT NULL DEFAULT 1,
            request_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            actor_name TEXT NOT NULL,
            details TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_businesses_slug ON businesses(slug);
        CREATE INDEX IF NOT EXISTS idx_subscriptions_business ON subscriptions(business_id);
        CREATE INDEX IF NOT EXISTS idx_offerings_business ON tenant_offerings(business_id);
        CREATE INDEX IF NOT EXISTS idx_otc_business ON tenant_otc_items(business_id);
        CREATE INDEX IF NOT EXISTS idx_blog_business ON tenant_blog_posts(business_id);
        CREATE INDEX IF NOT EXISTS idx_requests_business ON service_requests(business_id);
        CREATE INDEX IF NOT EXISTS idx_staff_business ON staff_users(business_id);
        CREATE INDEX IF NOT EXISTS idx_patients_business ON patients(business_id);
    `);

    if (!hasColumn(db, "service_requests", "business_id")) {
        db.exec(`ALTER TABLE service_requests ADD COLUMN business_id INTEGER NOT NULL DEFAULT 1;`);
    }
    if (!hasColumn(db, "service_requests", "updated_by")) {
        db.exec(`ALTER TABLE service_requests ADD COLUMN updated_by TEXT NOT NULL DEFAULT '';`);
    }
    if (!hasColumn(db, "staff_users", "business_id")) {
        db.exec(`ALTER TABLE staff_users ADD COLUMN business_id INTEGER NOT NULL DEFAULT 1;`);
    }
    if (!hasColumn(db, "patients", "business_id")) {
        db.exec(`ALTER TABLE patients ADD COLUMN business_id INTEGER NOT NULL DEFAULT 1;`);
    }
    if (!hasColumn(db, "patients", "pin_reset_allowed")) {
        db.exec(`ALTER TABLE patients ADD COLUMN pin_reset_allowed INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!hasColumn(db, "patients", "pin_reset_required")) {
        db.exec(`ALTER TABLE patients ADD COLUMN pin_reset_required INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!hasColumn(db, "request_audit_logs", "business_id")) {
        db.exec(`ALTER TABLE request_audit_logs ADD COLUMN business_id INTEGER NOT NULL DEFAULT 1;`);
    }

    const existingDefault = db
        .prepare("SELECT id FROM businesses WHERE slug = 'default-care' LIMIT 1")
        .get() as { id: number } | undefined;

    if (!existingDefault) {
        const defaultQuotas = getTierQuotas("bronze");
        const inserted = db
            .prepare(
                `INSERT INTO businesses (
                    slug, name, business_type, tier, phone, whatsapp, email, address, hours, request_label, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
            )
            .run(
                "default-care",
                "CareDesk Demo Clinic",
                "clinic",
                "bronze",
                "+254700000000",
                "+254700000000",
                "care@caredesk.co.ke",
                "Main Street, Meru",
                "Mon - Sat: 8:00 AM - 6:00 PM",
                "Service"
            );

        const businessId = Number(inserted.lastInsertRowid);

        db.prepare(
            `INSERT INTO subscriptions (
                business_id, tier, plan, status, starts_at, expires_at, grace_ends_at, monthly_visit_limit, staff_limit
            ) VALUES (
                ?, 'bronze', 'monthly', 'active',
                datetime('now'),
                datetime('now', '+30 days'),
                datetime('now', '+34 days'),
                ?, ?
            )`
        ).run(businessId, defaultQuotas.monthlyVisitLimit, defaultQuotas.staffLimit);

        db.prepare("UPDATE service_requests SET business_id = ? WHERE business_id IS NULL OR business_id = 0").run(
            businessId
        );
        db.prepare("UPDATE staff_users SET business_id = ? WHERE business_id IS NULL OR business_id = 0").run(
            businessId
        );
        db.prepare("UPDATE patients SET business_id = ? WHERE business_id IS NULL OR business_id = 0").run(
            businessId
        );
        db.prepare("UPDATE request_audit_logs SET business_id = ? WHERE business_id IS NULL OR business_id = 0").run(
            businessId
        );
    }

    return db;
}