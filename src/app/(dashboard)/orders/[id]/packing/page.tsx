import type { Metadata } from "next";
import { OrderPacking } from "@/components/forms/OrderPacking";

export const metadata: Metadata = { title: "Packing" };

export default async function OrderPackingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OrderPacking id={id} />;
}
