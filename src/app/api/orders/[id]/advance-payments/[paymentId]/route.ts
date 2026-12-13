import { db } from "@/db";
import { removeAdvancePayment } from "@/lib/advance-payments";
import { handler, ok, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { requireCompany } from "@/lib/company-context";
import { ACTION_TYPES } from "@/lib/constants";
import { getOrderDetail } from "@/lib/orders";
import { requireAnyPermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";

type Params = { id: string; paymentId: string };

/** Remove an advance payment (soft delete, Phase 9a). Same permission and status rule as adding one. */
export const DELETE = handler<Params>(async (req, { params }) => {
  const p = await params;
  const id = requireUuid(p.id, "Order");
  const paymentId = requireUuid(p.paymentId, "Advance payment");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requireAnyPermission(user, ["manage_proforma_invoices", "manage_orders"], { meta, companyId });

  const removed = await db.transaction((tx) => removeAdvancePayment(tx, { orderId: id, companyId, paymentId }));

  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.ADVANCE_PAYMENT_REMOVED,
    entityName: "Order",
    entityId: id,
    oldValue: { paymentId, ...removed },
    meta,
  });
  return ok(await getOrderDetail(id, companyId));
});
