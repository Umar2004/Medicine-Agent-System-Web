import { and, inArray, sql } from "drizzle-orm";
import { db, productBatches, products } from "@/db";
import { productStockSql } from "@/lib/products";
import { handler, ok, parseBody } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { applyBatchAssignment } from "@/lib/batch-assignment";
import { ACTION_TYPES } from "@/lib/constants";
import { orderActionContext } from "@/lib/order-actions";
import { getOrderDetail } from "@/lib/orders";
import { assignBatchesSchema } from "@/lib/validations";
import { canManageCosts } from "@/lib/line-costs";

/**
 * Warehouse assigns batches to a confirmed PI (CLAUDE.md §7.2 step 4, §7.8):
 * confirmed → batch_assigned, stock deducted here. The document stays a proforma_invoice.
 * Rows may draw received (unbatched) stock into new or topped-up batches (Phase 5, `batch_intakes`).
 * A line may be split across batches; split rows keep the line's sort_order. Also edits a batch_assigned PI
 * (see applyBatchAssignment).
 */
export const POST = handler<{ id: string }>(async (req, { params }) => {
  const { id, user, meta, companyId } = await orderActionContext(req, params, "approve_orders");
  const { allocations } = await parseBody(req, assignBatchesSchema);

  const { deducted, restored, intakeSummaries, historyRows } = await db.transaction((tx) =>
    applyBatchAssignment(tx, id, companyId, allocations, user.id),
  );

  // Products now under their low-stock threshold (informational).
  const batchIds = deducted.map((d) => d.batchId);
  const lowStock = batchIds.length
    ? await db
        .select({
          productId: products.id,
          brandName: products.brandName,
          threshold: products.lowStockThreshold,
          totalStock: productStockSql(products.id),
        })
        .from(products)
        .where(
          and(
            inArray(
              products.id,
              db.select({ id: productBatches.productId }).from(productBatches).where(inArray(productBatches.id, batchIds)),
            ),
            sql`${productStockSql(products.id)} < ${products.lowStockThreshold}`,
          ),
        )
    : [];

  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.BATCHES_ASSIGNED,
    entityName: "Order",
    entityId: id,
    // An edit records what it replaced: the previous batches' stock was restored before the new deduction.
    newValue: {
      ...(restored.length ? { edited: true, restored } : {}),
      deducted,
      fromReceived: intakeSummaries.map((b) => ({ batchNumber: b.batchNumber, created: b.created, draws: b.draws })),
      supplierPriceRows: historyRows,
    },
    meta,
  });
  // One entry per batch fed from received stock (created or topped up while packing this order).
  for (const b of intakeSummaries) {
    auditLog({
      user,
      companyId,
      actionType: ACTION_TYPES.BATCH_CREATED_FROM_RECEIPT,
      entityName: "Batch",
      entityId: b.batchId,
      newValue: { ...b, orderId: id },
      meta,
    });
  }
  return ok({ ...(await getOrderDetail(id, companyId, { costs: await canManageCosts(user) })), lowStock });
});
