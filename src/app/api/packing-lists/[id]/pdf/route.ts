import { errors, handler, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { resolveCompany } from "@/lib/company-context";
import { documentPdfResponse } from "@/lib/pdf";
import { packingListPdf } from "@/lib/pdf-documents";
import { requireAnyModule } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";
import { PACKING_READ_ROUTES } from "@/lib/packing-lists";

/** Packing List PDF (A4 portrait). `?download=1` saves instead of opening. */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Packing list");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, PACKING_READ_ROUTES, { meta: getRequestMeta(req), companyId });

  const doc = await packingListPdf(id, companyId);
  if (!doc) throw errors.notFound("Packing list");
  return documentPdfResponse(req, doc.element, doc.options);
});
