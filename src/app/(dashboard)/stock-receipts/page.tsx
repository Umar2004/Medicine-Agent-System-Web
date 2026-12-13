import type { Metadata } from "next";
import { StockReceiptsTable } from "@/components/tables/StockReceiptsTable";

export const metadata: Metadata = { title: "Stock Receiving" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidParam = (v: string | string[] | undefined) => (typeof v === "string" && UUID_RE.test(v) ? v : "");

export default async function StockReceiptsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  // Phase 9b: the dashboard deep links `?unbatched=1` / `?costMissing=1` are gone (their tiles were removed); the
  // on-page "Has unbatched stock" / "Cost missing" switches stay.
  return <StockReceiptsTable initialProductId={uuidParam(sp.productId)} />;
}
