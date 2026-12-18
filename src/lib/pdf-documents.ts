import "server-only";
import { and, eq } from "drizzle-orm";
import { createElement, type ReactElement } from "react";
import { CommercialInvoice } from "@/components/pdf/CommercialInvoice";
import { PackingList } from "@/components/pdf/PackingList";
import { ProformaInvoice, type ProformaData } from "@/components/pdf/ProformaInvoice";
import { QuotationPdf } from "@/components/pdf/QuotationPdf";
import type { PdfSignature, PdfStamp } from "@/components/pdf/PdfLayout";
import { companyStamps, customers, db, orders, signatures } from "@/db";
import { errors } from "@/lib/api";
import { getCompanyProfile, imageDataUri } from "@/lib/company-profile";
import { getInvoiceDetail, invoicePartiesForOrder } from "@/lib/invoices";
import { lineTotalCents, toCents } from "@/lib/money";
import { usdAmountInWords } from "@/lib/number-to-words";
import { getOrderDetail } from "@/lib/orders";
import { getPackingList } from "@/lib/packing-lists";
import type { PdfOptions } from "@/lib/pdf";
import { getQuotationDetail } from "@/lib/quotations";

/**
 * The data → template step of every document PDF (QT / PI / invoice preview / CI / packing list), shared by the
 * PDF routes and `npm run check:pdf-leaks`. Each builder reads the document WITHOUT costs (`costs: false`) and maps
 * the printed columns explicitly — never spread a DB row into PDF data (audit/08 §6.7a: no cost or supplier data
 * on any PDF). `null` = not found in this company.
 */
export interface PdfDocument {
  element: ReactElement;
  options: PdfOptions & { filename: string };
}

/** A stored e-signature as printed: label + image data URI (null image if it can't be loaded). */
async function loadPdfSignature(signatureId: string | null): Promise<PdfSignature | null> {
  if (!signatureId) return null;
  const [s] = await db
    .select({ label: signatures.label, imageUrl: signatures.imageUrl })
    .from(signatures)
    .where(eq(signatures.id, signatureId))
    .limit(1);
  return s ? { label: s.label, dataUri: await imageDataUri(s.imageUrl) } : null;
}

/**
 * A company stamp as printed (Phase 9a). Like signatures, a soft-deleted stamp still prints on documents that
 * already reference it — only the picker hides it — so `is_deleted` is not filtered here.
 */
async function loadPdfStamp(stampId: string | null): Promise<PdfStamp | null> {
  if (!stampId) return null;
  const [s] = await db
    .select({ label: companyStamps.label, imageUrl: companyStamps.imageUrl })
    .from(companyStamps)
    .where(eq(companyStamps.id, stampId))
    .limit(1);
  return s ? { label: s.label, dataUri: await imageDataUri(s.imageUrl) } : null;
}

export async function quotationPdf(id: string, companyId: string | null): Promise<PdfDocument | null> {
  const q = await getQuotationDetail(id, companyId);
  if (!q) return null;

  const company = await getCompanyProfile(q.companyId);
  return {
    element: createElement(QuotationPdf, {
      company,
      data: {
        orderNumber: q.quotationNumber,
        status: q.status,
        createdAt: q.createdAt,
        customer: q.customer,
        items: q.items.map((i) => ({
          brandName: i.brandName,
          genericName: i.genericName,
          manufacturerName: i.manufacturerName,
          country: i.country,
          unit: i.unit,
          mfd: i.mfd,
          exp: i.exp,
          quantity: i.quantity,
          sellingPriceUsd: i.sellingPriceUsd,
          totalUsd: i.totalUsd,
        })),
        showMfd: q.showMfd,
        showExp: q.showExp,
        showGenericName: q.showGenericName,
        showFreight: q.showFreight,
        showBankDetails: q.showBankDetails,
        showOtherDetails: q.showOtherDetails,
        airFreight: q.airFreight,
        totalCnf: q.totalCnf, // already excludes freight when the section is off
        amountInWords: usdAmountInWords(toCents(q.totalCnf)),
        cnfDestination: q.cnfDestination,
        paymentTerms: q.paymentTerms,
        marks: q.marks,
        notes: q.notes,
        bank: q.bank,
      },
    }),
    options: {
      landscape: true,
      footerLabel: `Quotation ${q.quotationNumber} · ${company.name}`,
      filename: `Quotation-${q.quotationNumber}.pdf`,
    },
  };
}

