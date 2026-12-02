import { errors, handler, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { resolveCompany } from "@/lib/company-context";
import { documentPdfResponse } from "@/lib/pdf";
import { quotationPdf } from "@/lib/pdf-documents";
import { requireAnyModule } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { QUOTATION_READ_ROUTES } from "@/lib/quotations";

/** Quotation PDF (A4 landscape). Sections switched off on the quotation are left out. `?download=1` saves. */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Quotation");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, QUOTATION_READ_ROUTES, { meta: getRequestMeta(req), companyId });

  const doc = await quotationPdf(id, companyId);
  if (!doc) throw errors.notFound("Quotation");
  return documentPdfResponse(req, doc.element, doc.options);
});
