import { appSchema } from "./app-schema";
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, numeric, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies";
import { invoices } from "./invoices";
import { orders } from "./orders";
import { products } from "./products";
import { signatures } from "./signatures";
import { companyStamps } from "./stamps";

/**
 * One packing list per order (Phase 7): filled on the Packing page before the invoice. `invoice_id` = the CI it was
 * printed for — set at finalize (re-pointed when a cancelled CI is replaced); NULL until then.
 */
export const packingLists = appSchema.table(
  "packing_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    shipmentReference: text("shipment_reference"), // e.g. "AIR SHIPMENT 02/APP/03/2026"
    totalCartons: text("total_cartons"),
    containerInfo: text("container_info"),
    grossWeightKg: numeric("gross_weight_kg", { precision: 10, scale: 2 }),
    netWeightKg: numeric("net_weight_kg", { precision: 10, scale: 2 }),
    cbm: numeric("cbm", { precision: 10, scale: 2 }),
    marks: text("marks"),
    date: date("date"),
    /** Phase 9a: the packing list's own e-signature / stamp (prefilled from the PI at creation; printed as set). */
    signatureId: uuid("signature_id").references(() => signatures.id),
    stampId: uuid("stamp_id").references(() => companyStamps.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("packing_lists_order_uq").on(t.orderId),
    index("packing_lists_invoice_idx").on(t.invoiceId),
    index("packing_lists_company_idx").on(t.companyId),
  ],
);

export const packingListItems = appSchema.table(
  "packing_list_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    packingListId: uuid("packing_list_id")
      .notNull()
      .references(() => packingLists.id, { onDelete: "cascade" }),
    /** Phase 9a: typed carton number(s), e.g. "1 - 2" or "3". NULL on a sub-line (shares_carton). */
    cartonNo: text("carton_no"),
    /** Phase 9a: true = packed in the same carton(s) as the line above (a sub-line of that carton group). */
    sharesCarton: boolean("shares_carton").notNull().default(false),
    /** The order product picked for the line; NULL = "Other item" (free text). */
    productId: uuid("product_id").references(() => products.id),
    description: text("description"), // printed text (filled from the product, editable)
    packingDetails: text("packing_details"), // free-text formula: "(10X1)X10CTN=100 CTN"
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    index("packing_list_items_list_idx").on(t.packingListId),
    check("packing_list_items_sub_line_no_carton", sql`not ${t.sharesCarton} or ${t.cartonNo} is null`),
  ],
);
