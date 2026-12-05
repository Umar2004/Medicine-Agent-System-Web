import { handler, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { receivableOrders } from "@/lib/stock-receipts";

/**
 * "For order" choices in the Receive-stock sheet: confirmed PIs in every company the user can access, each with
 * its products, the quantity ordered and the quantity already received for it.
 */
export const GET = handler(async (req) => {
  const user = await requireAuth(req);
  await requirePermission(user, "receive_stock", { meta: getRequestMeta(req), companyId: null });
  return ok(await receivableOrders(user));
});
