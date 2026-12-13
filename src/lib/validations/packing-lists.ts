import { z } from "zod";
import { optionalText } from "./common";

const optionalNumber = (label: string) =>
  z
    .number({ error: `Enter a number for ${label}` })
    .min(0, "Cannot be negative")
    .max(99_999_999)
    .nullable();

/**
 * Phase 9a: the carton number is typed, never calculated — a number or a range ("3", "1 - 2", "15-20").
 * Saved normalised by `normaliseCartonNo` ("15-20" → "15 - 20").
 */
export const CARTON_NO_PATTERN = /^\d+(\s*-\s*\d+)?$/;
export const CARTON_NO_MESSAGE = "Use a number or a range like 1 - 2";

/** "15-20" / "15 -20" → "15 - 20"; "" → null. Call only on a value that passed `CARTON_NO_PATTERN`. */
export function normaliseCartonNo(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const [from, to] = v.split("-").map((p) => p.trim());
  return to === undefined ? from : `${from} - ${to}`;
}

export const packingListItemSchema = z
  .object({
    /** Typed carton no. — empty allowed on a carton line, must be empty on a sub-line. */
    cartonNo: z.string().trim().max(50, "Must be 50 characters or fewer"),
    /** Phase 9a: true = a "sub-line", packed in the same carton(s) as the line above. */
    sharesCarton: z.boolean(),
    /** One of the order's products (checked on the server); null = "Other item" (free text). */
    productId: z.uuid("Pick a product").nullable(),
    description: z.string().trim().min(1, "Description is required").max(500),
    packingDetails: optionalText(200),
  })
  .superRefine((v, ctx) => {
    if (v.sharesCarton) {
      if (v.cartonNo !== "") ctx.addIssue({ code: "custom", path: ["cartonNo"], message: "A product in the same carton has no carton number" });
    } else if (v.cartonNo !== "" && !CARTON_NO_PATTERN.test(v.cartonNo)) {
      ctx.addIssue({ code: "custom", path: ["cartonNo"], message: CARTON_NO_MESSAGE });
    }
  });

export const packingListSchema = z.object({
  shipmentReference: optionalText(200),
  totalCartons: optionalText(100),
  containerInfo: optionalText(200),
  grossWeightKg: optionalNumber("gross weight"),
  netWeightKg: optionalNumber("net weight"),
  cbm: optionalNumber("CBM"),
  marks: optionalText(200),
  date: z.union([z.literal(""), z.iso.date("Enter a valid date")]),
  items: z
    .array(packingListItemSchema)
    .min(1, "Add at least one line")
    .max(500)
    .superRefine((items, ctx) => {
      if (items[0]?.sharesCarton) {
        ctx.addIssue({ code: "custom", path: [0, "sharesCarton"], message: "The first line must be a carton line" });
      }
    }),
});
export type PackingListInput = z.infer<typeof packingListSchema>;

/** One packing list per order (Phase 7) — made on the order's Packing page, before the invoice. */
export const packingListCreateSchema = packingListSchema.extend({ orderId: z.uuid() });

/**
 * Phase 9a: the packing list's own e-signature / company stamp (`PATCH /api/packing-lists/[id]`). A key left out is
 * kept; `null` removes it.
 */
export const packingListSignStampSchema = z
  .object({
    signatureId: z.uuid("Select a signature").nullable().optional(),
    stampId: z.uuid("Select a stamp").nullable().optional(),
  })
  .refine((v) => v.signatureId !== undefined || v.stampId !== undefined, { message: "Nothing to change" });
export type PackingListSignStampInput = z.infer<typeof packingListSignStampSchema>;
