import { appSchema } from "./app-schema";
import { sql } from "drizzle-orm";
import { boolean, index, numeric, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { PRICE_TYPES, SUPPLIER_PRICE_SOURCES } from "../../lib/constants";
import { companies } from "./companies";
import { orders } from "./orders";
import { products } from "./products";
import { stockReceipts } from "./stock-receipts";

/** Shared across companies since Phase 3 (like products/batches/manufacturers). */
export const suppliers = appSchema.table(
  "suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Legacy only: the company that first entered the supplier. Not read or written by the app; drop later. */
    companyId: uuid("company_id").references(() => companies.id),
    supplierNumber: text("supplier_number").notNull(), // SUPP-0000001, unique system-wide
    name: text("name").notNull(),
    contactPerson: text("contact_person"),
    phone: text("phone"),
    contactNumber: text("contact_number"),
    email: text("email"),
    address: text("address"),
    city: text("city"),
    country: text("country"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    isDeleted: boolean("is_deleted").notNull().default(false),
  },
  (t) => [
    unique("suppliers_number_uq").on(t.supplierNumber),
    index("suppliers_company_idx").on(t.companyId),
  ],
);

/**
 * Supplier prices. Since Phase 6 written per delivery (`source = 'stock_receipt'`, `receipt_id`, no company: stock and
 * suppliers are shared). Older rows keep `company_id` = the company whose order recorded the price.
 */
export const supplierPriceHistory = appSchema.table(
  "supplier_price_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    companyId: uuid("company_id").references(() => companies.id),
    priceLkr: numeric("price_lkr", { precision: 18, scale: 2 }),
    priceType: text("price_type", { enum: PRICE_TYPES }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    notes: text("notes"),
    /** 'stock_receipt' (Phase 6) | 'batch_assigned' (Phase 5, no longer written) | 'manual' | 'legacy_batch'. */
    source: text("source", { enum: SUPPLIER_PRICE_SOURCES }),
    orderId: uuid("order_id").references((): AnyPgColumn => orders.id),
    /** The delivery this price came from (source = stock_receipt) — one row per receipt. */
    receiptId: uuid("receipt_id").references((): AnyPgColumn => stockReceipts.id),
  },
  (t) => [
    index("supplier_price_history_product_idx").on(t.productId),
    index("supplier_price_history_company_idx").on(t.companyId),
    uniqueIndex("supplier_price_history_receipt_uq").on(t.receiptId).where(sql`${t.receiptId} is not null`),
  ],
);
