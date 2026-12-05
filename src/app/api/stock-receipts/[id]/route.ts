import { and, eq, sql } from "drizzle-orm";
import { db, stockReceipts } from "@/db";
import { errors, handler, ok, parseBody, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { ACTION_TYPES } from "@/lib/constants";
import { canManageCosts } from "@/lib/line-costs";
import { requireAnyModule, requirePermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import {
  assertProductsExist,
  assertSupplierExists,
  findStockReceipt,
  isDrawn,
  orderVisibility,
  receiptCostVisibility,
  receiptUses,
  STOCK_RECEIPT_READ_ROUTES,
  syncReceiptPrices,
} from "@/lib/stock-receipts";
import { emptyToNull, stockReceiptUpdateSchema } from "@/lib/validations";

type Params = { id: string };

const DRAWN_MESSAGE = "Stock from this delivery has already been used, so only the date and note can change.";

export const GET = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Stock receipt");
  const user = await requireAuth(req);
  await requireAnyModule(user, STOCK_RECEIPT_READ_ROUTES, { meta: getRequestMeta(req), companyId: null });

  const receipt = await findStockReceipt(id);
  if (!receipt) throw errors.notFound("Stock receipt");
  const [visible, usedFor, costs] = await Promise.all([orderVisibility(user), receiptUses(id, user), canManageCosts(user)]);
  return ok({ ...receiptCostVisibility(costs)(visible(receipt)), usedFor });
});

/**
 * Edit a receipt. While nothing has been drawn (remaining = received) everything can change and the remaining
 * quantity follows the new quantity. After that only the received date and the note. The cost has its own route
 * (`PUT …/cost`, `manage_cost_prices`); the price history row follows product / supplier / date changes here.
 */
export const PUT = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Stock receipt");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  await requirePermission(user, "receive_stock", { meta, companyId: null });
  const input = await parseBody(req, stockReceiptUpdateSchema);

  const { before } = await db.transaction(async (tx) => {
    // Lock the row: a batch intake (Phase 5) drawing from it at the same time must wait.
    const [row] = await tx
      .select()
      .from(stockReceipts)
      .where(and(eq(stockReceipts.id, id), eq(stockReceipts.isDeleted, false)))
      .for("update");
    if (!row) throw errors.notFound("Stock receipt");

    const receivedAt = new Date(input.receivedAt);
    const notes = emptyToNull(input.notes);
    if (isDrawn(row)) {
      const changed =
        input.productId !== row.productId ||
        input.supplierId !== row.supplierId ||
        input.quantity !== row.quantityReceived;
      if (changed) throw errors.conflict(DRAWN_MESSAGE);
      await tx.update(stockReceipts).set({ receivedAt, notes, updatedAt: new Date() }).where(eq(stockReceipts.id, id));
      await syncReceiptPrices(tx, [id]);
      return { before: row };
    }

    await Promise.all([
      input.productId !== row.productId ? assertProductsExist([input.productId], tx) : Promise.resolve(),
      input.supplierId !== row.supplierId ? assertSupplierExists(input.supplierId, tx) : Promise.resolve(),
    ]);
    await tx
      .update(stockReceipts)
      .set({
        productId: input.productId,
        supplierId: input.supplierId,
        quantityReceived: input.quantity,
        quantityRemaining: input.quantity,
        receivedAt,
        notes,
        updatedAt: new Date(),
      })
      .where(eq(stockReceipts.id, id));
    await syncReceiptPrices(tx, [id]);
    return { before: row };
  });

  const after = await findStockReceipt(id);
  auditLog({
    user,
    companyId: null,
    actionType: ACTION_TYPES.STOCK_RECEIPT_UPDATED,
    entityName: "StockReceipt",
    entityId: id,
    oldValue: before,
    newValue: after,
    meta,
  });
  const costs = await canManageCosts(user);
  return ok(after && receiptCostVisibility(costs)((await orderVisibility(user))(after)));
});

/**
 * Soft delete — only while nothing has been drawn from the delivery (its stock simply disappears). Its supplier
 * price history row goes with it.
 */
export const DELETE = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Stock receipt");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  await requirePermission(user, "receive_stock", { meta, companyId: null });

  const before = await findStockReceipt(id);
  if (!before) throw errors.notFound("Stock receipt");

  const deleted = await db.transaction(async (tx) => {
    const [row] = await tx
    .update(stockReceipts)
    .set({ isDeleted: true, updatedAt: new Date() })
    .where(
      and(
        eq(stockReceipts.id, id),
        eq(stockReceipts.isDeleted, false),
        // Re-checked in the UPDATE itself so a concurrent intake can't slip in between.
        sql`${stockReceipts.quantityRemaining} = ${stockReceipts.quantityReceived}`,
      ),
    )
    .returning({ id: stockReceipts.id });
    if (row) await syncReceiptPrices(tx, [id]);
    return row;
  });
  if (!deleted) throw errors.conflict("Stock from this delivery has already been used, so it can't be deleted.");

  auditLog({
    user,
    companyId: null,
    actionType: ACTION_TYPES.STOCK_RECEIPT_DELETED,
    entityName: "StockReceipt",
    entityId: id,
    oldValue: before,
    meta,
  });
  return ok({ id });
});
