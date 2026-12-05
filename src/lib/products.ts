import "server-only";
import { and, eq, ne, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db, manufacturers, products } from "@/db";
import { errors } from "@/lib/api";

// ---------------------------------------------------------------- product stock (CLAUDE.md §7.9)
// The ONLY place that adds stock up. Every product total (lists, detail, dashboard, low stock, reports,
// valid-batches, assign-batches) goes through these fragments:
//   product stock = unbatched (stock_receipts.quantity_remaining) + batch stock (product_batches.stock_quantity)
// Each takes the outer product id (a column or raw SQL such as sql`p.id`) and is a correlated scalar subquery.

/** Received from suppliers, not yet turned into batches (Phase 4 stock receipts). */
export const unbatchedStockSql = (productId: AnyColumn | SQL): SQL<number> =>
  sql<number>`coalesce((select sum(sr_.quantity_remaining) from app.stock_receipts sr_
    where sr_.product_id = ${productId} and sr_.is_deleted = false), 0)::int`;

/** Identified stock in non-deleted batches. */
export const batchStockSql = (productId: AnyColumn | SQL): SQL<number> =>
  sql<number>`coalesce((select sum(sb_.stock_quantity) from app.product_batches sb_
    where sb_.product_id = ${productId} and sb_.is_deleted = false), 0)::int`;

/** Total product stock = unbatched + batch stock. */
export const productStockSql = (productId: AnyColumn | SQL): SQL<number> =>
  sql<number>`(${unbatchedStockSql(productId)} + ${batchStockSql(productId)})`;

/** Legacy stock value at the old batch cost (inventory report until Phase 7). Unbatched stock has no cost. */
export const legacyBatchStockValueSql = (productId: AnyColumn | SQL): SQL<number> =>
  sql<number>`coalesce((select sum(sv_.stock_quantity * coalesce(sv_.cost_price, 0)) from app.product_batches sv_
    where sv_.product_id = ${productId} and sv_.is_deleted = false), 0)::float8`;

/** Non-deleted batch count. */
export const batchCountSql = (productId: AnyColumn | SQL): SQL<number> =>
  sql<number>`(select count(*) from app.product_batches sc_ where sc_.product_id = ${productId} and sc_.is_deleted = false)::int`;

export const productListColumns = {
  id: products.id,
  productNumber: products.productNumber,
  brandName: products.brandName,
  genericName: products.genericName,
  manufacturerId: products.manufacturerId,
  manufacturerName: manufacturers.name,
  unit: products.unit,
  country: products.country,
  lowStockThreshold: products.lowStockThreshold,
  totalStock: productStockSql(products.id).mapWith(Number),
  unbatchedStock: unbatchedStockSql(products.id).mapWith(Number),
  batchStock: batchStockSql(products.id).mapWith(Number),
  batchCount: batchCountSql(products.id).mapWith(Number),
  createdAt: products.createdAt,
  updatedAt: products.updatedAt,
};

export async function findProduct(id: string) {
  const [row] = await db
    .select(productListColumns)
    .from(products)
    .leftJoin(manufacturers, eq(manufacturers.id, products.manufacturerId))
    .where(and(eq(products.id, id), eq(products.isDeleted, false)))
    .limit(1);
  return row ?? null;
}

/** Duplicate rule (CLAUDE.md §7.7): same brand name + same manufacturer → blocked. */
export async function assertNoDuplicateProduct(
  brandName: string,
  manufacturerId: string | null,
  excludeId?: string,
): Promise<void> {
  const [dup] = await db
    .select({ id: products.id, productNumber: products.productNumber })
    .from(products)
    .where(
      and(
        eq(products.isDeleted, false),
        sql`lower(${products.brandName}) = lower(${brandName})`,
        manufacturerId ? eq(products.manufacturerId, manufacturerId) : sql`${products.manufacturerId} is null`,
        excludeId ? ne(products.id, excludeId) : undefined,
      ),
    )
    .limit(1);
  if (dup) {
    throw errors.conflict(`A product with this brand name and manufacturer already exists (${dup.productNumber})`);
  }
}

export async function assertManufacturerExists(manufacturerId: string | null): Promise<void> {
  if (!manufacturerId) return;
  const [row] = await db
    .select({ id: manufacturers.id })
    .from(manufacturers)
    .where(and(eq(manufacturers.id, manufacturerId), eq(manufacturers.isDeleted, false)))
    .limit(1);
  if (!row) throw errors.badRequest("Selected manufacturer does not exist");
}

/** Read access: products are used by these pages' workflows. */
export const PRODUCT_READ_ROUTES = ["/products", "/batches", "/quotations", "/invoices", "/supplier-prices", "/reports"];
