import { errors, handler, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { resolveCompany } from "@/lib/company-context";
import { documentPdfResponse } from "@/lib/pdf";
import { invoicePreviewPdf } from "@/lib/pdf-documents";
import { requireAnyModule } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { ORDER_READ_ROUTES } from "@/lib/orders";

/** Pre-invoice preview of a batch-assigned PI (A4 landscape, watermarked PREVIEW). Nothing is created. `?download=1` saves. */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Order");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, ORDER_READ_ROUTES, { meta: getRequestMeta(req), companyId });

  const doc = await invoicePreviewPdf(id, companyId);
  if (!doc) throw errors.notFound("Order");
  return documentPdfResponse(req, doc.element, doc.options);
});
