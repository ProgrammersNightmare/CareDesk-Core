import type { DatabaseSync } from "node:sqlite";
import type {
    TenantBlogPostRow,
    TenantOfferingRow,
    TenantOtcRow,
} from "../db/database.js";

export class ContentService {
    constructor(private readonly db: DatabaseSync) {}

    ensureSeededForBusiness(businessId: number, businessType: string): void {
        const offeringCountRow = this.db
            .prepare("SELECT COUNT(*) AS cnt FROM tenant_offerings WHERE business_id = ?")
            .get(businessId) as { cnt?: number } | undefined;

        if (Number(offeringCountRow?.cnt ?? 0) === 0) {
            const isChemist = businessType === "chemist";
            const defaults = isChemist
                ? [
                      {
                          name: "Prescription Review & Dispensing",
                          description: "Pharmacist check of valid prescriptions with clear dosage and interaction counseling.",
                          turnaround: "10 - 20 mins counter turnaround",
                          image: "/public/images/otc-shelf.jpg",
                      },
                      {
                          name: "Blood Pressure & Glucose Screening",
                          description: "Quick counter vitals check with recorded readings in your personal portal.",
                          turnaround: "Walk-in / Same-day",
                          image: "/public/images/diagnostics-care.jpg",
                      },
                      {
                          name: "Medication Therapy Consultation",
                          description: "One-on-one review of current daily medicines, side effects, and adherence.",
                          turnaround: "15 - 30 mins scheduled",
                          image: "/public/images/clinic-consult.jpg",
                      },
                  ]
                : [
                      {
                          name: "General Outpatient Consultation",
                          description: "Clinical evaluation, diagnosis, treatment plan, and clear visit notes in your portal.",
                          turnaround: "Same-day appointment",
                          image: "/public/images/clinic-consult.jpg",
                      },
                      {
                          name: "Vitals & Diagnostic Lab Screening",
                          description: "Blood pressure, blood sugar, malaria/rapid tests, and baseline wellness checks.",
                          turnaround: "15 - 45 mins results",
                          image: "/public/images/diagnostics-care.jpg",
                      },
                      {
                          name: "Follow-Up & Chronic Care Review",
                          description: "Structured progress review linked directly to your earlier visit history.",
                          turnaround: "Scheduled follow-up",
                          image: "/public/images/wellness-care.jpg",
                      },
                  ];

            const stmt = this.db.prepare(
                `INSERT INTO tenant_offerings (business_id, name, description, turnaround_label, image_path, sort_order, is_active)
                 VALUES (?, ?, ?, ?, ?, ?, 1)`
            );
            defaults.forEach((item, idx) => {
                stmt.run(businessId, item.name, item.description, item.turnaround, item.image, idx + 1);
            });
        }

        const otcCountRow = this.db
            .prepare("SELECT COUNT(*) AS cnt FROM tenant_otc_items WHERE business_id = ?")
            .get(businessId) as { cnt?: number } | undefined;

        if (Number(otcCountRow?.cnt ?? 0) === 0) {
            const otcDefaults = [
                {
                    name: "Fever & Pain Relief (OTC)",
                    summary: "Non-prescription tablets, syrups, and topical relief options with clear dosing guidance.",
                    note: "Counter guidance available",
                    image: "/public/images/otc-shelf.jpg",
                },
                {
                    name: "Cold, Allergy & Throat Care",
                    summary: "Decongestants, antihistamines, lozenges, and saline care for seasonal discomfort.",
                    note: "Subject to stock check",
                    image: "/public/images/otc-shelf.jpg",
                },
                {
                    name: "First Aid & Wound Dressings",
                    summary: "Antiseptics, sterile gauze, bandages, burns care, and home kit essentials.",
                    note: "Ready for counter pickup",
                    image: "/public/images/wellness-care.jpg",
                },
                {
                    name: "Vitamins & Daily Wellness",
                    summary: "Everyday vitamins, minerals, hydration salts, and general wellness support.",
                    note: "Pharmacist guidance included",
                    image: "/public/images/wellness-care.jpg",
                },
            ];

            const stmt = this.db.prepare(
                `INSERT INTO tenant_otc_items (business_id, name, summary, note, image_path, sort_order, is_active)
                 VALUES (?, ?, ?, ?, ?, ?, 1)`
            );
            otcDefaults.forEach((item, idx) => {
                stmt.run(businessId, item.name, item.summary, item.note, item.image, idx + 1);
            });
        }

        const blogCountRow = this.db
            .prepare("SELECT COUNT(*) AS cnt FROM tenant_blog_posts WHERE business_id = ?")
            .get(businessId) as { cnt?: number } | undefined;

        if (Number(blogCountRow?.cnt ?? 0) === 0) {
            const blogDefaults = [
                {
                    tag: "OTC Guidance",
                    title: "Using Over-the-Counter Medicines Safely at Home",
                    excerpt: "Check active ingredients, avoid double-dosing combination remedies, and ask before mixing medications.",
                    body: "Over-the-counter medicines help with everyday symptoms, but active ingredients often overlap across cold, fever, and pain products. Always read labels carefully, measure liquid doses accurately, and speak with a pharmacist or clinician if symptoms last more than a few days or if you take regular daily medication.",
                    image: "/public/images/otc-shelf.jpg",
                },
                {
                    tag: "Visit Prep",
                    title: "How to Prepare for a Clinic or Counter Consultation",
                    excerpt: "Bring a short list of symptoms, current medicines, and questions so your visit stays focused and clear.",
                    body: "Writing down when symptoms started, what makes them better or worse, and any medicines or supplements you currently take helps clinicians and pharmacists give clearer advice in less time. After your visit, you can check visit notes inside My Health & Visit Portal.",
                    image: "/public/images/clinic-consult.jpg",
                },
                {
                    tag: "Preventive Care",
                    title: "Why Routine Checks & Early Follow-Ups Matter",
                    excerpt: "Tracking readings over time gives a truer picture than a single one-off check.",
                    body: "Routine checks for blood pressure, wellness markers, and recovery follow-ups help spot small changes early. Keeping your visit history in one place makes it easier to compare progress over weeks and months.",
                    image: "/public/images/diagnostics-care.jpg",
                },
            ];

            const stmt = this.db.prepare(
                `INSERT INTO tenant_blog_posts (business_id, tag, title, excerpt, body, image_path, is_published)
                 VALUES (?, ?, ?, ?, ?, ?, 1)`
            );
            for (const post of blogDefaults) {
                stmt.run(businessId, post.tag, post.title, post.excerpt, post.body, post.image);
            }
        }
    }

