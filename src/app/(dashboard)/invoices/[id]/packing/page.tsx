import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db, invoices } from "@/db";
import { isUuid } from "@/lib/api";

/** The packing list belongs to the order since Phase 7 — old links go to the order's Packing page. */
export default async function InvoicePackingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [row] = await db.select({ orderId: invoices.orderId }).from(invoices).where(eq(invoices.id, id)).limit(1);
  if (!row?.orderId) notFound();
  redirect(`/orders/${row.orderId}/packing`);
}
