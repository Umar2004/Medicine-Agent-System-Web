import { z } from "zod";
import { PRICE_TYPES } from "../constants";
import { optionalText } from "./common";
import { moneyField } from "./quotations";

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

/**
 * Cost per unit from the book (Phase 6): LKR + wholesale/retail, internal only. Both or neither — the server ignores
 * them from users without `manage_cost_prices` and requires them from users with it (`requireReceiptCosts`).
 */
const costFields = {
  costPriceLkr: moneyField("the cost per unit").nullable(),
  costPriceType: z.union([z.literal(""), z.enum(PRICE_TYPES)]),
};
type CostPair = { costPriceLkr: number | null; costPriceType: string };
const costPairIssue = (c: CostPair): { path: "costPriceLkr" | "costPriceType"; message: string } | null => {
  if (c.costPriceLkr !== null && !c.costPriceType) return { path: "costPriceType", message: "Choose wholesale or retail" };
  if (c.costPriceLkr === null && c.costPriceType) return { path: "costPriceLkr", message: "Enter the cost per unit" };
  return null;
};

export const stockReceiptRowSchema = z.object({
  productId: z.uuid("Select a product"),
  quantity: quantityField,
  ...costFields,
});
export type StockReceiptRowInput = z.infer<typeof stockReceiptRowSchema>;

/**
 * Cost and type required (users with `manage_cost_prices`). Checked on the fields themselves so the errors show
 * together with the other required fields on an empty save (an object-level refine is skipped while any field is
 * invalid — Phase 7b).
 */
const stockReceiptRowWithCostSchema = stockReceiptRowSchema.extend({
  costPriceLkr: costFields.costPriceLkr.refine((v) => v !== null, "Enter the cost per unit"),
  costPriceType: costFields.costPriceType.refine((v) => v !== "", "Choose wholesale or retail"),
});

/**
 * "Receive stock": one supplier + date for the delivery, one stock_receipts row (GRN) per product row.
 * Receipts are not linked to orders (decided 2026-12-05): stock is shared and drawn oldest-first at packing.
 */
const receiptCreateSchema = (row: typeof stockReceiptRowSchema) =>
  z
    .object({
      supplierId: z.uuid("Select a supplier"),
      receivedAt: receivedAtField,
      notes: optionalText(1000),
      rows: z.array(row).min(1, "Add at least one product").max(100, "At most 100 products at once"),
    })
    .superRefine((v, ctx) => {
      const seen = new Set<string>();
      v.rows.forEach((r, i) => {
        if (!r.productId) return;
        if (seen.has(r.productId)) {
          ctx.addIssue({ code: "custom", path: ["rows", i, "productId"], message: "This product is already in the list" });
        }
        seen.add(r.productId);
        const issue = costPairIssue(r);
        if (issue) ctx.addIssue({ code: "custom", path: ["rows", i, issue.path], message: issue.message });
      });
    });

export const stockReceiptCreateSchema = receiptCreateSchema(stockReceiptRowSchema);
export type StockReceiptCreateInput = z.infer<typeof stockReceiptCreateSchema>;

/** Rows missing a cost or type, as issues — for users with `manage_cost_prices`, who must enter both. */
export function missingReceiptCosts(rows: CostPair[]): { index: number; path: "costPriceLkr" | "costPriceType"; message: string }[] {
  const issues: { index: number; path: "costPriceLkr" | "costPriceType"; message: string }[] = [];
  rows.forEach((r, index) => {
    if (r.costPriceLkr === null) issues.push({ index, path: "costPriceLkr", message: "Enter the cost per unit" });
    if (!r.costPriceType) issues.push({ index, path: "costPriceType", message: "Choose wholesale or retail" });
  });
  return issues;
}

/** The Receive-stock form of a user with `manage_cost_prices`: cost and type required on every row. */
export const stockReceiptCreateWithCostSchema = receiptCreateSchema(stockReceiptRowWithCostSchema);

/** Set or clear a receipt's cost (`manage_cost_prices`) — allowed at any time, even after stock was drawn. */
export const stockReceiptCostSchema = z.object(costFields).superRefine((v, ctx) => {
  const issue = costPairIssue(v);
  if (issue) ctx.addIssue({ code: "custom", path: [issue.path], message: issue.message });
});
export type StockReceiptCostInput = z.infer<typeof stockReceiptCostSchema>;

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
