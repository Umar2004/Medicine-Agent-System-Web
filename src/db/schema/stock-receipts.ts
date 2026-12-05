import { appSchema } from "./app-schema";
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, numeric, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { PRICE_TYPES } from "../../lib/constants";
import { orders } from "./orders";
import { products } from "./products";
import { suppliers } from "./suppliers";
import { users } from "./users";

/**
 * What the warehouse book records when goods arrive (Phase 4). SHARED — no company_id, like products, batches and
 * suppliers. No batch number or MFD/EXP: those are only known at packing (Phase 5). The cost per unit is typed from
 * the book by office staff (Phase 6) — internal only, never printed.
 * `quantity_remaining` = stock from this delivery not yet turned into a batch ("unbatched stock").
 */
export const stockReceipts = appSchema.table(
  "stock_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    receiptNumber: text("receipt_number").notNull().unique("stock_receipts_receipt_number_uq"), // GRN-0000001
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    /** Optional "received for" this PI (buy-to-order). NULL = general stock. */
    orderId: uuid("order_id").references(() => orders.id),
    quantityReceived: integer("quantity_received").notNull(),
    quantityRemaining: integer("quantity_remaining").notNull(),
    /** The date/time written in the book (defaults to now, editable for back-entry). */
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    notes: text("notes"),
    /** Cost per unit in LKR (internal, `manage_cost_prices`). NULL = "Cost missing" (received without it). */
    costPriceLkr: numeric("cost_price_lkr", { precision: 18, scale: 2 }),
    costPriceType: text("cost_price_type", { enum: PRICE_TYPES }),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    isDeleted: boolean("is_deleted").notNull().default(false),
  },
  (t) => [
    check("stock_receipts_received_positive", sql`${t.quantityReceived} > 0`),
    check(
      "stock_receipts_remaining_range",
      sql`${t.quantityRemaining} >= 0 and ${t.quantityRemaining} <= ${t.quantityReceived}`,
    ),
    index("stock_receipts_product_idx").on(t.productId).where(sql`${t.isDeleted} = false`),
    index("stock_receipts_open_idx")
      .on(t.productId, t.receivedAt)
      .where(sql`${t.quantityRemaining} > 0 and ${t.isDeleted} = false`),
    index("stock_receipts_order_idx").on(t.orderId).where(sql`${t.orderId} is not null`),
    index("stock_receipts_supplier_idx").on(t.supplierId),
  ],
);
