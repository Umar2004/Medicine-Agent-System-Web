import { appSchema } from "./app-schema";
import { sql } from "drizzle-orm";
import { check, index, integer, timestamp, uuid } from "drizzle-orm/pg-core";
import { productBatches } from "./batches";
import { orders } from "./orders";
import { stockReceipts } from "./stock-receipts";
import { users } from "./users";

/**
 * Received stock turned into a batch at packing (Phase 5): `quantity` taken from one receipt into one batch while
 * packing `order_id`. Links "which supplier delivered it" (the receipt) to "which batch it turned out to be".
 * Kept on undo — the batch is real; only the order's deduction is reversed.
 */
export const batchIntakes = appSchema.table(
  "batch_intakes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => productBatches.id),
    receiptId: uuid("receipt_id")
      .notNull()
      .references(() => stockReceipts.id),
    quantity: integer("quantity").notNull(),
    /** The order being packed when the batch was found. */
    orderId: uuid("order_id").references(() => orders.id),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("batch_intakes_quantity_positive", sql`${t.quantity} > 0`),
    index("batch_intakes_receipt_idx").on(t.receiptId),
    index("batch_intakes_batch_idx").on(t.batchId),
    index("batch_intakes_order_idx").on(t.orderId),
  ],
);
