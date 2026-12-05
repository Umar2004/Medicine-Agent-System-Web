import "server-only";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import {
  batchIntakes,
  orderItems,
  orders,
  productBatches,
  products,
  stockReceipts,
  supplierPriceHistory,
  suppliers,
  type Transaction,
} from "@/db";
import { errors } from "@/lib/api";
import { currentMonthIndex, isExpired } from "@/lib/batches";
import { centsToDecimal, lineTotalCents } from "@/lib/money";
import { lockOrder, releaseBatches } from "@/lib/orders";
import { emptyToNull, monthIndex, type AssignBatchesInput, type BatchRowInput } from "@/lib/validations";

type ReceivedRow = Extract<BatchRowInput, { source: "received" }>;
type OrderLine = typeof orderItems.$inferSelect;

/** One draw of received stock into a batch (becomes a batch_intakes row). */
export interface IntakeDraw {
  /** `${lineId}#${rowIndex}` of the row that made this draw. */
  rowKey: string;
  batchId: string;
  receiptId: string;
  receiptNumber: string;
  supplierId: string;
  quantity: number;
}

/** Per batch fed from receipts in this assignment — for the BatchCreatedFromReceipt audit entry. */
export interface BatchIntakeSummary {
  batchId: string;
  batchNumber: string;
  productId: string;
  created: boolean;
  draws: { receiptNumber: string; supplierId: string; quantity: number }[];
}

const keyOf = (productId: string, batchNumber: string) => `${productId}|${batchNumber.trim().toLowerCase()}`;
const range = (mfd: string | null, exp: string | null) => `${mfd ?? "—"} – ${exp ?? "—"}`;

/**
 * Assigns batches to a PI inside `tx` (CLAUDE.md §7.8): confirmed → batch_assigned, stock deducted.
 *
 * Each line comes as batch rows. "Received" rows first turn received (unbatched) stock into a batch — new, or a
 * top-up of an existing batch with the same number — recording `batch_intakes`; after that every row is a plain
 * batch draw and the original logic runs: lock batches, check, deduct, split lines. Supplier price history is
 * written per line × supplier (receipts' suppliers, or the existing batch's first supplier).
 *
 * On a batch_assigned PI (editing) the current assignment is released first — stock back to the batches, split
 * lines merged, its price history removed — then the new one applied, so a failed edit rolls back entirely.
 */
