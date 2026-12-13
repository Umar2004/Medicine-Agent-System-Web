import { appSchema } from "./app-schema";
import { sql } from "drizzle-orm";
import { boolean, check, date, index, numeric, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies";
import { orders } from "./orders";
import { users } from "./users";

/**
 * Phase 9a: money the customer paid in advance against a Proforma Invoice. Several per PI. Printed on the PI PDF
 * only (never the CI, QT or packing list). Recording one never creates a revision. Soft delete.
 */
export const orderAdvancePayments = appSchema.table(
  "order_advance_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    amountUsd: numeric("amount_usd", { precision: 12, scale: 2 }).notNull(),
    receivedOn: date("received_on").notNull(),
    reference: text("reference"), // bank ref / TT no.
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    isDeleted: boolean("is_deleted").notNull().default(false),
  },
  (t) => [
    index("order_advance_payments_order_idx").on(t.orderId),
    check("order_advance_payments_amount_positive", sql`${t.amountUsd} > 0`),
  ],
);
