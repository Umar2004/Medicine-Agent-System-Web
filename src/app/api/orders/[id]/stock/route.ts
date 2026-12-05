import { and, eq, min, sql } from "drizzle-orm";
import { db, orderItems, orders, products } from "@/db";
import { errors, handler, ok, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { companyScope, resolveCompany } from "@/lib/company-context";
import { ORDER_READ_ROUTES } from "@/lib/orders";
import { requireAnyModule } from "@/lib/permissions";
import { productStockSql } from "@/lib/products";
import { getRequestMeta } from "@/lib/request-meta";
import type { OrderStockLine } from "@/types/entities";

/** Per product of the PI: quantity ordered on it vs stock on hand (unbatched + batches, CLAUDE.md §7.9). */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Order");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, ORDER_READ_ROUTES, { meta: getRequestMeta(req), companyId });

  const [order] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.id, id), eq(orders.isDeleted, false), companyScope(orders.companyId, companyId)))
    .limit(1);
  if (!order) throw errors.notFound("Order");

  const lines: OrderStockLine[] = await db
    .select({
      productId: orderItems.productId,
      brandName: products.brandName,
      unit: products.unit,
      ordered: sql<number>`sum(${orderItems.quantity})`.mapWith(Number),
      inStock: productStockSql(orderItems.productId).mapWith(Number),
    })
    .from(orderItems)
    .innerJoin(products, eq(products.id, orderItems.productId))
    .where(eq(orderItems.orderId, id))
    .groupBy(orderItems.productId, products.brandName, products.unit)
    .orderBy(min(orderItems.sortOrder));
  return ok(lines);
});
