import "server-only";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db, orders, products, stockReceipts, suppliers, users, type Transaction } from "@/db";
import { errors } from "@/lib/api";
import type { PriceType } from "@/lib/constants";
import { getAccessibleCompanies } from "@/lib/company-context";
import type { SessionUser } from "@/lib/jwt";

/**
 * Stock receipts (GRNs) — SHARED like products, batches and suppliers (no company). Only the optional
 * "received for" order belongs to a company; its number is shown only to users who can access that company.
 * Internal data: supplier, GRN number, received date and cost never appear on any PDF. The cost per unit (Phase 6)
 * is shown and set only with `manage_cost_prices` (`receiptCostVisibility`).
 */

/** Pages whose users read receipts: the receipts page itself, product detail (stock section) and the PI page. */
export const STOCK_RECEIPT_READ_ROUTES = ["/stock-receipts", "/products", "/orders"];

/** A receipt is "drawn" once any of it was turned into a batch (Phase 5); then only date and note can change. */
export const isDrawn = (r: { quantityReceived: number; quantityRemaining: number }) =>
  r.quantityRemaining < r.quantityReceived;

export const stockReceiptColumns = {
  id: stockReceipts.id,
  receiptNumber: stockReceipts.receiptNumber,
  productId: stockReceipts.productId,
  productNumber: products.productNumber,
  productName: products.brandName,
  productUnit: products.unit,
  supplierId: stockReceipts.supplierId,
  supplierNumber: suppliers.supplierNumber,
  supplierName: suppliers.name,
  orderId: stockReceipts.orderId,
  orderNumber: orders.orderNumber,
  orderCompanyId: orders.companyId,
  quantityReceived: stockReceipts.quantityReceived,
  quantityRemaining: stockReceipts.quantityRemaining,
  receivedAt: stockReceipts.receivedAt,
  notes: stockReceipts.notes,
  costPriceLkr: sql<number | null>`${stockReceipts.costPriceLkr}::float8`,
  costPriceType: stockReceipts.costPriceType,
  createdBy: stockReceipts.createdBy,
  createdByName: users.fullName,
  createdAt: stockReceipts.createdAt,
  updatedAt: stockReceipts.updatedAt,
};

export function stockReceiptQuery() {
  return db
    .select(stockReceiptColumns)
    .from(stockReceipts)
    .innerJoin(products, eq(products.id, stockReceipts.productId))
    .innerJoin(suppliers, eq(suppliers.id, stockReceipts.supplierId))
    .leftJoin(orders, eq(orders.id, stockReceipts.orderId))
    .leftJoin(users, eq(users.id, stockReceipts.createdBy));
}

type ReceiptRow = Awaited<ReturnType<typeof stockReceiptQuery>>[number];

/** Hides the "for order" link when the order belongs to a company the viewer can't access. */
export async function orderVisibility(user: SessionUser): Promise<(row: ReceiptRow) => ReceiptRow> {
  if (user.role === "owner") return (row) => row;
  const allowed = new Set((await getAccessibleCompanies(user)).map((c) => c.id));
  return (row) =>
    row.orderCompanyId && !allowed.has(row.orderCompanyId)
      ? { ...row, orderId: null, orderNumber: null, orderCompanyId: null }
      : row;
}

/** A receipt row as a viewer may see it: without the cost fields unless they hold `manage_cost_prices`. */
export type VisibleReceipt<T extends { costPriceLkr: number | null; costPriceType: unknown }> = Omit<
  T,
  "costPriceLkr" | "costPriceType"
> &
  Partial<Pick<T, "costPriceLkr" | "costPriceType">>;

export function receiptCostVisibility(costs: boolean) {
  return <T extends { costPriceLkr: number | null; costPriceType: unknown }>(row: T): VisibleReceipt<T> => {
    if (costs) return row;
    const copy: VisibleReceipt<T> = { ...row };
    delete copy.costPriceLkr;
    delete copy.costPriceType;
    return copy;
  };
}

export async function findStockReceipt(id: string) {
  const [row] = await stockReceiptQuery()
    .where(and(eq(stockReceipts.id, id), eq(stockReceipts.isDeleted, false)))
    .limit(1);
  return row ?? null;
}

export async function assertProductsExist(productIds: string[], exec: Transaction | typeof db = db): Promise<void> {
  const unique = [...new Set(productIds)];
  if (unique.length === 0) return;
  const found = await exec
    .select({ id: products.id })
    .from(products)
    .where(and(inArray(products.id, unique), eq(products.isDeleted, false)));
  if (found.length !== unique.length) throw errors.badRequest("A selected product does not exist");
}

export async function assertSupplierExists(supplierId: string, exec: Transaction | typeof db = db): Promise<void> {
  const [row] = await exec
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.isDeleted, false)))
    .limit(1);
  if (!row) throw errors.badRequest("Selected supplier does not exist");
}

type Row = Record<string, unknown>;
const rowsOf = async <T extends Row>(q: SQL, exec: Transaction | typeof db = db) =>
  (await exec.execute(q)) as unknown as T[];

