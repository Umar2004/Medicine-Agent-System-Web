import { and, count, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { companies, customers, db, invoices, orders, packingListItems, packingLists } from "@/db";
import { errors, handler, isUuid, likePattern, ok, paginated, parseBody, parsePagination } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { companyScope, requireCompany, resolveCompany } from "@/lib/company-context";
import { ACTION_TYPES, type OrderStatus } from "@/lib/constants";
import {
  checkLineProducts,
  getPackingList,
  insertPackingItems,
  lockOrderForPacking,
  PACKING_READ_ROUTES,
  packingHeaderValues,
} from "@/lib/packing-lists";
import { requireAnyModule, requirePermission } from "@/lib/permissions";
import { orderShortOfStockSql } from "@/lib/products";
import { getRequestMeta } from "@/lib/request-meta";
import { packingListCreateSchema } from "@/lib/validations";

/** Packing page filter → order statuses (`batch_assigned` = "Packed"). */
const STATES: Record<string, OrderStatus[]> = {
  all: ["confirmed", "batch_assigned", "invoiced", "completed"],
  to_pack: ["confirmed"],
  packed: ["batch_assigned"],
  invoiced: ["invoiced"],
  completed: ["completed"],
};

/** A confirmed order needs more of some product than is on hand (Phase 8, same rule as the PI's stock card). */
const STOCK_SHORT = sql<boolean>`("app"."orders"."status" = 'confirmed' and ${orderShortOfStockSql(sql`"app"."orders"."id"`)})`;

/**
 * GET ?state=all|to_pack|packed|invoiced|completed&stock=short|ready&orderId=&search= — one row per order from
 * `confirmed` on, with its packing list (if any) and live invoice (Phase 7: the packing list belongs to the order).
 * `stock` (dashboard, Phase 8): confirmed orders waiting for stock (`short`) or ready to pack (`ready`).
 */
export const GET = handler(async (req) => {
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, PACKING_READ_ROUTES, { meta: getRequestMeta(req), companyId });

  const params = req.nextUrl.searchParams;
  const { page, pageSize, offset } = parsePagination(params);
  const orderId = params.get("orderId");
  if (orderId && !isUuid(orderId)) throw errors.badRequest("Invalid order");
  const statuses = STATES[params.get("state") ?? "all"];
  if (!statuses) throw errors.badRequest("Invalid state");
  const search = params.get("search")?.trim();
  const stock = params.get("stock");
  if (stock && stock !== "short" && stock !== "ready") throw errors.badRequest("Invalid stock filter");

  const where = and(
    stock ? eq(orders.status, "confirmed") : undefined,
    stock === "short" ? STOCK_SHORT : stock === "ready" ? sql`not ${STOCK_SHORT}` : undefined,
    companyScope(orders.companyId, companyId),
    eq(orders.isDeleted, false),
    inArray(orders.status, statuses),
    orderId ? eq(orders.id, orderId) : undefined,
    search
      ? or(
          ilike(orders.orderNumber, likePattern(search)),
          ilike(invoices.invoiceNumber, likePattern(search)),
          ilike(packingLists.shipmentReference, likePattern(search)),
          ilike(customers.name, likePattern(search)),
          ilike(customers.businessName, likePattern(search)),
        )
      : undefined,
  );

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
        companyName: companies.name,
        customerName: sql<string | null>`coalesce(nullif(${customers.businessName}, ''), ${customers.name})`,
        packingListId: packingLists.id,
        shipmentReference: packingLists.shipmentReference,
        totalCartons: packingLists.totalCartons,
        date: packingLists.date,
        lineCount: sql<number>`(select count(*)::int from ${packingListItems} where ${packingListItems.packingListId} = ${packingLists.id})`,
        invoiceId: invoices.id,
        invoiceNumber: invoices.invoiceNumber,
        invoiceStatus: invoices.status,
        stockShort: STOCK_SHORT,
        updatedAt: sql<string>`greatest(${orders.updatedAt}, coalesce(${packingLists.updatedAt}, ${orders.updatedAt}))`,
      })
      .from(orders)
      .innerJoin(companies, eq(companies.id, orders.companyId))
      .leftJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(packingLists, eq(packingLists.orderId, orders.id))
      .leftJoin(invoices, and(eq(invoices.orderId, orders.id), ne(invoices.status, "cancelled"), eq(invoices.isDeleted, false)))
      .where(where)
      // To pack first, then packed, then the rest; newest first within each.
      .orderBy(
        sql`case ${orders.status} when 'confirmed' then 0 when 'batch_assigned' then 1 when 'invoiced' then 2 else 3 end`,
        desc(orders.updatedAt),
        orders.id,
      )
      .limit(pageSize)
      .offset(offset),
    db
      .select({ total: count() })
      .from(orders)
      .leftJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(packingLists, eq(packingLists.orderId, orders.id))
      .leftJoin(invoices, and(eq(invoices.orderId, orders.id), ne(invoices.status, "cancelled"), eq(invoices.isDeleted, false)))
      .where(where),
  ]);
  return paginated(rows, total, page, pageSize);
});

/** One packing list per order — from `confirmed` until the order is completed (Phase 7). Stock is not touched. */
export const POST = handler(async (req) => {
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await requireCompany(req, user);
  await requirePermission(user, "manage_packing_lists", { meta, companyId });

  const input = await parseBody(req, packingListCreateSchema);
  const id = await db.transaction(async (tx) => {
    // The order lock also serialises two users creating a list at once.
    const order = await lockOrderForPacking(tx, input.orderId, companyId);
    const [existing] = await tx
      .select({ id: packingLists.id })
      .from(packingLists)
      .where(eq(packingLists.orderId, input.orderId))
      .limit(1);
    if (existing) throw errors.conflict("This order already has a packing list — edit that one instead.");
    await checkLineProducts(tx, input.orderId, input.items);
    // A live CI already exists (order invoiced before Phase 7 without a list): print for it.
    const [live] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.orderId, input.orderId), ne(invoices.status, "cancelled"), eq(invoices.isDeleted, false)))
      .limit(1);
    const [row] = await tx
      .insert(packingLists)
      .values({
        orderId: input.orderId,
        invoiceId: live?.id ?? null,
        companyId,
        ...packingHeaderValues(input),
        // Phase 9a: start with the PI's e-signature and stamp; after that the list keeps its own.
        signatureId: order.signatureId,
        stampId: order.stampId,
      })
      .returning({ id: packingLists.id });
    await insertPackingItems(tx, row.id, input.items);
    return row.id;
  });

  const detail = await getPackingList(id, companyId);
  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.PACKING_LIST_CREATED,
    entityName: "PackingList",
    entityId: id,
    newValue: detail,
    meta,
  });
  return ok(detail, { status: 201 });
});
