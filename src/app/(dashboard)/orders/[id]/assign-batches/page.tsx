import { redirect } from "next/navigation";

/** Batches are entered on the order's Packing page since Phase 7. */
export default async function AssignBatchesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/orders/${id}/packing`);
}
