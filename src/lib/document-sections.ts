import "server-only";
import { and, eq } from "drizzle-orm";
import { companyBankDetails, db, signatures } from "@/db";
import { errors } from "@/lib/api";
import { assertStampInCompany } from "@/lib/stamps";
import { emptyToNull, type OrderSectionsInput } from "@/lib/validations";

/** Columns one section update writes (Phase 7c). Shared by quotations and orders (same column names). */
export type SectionValues =
  | { showBankDetails: true; bankDetailId: string }
  | { showOtherDetails: true; paymentTerms: string; marks: string | null; notes: string | null }
  | { signatureId: string }
  | { stampId: string };

/** Audit note on `PI_UPDATED` / `QUOTATION_UPDATED` for a section update. */
export const SECTIONS_AUDIT_NOTE = "sections updated (no revision)";

/**
 * Checks the references of a section update and returns the columns to write — turning the section ON.
 * Bank account: must belong to the company. Signature: one of the user's own in this company (CLAUDE.md §6).
 */
export async function sectionValues(input: OrderSectionsInput, companyId: string, userId: string): Promise<SectionValues> {
  switch (input.section) {
    case "bank": {
      const [bank] = await db
        .select({ id: companyBankDetails.id })
        .from(companyBankDetails)
        .where(and(eq(companyBankDetails.id, input.bankDetailId), eq(companyBankDetails.companyId, companyId)))
        .limit(1);
      if (!bank) throw errors.badRequest("Selected bank account does not belong to this company");
      return { showBankDetails: true, bankDetailId: input.bankDetailId };
    }
    case "other":
      return {
        showOtherDetails: true,
        paymentTerms: input.paymentTerms,
        marks: emptyToNull(input.marks),
        notes: emptyToNull(input.notes),
      };
    case "signature": {
      const [sig] = await db
        .select({ userId: signatures.userId })
        .from(signatures)
        .where(and(eq(signatures.id, input.signatureId), eq(signatures.companyId, companyId), eq(signatures.isDeleted, false)))
        .limit(1);
      if (!sig || sig.userId !== userId) throw errors.badRequest("Pick one of your own signatures");
      return { signatureId: input.signatureId };
    }
    case "stamp":
      // Phase 9a: a company stamp — any user of the company may pick it.
      await assertStampInCompany(input.stampId, companyId);
      return { stampId: input.stampId };
  }
}

/** The same keys from the row before the update — the audit's old value. */
export function pickSectionFields(row: Record<string, unknown>, values: SectionValues): Record<string, unknown> {
  return Object.fromEntries(Object.keys(values).map((k) => [k, row[k] ?? null]));
}
