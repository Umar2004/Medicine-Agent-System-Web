import { z } from "zod";
import { PRICE_TYPES, QUOTATION_STATUSES } from "../constants";
import { monthIndex, MONTH_YEAR_RE } from "./batches";
import { optionalText, optionalUuid } from "./common";

// Schemas shared by quotations (QT) and proforma invoices (PI). Both use the same line items and
// header fields; only the section-toggle defaults differ (QT: off, PI: on — set by the form/DB).

export const moneyField = (label: string) =>
  z
    .number({ error: `Enter ${label}` })
    .min(0, "Cannot be negative")
    .max(1_000_000_000)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "At most 2 decimal places");

/**
 * One line on a QT or PI — never carries a batch (batches are assigned on the PI later).
 * MFD/EXP are typed manually (indicative only). Whether they're required depends on the document's
 * showMfd/showExp toggles, so they're checked in `checkLineDates` on the whole document.
 */
export const quotationItemSchema = z.object({
  productId: z.uuid("Select a product"),
  mfd: z.string().trim().max(20),
  exp: z.string().trim().max(20),
  quantity: z
    .number({ error: "Enter a quantity" })
    .int("Whole numbers only")
    .min(1, "At least 1")
    .max(100_000_000),
  unit: optionalText(50),
  sellingPriceUsd: moneyField("a price").gt(0, "Price must be more than 0"),
  // Internal cost (manage_cost_prices only, never printed). Optional here; a PI needs both to be confirmed.
  // Sent by users without the permission → ignored by the server (allowedLineCosts).
  costPriceLkr: moneyField("a cost").nullable(),
  costPriceType: z.union([z.literal(""), z.enum(PRICE_TYPES)]),
});
export type QuotationItemInput = z.infer<typeof quotationItemSchema>;

/**
 * Header + items common to QT and PI. Freight/bank/other fields are always accepted; the
 * section toggles decide whether they are shown and whether freight counts toward the C&F total.
 */
export const documentFieldsSchema = z.object({
  customerId: z.uuid("Select a customer"),
  items: z.array(quotationItemSchema).min(1, "Add at least one product").max(200),
  // Freight & C&F section — one combined "air freight, handling & documentation" amount
  airFreight: moneyField("air freight, handling & documentation charges"),
  cnfDestination: optionalText(100),
  // Bank details section
  bankDetailId: optionalUuid("Select a valid bank account"),
  // Other details section
  marks: optionalText(500),
  paymentTerms: optionalText(500),
  notes: optionalText(2000),
  // Display options
  showMfd: z.boolean(),
  showExp: z.boolean(),
  showGenericName: z.boolean(),
});

export const sectionTogglesSchema = z.object({
  showFreight: z.boolean(),
  showBankDetails: z.boolean(),
  showOtherDetails: z.boolean(),
});
export type SectionToggles = z.infer<typeof sectionTogglesSchema>;

interface LineDates {
  showMfd: boolean;
  showExp: boolean;
  items: { mfd: string; exp: string }[];
}

/**
 * MFD/EXP are required (MM/YYYY) only while their column is switched on; EXP must be after MFD
 * when both are shown. Apply with `.superRefine` as the last refinement of a document schema.
 */
export function checkLineDates(doc: LineDates, ctx: z.RefinementCtx) {
  doc.items.forEach((item, i) => {
    const check = (on: boolean, key: "mfd" | "exp", label: string) => {
      if (!on) return true;
      const value = item[key];
      const message = !value ? `Enter ${label}` : !MONTH_YEAR_RE.test(value) ? `${label} must be MM/YYYY` : null;
      if (message) ctx.addIssue({ code: "custom", message, path: ["items", i, key] });
      return !message;
    };
    const mfdOk = check(doc.showMfd, "mfd", "MFD");
    const expOk = check(doc.showExp, "exp", "EXP");
    if (doc.showMfd && doc.showExp && mfdOk && expOk && monthIndex(item.exp) <= monthIndex(item.mfd)) {
      ctx.addIssue({ code: "custom", message: "EXP must be after MFD", path: ["items", i, "exp"] });
    }
  });
}

/**
 * MFD/EXP of a switched-off column are not saved. The form keeps what was typed (the transform only
 * shapes the submitted payload), so switching the column back on before saving restores it.
 */
export function clearHiddenLineDates<T extends LineDates>(doc: T): T {
  if (doc.showMfd && doc.showExp) return doc;
  return {
    ...doc,
    items: doc.items.map((item) => ({ ...item, mfd: doc.showMfd ? item.mfd : "", exp: doc.showExp ? item.exp : "" })),
  };
}

/** Create + update a quotation. Forms start with all three sections OFF. */
export const createQuotationSchema = documentFieldsSchema
  .extend(sectionTogglesSchema.shape)
  .superRefine(checkLineDates)
  .transform(clearHiddenLineDates);
export type QuotationCreateInput = z.infer<typeof createQuotationSchema>;

/** Any QT/PI header + items payload. Toggles may be absent (old order routes) → treated as ON. */
export type DocumentInput = z.infer<typeof documentFieldsSchema> & Partial<SectionToggles>;

export const rejectQuotationSchema = z.object({
  reason: z.string().trim().min(3, "Rejection reason must be at least 3 characters").max(1000),
});
export type RejectQuotationInput = z.infer<typeof rejectQuotationSchema>;

export const QUOTATION_SORT_FIELDS = ["quotationNumber", "customerName", "status", "totalCnf", "createdAt"] as const;
export type QuotationSortField = (typeof QUOTATION_SORT_FIELDS)[number];

export const quotationStatusParam = z.enum(QUOTATION_STATUSES);
