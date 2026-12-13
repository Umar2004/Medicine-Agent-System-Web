import "server-only";
import { and, eq } from "drizzle-orm";
import { companyStamps, db } from "@/db";
import { errors } from "@/lib/api";
import type { Role } from "@/lib/constants";

/** Phase 9a: the company stamp is uploaded and deleted by an owner or admin only (same rule as the hand-made batch). */
export const canManageStamps = (role: Role) => role === "owner" || role === "admin";

/**
 * A stamp being *picked* for a document must belong to the document's company and not be deleted. A stamp that is
 * already on the document is never re-checked (a soft-deleted stamp keeps printing where it was used).
 */
export async function assertStampInCompany(stampId: string, companyId: string): Promise<void> {
  const [row] = await db
    .select({ id: companyStamps.id })
    .from(companyStamps)
    .where(and(eq(companyStamps.id, stampId), eq(companyStamps.companyId, companyId), eq(companyStamps.isDeleted, false)))
    .limit(1);
  if (!row) throw errors.badRequest("Pick a company stamp of this company");
}

/** Label of a stamp for detail pages — deleted ones included (they still print). */
export async function stampSummary(stampId: string | null): Promise<{ id: string; label: string } | null> {
  if (!stampId) return null;
  const [row] = await db
    .select({ id: companyStamps.id, label: companyStamps.label })
    .from(companyStamps)
    .where(eq(companyStamps.id, stampId))
    .limit(1);
  return row ?? null;
}
