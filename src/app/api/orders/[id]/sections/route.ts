import { and, eq } from "drizzle-orm";
import { db, orders } from "@/db";
import { errors, handler, ok, parseBody, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { requireCompany } from "@/lib/company-context";
import { ACTION_TYPES, type OrderStatus } from "@/lib/constants";
import { pickSectionFields, SECTIONS_AUDIT_NOTE, sectionValues } from "@/lib/document-sections";
import { getOrderDetail, transitionOrder } from "@/lib/orders";
import { requirePermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { orderSectionsSchema } from "@/lib/validations";

type Params = { id: string };

/** Before the invoice exists; the CI has its own editor. */
const SECTION_STATUSES: OrderStatus[] = ["draft", "sent", "negotiating", "confirmed", "batch_assigned"];

/**
 * Phase 7c: add or change bank details, notes & other details or the e-signature of a PI **without revising it** —
 * no revision, no status change, lines and totals untouched. Saving turns the section ON (so the CI no longer
 * enforces it). Freight still needs a revision (it changes the total).
 */
export const PATCH = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Order");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requirePermission(user, "manage_proforma_invoices", { meta, companyId });

  const input = await parseBody(req, orderSectionsSchema);
  const [values, [before]] = await Promise.all([
    sectionValues(input, companyId, user.id),
    db
      .select()
      .from(orders)
      .where(and(eq(orders.id, id), eq(orders.companyId, companyId), eq(orders.isDeleted, false)))
      .limit(1),
  ]);
  if (!before) throw errors.notFound("Order");

  // One statement: locks the row, re-checks the status, writes the section — status and revision stay.
  await transitionOrder(id, companyId, SECTION_STATUSES, { ...values, updatedAt: new Date() });

  const after = await getOrderDetail(id, companyId);
  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.PI_UPDATED,
    entityName: "Order",
    entityId: id,
    oldValue: { section: input.section, ...pickSectionFields(before, values) },
    newValue: { section: input.section, note: SECTIONS_AUDIT_NOTE, ...values },
    meta,
  });
  return ok(after);
});
