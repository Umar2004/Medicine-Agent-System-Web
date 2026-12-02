import { errors, handler, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { resolveCompany } from "@/lib/company-context";
import { documentPdfResponse } from "@/lib/pdf";
import { invoicePdf } from "@/lib/pdf-documents";
import { requireAnyModule } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { INVOICE_READ_ROUTES } from "@/lib/invoices";

/** Commercial Invoice PDF (A4 landscape). All sections always printed. Drafts/cancelled carry a watermark. `?download=1` saves. */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Invoice");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, INVOICE_READ_ROUTES, { meta: getRequestMeta(req), companyId });

  const doc = await invoicePdf(id, companyId);
  if (!doc) throw errors.notFound("Invoice");
  return documentPdfResponse(req, doc.element, doc.options);
});