    listOfferings(businessId: number, includeInactive = false): TenantOfferingRow[] {
        const rows = (
            includeInactive
                ? this.db
                      .prepare("SELECT * FROM tenant_offerings WHERE business_id = ? ORDER BY sort_order ASC, id ASC")
                      .all(businessId)
                : this.db
                      .prepare(
                          "SELECT * FROM tenant_offerings WHERE business_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC"
                      )
                      .all(businessId)
        ) as Array<Record<string, unknown>>;

        return rows.map((r) => ({
            id: Number(r.id),
            business_id: Number(r.business_id),
            name: String(r.name ?? ""),
            description: String(r.description ?? ""),
            turnaround_label: String(r.turnaround_label ?? "Same-day service"),
            image_path: String(r.image_path ?? "/public/images/clinic-consult.jpg"),
            sort_order: Number(r.sort_order ?? 0),
            is_active: Number(r.is_active ?? 1),
        }));
    }

    addOffering(
        businessId: number,
        input: { name: string; description: string; turnaroundLabel: string; imagePath?: string }
    ): TenantOfferingRow {
        const name = input.name.trim();
        const description = input.description.trim();
        const turnaround = input.turnaroundLabel.trim() || "Same-day service";
        const imagePath = input.imagePath?.trim() || "/public/images/clinic-consult.jpg";

        if (name.length < 2) throw new Error("Service name must be at least 2 characters.");
        if (description.length < 4) throw new Error("Service description must be at least 4 characters.");

        const inserted = this.db
            .prepare(
                `INSERT INTO tenant_offerings (business_id, name, description, turnaround_label, image_path, is_active)
                 VALUES (?, ?, ?, ?, ?, 1)`
            )
            .run(businessId, name, description, turnaround, imagePath);

        const row = this.db
            .prepare("SELECT * FROM tenant_offerings WHERE id = ?")
            .get(Number(inserted.lastInsertRowid)) as Record<string, unknown>;

        return {
            id: Number(row.id),
            business_id: Number(row.business_id),
            name: String(row.name ?? ""),
            description: String(row.description ?? ""),
            turnaround_label: String(row.turnaround_label ?? "Same-day service"),
            image_path: String(row.image_path ?? "/public/images/clinic-consult.jpg"),
            sort_order: Number(row.sort_order ?? 0),
            is_active: Number(row.is_active ?? 1),
        };
    }

    deleteOffering(businessId: number, id: number): void {
        this.db
            .prepare("DELETE FROM tenant_offerings WHERE id = ? AND business_id = ?")
            .run(id, businessId);
    }

    listOtcItems(businessId: number, includeInactive = false): TenantOtcRow[] {
        const rows = (
            includeInactive
                ? this.db
                      .prepare("SELECT * FROM tenant_otc_items WHERE business_id = ? ORDER BY sort_order ASC, id ASC")
                      .all(businessId)
                : this.db
                      .prepare(
                          "SELECT * FROM tenant_otc_items WHERE business_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC"
                      )
                      .all(businessId)
        ) as Array<Record<string, unknown>>;

        return rows.map((r) => ({
            id: Number(r.id),
            business_id: Number(r.business_id),
            name: String(r.name ?? ""),
            summary: String(r.summary ?? ""),
            note: String(r.note ?? "Counter guidance available"),
            image_path: String(r.image_path ?? "/public/images/otc-shelf.jpg"),
            sort_order: Number(r.sort_order ?? 0),
            is_active: Number(r.is_active ?? 1),
        }));
    }

