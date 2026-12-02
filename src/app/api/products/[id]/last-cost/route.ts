import { errors, handler, ok, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { requireCompany } from "@/lib/company-context";
import { lastCost } from "@/lib/line-costs";
import { requirePermission } from "@/lib/permissions";
import { findProduct } from "@/lib/products";
import { getRequestMeta } from "@/lib/request-meta";

/**
 * Latest internal cost (LKR + price type) of a product, to pre-fill a QT/PI line: newest QT/PI line in
 * this company with a cost, else the newest supplier price. `null` when nothing is known.
 * Only for users who can see costs (`manage_cost_prices`).
 */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Product");
  const user = await requireAuth(req);
  const companyId = await requireCompany(req, user);
  await requirePermission(user, "manage_cost_prices", { meta: getRequestMeta(req), companyId });
  if (!(await findProduct(id))) throw errors.notFound("Product");
  return ok(await lastCost(companyId, id));
});
