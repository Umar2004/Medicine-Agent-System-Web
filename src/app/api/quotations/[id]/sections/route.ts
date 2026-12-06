import { and, eq, inArray } from "drizzle-orm";
import { db, quotations } from "@/db";
import { errors, handler, ok, parseBody, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { requireCompany } from "@/lib/company-context";
import { ACTION_TYPES } from "@/lib/constants";
import { pickSectionFields, SECTIONS_AUDIT_NOTE, sectionValues } from "@/lib/document-sections";
import { requirePermission } from "@/lib/permissions";
import { getQuotationDetail, QUOTATION_EDITABLE_STATUSES } from "@/lib/quotations";
import { getRequestMeta } from "@/lib/request-meta";
import { quotationSectionsSchema } from "@/lib/validations";

type Params = { id: string };

/**
 * Phase 7c: add or change bank details or notes & other details of a quotation **without revising it** (any status
 * before converted) — no revision, no status change. Saving turns the section ON, so it carries over on conversion.
 */
export const PATCH = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Quotation");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requirePermission(user, "manage_quotations", { meta, companyId });

  const input = await parseBody(req, quotationSectionsSchema);
  const scope = and(eq(quotations.id, id), eq(quotations.companyId, companyId), eq(quotations.isDeleted, false));
  const [values, [before]] = await Promise.all([
    sectionValues(input, companyId, user.id),
    db.select().from(quotations).where(scope).limit(1),
  ]);
  if (!before) throw errors.notFound("Quotation");

  // One atomic UPDATE that re-checks the status (no revision, status unchanged).
  const [updated] = await db
    .update(quotations)
    .set({ ...values, updatedAt: new Date() })
    .where(and(scope, inArray(quotations.status, QUOTATION_EDITABLE_STATUSES)))
    .returning({ id: quotations.id });
  if (!updated) {
    const [current] = await db.select({ status: quotations.status }).from(quotations).where(scope).limit(1);
    if (!current) throw errors.notFound("Quotation");
    throw errors.conflict(`Not allowed while the quotation is ${current.status}.`);
  }

  const after = await getQuotationDetail(id, companyId);
  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.QUOTATION_UPDATED,
    entityName: "Quotation",
    entityId: id,
    oldValue: { section: input.section, ...pickSectionFields(before, values) },
    newValue: { section: input.section, note: SECTIONS_AUDIT_NOTE, ...values },
    meta,
  });
  return ok(after);
});
