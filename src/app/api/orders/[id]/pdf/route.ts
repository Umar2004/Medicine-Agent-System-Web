import { createElement } from "react";
import { ProformaInvoice, type ProformaData } from "@/components/pdf/ProformaInvoice";
import { errors, handler, requireUuid } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { getCompanyProfile } from "@/lib/company-profile";
import { resolveCompany } from "@/lib/company-context";
import { toCents } from "@/lib/money";
import { usdAmountInWords } from "@/lib/number-to-words";
import { getOrderDetail, ORDER_READ_ROUTES } from "@/lib/orders";
import { documentPdfResponse } from "@/lib/pdf";
import { requireAnyModule } from "@/lib/permissions";
import { getRequestMeta } from "@/lib/request-meta";

/** Proforma Invoice PDF (A4 landscape). Sections switched off on the PI are left out. `?download=1` saves. */
export const GET = handler<{ id: string }>(async (req, { params }) => {
  const id = requireUuid((await params).id, "Order");
  const user = await requireAuth(req);
  const companyId = await resolveCompany(req, user);
  await requireAnyModule(user, ORDER_READ_ROUTES, { meta: getRequestMeta(req), companyId });

  const order = await getOrderDetail(id, companyId);
  if (!order) throw errors.notFound("Order");

  // Before batches: one row per PI line. After batch assignment the PI prints one row per batch
  // with the batch's number and MFD/EXP (audit/09 §12.2); rows of a split line share its number.
  const hasBatches = order.items.some((i) => i.batchId);
  const lines = new Map<number, ProformaData["items"][number]>();
  const batchRows: ProformaData["items"] = [];
  for (const i of order.items) {
    const row = {
      brandName: i.brandName,
      genericName: i.genericName,
      manufacturerName: i.manufacturerName,
      country: i.country,
      unit: i.unit,
      mfd: hasBatches ? (i.batchMfd ?? i.mfd) : i.mfd,
      exp: hasBatches ? (i.batchExp ?? i.exp) : i.exp,
      quantity: i.quantity,
      sellingPriceUsd: i.sellingPriceUsd,
      totalUsd: i.totalUsd,
    };
    if (hasBatches) {
      batchRows.push({ ...row, batchNumber: i.batchNumber, line: i.sortOrder });
      continue;
    }
    const existing = lines.get(i.sortOrder);
    if (existing) {
      existing.quantity += i.quantity;
      existing.totalUsd += i.totalUsd;
    } else {
      lines.set(i.sortOrder, row);
    }
  }

  const company = await getCompanyProfile(order.companyId);
  return documentPdfResponse(
    req,
    createElement(ProformaInvoice, {
      company,
      data: {
        orderNumber: order.orderNumber,
        status: order.status,
        createdAt: order.createdAt,
        customer: order.customer,
        items: hasBatches ? batchRows : [...lines.values()],
        showBatches: hasBatches,
        showMfd: order.showMfd,
        showExp: order.showExp,
        showGenericName: order.showGenericName,
        showFreight: order.showFreight,
        showBankDetails: order.showBankDetails,
        showOtherDetails: order.showOtherDetails,
        airFreight: order.airFreight,
        totalCnf: order.totalCnf,
        amountInWords: usdAmountInWords(toCents(order.totalCnf)),
        cnfDestination: order.cnfDestination,
        paymentTerms: order.paymentTerms,
        marks: order.marks,
        notes: order.notes,
        bank: order.bank,
      },
    }),
    { landscape: true, footerLabel: `Proforma ${order.orderNumber} · ${company.name}`, filename: `Proforma-${order.orderNumber}.pdf` },
  );
});
