import type { Metadata } from "next";
import { StockReceiptDetail } from "@/components/forms/StockReceiptDetail";

export const metadata: Metadata = { title: "Stock receipt" };

export default async function StockReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StockReceiptDetail id={id} />;
}
