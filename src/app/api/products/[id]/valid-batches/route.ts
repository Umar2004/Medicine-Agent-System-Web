import { and, asc, eq, gt, not, sql } from "drizzle-orm";
import { db, productBatches, products, stockReceipts, suppliers } from "@/db";
import { productStockSql } from "@/lib/products";
import { errors, handler, ok, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { BATCH_READ_ROUTES, batchQuery, deactivateExpiredBatches, expSortKey, isExpired } from "@/lib/batches";
import { requireAnyModule } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";

/**
 * Packing data for one product (CLAUDE.md §7.8, Phase 5):
 * - `batches`: usable for assignment — stock > 0, active, not expired, earliest expiry first;
 * - `knownBatches`: every batch of the product (incl. zero-stock, inactive, expired and deleted) so a typed batch
 *   number can be matched: MFD/EXP locked, or the reason it can't be used;
 * - `received`: unbatched stock per delivery (open receipts, oldest first), which packing turns into batches — a
 *   received row picks one delivery (Phase 7b). No GRN number or cost.
 */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Product");
  const user = await requireAuth(req);
  await requireAnyModule(user, BATCH_READ_ROUTES, { meta: getRequestMeta(req), companyId: null });
  await deactivateExpiredBatches();

  const [product] = await db
    .select({
      id: products.id,
      brandName: products.brandName,
      lowStockThreshold: products.lowStockThreshold,
      totalStock: productStockSql(products.id),
    })
    .from(products)
    .where(and(eq(products.id, id), eq(products.isDeleted, false)))
    .limit(1);
  if (!product) throw errors.notFound("Product");

  const batches = await batchQuery()
    .where(
      and(
        eq(productBatches.productId, id),
        eq(productBatches.isDeleted, false),
        eq(productBatches.isActive, true),
        gt(productBatches.stockQuantity, 0),
        not(isExpired),
      ),
    )
    .orderBy(asc(expSortKey), asc(productBatches.createdAt));

  const [knownBatches, receivedRows] = await Promise.all([
    db
      .select({
        id: productBatches.id,
        batchNumber: productBatches.batchNumber,
        mfd: productBatches.mfd,
        exp: productBatches.exp,
        stockQuantity: productBatches.stockQuantity,
        isActive: productBatches.isActive,
        isDeleted: productBatches.isDeleted,
        expired: sql<boolean>`${isExpired}`,
        supplierName: suppliers.name,
      })
      .from(productBatches)
      .leftJoin(suppliers, eq(suppliers.id, productBatches.supplierId))
      .where(eq(productBatches.productId, id))
      .orderBy(asc(productBatches.batchNumber)),
    db
      .select({
        receiptId: stockReceipts.id,
        receivedAt: stockReceipts.receivedAt,
        supplierId: stockReceipts.supplierId,
        supplierName: suppliers.name,
        remaining: stockReceipts.quantityRemaining,
      })
      .from(stockReceipts)
      .innerJoin(suppliers, eq(suppliers.id, stockReceipts.supplierId))
      .where(
        and(
          eq(stockReceipts.productId, id),
          eq(stockReceipts.isDeleted, false),
          gt(stockReceipts.quantityRemaining, 0),
        ),
      )
      .orderBy(asc(stockReceipts.receivedAt), asc(stockReceipts.id)),
  ]);

  const receipts = receivedRows.map((r) => ({ ...r, receivedAt: r.receivedAt.toISOString() }));
  return ok({
    product,
    batches,
    knownBatches,
    received: { total: receipts.reduce((n, r) => n + r.remaining, 0), receipts },
  });
});
