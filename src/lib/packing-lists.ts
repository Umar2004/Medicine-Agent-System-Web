import "server-only";
import { and, asc, eq, ne } from "drizzle-orm";
import { companyStamps, db, invoices, orderItems, orders, packingListItems, packingLists, signatures, type Transaction } from "@/db";
import { errors } from "@/lib/api";
import { PACKING_LIST_EDITABLE_STATUSES, shipmentReferenceFor } from "@/lib/constants";
import { emptyToNull, normaliseCartonNo, type PackingListInput } from "@/lib/validations";

/** Reading packing lists: the Packing page belongs to the order (Phase 7), so order readers can open it too. */
export const PACKING_READ_ROUTES = ["/packing", "/orders", "/invoices"];

const dec = (n: number | null) => (n === null ? null : n.toFixed(2));

export function packingHeaderValues(input: PackingListInput) {
  return {
    shipmentReference: emptyToNull(input.shipmentReference),
    totalCartons: emptyToNull(input.totalCartons),
    containerInfo: emptyToNull(input.containerInfo),
    grossWeightKg: dec(input.grossWeightKg),
    netWeightKg: dec(input.netWeightKg),
    cbm: dec(input.cbm),
    marks: emptyToNull(input.marks),
    date: input.date || null,
  };
}

/**
 * Locks the order (FOR UPDATE) before its packing list is created, edited or deleted. Allowed from `confirmed` until
 * the order is completed; never on a cancelled order (Phase 7, Umar 2026-12-05).
 */
export async function lockOrderForPacking(tx: Transaction, orderId: string, companyId: string) {
  const [order] = await tx
    .select({
      id: orders.id,
      status: orders.status,
      orderNumber: orders.orderNumber,
      signatureId: orders.signatureId,
      stampId: orders.stampId,
    })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.companyId, companyId), eq(orders.isDeleted, false)))
    .for("update")
    .limit(1);
  if (!order) throw errors.notFound("Order");
  if (!PACKING_LIST_EDITABLE_STATUSES.includes(order.status)) {
    throw errors.conflict(
      order.status === "completed"
        ? "This order is completed — its packing list can no longer be changed."
        : order.status === "cancelled"
          ? "This order is cancelled — its packing list can no longer be changed."
          : "The packing list can be made once the customer has confirmed the proforma invoice.",
    );
  }
  return order;
}

/** A line's product must be one of the order's products ("Other item" lines have none). */
export async function checkLineProducts(tx: Transaction, orderId: string, items: PackingListInput["items"]) {
  if (!items.some((i) => i.productId)) return;
  const rows = await tx.selectDistinct({ productId: orderItems.productId }).from(orderItems).where(eq(orderItems.orderId, orderId));
  const allowed = new Set(rows.map((r) => r.productId));
  items.forEach((item, i) => {
    if (item.productId && !allowed.has(item.productId)) {
      throw errors.badRequest(`Line ${i + 1}: pick a product from this order, or "Other item"`);
    }
  });
}

export async function insertPackingItems(tx: Transaction, packingListId: string, items: PackingListInput["items"]) {
  await tx.insert(packingListItems).values(
    items.map((i, index) => ({
      packingListId,
      // Phase 9a: typed carton no., normalised ("15-20" → "15 - 20"); a sub-line has none. sort_order keeps groups.
      cartonNo: i.sharesCarton ? null : normaliseCartonNo(i.cartonNo),
      sharesCarton: index > 0 && i.sharesCarton,
      productId: i.productId,
      description: i.description,
      packingDetails: emptyToNull(i.packingDetails),
      sortOrder: index,
    })),
  );
}

const normalise = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

/**
 * Finalize (Phase 7): the order's packing list is linked to the new CI, and its shipment reference becomes
 * `AIR SHIPMENT {CI no.}` when it is empty or still a default — the PI number or an earlier (cancelled) CI number of
 * this order. A reference typed by hand is kept. `null` = the order has no packing list.
 */
