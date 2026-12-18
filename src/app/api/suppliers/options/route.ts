import { asc, eq } from "drizzle-orm";
import { db, suppliers } from "@/db";
import { handler, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { requireAnyModule } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";

/** Supplier dropdown (batch form, report filters): all suppliers, which are shared across companies. */
export const GET = handler(async (req) => {
  const user = await requireAuth(req);
  await requireAnyModule(user, ["/batches", "/suppliers", "/products", "/stock-receipts", "/reports"], {
    meta: getRequestMeta(req),
    companyId: null,
  });

  const rows = await db
    .select({ id: suppliers.id, supplierNumber: suppliers.supplierNumber, name: suppliers.name })
    .from(suppliers)
    .where(eq(suppliers.isDeleted, false))
    .orderBy(asc(suppliers.name), asc(suppliers.supplierNumber));

  return ok(rows);
});
