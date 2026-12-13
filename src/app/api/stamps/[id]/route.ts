import { and, eq } from "drizzle-orm";
import { companyStamps, db } from "@/db";
import { errors, handler, ok, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { requireCompany } from "@/lib/company-context";
import { ACTION_TYPES } from "@/lib/constants";
import { getRequestMeta } from "@/lib/request-meta";
import { canManageStamps } from "@/lib/stamps";

/**
 * Soft delete (owner / admin only). The stamp leaves the picker, but documents that already carry it keep printing it
 * (the PDF loader does not filter deleted stamps), as with signatures.
 */
export const DELETE = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Stamp");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  if (!canManageStamps(user.role)) {
    auditLog({ user, companyId, actionType: ACTION_TYPES.PERMISSION_DENIED, entityName: "Company stamp (delete)", entityId: id, meta });
    throw errors.forbidden("Only an owner or admin can delete the company stamp.");
  }

  const [stamp] = await db
    .select({ id: companyStamps.id, label: companyStamps.label })
    .from(companyStamps)
    .where(and(eq(companyStamps.id, id), eq(companyStamps.companyId, companyId), eq(companyStamps.isDeleted, false)))
    .limit(1);
  if (!stamp) throw errors.notFound("Stamp");

  await db.update(companyStamps).set({ isDeleted: true }).where(eq(companyStamps.id, id));
  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.STAMP_DELETED,
    entityName: "CompanyStamp",
    entityId: id,
    oldValue: { label: stamp.label },
    meta,
  });
  return ok({ id });
});
