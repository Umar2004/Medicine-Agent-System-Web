import { z } from "zod";
import { optionalText } from "./common";

/**
 * Phase 7c: fill in an optional section of a QT / PI without revising it (`PATCH …/[id]/sections`).
 * One section per call. Saving turns the section ON; lines, prices, totals, status and revision stay as they are.
 */
const bankSection = z.object({
  section: z.literal("bank"),
  bankDetailId: z.uuid("Select a bank account"),
});

/** Payment terms are what a CI checks for this section (§7.12), so they're required here too. */
const otherSection = z.object({
  section: z.literal("other"),
  paymentTerms: optionalText(500).min(1, "Enter the payment terms"),
  marks: optionalText(500),
  notes: optionalText(2000),
});

/** PI only: the e-signature carried to the invoice at finalize (one of the user's own signatures). */
const signatureSection = z.object({
  section: z.literal("signature"),
  signatureId: z.uuid("Select a signature"),
});

/** PI only (Phase 9a): the company stamp, printed left of the signature; carried to the invoice at finalize. */
const stampSection = z.object({
  section: z.literal("stamp"),
  stampId: z.uuid("Select a stamp"),
});

export const quotationSectionsSchema = z.discriminatedUnion("section", [bankSection, otherSection]);
export const orderSectionsSchema = z.discriminatedUnion("section", [bankSection, otherSection, signatureSection, stampSection]);
export type QuotationSectionsInput = z.infer<typeof quotationSectionsSchema>;
export type OrderSectionsInput = z.infer<typeof orderSectionsSchema>;
export type DocumentSectionKind = OrderSectionsInput["section"];

export const bankSectionSchema = bankSection;
export const otherSectionSchema = otherSection;
export const signatureSectionSchema = signatureSection;
export const stampSectionSchema = stampSection;