export async function proformaPdf(id: string, companyId: string | null): Promise<PdfDocument | null> {
  const order = await getOrderDetail(id, companyId);
  if (!order) return null;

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

  const [company, signature, stamp] = await Promise.all([
    getCompanyProfile(order.companyId),
    loadPdfSignature(order.signatureId),
    loadPdfStamp(order.stampId),
  ]);
  return {
    element: createElement(ProformaInvoice, {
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
        totalCnf: order.piTotalUsd, // piTotalCents: = total_cnf (C&F with freight on, goods with it off)
        amountInWords: usdAmountInWords(toCents(order.piTotalUsd)),
        cnfDestination: order.cnfDestination,
        paymentTerms: order.paymentTerms,
        marks: order.marks,
        notes: order.notes,
        bank: order.bank,
        signature, // Phase 7d: printed above the line, as on the CI
        stamp, // Phase 9a: centre of the footer row
        // Phase 9a: advances print on the PI only (never the CI, QT or packing list). Amount in words stays on the total.
        advances: order.advancePayments.map((a) => ({ receivedOn: a.receivedOn, reference: a.reference, amountUsd: a.amountUsd })),
        balancePayableUsd: order.balancePayableUsd,
      },
    }),
    options: {
      landscape: true,
      footerLabel: `Proforma ${order.orderNumber} · ${company.name}`,
      filename: `Proforma-${order.orderNumber}.pdf`,
    },
  };
}

/**
 * Pre-invoice preview: what the Commercial Invoice will look like for a batch-assigned PI — assigned batches with
 * their MFD/EXP, parties resolved exactly as finalize will, bank and e-signature from the PI — watermarked PREVIEW.
 * Nothing is created. Throws a conflict unless the PI is `batch_assigned`.
 */
export async function invoicePreviewPdf(id: string, companyId: string | null): Promise<PdfDocument | null> {
  const [detail, [row]] = await Promise.all([
    getOrderDetail(id, companyId),
    db
      .select({ order: orders, customer: customers })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(eq(orders.id, id), eq(orders.isDeleted, false), companyId ? eq(orders.companyId, companyId) : undefined))
      .limit(1),
  ]);
  if (!detail || !row) return null;
  if (detail.status !== "batch_assigned") {
    throw errors.conflict("The invoice preview is available once batches are assigned and before the invoice is created.");
  }

  const [company, parties, signature, stamp] = await Promise.all([
    getCompanyProfile(detail.companyId),
    invoicePartiesForOrder(db, row.order, row.customer),
    loadPdfSignature(row.order.signatureId),
    loadPdfStamp(row.order.stampId),
  ]);

  // Same totals as finalize: freight always counts on the CI, whatever the PI showed.
  const goodsCents = detail.items.reduce((sum, i) => sum + lineTotalCents(i.quantity, i.sellingPriceUsd), 0);
  const totalCents = goodsCents + toCents(detail.airFreight);

  return {
    element: createElement(CommercialInvoice, {
      company,
      data: {
        invoiceNumber: "Assigned on creation",
        proformaNumber: detail.orderNumber,
        status: "draft",
        watermark: "PREVIEW",
        createdAt: new Date(),
        cnfDestination: detail.cnfDestination,
        paymentTerms: detail.paymentTerms,
        marks: detail.marks,
        notes: detail.notes,
        consignee: [parties.consigneeName, parties.consigneeAddress, parties.consigneeCountry, parties.consigneePhone, parties.consigneeEmail],
        notify: [
          parties.notifyName,
          parties.notifyContactPerson ? `Attn: ${parties.notifyContactPerson}` : null,
          parties.notifyAddress,
          parties.notifyCountry,
          parties.notifyPhone,
        ],
        ordering: [parties.orderingName, parties.orderingAddress, parties.orderingCountry, parties.orderingPhone],
        // MFD/EXP from the assigned batch (§7.8), as on the real invoice.
        items: detail.items.map((i) => ({
          productId: i.productId,
          brandName: i.brandName,
          genericName: i.genericName,
          unit: i.unit,
          country: i.country,
          manufacturerName: i.manufacturerName,
          batchNumber: i.batchNumber,
          mfd: i.batchMfd ?? i.mfd,
          exp: i.batchExp ?? i.exp,
          quantity: i.quantity,
          sellingPriceUsd: i.sellingPriceUsd,
          lineTotal: lineTotalCents(i.quantity, i.sellingPriceUsd) / 100,
        })),
        showGenericName: detail.showGenericName,
        airFreight: detail.airFreight,
        totalAmountUsd: totalCents / 100,
        amountInWords: usdAmountInWords(totalCents),
        bank: detail.bank,
        signature,
        stamp,
      },
    }),
    options: {
      landscape: true,
      footerLabel: `Invoice preview · ${detail.orderNumber} · ${company.name}`,
      filename: `Invoice-preview-${detail.orderNumber}.pdf`,
    },
  };
}

