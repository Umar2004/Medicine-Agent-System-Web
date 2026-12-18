import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { orderAdvancePayments, orderItems, type Transaction } from "@/db";
import { errors } from "@/lib/api";
import { ORDER_STATUSES } from "@/lib/constants";
import { formatUsdLabel, piTotalCents, toCents } from "@/lib/money";
import { lockOrder } from "@/lib/orders";
import { emptyToNull, type AdvancePaymentInput } from "@/lib/validations";

/** Phase 9a: advances can be recorded at any PI status and after the invoice — only not on a cancelled order. */
export const ADVANCE_STATUSES = ORDER_STATUSES.filter((s) => s !== "cancelled");

/** Σ live advances of an order, in cents (inside the caller's transaction, after the order row is locked). */
export async function advanceTotalCents(tx: Transaction, orderId: string): Promise<number> {
  const [{ cents }] = await tx
    .select({ cents: sql<string>`coalesce(sum(round(${orderAdvancePayments.amountUsd} * 100)), 0)::bigint` })
    .from(orderAdvancePayments)
    .where(and(eq(orderAdvancePayments.orderId, orderId), eq(orderAdvancePayments.isDeleted, false)));
  return Number(cents);
}

/** Σ line totals (goods) of an order as saved, in cents. */
async function goodsCents(tx: Transaction, orderId: string): Promise<number> {
  const [{ cents }] = await tx
    .select({ cents: sql<string>`coalesce(sum(round(${orderItems.totalUsd} * 100)), 0)::bigint` })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
  return Number(cents);
}

/**
 * A PI edit / revision may not bring the printed total below the advances already recorded (Phase 9a follow-up 2).
 * Call with the order row locked (lockOrder) so an advance can't be added in between.
 */
export async function assertTotalCoversAdvances(tx: Transaction, orderId: string, newTotalCents: number): Promise<void> {
  const advances = await advanceTotalCents(tx, orderId);
  if (advances > 0 && newTotalCents < advances) {
    const x = formatUsdLabel(advances);
    throw errors.conflict(`This PI has ${x} in advance payments. Remove advances first or keep the total at least ${x}.`);
  }
}

/**
 * Records an advance payment against a PI (no revision, no status change). Locks the order row so two adds can't
 * both pass the cap: Σ advances ≤ the PI total as printed (`piTotalCents` — C&F total with freight on, goods total
 * with it off). `company_id` comes from the order row, never from the request.
 */
export async function addAdvancePayment(
  tx: Transaction,
  args: { orderId: string; companyId: string; userId: string; input: AdvancePaymentInput },
) {
  const order = await lockOrder(tx, args.orderId, args.companyId, ADVANCE_STATUSES);
  const [advances, goods] = [await advanceTotalCents(tx, order.id), await goodsCents(tx, order.id)];
  const balanceCents = piTotalCents(order, goods) - advances;
  if (toCents(args.input.amountUsd) > balanceCents) {
    throw errors.badRequest(
      balanceCents <= 0
        ? "This PI is fully paid in advance."
        : `Can't be more than the balance payable (${formatUsdLabel(balanceCents)}).`,
    );
  }
  const [row] = await tx
    .insert(orderAdvancePayments)
    .values({
      orderId: order.id,
      companyId: order.companyId, // from the order row, never the request body
      amountUsd: args.input.amountUsd.toFixed(2),
      receivedOn: args.input.receivedOn,
      reference: emptyToNull(args.input.reference),
      note: emptyToNull(args.input.note),
      createdBy: args.userId,
    })
    .returning({ id: orderAdvancePayments.id, companyId: orderAdvancePayments.companyId });
  return { ...row, orderNumber: order.orderNumber };
}

/** Soft-deletes one advance payment of the order (same status rule as adding). */
export async function removeAdvancePayment(tx: Transaction, args: { orderId: string; companyId: string; paymentId: string }) {
  const order = await lockOrder(tx, args.orderId, args.companyId, ADVANCE_STATUSES);
  const [row] = await tx
    .update(orderAdvancePayments)
    .set({ isDeleted: true })
    .where(
      and(
        eq(orderAdvancePayments.id, args.paymentId),
        eq(orderAdvancePayments.orderId, order.id),
        eq(orderAdvancePayments.companyId, args.companyId),
        eq(orderAdvancePayments.isDeleted, false),
      ),
    )
    .returning({
      amountUsd: orderAdvancePayments.amountUsd,
      receivedOn: orderAdvancePayments.receivedOn,
      reference: orderAdvancePayments.reference,
    });
  if (!row) throw errors.notFound("Advance payment");
  return { ...row, amountUsd: Number(row.amountUsd), orderNumber: order.orderNumber };
}
