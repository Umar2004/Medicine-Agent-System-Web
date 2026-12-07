import type { Metadata } from "next";
import { PackingListsTable, type PackingState, type PackingStockFilter } from "@/components/tables/PackingListsTable";

// Kept here: a server page can't read values exported from a client module.
const PACKING_STATES: readonly PackingState[] = ["all", "to_pack", "packed", "invoiced", "completed"];

export const metadata: Metadata = { title: "Packing" };

export default async function PackingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const state = PACKING_STATES.find((s) => s === sp.state) ?? "all";
  const stock: PackingStockFilter = sp.stock === "short" || sp.stock === "ready" ? sp.stock : "";
  return <PackingListsTable initialState={state} initialStock={stock} />;
}