export async function applyBatchAssignment(
  tx: Transaction,
  id: string,
  companyId: string,
  allocations: AssignBatchesInput["allocations"],
  userId: string,
) {
  const order = await lockOrder(tx, id, companyId, ["confirmed", "batch_assigned"]);

  let restored: { batchId: string; quantity: number }[] = [];
  let requested = allocations;
  if (order.status === "batch_assigned") {
    const before = await tx.select({ id: orderItems.id, sortOrder: orderItems.sortOrder }).from(orderItems).where(eq(orderItems.orderId, id));
    const sortOf = new Map(before.map((r) => [r.id, r.sortOrder]));
    restored = await releaseBatches(tx, id);
    const merged = await tx.select({ id: orderItems.id, sortOrder: orderItems.sortOrder }).from(orderItems).where(eq(orderItems.orderId, id));
    const lineAt = new Map(merged.map((r) => [r.sortOrder, r.id]));
    requested = allocations.map((a) => {
      const sort = sortOf.get(a.orderItemId);
      const lineId = sort === undefined ? undefined : lineAt.get(sort);
      if (!lineId) throw errors.badRequest("Assignment contains lines that are not on this order");
      return { ...a, orderItemId: lineId };
    });
  }

  const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, id)).orderBy(asc(orderItems.sortOrder));

  // Every line exactly once, quantities must add up.
  const rowsByLine = new Map(requested.map((a) => [a.orderItemId, a.rows]));
  if (rowsByLine.size !== requested.length) throw errors.badRequest("A line appears twice in the assignment");
  for (const line of lines) {
    const rows = rowsByLine.get(line.id);
    if (!rows) throw errors.badRequest("Assign batches for every line");
    const sum = rows.reduce((s, r) => s + r.quantity, 0);
    if (sum !== line.quantity) {
      throw errors.badRequest(`Assigned ${sum} but the line needs ${line.quantity}. Quantities must match exactly.`);
    }
  }
  if (rowsByLine.size !== lines.length) throw errors.badRequest("Assignment contains lines that are not on this order");

  // 1. Received rows → batches (+ intakes). Returns the batch each received row became.
  const { rowBatch, draws, intakeSummaries } = await intakeReceivedStock(tx, id, lines, rowsByLine, userId);

  // Every row is now a draw from a batch; merge rows of one line that hit the same batch.
  const byLine = new Map<string, Map<string, number>>();
  for (const line of lines) {
    const parts = new Map<string, number>();
    rowsByLine.get(line.id)!.forEach((row, i) => {
      const batchId = row.source === "existing" ? row.batchId : rowBatch.get(`${line.id}#${i}`)!;
      parts.set(batchId, (parts.get(batchId) ?? 0) + row.quantity);
    });
    byLine.set(line.id, parts);
  }

  // 2. Lock batches and check product / active / expiry / stock.
  const need = new Map<string, number>();
  for (const parts of byLine.values()) for (const [batchId, q] of parts) need.set(batchId, (need.get(batchId) ?? 0) + q);
  const batches = await tx
    .select({
      id: productBatches.id,
      productId: productBatches.productId,
      batchNumber: productBatches.batchNumber,
      supplierId: productBatches.supplierId,
      stockQuantity: productBatches.stockQuantity,
      isActive: productBatches.isActive,
      isDeleted: productBatches.isDeleted,
      expired: sql<boolean>`${isExpired}`,
    })
    .from(productBatches)
    .where(inArray(productBatches.id, [...need.keys()]))
    .for("update");
  const batchMap = new Map(batches.map((b) => [b.id, b]));

  for (const line of lines) {
    for (const batchId of byLine.get(line.id)!.keys()) {
      const b = batchMap.get(batchId);
      if (!b || b.isDeleted) throw errors.badRequest("A selected batch no longer exists");
      if (b.productId !== line.productId) throw errors.badRequest(`Batch ${b.batchNumber} is for a different product`);
      if (!b.isActive || b.expired) throw errors.conflict(`Batch ${b.batchNumber} is inactive or expired`);
    }
  }
  for (const [batchId, qty] of need) {
    const b = batchMap.get(batchId)!;
    if (b.stockQuantity < qty) {
      throw errors.conflict(`Batch ${b.batchNumber} has only ${b.stockQuantity} in stock (needs ${qty}). Stock changed — please review.`);
    }
  }

  for (const [batchId, qty] of need) {
    await tx
      .update(productBatches)
      .set({ stockQuantity: sql`${productBatches.stockQuantity} - ${qty}`, updatedAt: new Date() })
      .where(eq(productBatches.id, batchId));
  }

  // 3. Write the lines: first batch on the line itself, the rest as split rows with the same sort_order.
  for (const line of lines) {
    const [first, ...rest] = [...byLine.get(line.id)!];
    await tx
      .update(orderItems)
      .set({
        batchId: first[0],
        quantity: first[1],
        totalUsd: centsToDecimal(lineTotalCents(first[1], line.sellingPriceUsd)),
      })
      .where(eq(orderItems.id, line.id));
    if (rest.length) {
      await tx.insert(orderItems).values(
        rest.map(([batchId, quantity]) => ({
          orderId: id,
          productId: line.productId,
          mfd: line.mfd,
          exp: line.exp,
          quantity,
          unit: line.unit,
          sellingPriceUsd: line.sellingPriceUsd,
          totalUsd: centsToDecimal(lineTotalCents(quantity, line.sellingPriceUsd)),
          // Every split row keeps the line's internal cost (audit/08 §6.3).
          costPriceLkr: line.costPriceLkr,
          costPriceType: line.costPriceType,
          batchId,
          sortOrder: line.sortOrder,
        })),
      );
    }
  }

  // 4. Supplier price history: one row per line × supplier, with the line's cost (audit/08 §6.3, §6.7b).
  //    Received rows → the receipts' suppliers; existing-batch rows → the batch's supplier_id (its FIRST supplier
  //    only), skipped when the batch has none. Lines without a cost record nothing.
  const history: (typeof supplierPriceHistory.$inferInsert)[] = [];
  for (const line of lines) {
    if (line.costPriceLkr === null) continue;
    const perSupplier = new Map<string, number>();
    rowsByLine.get(line.id)!.forEach((row, i) => {
      if (row.source === "received") {
        for (const d of draws) {
          if (d.rowKey === `${line.id}#${i}`) perSupplier.set(d.supplierId, (perSupplier.get(d.supplierId) ?? 0) + d.quantity);
        }
      } else {
        const supplierId = batchMap.get(row.batchId)?.supplierId;
        if (supplierId) perSupplier.set(supplierId, (perSupplier.get(supplierId) ?? 0) + row.quantity);
      }
    });
    for (const [supplierId, quantity] of perSupplier) {
      history.push({
        supplierId,
        productId: line.productId,
        companyId: order.companyId,
        priceLkr: line.costPriceLkr,
        priceType: line.costPriceType,
        source: "batch_assigned",
        orderId: id,
        notes: `${quantity.toLocaleString("en-US")}${line.unit ? ` ${line.unit}` : ""} packed for ${order.orderNumber}`,
      });
    }
  }
  if (history.length) await tx.insert(supplierPriceHistory).values(history);

  await tx.update(orders).set({ status: "batch_assigned", updatedAt: new Date() }).where(eq(orders.id, id));

  const deducted = [...need].map(([batchId, quantity]) => ({
    batchId,
    batchNumber: batchMap.get(batchId)!.batchNumber,
    quantity,
    stockAfter: batchMap.get(batchId)!.stockQuantity - quantity,
  }));
  return { deducted, restored, intakeSummaries, historyRows: history.length };
}

