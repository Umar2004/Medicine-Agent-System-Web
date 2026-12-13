import "server-only";
import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { companyStamps, db } from "@/db";
import { errors, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { getAccessibleCompanies, requireCompany } from "@/lib/company-context";
import { ACTION_TYPES, type Role } from "@/lib/constants";
import type { RequestMeta } from "@/lib/request-meta";

/** Phase 9a: the company stamp is uploaded and deleted by an owner or admin only (same rule as the hand-made batch). */
export const canManageStamps = (role: Role) => role === "owner" || role === "admin";

/** `?companyId=` of a stamp request, or null when absent. */
function companyIdParam(req: NextRequest): string | null {
  const raw = req.nextUrl.searchParams.get("companyId");
  return raw ? requireUuid(raw, "Company") : null;
}

/** The owner may use any company; everyone else only a company they are assigned to. */
async function assertCompanyAccess(user: SessionUser, companyId: string): Promise<boolean> {
  return (await getAccessibleCompanies(user)).some((c) => c.id === companyId);
}

/**
 * Company whose stamps are LISTED: `?companyId=` (the company being edited on the Companies page, follow-up 2) after
 * an access check, else the company selected in the top bar (the pickers on PI / CI / packing list).
 */
export async function stampListCompany(req: NextRequest, user: SessionUser): Promise<string> {
  const companyId = companyIdParam(req);
  if (!companyId) return requireCompany(req, user);
  if (!(await assertCompanyAccess(user, companyId))) throw errors.forbidden("You do not have access to this company");
  return companyId;
}

/**
 * Company whose stamps are UPLOADED / DELETED (Phase 9a follow-up 2): `?companyId=` is required — the company being
 * edited, never the top-bar company. Owner: any company; admin: only a company they are assigned to; other roles:
 * never. Denials are audited `PermissionDenied`.
 */
export async function stampManageCompany(
  req: NextRequest,
  user: SessionUser,
  meta: RequestMeta,
  action: "upload" | "delete",
  entityId?: string,
): Promise<string> {
  const companyId = companyIdParam(req);
  if (!companyId) throw errors.badRequest("companyId is required");
  const denied = (message: string) => {
    auditLog({ user, companyId, actionType: ACTION_TYPES.PERMISSION_DENIED, entityName: `Company stamp (${action})`, entityId, meta });
    return errors.forbidden(message);
  };
  if (!canManageStamps(user.role)) throw denied(`Only an owner or admin can ${action} the company stamp.`);
  if (!(await assertCompanyAccess(user, companyId))) throw denied("You do not have access to this company");
  return companyId;
}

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
