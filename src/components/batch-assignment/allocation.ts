import { NEAR_EXPIRY_MONTHS } from "@/lib/constants";
import { MONTH_YEAR_RE, monthIndex, type BatchRowInput } from "@/lib/validations";
import type { KnownBatch, OpenDelivery, OrderItemDetail, ReceivedStock } from "@/types/entities";

/**
 * Page-local model of the packing / batch assignment page (Phase 5, audit/09 §4). Each PI line gets rows of
 * "batch number · MFD · EXP · quantity". A row either draws an existing batch's stock, or turns received
 * (unbatched) stock into a new or topped-up batch. The pool — batch stock and received stock — is shared across
 * every line of the same product. The server re-checks everything on save.
 */

export interface DraftRow {
  /** Client-only key. */
  key: string;
  batchNumber: string;
  mfd: string;
  exp: string;
  /** 0 = not entered yet. */
  quantity: number;
  /**
   * Received rows: the delivery (stock receipt) drawn from (Phase 7b). "" = not chosen yet → the oldest delivery
   * with stock left is used and shown as selected (`Analysis.receiptOf`); the first edit of the row stores it.
   */
  receiptId: string;
  /** Existing batch that still has stock: take received stock into it instead of its own stock. */
  topUp: boolean;
}

/** orderItemId → rows. */
export type DraftRows = Record<string, DraftRow[]>;

/** One product's packing stock: every batch (stock incl. what this PI holds when editing) and received stock. */
export interface PackingStock {
  known: KnownBatch[];
  received: ReceivedStock;
}

export type LineStatus = "pending" | "partial" | "done";

export const STATUS_LABEL: Record<LineStatus, string> = {
  pending: "pending",
  partial: "partially assigned",
  done: "assigned",
};

/** "full" = MFD and EXP both match the PI line; "mfd" / "exp" = only one does. */
export type MatchKind = "full" | "mfd" | "exp" | null;

export function matchKind(
  line: Pick<OrderItemDetail, "mfd" | "exp">,
  b: { mfd: string | null; exp: string | null },
): MatchKind {
  const mfd = !!line.mfd && line.mfd === b.mfd;
  const exp = !!line.exp && line.exp === b.exp;
  if (mfd && exp) return "full";
  if (mfd) return "mfd";
  if (exp) return "exp";
  return null;
}

let seq = 0;
export function newRow(init: Partial<Omit<DraftRow, "key">> = {}): DraftRow {
  seq += 1;
  return {
    key: `r${Date.now().toString(36)}${seq}`,
    batchNumber: "",
    mfd: "",
    exp: "",
    quantity: 0,
    receiptId: "",
    topUp: false,
    ...init,
  };
}

export const isBlankRow = (r: DraftRow) => !r.batchNumber.trim() && r.quantity === 0;

export function currentMonthIndex(): number {
  const now = new Date();
  return now.getFullYear() * 12 + now.getMonth();
}

const expIndex = (exp: string | null) => (exp && MONTH_YEAR_RE.test(exp) ? monthIndex(exp) : null);

export function isExpiredMonth(exp: string | null): boolean {
  const i = expIndex(exp);
  return i !== null && i < currentMonthIndex();
}

export function isNearExpiryMonth(exp: string | null): boolean {
  const i = expIndex(exp);
  const now = currentMonthIndex();
  return i !== null && i >= now && i < now + NEAR_EXPIRY_MONTHS;
}

export function findKnown(stock: PackingStock | undefined, batchNumber: string): KnownBatch | undefined {
  const n = batchNumber.trim().toLowerCase();
  if (!n || !stock) return undefined;
  return stock.known.find((b) => b.batchNumber.toLowerCase() === n);
}

/** Why a stored batch can't take part in packing, or null when it can. */
export function blockedReason(b: KnownBatch): string | null {
  if (b.isDeleted) {
    return `Batch ${b.batchNumber} was deleted. Someone with the manage_batches permission can restore it on the Batches page (Show deleted), or use a different batch number.`;
  }
  if (b.expired || isExpiredMonth(b.exp)) return `Batch ${b.batchNumber} is expired and can't be packed.`;
  if (!b.isActive) {
    return `Batch ${b.batchNumber} is marked inactive. Someone with the manage_batches permission can reactivate it, or use a different batch number.`;
  }
  return null;
}

export type ResolvedRow =
  | { kind: "blank" }
  | { kind: "existing"; batch: KnownBatch }
  /** batch = null → a new batch is created. */
  | { kind: "received"; batch: KnownBatch | null }
  | { kind: "blocked"; batch: KnownBatch; reason: string };

export function resolveRow(row: DraftRow, stock: PackingStock | undefined): ResolvedRow {
  if (!row.batchNumber.trim()) return { kind: "blank" };
  const batch = findKnown(stock, row.batchNumber);
  if (!batch) return { kind: "received", batch: null };
  const reason = blockedReason(batch);
  if (reason) return { kind: "blocked", batch, reason };
  if (batch.stockQuantity > 0 && !row.topUp) return { kind: "existing", batch };
  return { kind: "received", batch };
}

