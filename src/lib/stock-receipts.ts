import "server-only";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db, orders, products, stockReceipts, suppliers, users, type Transaction } from "@/db";
import { errors } from "@/lib/api";
import { getAccessibleCompanies } from "@/lib/company-context";
import type { SessionUser } from "@/lib/jwt";

/**
 * Stock receipts (GRNs) — SHARED like products, batches and suppliers (no company). Only the optional
 * "received for" order belongs to a company; its number is shown only to users who can access that company.
 * Internal data: supplier, GRN number and received date never appear on any PDF.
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
