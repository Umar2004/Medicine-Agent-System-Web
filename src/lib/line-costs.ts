import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { db, orderItems, products, type Transaction } from "@/db";
import type { PriceType } from "@/lib/constants";
import type { SessionUser } from "@/lib/jwt";
import { hasPermission } from "@/lib/permissions";

// Internal LKR cost on QT/PI lines (audit/08 §6.7). Only users with `manage_cost_prices` see or set it,
// and it never reaches a PDF (§6.7a): PDF builders map explicit columns and never get these fields.

export interface LineCost {
  costPriceLkr: number | null;
  costPriceType: PriceType | null;
}

/** A detail item as returned to a viewer: cost fields present only when they may see them. */
export type CostVisible<T extends LineCost> = Omit<T, keyof LineCost> & Partial<LineCost>;

export function canManageCosts(user: SessionUser): Promise<boolean> {
  return hasPermission(user, "manage_cost_prices");
}

/** Removes the cost fields from every item unless `costs` is true. */
export function visibleItemCosts<T extends LineCost>(items: T[], costs: boolean): CostVisible<T>[] {
  if (costs) return items;
  return items.map((item) => {
    const copy: CostVisible<T> & Partial<LineCost> = { ...item };
    delete copy.costPriceLkr;
    delete copy.costPriceType;
    return copy;
  });
}

interface IncomingLine {
  productId: string;
  costPriceLkr: number | null;
  costPriceType: "" | PriceType;
}

interface StoredLine {
  productId: string;
  sortOrder: number;
  costPriceLkr: string | null;
  costPriceType: PriceType | null;
}

/**
 * Cost fields a save may write. With `manage_cost_prices` the payload is taken as sent. Without it the
 * payload's cost fields are ignored: on an edit each line keeps the cost stored for the same product
 * (matched in line order — a product normally appears once), on a create there is none.
 */
export async function allowedLineCosts<T extends IncomingLine>(
  user: SessionUser,
  items: T[],
  stored: StoredLine[] = [],
): Promise<T[]> {
  if (await canManageCosts(user)) return items;
  // One stored line per sort_order (a PI line split across batches repeats its cost on every row).
  const queues = new Map<string, StoredLine[]>();
  const seen = new Set<number>();
  for (const line of [...stored].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (seen.has(line.sortOrder)) continue;
    seen.add(line.sortOrder);
    queues.set(line.productId, [...(queues.get(line.productId) ?? []), line]);
  }
  return items.map((item) => {
    const kept = queues.get(item.productId)?.shift();
    return {
      ...item,
      costPriceLkr: kept?.costPriceLkr == null ? null : Number(kept.costPriceLkr),
      costPriceType: kept?.costPriceType ?? "",
    };
  });
}

/** Columns for an item insert. */
export function lineCostValues(item: IncomingLine) {
  return {
    costPriceLkr: item.costPriceLkr === null ? null : item.costPriceLkr.toFixed(2),
    costPriceType: item.costPriceType || null,
  };
}

/**
 * PI lines without a cost or price type, as "01 Brand name" — a PI can't be confirmed until every line
 * has both (§6.7, Q4b). Split rows share a line number, so each line is listed once.
 */
export async function linesMissingCost(tx: Transaction, orderId: string): Promise<string[]> {
  const rows = await tx
    .select({
      sortOrder: orderItems.sortOrder,
      brandName: products.brandName,
      costPriceLkr: orderItems.costPriceLkr,
      costPriceType: orderItems.costPriceType,
    })
    .from(orderItems)
    .innerJoin(products, eq(products.id, orderItems.productId))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.sortOrder), asc(orderItems.id));
  const lineNumbers = [...new Set(rows.map((r) => r.sortOrder))];
  const missing = new Map<number, string>();
  for (const r of rows) {
    if (r.costPriceLkr === null || !r.costPriceType) {
      const no = String(lineNumbers.indexOf(r.sortOrder) + 1).padStart(2, "0");
      missing.set(r.sortOrder, `${no} ${r.brandName}`);
    }
  }
  return [...missing.values()];
}

/**
 * Revision snapshots are raw item rows (JSONB), so they carry costPriceLkr/costPriceType from Phase 2 on.
 * Drops them for viewers without `manage_cost_prices`.
 */
export function snapshotWithVisibleCosts<T extends { snapshot: unknown }>(revision: T, costs: boolean): T {
  if (costs) return revision;
  const snapshot = revision.snapshot as { items?: Record<string, unknown>[] } & Record<string, unknown>;
  if (!Array.isArray(snapshot?.items)) return revision;
  const items = snapshot.items.map((item) => {
    const copy = { ...item };
    delete copy.costPriceLkr;
    delete copy.costPriceType;
    return copy;
  });
  return { ...revision, snapshot: { ...snapshot, items } };
}

export interface LastCost {
  costPriceLkr: number;
  costPriceType: PriceType | null;
  /** Where it came from, for the hint under the field. */
  source: "quotation" | "order" | "supplier_price";
  /** QT/PI number, or the supplier's name for a supplier price. */
  reference: string;
  date: string;
}

/**
 * Latest known cost of a product for the QT/PI line auto-fill: the newest QT/PI line in this company
 * that has a cost, else the newest supplier price history entry.
 */
export async function lastCost(companyId: string, productId: string): Promise<LastCost | null> {
  const [line] = (await db.execute(sql`
    select price, price_type, source, reference, at from (
      select qi.cost_price_lkr as price, qi.cost_price_type as price_type, 'quotation' as source,
             q.quotation_number as reference, q.updated_at as at
      from app.quotation_items qi join app.quotations q on q.id = qi.quotation_id
      where q.company_id = ${companyId}::uuid and q.is_deleted = false
        and qi.product_id = ${productId}::uuid and qi.cost_price_lkr is not null
      union all
      select oi.cost_price_lkr, oi.cost_price_type, 'order', o.order_number, o.updated_at
      from app.order_items oi join app.orders o on o.id = oi.order_id
      where o.company_id = ${companyId}::uuid and o.is_deleted = false
        and oi.product_id = ${productId}::uuid and oi.cost_price_lkr is not null
    ) x
    order by at desc
    limit 1`)) as unknown as Record<string, unknown>[];
  if (line) return toLastCost(line);

  const [history] = (await db.execute(sql`
    select h.price_lkr as price, h.price_type, 'supplier_price' as source, s.name as reference, h.recorded_at as at
    from app.supplier_price_history h join app.suppliers s on s.id = h.supplier_id
    where h.company_id = ${companyId}::uuid and h.product_id = ${productId}::uuid and h.price_lkr is not null
    order by h.recorded_at desc, h.id desc
    limit 1`)) as unknown as Record<string, unknown>[];
  return history ? toLastCost(history) : null;
}

function toLastCost(r: Record<string, unknown>): LastCost {
  return {
    costPriceLkr: Number(r.price),
    costPriceType: (r.price_type as PriceType | null) ?? null,
    source: r.source as LastCost["source"],
    reference: String(r.reference),
    date: new Date(String(r.at)).toISOString(),
  };
}
