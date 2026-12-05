import { z } from "zod";
import { optionalText } from "./common";

/** Up to a day ahead is accepted (time zones / clock skew); a receipt can't be in the real future. */
const MAX_FUTURE_MS = 24 * 60 * 60 * 1000;

const receivedAtField = z
  .string()
  .min(1, "Enter the received date and time")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date and time")
  .refine((v) => Date.parse(v) <= Date.now() + MAX_FUTURE_MS, "The received date can't be in the future");

const quantityField = z
  .number({ error: "Enter a quantity" })
  .int("Whole units only")
  .positive("Must be more than 0")
  .max(10_000_000, "Too large");

export const stockReceiptRowSchema = z.object({
  productId: z.uuid("Select a product"),
  quantity: quantityField,
});
export type StockReceiptRowInput = z.infer<typeof stockReceiptRowSchema>;

/**
 * "Receive stock": one supplier + date for the delivery, one stock_receipts row (GRN) per product row.
 * Receipts are not linked to orders (decided 2026-12-05): stock is shared and drawn oldest-first at packing.
 */
export const stockReceiptCreateSchema = z
  .object({
    supplierId: z.uuid("Select a supplier"),
    receivedAt: receivedAtField,
    notes: optionalText(1000),
    rows: z.array(stockReceiptRowSchema).min(1, "Add at least one product").max(100, "At most 100 products at once"),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.rows.forEach((r, i) => {
      if (!r.productId) return;
      if (seen.has(r.productId)) {
        ctx.addIssue({ code: "custom", path: ["rows", i, "productId"], message: "This product is already in the list" });
      }
      seen.add(r.productId);
    });
  });
export type StockReceiptCreateInput = z.infer<typeof stockReceiptCreateSchema>;

/**
 * Edit one receipt. Product, supplier and quantity can only change while nothing has been drawn from it
 * (remaining = received); after that only the date and note (enforced on the server). An old row's order link is kept.
 */
export const stockReceiptUpdateSchema = z.object({
  productId: z.uuid("Select a product"),
  supplierId: z.uuid("Select a supplier"),
  quantity: quantityField,
  receivedAt: receivedAtField,
  notes: optionalText(1000),
});
export type StockReceiptUpdateInput = z.infer<typeof stockReceiptUpdateSchema>;

export const STOCK_RECEIPT_SORT_FIELDS = [
  "receivedAt",
  "receiptNumber",
  "productName",
  "supplierName",
  "quantityReceived",
  "quantityRemaining",
] as const;
export type StockReceiptSortField = (typeof STOCK_RECEIPT_SORT_FIELDS)[number];
