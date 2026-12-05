import { and, eq } from "drizzle-orm";
import { db, stockReceipts } from "@/db";
import { errors, handler, ok, parseBody, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { ACTION_TYPES } from "@/lib/constants";
import { requirePermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { batchesFedBy, findStockReceipt, orderVisibility, recomputeBatchCosts, syncReceiptPrices } from "@/lib/stock-receipts";
import { stockReceiptCostSchema } from "@/lib/validations";

type Params = { id: string };

/**
 * PUT /api/stock-receipts/[id]/cost — set or clear a delivery's cost per unit + type (`manage_cost_prices`).
 * Allowed at any time, also after its stock was drawn into batches (audit/08 §13.4): the supplier price history row
 * follows, and the cost of every batch fed from it is recomputed. Invoices already created keep their cost.
 */
export const PUT = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Stock receipt");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  await requirePermission(user, "manage_cost_prices", { meta, companyId: null });
  const input = await parseBody(req, stockReceiptCostSchema);

  const { before, batches } = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        receiptNumber: stockReceipts.receiptNumber,
        costPriceLkr: stockReceipts.costPriceLkr,
        costPriceType: stockReceipts.costPriceType,
      })
      .from(stockReceipts)
      .where(and(eq(stockReceipts.id, id), eq(stockReceipts.isDeleted, false)))
      .for("update");
    if (!row) throw errors.notFound("Stock receipt");

    await tx
      .update(stockReceipts)
      .set({
        costPriceLkr: input.costPriceLkr === null ? null : input.costPriceLkr.toFixed(2),
        costPriceType: input.costPriceType || null,
        updatedAt: new Date(),
      })
      .where(eq(stockReceipts.id, id));
    await syncReceiptPrices(tx, [id]);
    const fed = await batchesFedBy(tx, id);
    await recomputeBatchCosts(tx, fed);
    return { before: row, batches: fed };
  });

  auditLog({
    user,
    companyId: null,
    actionType: ACTION_TYPES.STOCK_RECEIPT_UPDATED,
    entityName: "StockReceipt",
    entityId: id,
    oldValue: {
      receiptNumber: before.receiptNumber,
      costPriceLkr: before.costPriceLkr === null ? null : Number(before.costPriceLkr),
      costPriceType: before.costPriceType,
    },
    newValue: {
      receiptNumber: before.receiptNumber,
      costPriceLkr: input.costPriceLkr,
      costPriceType: input.costPriceType || null,
      batchesRecosted: batches.length,
    },
    meta,
  });

  const after = await findStockReceipt(id);
  return ok(after && (await orderVisibility(user))(after));
});