export interface ReceiptUse {
  batchId: string;
  batchNumber: string;
  mfd: string | null;
  exp: string | null;
  quantity: number;
  orderId: string | null;
  orderNumber: string | null;
  createdAt: string;
}

/**
 * "Used for": the batches made or topped up from one receipt (batch_intakes, Phase 5), newest first. The packing
 * order is shown only to users who can access its company.
 */
export async function receiptUses(receiptId: string, user: SessionUser): Promise<ReceiptUse[]> {
  const rows = await rowsOf(sql`
    select bi.batch_id, b.batch_number, b.mfd, b.exp, bi.quantity, bi.order_id, o.order_number, o.company_id,
           bi.created_at
    from app.batch_intakes bi
    join app.product_batches b on b.id = bi.batch_id
    left join app.orders o on o.id = bi.order_id
    where bi.receipt_id = ${receiptId}::uuid
    order by bi.created_at desc, b.batch_number`);
  const allowed =
    user.role === "owner" ? null : new Set((await getAccessibleCompanies(user)).map((c) => c.id));
  return rows.map((r) => {
    const visible = r.order_id != null && (allowed === null || allowed.has(String(r.company_id)));
    return {
      batchId: String(r.batch_id),
      batchNumber: String(r.batch_number),
      mfd: (r.mfd as string | null) ?? null,
      exp: (r.exp as string | null) ?? null,
      quantity: Number(r.quantity),
      orderId: visible ? String(r.order_id) : null,
      orderNumber: visible ? String(r.order_number) : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  });
}

export interface OrderReceiptLine {
  productId: string;
  brandName: string;
  unit: string | null;
  ordered: number;
  received: number;
}

/** Per product of a PI: quantity ordered (all its lines) and quantity received for this order (non-deleted GRNs). */
export async function receivedForOrders(orderIds: string[]): Promise<Map<string, OrderReceiptLine[]>> {
  const byOrder = new Map<string, OrderReceiptLine[]>();
  if (orderIds.length === 0) return byOrder;
  const rows = await rowsOf(sql`
    select i.order_id, i.product_id, p.brand_name, p.unit, min(i.sort_order) as first_line,
           sum(i.quantity)::int as ordered,
           coalesce((select sum(r.quantity_received) from app.stock_receipts r
                     where r.order_id = i.order_id and r.product_id = i.product_id and r.is_deleted = false), 0)::int as received
    from app.order_items i
    join app.products p on p.id = i.product_id
    where i.order_id in (${sql.join(orderIds.map((id) => sql`${id}::uuid`), sql`, `)})
    group by i.order_id, i.product_id, p.brand_name, p.unit
    order by i.order_id, first_line`);
  for (const r of rows) {
    const orderId = String(r.order_id);
    const list = byOrder.get(orderId) ?? [];
    list.push({
      productId: String(r.product_id),
      brandName: String(r.brand_name),
      unit: (r.unit as string | null) ?? null,
      ordered: Number(r.ordered),
      received: Number(r.received),
    });
    byOrder.set(orderId, list);
  }
  return byOrder;
}

export interface ReceivableOrder {
  id: string;
  orderNumber: string;
  companyId: string;
  companyName: string;
  customerName: string;
  approvedAt: string | null;
  lines: OrderReceiptLine[];
}

/** "For order" choices: confirmed PIs in every company the user can access, oldest confirmation first. */
export async function receivableOrders(user: SessionUser): Promise<ReceivableOrder[]> {
  const companies = await getAccessibleCompanies(user);
  if (companies.length === 0) return [];
  const rows = await rowsOf(sql`
    select o.id, o.order_number, o.company_id, co.name as company_name, c.name as customer_name, o.approved_at
    from app.orders o
    join app.customers c on c.id = o.customer_id
    join app.companies co on co.id = o.company_id
    where o.is_deleted = false and o.document_type = 'proforma_invoice' and o.status = 'confirmed'
      and o.company_id in (${sql.join(companies.map((c) => sql`${c.id}::uuid`), sql`, `)})
    order by o.approved_at nulls last, o.order_number`);
  const lines = await receivedForOrders(rows.map((r) => String(r.id)));
  return rows.map((r) => ({
    id: String(r.id),
    orderNumber: String(r.order_number),
    companyId: String(r.company_id),
    companyName: String(r.company_name),
    customerName: String(r.customer_name),
    approvedAt: r.approved_at ? new Date(String(r.approved_at)).toISOString() : null,
    lines: lines.get(String(r.id)) ?? [],
  }));
}

// ---------- Cost (Phase 6, audit/08 §13.4) ----------

/**
 * Keeps each receipt's supplier price history row in step with the receipt (one row per receipt, `source =
 * 'stock_receipt'`, no company — stock and suppliers are shared): written when it has a cost, updated when the cost,
 * supplier, product or date changes, removed when the cost is cleared or the receipt deleted. Two queries for any
 * number of receipts.
 */
export async function syncReceiptPrices(tx: Transaction, receiptIds: string[]): Promise<void> {
  const ids = [...new Set(receiptIds)];
  if (ids.length === 0) return;
  const list = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  await tx.execute(sql`
    delete from app.supplier_price_history h
    using app.stock_receipts r
    where h.receipt_id = r.id and r.id in (${list}) and (r.is_deleted or r.cost_price_lkr is null)`);
  await tx.execute(sql`
    insert into app.supplier_price_history
      (supplier_id, product_id, company_id, price_lkr, price_type, recorded_at, source, order_id, notes, receipt_id)
    select r.supplier_id, r.product_id, null, r.cost_price_lkr, r.cost_price_type, r.received_at, 'stock_receipt', null,
           r.receipt_number || ' · ' || to_char(r.quantity_received, 'FM999,999,999') || coalesce(' ' || p.unit, '') || ' received',
           r.id
    from app.stock_receipts r
    join app.products p on p.id = r.product_id
    where r.id in (${list}) and r.is_deleted = false and r.cost_price_lkr is not null
    on conflict (receipt_id) where receipt_id is not null do update
      set supplier_id = excluded.supplier_id, product_id = excluded.product_id, price_lkr = excluded.price_lkr,
          price_type = excluded.price_type, recorded_at = excluded.recorded_at, notes = excluded.notes`);
}

/** Batches made or topped up from a receipt (its batch_intakes). */
export async function batchesFedBy(tx: Transaction, receiptId: string): Promise<string[]> {
  const rows = await rowsOf<{ batch_id: string }>(
    sql`select distinct batch_id from app.batch_intakes where receipt_id = ${receiptId}::uuid`,
    tx,
  );
  return rows.map((r) => String(r.batch_id));
}

/**
 * Batch cost = weighted average of its intakes' receipt costs (audit/08 §13.4): Σ(intake qty × receipt cost) /
 * Σ(intake qty with a cost). Intakes from receipts without a cost are left out; none costed → NULL. The price type is
 * the latest costed intake's. Only batches with intakes are touched — older batches keep their legacy cost.
 * A batch added by hand (Phase 8b) counts its hand-made part too: `manual_quantity` (fixed at creation) at
 * `manual_cost_price` is one more term of the average, and its `manual_price_type` is used when no intake has a cost.
 * Internal only (`product_batches.cost_price` / `price_type`), copied to invoice lines at finalize.
 */
export async function recomputeBatchCosts(tx: Transaction, batchIds: string[]): Promise<void> {
  const ids = [...new Set(batchIds)];
  if (ids.length === 0) return;
  await tx.execute(sql`
    update app.product_batches b
    set cost_price = round(
          (coalesce(s.cost_sum, 0) + case when b.manual_cost_price is not null then coalesce(b.manual_quantity, 0) * b.manual_cost_price else 0 end)
          / nullif(coalesce(s.costed_qty, 0) + case when b.manual_cost_price is not null then coalesce(b.manual_quantity, 0) else 0 end, 0),
          2),
        price_type = coalesce(s.price_type, case when b.manual_cost_price is not null then b.manual_price_type end)
    from (
      select bi.batch_id,
             sum(bi.quantity * r.cost_price_lkr) filter (where r.cost_price_lkr is not null) as cost_sum,
             sum(bi.quantity) filter (where r.cost_price_lkr is not null) as costed_qty,
             (array_agg(r.cost_price_type order by bi.created_at desc, bi.id desc)
                filter (where r.cost_price_lkr is not null))[1] as price_type
      from app.batch_intakes bi
      join app.stock_receipts r on r.id = bi.receipt_id
      where bi.batch_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
      group by bi.batch_id
    ) s
    where b.id = s.batch_id`);
}

/**
 * Sets or clears a receipt's cost per unit (PUT /api/stock-receipts/[id]/cost): locks the receipt, updates it, keeps its
 * supplier price history row in step and recomputes every batch fed from it. Invoice lines are not touched — they keep
 * the cost copied at finalize (snapshot), issued or not.
 */
export async function setReceiptCost(
  tx: Transaction,
  receiptId: string,
  cost: { costPriceLkr: number | null; costPriceType: "" | PriceType },
) {
  const [before] = await tx
    .select({
      receiptNumber: stockReceipts.receiptNumber,
      costPriceLkr: stockReceipts.costPriceLkr,
      costPriceType: stockReceipts.costPriceType,
    })
    .from(stockReceipts)
    .where(and(eq(stockReceipts.id, receiptId), eq(stockReceipts.isDeleted, false)))
    .for("update");
  if (!before) throw errors.notFound("Stock receipt");

  await tx
    .update(stockReceipts)
    .set({
      costPriceLkr: cost.costPriceLkr === null ? null : cost.costPriceLkr.toFixed(2),
      costPriceType: cost.costPriceType || null,
      updatedAt: new Date(),
    })
    .where(eq(stockReceipts.id, receiptId));
  await syncReceiptPrices(tx, [receiptId]);
  const batches = await batchesFedBy(tx, receiptId);
  await recomputeBatchCosts(tx, batches);
  return { before, batches };
}
