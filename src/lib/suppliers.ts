import "server-only";
import { and, eq } from "drizzle-orm";
import { db, suppliers } from "@/db";

/** Suppliers are shared across companies (Phase 3): no company column, no company filter. */
export const supplierColumns = {
  id: suppliers.id,
  supplierNumber: suppliers.supplierNumber,
  name: suppliers.name,
  contactPerson: suppliers.contactPerson,
  phone: suppliers.phone,
  contactNumber: suppliers.contactNumber,
  email: suppliers.email,
  address: suppliers.address,
  city: suppliers.city,
  country: suppliers.country,
  createdAt: suppliers.createdAt,
  updatedAt: suppliers.updatedAt,
};

export function supplierQuery() {
  return db.select(supplierColumns).from(suppliers);
}

export async function findSupplier(id: string) {
  const [row] = await supplierQuery()
    .where(and(eq(suppliers.id, id), eq(suppliers.isDeleted, false)))
    .limit(1);
  return row ?? null;
}

export const SUPPLIER_READ_ROUTES = ["/suppliers", "/supplier-prices", "/reports"];
