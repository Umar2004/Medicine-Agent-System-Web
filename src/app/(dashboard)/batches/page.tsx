import type { Metadata } from "next";
import { BatchesTable } from "@/components/tables/BatchesTable";
import type { BatchStatus } from "@/types/entities";

export const metadata: Metadata = { title: "Batches" };

const STATUSES: readonly BatchStatus[] = ["active", "near_expiry", "expired", "inactive", "out_of_stock"];

export default async function BatchesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { status } = await searchParams;
  const initial = STATUSES.find((s) => s === status) ?? "";
  return <BatchesTable initialStatus={initial} />;
}
