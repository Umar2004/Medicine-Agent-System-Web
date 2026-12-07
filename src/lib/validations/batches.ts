import { z } from "zod";
import { PRICE_TYPES } from "../constants";
import { moneyField, optionalUuid } from "./common";

export const MONTH_YEAR_RE = /^(0[1-9]|1[0-2])\/\d{4}$/;

/** "08/2028" → 2028*12 + 7 (comparable month index). */
export function monthIndex(value: string): number {
  const [mm, yyyy] = value.split("/").map(Number);
  return yyyy * 12 + (mm - 1);
}

const monthYear = (label: string) =>
  z.string().trim().regex(MONTH_YEAR_RE, `${label} must be MM/YYYY, e.g. 08/2028`);

const batchFields = {
  productId: z.uuid("Select a product"),
  batchNumber: z.string().trim().min(1, "Batch number is required").max(100),
  mfd: monthYear("MFD"),
  exp: monthYear("EXP"),
  stockQuantity: z
    .number({ error: "Enter a quantity" })
    .int("Must be a whole number")
    .min(0, "Cannot be negative")
    .max(100_000_000),
  supplierId: optionalUuid("Select a valid supplier"),
  isActive: z.boolean(),
  // Cost per unit (LKR) + wholesale/retail — only read when a batch is added by hand (batchCreateSchema). A batch made
  // at packing gets its cost from its deliveries (Phase 6); editing a batch never changes its cost.
  costPriceLkr: moneyField("the cost per unit").nullable().optional(),
  costPriceType: z.union([z.literal(""), z.enum(PRICE_TYPES)]).optional(),
};

const expAfterMfd = (v: { mfd: string; exp: string }) =>
  !MONTH_YEAR_RE.test(v.mfd) || !MONTH_YEAR_RE.test(v.exp) || monthIndex(v.exp) > monthIndex(v.mfd);
const EXP_AFTER_MFD = { message: "EXP must be after MFD", path: ["exp"] };

/** Edit a batch (and the shape of the batch form). */
export const batchSchema = z.object(batchFields).refine(expAfterMfd, EXP_AFTER_MFD);

/**
 * Add a batch by hand (Phase 8b — owner/admin only, a correction tool: stock normally comes in through Stock
 * Receiving and becomes a batch at packing). Supplier, cost per unit and price type are required, so the stock is
 * never cost-less. Checked on the fields so all errors show together.
 */
export const batchCreateSchema = z
  .object({
    ...batchFields,
    supplierId: z.uuid("Select the supplier"),
    costPriceLkr: batchFields.costPriceLkr.refine((v) => v !== null && v !== undefined, "Enter the cost per unit"),
    costPriceType: batchFields.costPriceType.refine((v) => !!v, "Choose wholesale or retail"),
  })
  .refine(expAfterMfd, EXP_AFTER_MFD);
export type BatchInput = z.infer<typeof batchSchema>;

export const batchStockSchema = z.object({
  stockQuantity: z
    .number({ error: "Enter a quantity" })
    .int("Must be a whole number")
    .min(0, "Cannot be negative")
    .max(100_000_000),
  reason: z.string().trim().max(500).optional(),
});
export type BatchStockInput = z.infer<typeof batchStockSchema>;

export const BATCH_STATUSES = ["active", "near_expiry", "expired", "inactive", "out_of_stock"] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const BATCH_SORT_FIELDS = [
  "batchNumber",
  "productName",
  "exp",
  "stockQuantity",
  "supplierName",
  "createdAt",
] as const;
export type BatchSortField = (typeof BATCH_SORT_FIELDS)[number];
