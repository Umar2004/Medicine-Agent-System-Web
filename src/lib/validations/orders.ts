import { z } from "zod";
import { ORDER_DOCUMENT_TYPES, ORDER_STATUSES } from "../constants";
import { checkLineDates, clearHiddenLineDates, documentFieldsSchema, sectionTogglesSchema } from "./quotations";
import { MONTH_YEAR_RE, monthIndex } from "./batches";
import { optionalEmail, optionalText, optionalUuid } from "./common";

/** Optional consignee / notify / ordering party + signature fields on the PI. */
export const partyFieldsSchema = z.object({
  consigneeName: optionalText(200),
  consigneeAddress: optionalText(500),
  consigneeCountry: optionalText(100),
  consigneePhone: optionalText(50),
  consigneeEmail: optionalEmail,
  notifyName: optionalText(200),
  notifyAddress: optionalText(500),
  notifyCountry: optionalText(100),
  notifyPhone: optionalText(50),
  notifyContactPerson: optionalText(200),
  orderingName: optionalText(200),
  orderingAddress: optionalText(500),
  orderingCountry: optionalText(100),
  orderingPhone: optionalText(50),
  signatureId: optionalUuid("Select a valid signature"),
});
export type PartyFieldsInput = z.infer<typeof partyFieldsSchema>;

/** Create + update a proforma invoice directly (no quotation). Forms start with all sections ON. */
export const createProformaSchema = documentFieldsSchema
  .extend(sectionTogglesSchema.shape)
  .extend(partyFieldsSchema.shape)
  .superRefine(checkLineDates)
  .transform(clearHiddenLineDates);
export type ProformaInput = z.infer<typeof createProformaSchema>;

const assignQuantity = z.number().int().min(1, "Quantity must be at least 1").max(100_000_000);

/**
 * One batch row of an order line (Phase 5, CLAUDE.md §7.8):
 * - `existing`: take `quantity` from an existing batch's stock;
 * - `received`: turn `quantity` of received (unbatched) stock into batch `batchNumber` — a new batch, or a top-up of
 *   an existing one with the same number (MFD/EXP must match). `supplierId` limits it to that supplier's deliveries;
 *   otherwise the oldest deliveries are used first.
 */
export const batchRowSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("existing"), batchId: z.uuid(), quantity: assignQuantity }),
  z
    .object({
      source: z.literal("received"),
      batchNumber: z.string().trim().min(1, "Enter the batch number").max(100),
      mfd: z.string().trim().regex(MONTH_YEAR_RE, "MFD must be MM/YYYY"),
      exp: z.string().trim().regex(MONTH_YEAR_RE, "EXP must be MM/YYYY"),
      quantity: assignQuantity,
      supplierId: optionalUuid("Select a valid supplier"),
    })
    .refine((r) => monthIndex(r.exp) > monthIndex(r.mfd), { message: "EXP must be after MFD", path: ["exp"] }),
]);
export type BatchRowInput = z.infer<typeof batchRowSchema>;

export const assignBatchesSchema = z.object({
  allocations: z
    .array(
      z.object({
        orderItemId: z.uuid(),
        rows: z.array(batchRowSchema).min(1, "Every line needs at least one batch").max(100),
      }),
    )
    .min(1),
});
export type AssignBatchesInput = z.infer<typeof assignBatchesSchema>;

export const ORDER_SORT_FIELDS = ["orderNumber", "customerName", "status", "documentType", "totalCnf", "createdAt"] as const;
export type OrderSortField = (typeof ORDER_SORT_FIELDS)[number];

export const orderStatusParam = z.enum(ORDER_STATUSES);
export const orderDocumentTypeParam = z.enum(ORDER_DOCUMENT_TYPES);
