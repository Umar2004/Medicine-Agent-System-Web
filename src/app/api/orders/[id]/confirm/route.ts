import { db } from "@/db";
import { errors, handler, ok } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { ACTION_TYPES } from "@/lib/constants";
import { canManageCosts, linesMissingCost } from "@/lib/line-costs";
import { orderActionContext } from "@/lib/order-actions";
import { getOrderDetail, transitionOrder } from "@/lib/orders";

/**
 * Customer confirmed the PI: sent/negotiating → confirmed. No stock movement — batches come next.
 * Every line needs its internal cost (LKR) and price type first (audit/08 §6.7, Q4b).
 */
export const POST = handler<{ id: string }>(async (req, { params }) => {
  const { id, user, meta, companyId } = await orderActionContext(req, params, "approve_proforma_invoices");

  const now = new Date();
  const prev = await db.transaction(async (tx) => {
    // The transition locks the order row (status errors come first); a missing cost then rolls it back.
    // Edits lock the same row, so the lines can't change between the update and the check.
    const from = await transitionOrder(
      id,
      companyId,
      ["sent", "negotiating"],
      {
        status: "confirmed",
        approvedBy: user.id,
        approvedAt: now,
        rejectionReason: null,
        rejectedBy: null,
        rejectedAt: null,
        updatedAt: now,
      },
      tx,
    );
    const missing = await linesMissingCost(tx, id);
    if (missing.length > 0) {
      throw errors.conflict(
        `Enter the cost (LKR) and wholesale/retail type on every line before confirming. Missing: ${missing.join(", ")}.`,
        { missingCostLines: missing },
      );
    }
    return from;
  });

  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.PI_CONFIRMED,
    entityName: "Order",
    entityId: id,
    newValue: { from: prev.from, revisionNumber: prev.revisionNumber },
    meta,
  });
  return ok(await getOrderDetail(id, companyId, { costs: await canManageCosts(user) }));
});
