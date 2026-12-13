import { appSchema } from "./app-schema";
import { boolean, index, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies";
import { users } from "./users";

/**
 * Phase 9a: the company stamp (address seal), printed left of the e-signature on PI / CI / packing-list PDFs.
 * Belongs to the **company** (every user of it may pick it), unlike signatures (own only). Upload / delete:
 * owner and admin only. Soft delete — documents already stamped keep pointing at the image.
 */
export const companyStamps = appSchema.table(
  "company_stamps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    label: text("label").notNull(), // e.g. 'Address seal'
    imageUrl: text("image_url").notNull(), // Supabase Storage path
    uploadedBy: uuid("uploaded_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    isDeleted: boolean("is_deleted").notNull().default(false),
  },
  (t) => [index("company_stamps_company_idx").on(t.companyId)],
);