export async function attachPackingListToInvoice(
  tx: Transaction,
  order: { id: string; orderNumber: string },
  invoice: { id: string; invoiceNumber: string },
) {
  const [pl] = await tx
    .select({ id: packingLists.id, shipmentReference: packingLists.shipmentReference })
    .from(packingLists)
    .where(eq(packingLists.orderId, order.id))
    .for("update")
    .limit(1);
  if (!pl) return null;

  const earlier = await tx
    .select({ invoiceNumber: invoices.invoiceNumber })
    .from(invoices)
    .where(and(eq(invoices.orderId, order.id), ne(invoices.id, invoice.id)));
  const defaults = new Set([order.orderNumber, ...earlier.map((e) => e.invoiceNumber)].map((n) => normalise(shipmentReferenceFor(n))));
  const current = pl.shipmentReference?.trim() ?? "";
  const replace = current === "" || defaults.has(normalise(current));
  const shipmentReference = replace ? shipmentReferenceFor(invoice.invoiceNumber) : pl.shipmentReference;

  await tx
    .update(packingLists)
    .set({ invoiceId: invoice.id, shipmentReference, updatedAt: new Date() })
    .where(eq(packingLists.id, pl.id));
  return { id: pl.id, before: pl.shipmentReference, shipmentReference, referenceChanged: replace };
}

export async function packingListIdForOrder(orderId: string) {
  const [row] = await db.select({ id: packingLists.id }).from(packingLists).where(eq(packingLists.orderId, orderId)).limit(1);
  return row?.id ?? null;
}

export async function getPackingList(id: string, companyId: string | null) {
  const [[row], items] = await Promise.all([
    db
      .select({
        list: packingLists,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
        invoiceNumber: invoices.invoiceNumber,
        invoiceStatus: invoices.status,
        signatureLabel: signatures.label,
        stampLabel: companyStamps.label,
      })
      .from(packingLists)
      .innerJoin(orders, eq(orders.id, packingLists.orderId))
      // Phase 9a: the list's own signature / stamp (deleted ones included — they still print).
      .leftJoin(signatures, eq(signatures.id, packingLists.signatureId))
      .leftJoin(companyStamps, eq(companyStamps.id, packingLists.stampId))
      // A cancelled CI no longer counts: the list stays on the order until the next CI is created.
      .leftJoin(
        invoices,
        and(eq(invoices.id, packingLists.invoiceId), ne(invoices.status, "cancelled"), eq(invoices.isDeleted, false)),
      )
      .where(and(eq(packingLists.id, id), companyId ? eq(packingLists.companyId, companyId) : undefined))
      .limit(1),
    db
      .select({
        id: packingListItems.id,
        cartonNo: packingListItems.cartonNo,
        sharesCarton: packingListItems.sharesCarton,
        productId: packingListItems.productId,
        description: packingListItems.description,
        packingDetails: packingListItems.packingDetails,
      })
      .from(packingListItems)
      .where(eq(packingListItems.packingListId, id))
      .orderBy(asc(packingListItems.sortOrder)),
  ]);
  if (!row) return null;
  const l = row.list;
  const printedNumber = row.invoiceNumber ?? row.orderNumber;
  return {
    ...l,
    invoiceId: row.invoiceNumber ? l.invoiceId : null,
    grossWeightKg: l.grossWeightKg === null ? null : Number(l.grossWeightKg),
    netWeightKg: l.netWeightKg === null ? null : Number(l.netWeightKg),
    cbm: l.cbm === null ? null : Number(l.cbm),
    orderNumber: row.orderNumber,
    orderStatus: row.orderStatus,
    invoiceNumber: row.invoiceNumber,
    invoiceStatus: row.invoiceStatus,
    /** The invoice number once a (live) CI exists, the PI number before. */
    printedNumber,
    /** What the PDF prints: the typed reference, else `AIR SHIPMENT {printedNumber}`. */
    printedReference: l.shipmentReference?.trim() || shipmentReferenceFor(printedNumber),
    signature: l.signatureId ? { id: l.signatureId, label: row.signatureLabel ?? "Signature" } : null,
    stamp: l.stampId ? { id: l.stampId, label: row.stampLabel ?? "Stamp" } : null,
    items,
  };
}
export type PackingListDetail = NonNullable<Awaited<ReturnType<typeof getPackingList>>>;