    addOtcItem(
        businessId: number,
        input: { name: string; summary: string; note: string; imagePath?: string }
    ): TenantOtcRow {
        const name = input.name.trim();
        const summary = input.summary.trim();
        const note = input.note.trim() || "Counter guidance available";
        const imagePath = input.imagePath?.trim() || "/public/images/otc-shelf.jpg";

        if (name.length < 2) throw new Error("OTC item name must be at least 2 characters.");
        if (summary.length < 4) throw new Error("OTC summary must be at least 4 characters.");

        const inserted = this.db
            .prepare(
                `INSERT INTO tenant_otc_items (business_id, name, summary, note, image_path, is_active)
                 VALUES (?, ?, ?, ?, ?, 1)`
            )
            .run(businessId, name, summary, note, imagePath);

        const row = this.db
            .prepare("SELECT * FROM tenant_otc_items WHERE id = ?")
            .get(Number(inserted.lastInsertRowid)) as Record<string, unknown>;

        return {
            id: Number(row.id),
            business_id: Number(row.business_id),
            name: String(row.name ?? ""),
            summary: String(row.summary ?? ""),
            note: String(row.note ?? "Counter guidance available"),
            image_path: String(row.image_path ?? "/public/images/otc-shelf.jpg"),
            sort_order: Number(row.sort_order ?? 0),
            is_active: Number(row.is_active ?? 1),
        };
    }

    deleteOtcItem(businessId: number, id: number): void {
        this.db
            .prepare("DELETE FROM tenant_otc_items WHERE id = ? AND business_id = ?")
            .run(id, businessId);
    }

    listBlogPosts(businessId: number, includeUnpublished = false): TenantBlogPostRow[] {
        const rows = (
            includeUnpublished
                ? this.db
                      .prepare("SELECT * FROM tenant_blog_posts WHERE business_id = ? ORDER BY id DESC")
                      .all(businessId)
                : this.db
                      .prepare(
                          "SELECT * FROM tenant_blog_posts WHERE business_id = ? AND is_published = 1 ORDER BY id DESC"
                      )
                      .all(businessId)
        ) as Array<Record<string, unknown>>;

        return rows.map((r) => ({
            id: Number(r.id),
            business_id: Number(r.business_id),
            tag: String(r.tag ?? "Care Guide"),
            title: String(r.title ?? ""),
            excerpt: String(r.excerpt ?? ""),
            body: String(r.body ?? ""),
            image_path: String(r.image_path ?? "/public/images/diagnostics-care.jpg"),
            is_published: Number(r.is_published ?? 1),
            created_at: String(r.created_at ?? ""),
        }));
    }

    addBlogPost(
        businessId: number,
        input: { tag: string; title: string; excerpt: string; body: string; imagePath?: string }
    ): TenantBlogPostRow {
        const tag = input.tag.trim() || "Care Guide";
        const title = input.title.trim();
        const excerpt = input.excerpt.trim();
        const body = input.body.trim();
        const imagePath = input.imagePath?.trim() || "/public/images/diagnostics-care.jpg";

        if (title.length < 3) throw new Error("Article title must be at least 3 characters.");
        if (excerpt.length < 5) throw new Error("Article summary/excerpt must be at least 5 characters.");
        if (body.length < 10) throw new Error("Article body must be at least 10 characters.");

        const inserted = this.db
            .prepare(
                `INSERT INTO tenant_blog_posts (business_id, tag, title, excerpt, body, image_path, is_published)
                 VALUES (?, ?, ?, ?, ?, ?, 1)`
            )
            .run(businessId, tag, title, excerpt, body, imagePath);

        const row = this.db
            .prepare("SELECT * FROM tenant_blog_posts WHERE id = ?")
            .get(Number(inserted.lastInsertRowid)) as Record<string, unknown>;

        return {
            id: Number(row.id),
            business_id: Number(row.business_id),
            tag: String(row.tag ?? "Care Guide"),
            title: String(row.title ?? ""),
            excerpt: String(row.excerpt ?? ""),
            body: String(row.body ?? ""),
            image_path: String(row.image_path ?? "/public/images/diagnostics-care.jpg"),
            is_published: Number(row.is_published ?? 1),
            created_at: String(row.created_at ?? ""),
        };
    }

    deleteBlogPost(businessId: number, id: number): void {
        this.db
            .prepare("DELETE FROM tenant_blog_posts WHERE id = ? AND business_id = ?")
            .run(id, businessId);
    }
}