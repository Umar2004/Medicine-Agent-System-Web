import { and, eq } from "drizzle-orm";
import { db, packingListItems, packingLists, signatures } from "@/db";
import { errors, handler, ok, parseBody, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { requireCompany, resolveCompany } from "@/lib/company-context";
import { ACTION_TYPES } from "@/lib/constants";
import {
  checkLineProducts,
  getPackingList,
  insertPackingItems,
  lockOrderForPacking,
  PACKING_READ_ROUTES,
  packingHeaderValues,
} from "@/lib/packing-lists";
import { requireAnyModule, requirePermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { assertStampInCompany } from "@/lib/stamps";
import { packingListSchema, packingListSignStampSchema } from "@/lib/validations";

type Params = { id: string };

export const GET = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Packing list");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, PACKING_READ_ROUTES, { meta: getRequestMeta(req), companyId });
  const detail = await getPackingList(id, companyId);
  if (!detail) throw errors.notFound("Packing list");
  return ok(detail);
});

/**
 * Edit the packing list: allowed from `confirmed` until the order is completed (also after the CI is issued — every
 * edit is audited `PackingListUpdated`, with the invoice number/status in the old and new values). Blocked once the
 * order is completed or cancelled.
 */
export const PUT = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Packing list");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requirePermission(user, "manage_packing_lists", { meta, companyId });

  const before = await getPackingList(id, companyId);
  if (!before) throw errors.notFound("Packing list");
  const input = await parseBody(req, packingListSchema);

  await db.transaction(async (tx) => {
    await lockOrderForPacking(tx, before.orderId, companyId);
    await checkLineProducts(tx, before.orderId, input.items);
    await tx
      .update(packingLists)
      .set({ ...packingHeaderValues(input), updatedAt: new Date() })
      .where(eq(packingLists.id, id));
    await tx.delete(packingListItems).where(eq(packingListItems.packingListId, id));
    await insertPackingItems(tx, id, input.items);
  });

  const after = await getPackingList(id, companyId);
  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.PACKING_LIST_UPDATED,
    entityName: "PackingList",
    entityId: id,
    oldValue: before,
    newValue: after,
    meta,
  });
  return ok(after);
});

/**
 * Phase 9a: the packing list's own "E-signature" / "Company stamp" buttons. Body `{ signatureId?, stampId? }` — a key
 * left out is kept, `null` removes it. A newly picked signature must be one of the user's own (CLAUDE.md §6); a
 * stamp must be a live stamp of this company. Same permission and status rule as editing the list; audited
 * `PackingListUpdated`. Only what is set here prints on the packing list PDF.
 */
export const PATCH = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Packing list");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requirePermission(user, "manage_packing_lists", { meta, companyId });

  const before = await getPackingList(id, companyId);
  if (!before) throw errors.notFound("Packing list");
  const input = await parseBody(req, packingListSignStampSchema);

  if (input.signatureId && input.signatureId !== before.signatureId) {
    const [sig] = await db
      .select({ userId: signatures.userId })
      .from(signatures)
      .where(and(eq(signatures.id, input.signatureId), eq(signatures.companyId, companyId), eq(signatures.isDeleted, false)))
      .limit(1);
    if (!sig || sig.userId !== user.id) throw errors.badRequest("Pick one of your own signatures");
  }
  if (input.stampId && input.stampId !== before.stampId) await assertStampInCompany(input.stampId, companyId);

  await db.transaction(async (tx) => {
    await lockOrderForPacking(tx, before.orderId, companyId);
    await tx
      .update(packingLists)
      .set({
        ...(input.signatureId === undefined ? {} : { signatureId: input.signatureId }),
        ...(input.stampId === undefined ? {} : { stampId: input.stampId }),
        updatedAt: new Date(),
      })
      .where(eq(packingLists.id, id));
  });

  const after = await getPackingList(id, companyId);
  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.PACKING_LIST_UPDATED,
    entityName: "PackingList",
    entityId: id,
    oldValue: { signature: before.signature, stamp: before.stamp },
    newValue: { signature: after?.signature ?? null, stamp: after?.stamp ?? null, note: "signature / stamp" },
    meta,
  });
  return ok(after);
});

/** Hard delete — packing lists have no soft-delete column; lines cascade. Same status rule as editing. */
export const DELETE = handler<Params>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Packing list");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requirePermission(user, "manage_packing_lists", { meta, companyId });

  const before = await getPackingList(id, companyId);
  if (!before) throw errors.notFound("Packing list");
  await db.transaction(async (tx) => {
    await lockOrderForPacking(tx, before.orderId, companyId);
    await tx.delete(packingLists).where(eq(packingLists.id, id));
  });

  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.PACKING_LIST_DELETED,
    entityName: "PackingList",
    entityId: id,
    oldValue: before,
    meta,
  });
  return ok({ id });
});
