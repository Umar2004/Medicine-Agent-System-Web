import type { Metadata } from "next";
import { PackingListsTable, type PackingState } from "@/components/tables/PackingListsTable";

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
  // Phase 9b: the old `?stock=short|ready` dashboard links are ignored (plain state filter only).
  return <PackingListsTable initialState={state} />;
}