/** MFD/EXP a row will be saved with: the stored batch's dates win where it has them. */
export function rowDates(
  row: DraftRow,
  resolved: ResolvedRow,
): { mfd: string; exp: string; mfdLocked: boolean; expLocked: boolean } {
  const b = resolved.kind === "blank" ? null : resolved.batch;
  return { mfd: b?.mfd || row.mfd, exp: b?.exp || row.exp, mfdLocked: !!b?.mfd, expLocked: !!b?.exp };
}

export interface ProductPool {
  /** Batch stock (usable batches) and received stock, before this draft. */
  batchTotal: number;
  receivedTotal: number;
  /** What the whole draft takes from each. */
  batchUsed: number;
  receivedUsed: number;
  byBatch: Map<string, number>;
  /** receiptId → what the draft's received rows take from that delivery. */
  byReceipt: Map<string, number>;
}

export interface Analysis {
  errors: Map<string, string>;
  warnings: Map<string, string>;
  assigned: Record<string, number>;
  statuses: Record<string, LineStatus>;
  pools: Map<string, ProductPool>;
  resolved: Map<string, ResolvedRow>;
  /** Row key → the delivery a received (or blank) row draws from: its own choice, else the default. */
  receiptOf: Map<string, string>;
}

const usableStock = (stock: PackingStock) =>
  stock.known.filter((b) => !blockedReason(b)).reduce((s, b) => s + b.stockQuantity, 0);

/** Validates every row against the shared pool of its product and derives each line's status. */
export function analyze(lines: OrderItemDetail[], rows: DraftRows, stockOf: (productId: string) => PackingStock | undefined): Analysis {
  const errors = new Map<string, string>();
  const warnings = new Map<string, string>();
  const resolved = new Map<string, ResolvedRow>();
  const pools = new Map<string, ProductPool>();

  // 1. Resolve rows and total the draft's usage per product.
  for (const line of lines) {
    const stock = stockOf(line.productId);
    let pool = pools.get(line.productId);
    if (!pool) {
      pool = {
        batchTotal: stock ? usableStock(stock) : 0,
        receivedTotal: stock?.received.total ?? 0,
        batchUsed: 0,
        receivedUsed: 0,
        byBatch: new Map(),
        byReceipt: new Map(),
      };
      pools.set(line.productId, pool);
    }
    for (const row of rows[line.id] ?? []) {
      const r = resolveRow(row, stock);
      resolved.set(row.key, r);
      if (r.kind === "existing") {
        pool.batchUsed += row.quantity;
        pool.byBatch.set(r.batch.id, (pool.byBatch.get(r.batch.id) ?? 0) + row.quantity);
      } else if (r.kind === "received") {
        pool.receivedUsed += row.quantity;
        if (row.receiptId) pool.byReceipt.set(row.receiptId, (pool.byReceipt.get(row.receiptId) ?? 0) + row.quantity);
      }
    }
  }

  // 1b. Rows without a chosen delivery: the oldest one with stock left after every other row, in page order.
  const receiptOf = new Map<string, string>();
  for (const line of lines) {
    const stock = stockOf(line.productId);
    const pool = pools.get(line.productId)!;
    for (const row of rows[line.id] ?? []) {
      const kind = resolved.get(row.key)!.kind;
      if (kind !== "received" && kind !== "blank") continue;
      if (row.receiptId) {
        receiptOf.set(row.key, row.receiptId);
        continue;
      }
      const d = stock?.received.receipts.find((x) => x.remaining - (pool.byReceipt.get(x.receiptId) ?? 0) > 0);
      if (!d) continue;
      receiptOf.set(row.key, d.receiptId);
      if (kind === "received") pool.byReceipt.set(d.receiptId, (pool.byReceipt.get(d.receiptId) ?? 0) + row.quantity);
    }
  }

  // 2. Per-row checks. "Available" for a row = the cap minus what every other row takes.
  const thisMonth = currentMonthIndex();
  for (const line of lines) {
    const stock = stockOf(line.productId);
    const pool = pools.get(line.productId)!;
    for (const row of rows[line.id] ?? []) {
      const r = resolved.get(row.key)!;
      const err = (m: string) => errors.set(row.key, m);
      if (r.kind === "blank") {
        if (row.quantity > 0) err("Enter the batch number");
        continue;
      }
      if (r.kind === "blocked") {
        err(r.reason);
        continue;
      }
      if (row.quantity < 1) {
        err("Enter the quantity");
        continue;
      }
      if (r.kind === "existing") {
        const left = r.batch.stockQuantity - ((pool.byBatch.get(r.batch.id) ?? 0) - row.quantity);
        if (row.quantity > left) err(`Only ${Math.max(0, left).toLocaleString()} available in batch ${r.batch.batchNumber}`);
        else if (isNearExpiryMonth(r.batch.exp)) warnings.set(row.key, "Expires within " + NEAR_EXPIRY_MONTHS + " months");
        continue;
      }
      // Received stock → new or topped-up batch.
      const { mfd, exp } = rowDates(row, r);
      if (!MONTH_YEAR_RE.test(mfd)) err("MFD must be MM/YYYY");
      else if (!MONTH_YEAR_RE.test(exp)) err("EXP must be MM/YYYY");
      else if (monthIndex(exp) <= monthIndex(mfd)) err("EXP must be after MFD");
      else if (monthIndex(exp) < thisMonth) err("This batch is expired");
      if (errors.has(row.key)) continue;
      const receiptId = receiptOf.get(row.key);
      const d = stock?.received.receipts.find((x) => x.receiptId === receiptId);
      if (!d) {
        err(stock?.received.receipts.length ? "Select the delivery this stock comes from" : "No received stock for this product");
        continue;
      }
      const left = d.remaining - ((pool.byReceipt.get(d.receiptId) ?? 0) - row.quantity);
      if (row.quantity > left) err(`Only ${Math.max(0, left).toLocaleString()} left in this delivery — add another row for the rest`);
      else if (isNearExpiryMonth(exp)) warnings.set(row.key, "Expires within " + NEAR_EXPIRY_MONTHS + " months");
    }
  }

  // 3. Line status: exact quantity, every row valid, stock loaded.
  const assigned: Record<string, number> = {};
  const statuses: Record<string, LineStatus> = {};
  for (const line of lines) {
    const lineRows = rows[line.id] ?? [];
    const got = lineRows.reduce((s, r) => s + r.quantity, 0);
    assigned[line.id] = got;
    const valid = !!stockOf(line.productId) && lineRows.every((r) => !errors.has(r.key));
    statuses[line.id] = got === 0 ? "pending" : got === line.quantity && valid ? "done" : "partial";
  }
  return { errors, warnings, assigned, statuses, pools, resolved, receiptOf };
}