/**
 * Turns every "received" row into batch stock (audit/08 §6.5, Phase 5 plan steps 1–2):
 * - locks the products' open receipts FOR UPDATE; rows with a chosen supplier are served first (from that
 *   supplier's deliveries only), then the others — each oldest delivery first;
 * - finds or creates the batch (product + batch number, case-insensitive). Existing batch: must not be deleted,
 *   inactive or expired, and MFD/EXP must match the stored values (a zero-stock batch is simply topped up);
 * - lowers the receipts' quantity_remaining, raises the batch stock, sets the batch supplier if empty, and writes
 *   batch_intakes.
 * Returns the batch id per row (key `${lineId}#${rowIndex}`), the draws and a per-batch summary.
 */
async function intakeReceivedStock(
  tx: Transaction,
  orderId: string,
  lines: OrderLine[],
  rowsByLine: Map<string, BatchRowInput[]>,
  userId: string,
) {
  type Job = { key: string; productId: string; row: ReceivedRow };
  const jobs: Job[] = [];
  for (const line of lines) {
    rowsByLine.get(line.id)!.forEach((row, i) => {
      if (row.source === "received") jobs.push({ key: `${line.id}#${i}`, productId: line.productId, row });
    });
  }
  const rowBatch = new Map<string, string>();
  if (jobs.length === 0) return { rowBatch, draws: [] as IntakeDraw[], intakeSummaries: [] as BatchIntakeSummary[] };

  const productIds = [...new Set(jobs.map((j) => j.productId))].sort();
  const names = await tx
    .select({ id: products.id, brandName: products.brandName })
    .from(products)
    .where(inArray(products.id, productIds));
  const productName = new Map(names.map((p) => [p.id, p.brandName]));

  // Open receipts, locked, oldest first per product.
  const receipts = await tx
    .select({
      id: stockReceipts.id,
      receiptNumber: stockReceipts.receiptNumber,
      productId: stockReceipts.productId,
      supplierId: stockReceipts.supplierId,
      remaining: stockReceipts.quantityRemaining,
    })
    .from(stockReceipts)
    .where(
      and(inArray(stockReceipts.productId, productIds), eq(stockReceipts.isDeleted, false), gt(stockReceipts.quantityRemaining, 0)),
    )
    .orderBy(asc(stockReceipts.productId), asc(stockReceipts.receivedAt), asc(stockReceipts.id))
    .for("update");

  // Enough stock? Per product, and per product × chosen supplier.
  const needProduct = new Map<string, number>();
  const needSupplier = new Map<string, number>();
  for (const j of jobs) {
    needProduct.set(j.productId, (needProduct.get(j.productId) ?? 0) + j.row.quantity);
    const s = emptyToNull(j.row.supplierId ?? "");
    if (s) needSupplier.set(`${j.productId}|${s}`, (needSupplier.get(`${j.productId}|${s}`) ?? 0) + j.row.quantity);
  }
  for (const [productId, needed] of needProduct) {
    const have = receipts.filter((r) => r.productId === productId).reduce((s, r) => s + r.remaining, 0);
    if (have < needed) {
      throw errors.conflict(
        `Not enough received stock for ${productName.get(productId) ?? "a product"}: needs ${needed.toLocaleString("en-US")}, ` +
          `${have.toLocaleString("en-US")} received and not yet batched. Receive the delivery first, or stock changed — please review.`,
      );
    }
  }
  if (needSupplier.size) {
    const supplierNames = await tx
      .select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(inArray(suppliers.id, [...new Set([...needSupplier.keys()].map((k) => k.split("|")[1]))]));
    const supplierName = new Map(supplierNames.map((s) => [s.id, s.name]));
    for (const [key, needed] of needSupplier) {
      const [productId, supplierId] = key.split("|");
      const have = receipts
        .filter((r) => r.productId === productId && r.supplierId === supplierId)
        .reduce((s, r) => s + r.remaining, 0);
      if (have < needed) {
        throw errors.conflict(
          `Not enough received stock of ${productName.get(productId) ?? "a product"} from ${supplierName.get(supplierId) ?? "that supplier"}: ` +
            `needs ${needed.toLocaleString("en-US")}, only ${have.toLocaleString("en-US")} left.`,
        );
      }
    }
  }

  // Existing batches with the typed numbers (any state), locked.
  const numbers = [...new Set(jobs.map((j) => j.row.batchNumber.trim().toLowerCase()))];
  const existing = await tx
    .select({
      id: productBatches.id,
      productId: productBatches.productId,
      batchNumber: productBatches.batchNumber,
      mfd: productBatches.mfd,
      exp: productBatches.exp,
      supplierId: productBatches.supplierId,
      isActive: productBatches.isActive,
      isDeleted: productBatches.isDeleted,
      expired: sql<boolean>`${isExpired}`,
    })
    .from(productBatches)
    .where(and(inArray(productBatches.productId, productIds), inArray(sql`lower(${productBatches.batchNumber})`, numbers)))
    .for("update");
  type BatchState = { id: string; batchNumber: string; mfd: string | null; exp: string | null; supplierId: string | null; created: boolean };
  const batchByKey = new Map<string, BatchState>();
  /** Existing batches that can't take received stock, with the reason (only raised if a row uses them). */
  const blockedKeys = new Map<string, string>();
  for (const b of existing) {
    const name = productName.get(b.productId) ?? "this product";
    const key = keyOf(b.productId, b.batchNumber);
    batchByKey.set(key, { ...b, created: false });
    if (b.isDeleted) blockedKeys.set(key, `Batch ${b.batchNumber} of ${name} was deleted. Someone with the manage_batches permission can restore it on the Batches page (Show deleted), or use a different batch number.`);
    else if (b.expired) blockedKeys.set(key, `Batch ${b.batchNumber} of ${name} is expired (EXP ${b.exp ?? "—"}) and can't be packed.`);
    else if (!b.isActive) blockedKeys.set(key, `Batch ${b.batchNumber} of ${name} is marked inactive. Someone with the manage_batches permission can reactivate it on the Batches page.`);
  }

  const thisMonth = currentMonthIndex();
  // Rows with a chosen supplier first, then the rest; each in line/row order.
  const ordered = [...jobs.filter((j) => j.row.supplierId), ...jobs.filter((j) => !j.row.supplierId)];
  const draws: IntakeDraw[] = [];
  for (const job of ordered) {
    const { row, productId } = job;
    const name = productName.get(productId) ?? "this product";
    const key = keyOf(productId, row.batchNumber);
    let batch = batchByKey.get(key);
    if (batch) {
      const blocked = blockedKeys.get(key);
      if (blocked) throw errors.conflict(blocked);
      if ((batch.mfd && batch.mfd !== row.mfd) || (batch.exp && batch.exp !== row.exp)) {
        throw errors.conflict(
          `Batch ${batch.batchNumber} of ${name} is recorded as ${range(batch.mfd, batch.exp)}, not ${range(row.mfd, row.exp)}. Check the box label.`,
        );
      }
    } else {
      if (monthIndex(row.exp) < thisMonth) throw errors.badRequest(`Batch ${row.batchNumber} of ${name} has expired (EXP ${row.exp}).`);
      const [created] = await tx
        .insert(productBatches)
        .values({ batchNumber: row.batchNumber.trim(), productId, mfd: row.mfd, exp: row.exp, stockQuantity: 0, isActive: true })
        .onConflictDoNothing()
        .returning({ id: productBatches.id, batchNumber: productBatches.batchNumber });
      if (!created) throw errors.conflict(`Batch ${row.batchNumber} of ${name} was just created by someone else. Stock changed — please review.`);
      batch = { id: created.id, batchNumber: created.batchNumber, mfd: row.mfd, exp: row.exp, supplierId: null, created: true };
      batchByKey.set(key, batch);
    }
    rowBatch.set(job.key, batch.id);

    // Draw from the receipts, oldest first (only the chosen supplier's when one is set).
    const supplierId = emptyToNull(row.supplierId ?? "");
    let left = row.quantity;
    for (const r of receipts) {
      if (left <= 0) break;
      if (r.productId !== productId || r.remaining <= 0 || (supplierId && r.supplierId !== supplierId)) continue;
      const take = Math.min(left, r.remaining);
      r.remaining -= take;
      left -= take;
      draws.push({ rowKey: job.key, batchId: batch.id, receiptId: r.id, receiptNumber: r.receiptNumber, supplierId: r.supplierId, quantity: take });
    }
    // Guarded by the totals check above; kept as a safety net.
    if (left > 0) throw errors.conflict(`Not enough received stock for ${name}. Stock changed — please review.`);
  }

  // Apply: receipts down, batches up (+ MFD/EXP if missing, first supplier if none), intakes.
  const perReceipt = new Map<string, number>();
  for (const d of draws) perReceipt.set(d.receiptId, (perReceipt.get(d.receiptId) ?? 0) + d.quantity);
  await tx.execute(sql`
    update app.stock_receipts r
    set quantity_remaining = r.quantity_remaining - v.q, updated_at = now()
    from (values ${sql.join(
      [...perReceipt].map(([rid, q]) => sql`(${rid}::uuid, ${q}::int)`),
      sql`, `,
    )}) as v(id, q)
    where r.id = v.id`);

  const perBatch = new Map<string, IntakeDraw[]>();
  for (const d of draws) perBatch.set(d.batchId, [...(perBatch.get(d.batchId) ?? []), d]);
  const states = new Map([...batchByKey.values()].map((b) => [b.id, b]));
  const intakeSummaries: BatchIntakeSummary[] = [];
  for (const [batchId, list] of perBatch) {
    const state = states.get(batchId)!;
    const quantity = list.reduce((s, d) => s + d.quantity, 0);
    const job = ordered.find((j) => rowBatch.get(j.key) === batchId)!;
    await tx
      .update(productBatches)
      .set({
        stockQuantity: sql`${productBatches.stockQuantity} + ${quantity}`,
        mfd: sql`coalesce(${productBatches.mfd}, ${job.row.mfd})`,
        exp: sql`coalesce(${productBatches.exp}, ${job.row.exp})`,
        supplierId: sql`coalesce(${productBatches.supplierId}, ${list[0].supplierId}::uuid)`,
        updatedAt: new Date(),
      })
      .where(eq(productBatches.id, batchId));
    intakeSummaries.push({
      batchId,
      batchNumber: state.batchNumber,
      productId: job.productId,
      created: state.created,
      draws: list.map((d) => ({ receiptNumber: d.receiptNumber, supplierId: d.supplierId, quantity: d.quantity })),
    });
  }
  await tx
    .insert(batchIntakes)
    .values(draws.map((d) => ({ batchId: d.batchId, receiptId: d.receiptId, quantity: d.quantity, orderId, createdBy: userId })));

  return { rowBatch, draws, intakeSummaries };
}
