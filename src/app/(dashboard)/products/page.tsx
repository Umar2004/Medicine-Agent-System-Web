import type { Metadata } from "next";
import { ProductsTable } from "@/components/tables/ProductsTable";

export const metadata: Metadata = { title: "Products" };

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  return <ProductsTable initialLowStock={sp.lowStock === "1"} />;
}
