import { and, eq } from "drizzle-orm";
import { db, productBatches, products } from "@/db";
import { errors, handler, ok, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { batchColumns, findBatch } from "@/lib/batches";
import { ACTION_TYPES } from "@/lib/constants";
import { requirePermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";

type Params = { id: string };

/**
 * Restore a soft-deleted batch (Phase 5). A deleted batch still holds its number, so packing can't create a new
 * batch with the same number until it is restored (or a different number is used). Its stock comes back with it;
 * an expired batch is restored inactive.
 */
export const POST = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Batch");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  await requirePermission(user, "manage_batches", { meta, companyId: null });

  const [before] = await db
    .select({ ...batchColumns, isDeleted: productBatches.isDeleted, productDeleted: products.isDeleted })
    .from(productBatches)
    .innerJoin(products, eq(products.id, productBatches.productId))
    .where(eq(productBatches.id, id))
    .limit(1);
  if (!before) throw errors.notFound("Batch");
  if (!before.isDeleted) throw errors.conflict("This batch is not deleted.");
  if (before.productDeleted) throw errors.conflict("This batch's product is deleted. Restore the product first.");

  const [row] = await db
    .update(productBatches)
    .set({ isDeleted: false, updatedAt: new Date() })
    .where(and(eq(productBatches.id, id), eq(productBatches.isDeleted, true)))
    .returning({ id: productBatches.id });
  if (!row) throw errors.conflict("This batch was changed by someone else — reload and try again.");

  const after = await findBatch(id);
  auditLog({
    user,
    companyId: null,
    actionType: ACTION_TYPES.BATCH_UPDATED,
    entityName: "Batch",
    entityId: id,
    oldValue: { isDeleted: true },
    newValue: { ...after, restored: true },
    meta,
  });
  return ok(after);
});
