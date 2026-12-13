import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { orderAdvancePayments, type Transaction } from "@/db";
import { errors } from "@/lib/api";
import { ORDER_STATUSES } from "@/lib/constants";
import { formatUsd, toCents } from "@/lib/money";
import { lockOrder } from "@/lib/orders";
import { emptyToNull, type AdvancePaymentInput } from "@/lib/validations";

/** Phase 9a: advances can be recorded at any PI status and after the invoice — only not on a cancelled order. */
export const ADVANCE_STATUSES = ORDER_STATUSES.filter((s) => s !== "cancelled");

/**
 * Records an advance payment against a PI (no revision, no status change). Locks the order row so two adds can't
 * both pass the cap: Σ advances ≤ the PI total as printed (`total_cnf` — C&F total, or goods total when freight is
 * hidden). `company_id` comes from the order row, never from the request.
 */
export async function addAdvancePayment(
  tx: Transaction,
  args: { orderId: string; companyId: string; userId: string; input: AdvancePaymentInput },
) {
  const order = await lockOrder(tx, args.orderId, args.companyId, ADVANCE_STATUSES);
  const [{ cents }] = await tx
    .select({ cents: sql<string>`coalesce(sum(round(${orderAdvancePayments.amountUsd} * 100)), 0)::bigint` })
    .from(orderAdvancePayments)
    .where(and(eq(orderAdvancePayments.orderId, order.id), eq(orderAdvancePayments.isDeleted, false)));
  const piTotalCents = toCents(order.totalCnf);
  if (Number(cents) + toCents(args.input.amountUsd) > piTotalCents) {
    throw errors.badRequest(`Advance payments can't be more than the PI total (${formatUsd(piTotalCents / 100)})`);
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