export async function invoicePdf(id: string, companyId: string | null): Promise<PdfDocument | null> {
  const inv = await getInvoiceDetail(id, companyId, { costs: false });
  if (!inv) return null;

  const [company, signatureUri, stamp] = await Promise.all([
    getCompanyProfile(inv.companyId),
    inv.signature ? imageDataUri(inv.signature.imageUrl) : Promise.resolve(null),
    loadPdfStamp(inv.stampId),
  ]);

  return {
    element: createElement(CommercialInvoice, {
      company,
      data: {
        invoiceNumber: inv.invoiceNumber,
        proformaNumber: inv.orderNumber,
        status: inv.status,
        createdAt: inv.createdAt,
        cnfDestination: inv.cnfDestination,
        paymentTerms: inv.paymentTerms,
        marks: inv.marks,
        notes: inv.notes,
        consignee: [inv.consigneeName, inv.consigneeAddress, inv.consigneeCountry, inv.consigneePhone, inv.consigneeEmail],
        notify: [
          inv.notifyName,
          inv.notifyContactPerson ? `Attn: ${inv.notifyContactPerson}` : null,
          inv.notifyAddress,
          inv.notifyCountry,
          inv.notifyPhone,
        ],
        ordering: [inv.orderingName, inv.orderingAddress, inv.orderingCountry, inv.orderingPhone],
        items: inv.items.map((i) => ({
          productId: i.productId,
          brandName: i.brandName,
          genericName: i.genericName,
          unit: i.unit,
          country: i.country,
          manufacturerName: i.manufacturerName,
          batchNumber: i.batchNumber,
          mfd: i.mfd,
          exp: i.exp,
          quantity: i.quantity,
          sellingPriceUsd: i.sellingPriceUsd,
          lineTotal: i.lineTotal,
        })),
        showGenericName: inv.showGenericName,
        airFreight: inv.airFreight,
        totalAmountUsd: inv.totalAmountUsd,
        // Imported legacy invoices have no stored wording.
        amountInWords: inv.amountInWords ?? usdAmountInWords(toCents(inv.totalAmountUsd)),
        bank: inv.bank,
        signature: inv.signature ? { label: inv.signature.label, dataUri: signatureUri } : null,
        stamp,
      },
    }),
    options: {
      landscape: true,
      footerLabel: `Invoice ${inv.invoiceNumber} · ${company.name}`,
      filename: `Invoice-${inv.invoiceNumber}.pdf`,
    },
  };
}

/** Packing list PDF (Phase 7): previewable before the invoice exists — it then carries the PI number. */
export async function packingListPdf(id: string, companyId: string | null): Promise<PdfDocument | null> {
  const pl = await getPackingList(id, companyId);
  if (!pl) return null;
  // Phase 9a: only what is set on the packing list itself (the 7d invoice/PI fallback is gone).
  const [company, signature, stamp] = await Promise.all([
    getCompanyProfile(pl.companyId),
    loadPdfSignature(pl.signatureId),
    loadPdfStamp(pl.stampId),
  ]);

  return {
    element: createElement(PackingList, {
      company,
      data: {
        documentNumber: pl.printedNumber,
        shipmentReference: pl.printedReference,
        date: pl.date,
        totalCartons: pl.totalCartons,
        containerInfo: pl.containerInfo,
        grossWeightKg: pl.grossWeightKg,
        netWeightKg: pl.netWeightKg,
        cbm: pl.cbm,
        marks: pl.marks,
        items: pl.items.map((i) => ({
          cartonNo: i.cartonNo,
          sharesCarton: i.sharesCarton,
          description: i.description,
          packingDetails: i.packingDetails,
        })),
        signature,
        stamp,
      },
    }),
    options: {
      footerLabel: `Packing list · ${pl.printedNumber} · ${company.name}`,
      filename: `PackingList-${pl.printedNumber}.pdf`,
    },
  };
}
