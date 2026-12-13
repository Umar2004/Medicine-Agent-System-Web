import type { Metadata } from "next";
import { ProductsTable } from "@/components/tables/ProductsTable";

export const metadata: Metadata = { title: "Products" };

// Phase 9b: the "Low stock only" filter is gone — an old `/products?lowStock=1` link opens the plain list.
export default function ProductsPage() {
  return <ProductsTable />;
}
