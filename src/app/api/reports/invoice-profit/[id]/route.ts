import { errors, handler, ok, requireUuid } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { ACTION_TYPES } from "@/lib/constants";
import { requirePermission } from "@/lib/permissions";
import { invoiceProfit, parseReportParams, resolveReportScope } from "@/lib/reports";
import { getRequestMeta } from "@/lib/request-meta";

/**
 * GET /api/reports/invoice-profit/[id]?usdLkrRate=&scope=all — per-line cost / revenue / profit of one invoice
 * (Phase 8 drill-down from the Orders and Invoice value reports). `view_reports`; the invoice must be in the report
 * scope. Cost = invoice_items.supplier_price_lkr (batch cost snapshot at invoice creation).
 */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Invoice");
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const scope = await resolveReportScope(req, user);
  const auditCompany = scope.companyIds?.length === 1 ? scope.companyIds[0] : null;
  await requirePermission(user, "view_reports", { meta, companyId: auditCompany });

  const { usdLkrRate } = parseReportParams(req.nextUrl.searchParams);
  if (usdLkrRate === null) throw errors.badRequest("Enter the USD → LKR rate to see cost and profit");
  const result = await invoiceProfit(id, usdLkrRate, scope);
  if (!result) throw errors.notFound("Invoice");

  auditLog({
    user,
    companyId: auditCompany,
    actionType: ACTION_TYPES.REPORT_GENERATED,
    entityName: "Report",
    entityId: "invoice-profit",
    newValue: { invoiceId: id, invoiceNumber: result.invoice.invoiceNumber, usdLkrRate },
    meta,
  });
  return ok(result);
});