/**
 * Fill what a line still needs from existing batch stock (received stock needs the box's batch number, so it is
 * never auto-filled): MFD/EXP-matching batches first, then earliest expiry; never more than a batch has left.
 */
export function autoFillLine(rows: DraftRows, line: OrderItemDetail, stock: PackingStock | undefined, pool: ProductPool | undefined): DraftRows {
  if (!stock) return rows;
  const current = (rows[line.id] ?? []).filter((r) => !isBlankRow(r));
  let remaining = line.quantity - current.reduce((s, r) => s + r.quantity, 0);
  if (remaining <= 0) return rows;
  const used = new Map(pool?.byBatch ?? []);
  const next = [...current];
  for (const b of existingCandidates(line, stock)) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, b.stockQuantity - (used.get(b.id) ?? 0));
    if (take <= 0) continue;
    used.set(b.id, (used.get(b.id) ?? 0) + take);
    remaining -= take;
    const same = next.findIndex((r) => !r.topUp && r.batchNumber.trim().toLowerCase() === b.batchNumber.toLowerCase());
    if (same >= 0) next[same] = { ...next[same], quantity: next[same].quantity + take };
    else next.push(newRow({ batchNumber: b.batchNumber, mfd: b.mfd ?? "", exp: b.exp ?? "", quantity: take }));
  }
  return { ...rows, [line.id]: next.length ? next : [newRow()] };
}

/** Usable batches with stock: MFD/EXP matches first, then earliest expiry (FEFO). */
/** What a delivery still has for a row: its remaining minus what every other row takes from it. */
export function deliveryLeft(d: OpenDelivery, pool: ProductPool | undefined, row: DraftRow, receiptOf: Map<string, string>): number {
  const own = receiptOf.get(row.key) === d.receiptId ? row.quantity : 0;
  return Math.max(0, d.remaining - ((pool?.byReceipt.get(d.receiptId) ?? 0) - own));
}

/** Batch stock not yet taken by rows on this page. */
export const availableIn = (b: KnownBatch, pool: ProductPool | undefined) => Math.max(0, b.stockQuantity - (pool?.byBatch.get(b.id) ?? 0));

export function existingCandidates(line: OrderItemDetail, stock: PackingStock): KnownBatch[] {
  const rank = (b: KnownBatch) => ({ full: 0, mfd: 1, exp: 1, none: 2 })[matchKind(line, b) ?? "none"];
  return stock.known
    .filter((b) => b.stockQuantity > 0 && !blockedReason(b))
    .sort((a, b) => rank(a) - rank(b) || (expIndex(a.exp) ?? Infinity) - (expIndex(b.exp) ?? Infinity));
}

/** The API payload rows of one line (blank rows dropped). */
export function toPayloadRows(lineRows: DraftRow[], stock: PackingStock | undefined, receiptOf: Map<string, string>): BatchRowInput[] {
  return lineRows
    .filter((r) => !isBlankRow(r))
    .map((row): BatchRowInput => {
      const r = resolveRow(row, stock);
      if (r.kind === "existing") return { source: "existing", batchId: r.batch.id, quantity: row.quantity };
      const { mfd, exp } = rowDates(row, r);
      return {
        source: "received",
        batchNumber: row.batchNumber.trim(),
        mfd,
        exp,
        quantity: row.quantity,
        receiptId: receiptOf.get(row.key) ?? row.receiptId,
      };
    });
}
