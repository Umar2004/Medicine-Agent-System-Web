import { db } from "@/db";
import { addAdvancePayment } from "@/lib/advance-payments";
import { errors, handler, ok, parseBody, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { requireCompany, resolveCompany } from "@/lib/company-context";
import { ACTION_TYPES } from "@/lib/constants";
import { getOrderDetail, ORDER_READ_ROUTES } from "@/lib/orders";
import { requireAnyModule, requireAnyPermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { advancePaymentSchema, emptyToNull } from "@/lib/validations";

type Params = { id: string };

/** Advance payments of the PI with the total received and the balance payable (Phase 9a). */
export const GET = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Order");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, ORDER_READ_ROUTES, { meta: getRequestMeta(req), companyId });
  const order = await getOrderDetail(id, companyId);
  if (!order) throw errors.notFound("Order");
  return ok({
    advancePayments: order.advancePayments,
    advanceTotalUsd: order.advanceTotalUsd,
    balancePayableUsd: order.balancePayableUsd,
  });
});

/**
 * Record an advance payment (Phase 9a): any status but cancelled, no revision. Σ advances ≤ PI total. The body has
 * no order or company field — both come from the URL / the order row (`addAdvancePayment`). Returns the order detail.
 */
export const POST = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Order");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requireAnyPermission(user, ["manage_proforma_invoices", "manage_orders"], { meta, companyId });

  const input = await parseBody(req, advancePaymentSchema);
  const payment = await db.transaction((tx) => addAdvancePayment(tx, { orderId: id, companyId, userId: user.id, input }));

  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.ADVANCE_PAYMENT_ADDED,
    entityName: "Order",
    entityId: id,
    newValue: {
      paymentId: payment.id,
      orderNumber: payment.orderNumber,
      amountUsd: input.amountUsd,
      receivedOn: input.receivedOn,
      reference: emptyToNull(input.reference),
      note: emptyToNull(input.note),
    },
    meta,
  });
  return ok(await getOrderDetail(id, companyId), { status: 201 });
});
