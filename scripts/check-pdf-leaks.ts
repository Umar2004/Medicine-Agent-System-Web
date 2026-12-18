// Checks that no document PDF prints cost or supplier data (audit/08 §6.7a). Read-only: it only runs SELECTs.
//
// For each document it builds the exact HTML Puppeteer would print (src/lib/pdf-documents.ts → pdfHtml, the
// step before Chrome) plus the footer label, and fails if that contains:
//   - "LKR" (any case, as a word) or "GRN-"
//   - any cost value of the document (old QT/PI line costs, CI supplier_price_lkr, batch cost_price of the
//     assigned batches, and — Phase 6 — the delivery cost of every stock receipt of the document's products)
//     written as 1234.50 or 1,234.50 — unless the same amount is one of the document's own printed figures
//     (a USD price/total, freight, weight…), which is a coincidence, not a leak
//   - the name of any supplier (suppliers are shared across companies) — unless that
//     word is also one of the document's own customer / product / manufacturer / party names
//   - Phase 9a: advance payment text — "Advance received", "Less: Advance", "Balance payable" (case-insensitive,
//     exact phrases; the bare word "advance", e.g. payment terms "50% advance", is fine) — on the CI, its preview, the
//     quotation or the packing list. On a PI with advances all three phrases and one row per advance must be there.
//     Before the live documents, a self-test renders synthetic QT / PI / CI / packing list HTML and checks the rule
//     both ways (a PI with advances is caught as "has advances"; a CI whose payment terms say "50% advance" passes),
//     so the check can't pass by never finding anything.
//
// Usage:
//   npm run check:pdf-leaks                         latest QT, PI, invoice preview, CI and packing list
//   npm run check:pdf-leaks -- --limit 20           latest 20 of each
//   npm run check:pdf-leaks -- --quotation <id> --order <id> --preview <id> --invoice <id> --packing <id>
// Exit code 1 when anything leaks.
import { config } from "dotenv";
import { advanceProblems } from "../src/lib/pdf-advance-check";

config({ path: ".env.local" });

type Kind = "quotation" | "order" | "preview" | "invoice" | "packing";
type Row = Record<string, unknown>;

const KINDS: Kind[] = ["quotation", "order", "preview", "invoice", "packing"];

function parseArgs(argv: string[]) {
  const ids: Partial<Record<Kind, string[]>> = {};
  let limit = 1;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i].replace(/^--/, "");
    const value = argv[i + 1];
    if (flag === "limit") {
      limit = Math.max(1, Number(value) || 1);
      i++;
    } else if ((KINDS as string[]).includes(flag) && value) {
      (ids[flag as Kind] ??= []).push(value);
      i++;
    } else {
      throw new Error(`Unknown argument ${argv[i]}`);
    }
  }
  return { ids, limit };
}

/** 1234.5 → ["1234.50", "1,234.50"] */
function moneyForms(n: number): string[] {
  const fixed = n.toFixed(2);
  const grouped = n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [...new Set([fixed, grouped])];
}

/** Every number the template is given (prices, totals, freight, weights…) plus the goods subtotal it derives, in cents. */
function printedCents(data: unknown): Set<number> {
  const out = new Set<number>();
  const walk = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) out.add(Math.round(v * 100));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object" && !(v instanceof Date)) Object.values(v).forEach(walk);
  };
  walk(data);
  const items = (data as { items?: { totalUsd?: number; lineTotal?: number }[] } | null)?.items ?? [];
  out.add(Math.round(items.reduce((sum, i) => sum + (i.totalUsd ?? i.lineTotal ?? 0), 0) * 100));
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Visible text: no tags, no CSS, no embedded images (base64 can contain any letters). */
function visibleText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ");
}

/**
 * Phase 9a self-test of the advance rule on synthetic documents (no DB): proves the check finds advance text where it
 * must be (PI with advances) and accepts the word "advance" in payment terms (CI). Returns the number of failures.
 */
async function advanceSelfTest(pdfHtml: (el: import("react").ReactElement) => Promise<string>): Promise<number> {
  const { createElement } = await import("react");
  const { ProformaInvoice } = await import("../src/components/pdf/ProformaInvoice");
  const { QuotationPdf } = await import("../src/components/pdf/QuotationPdf");
  const { CommercialInvoice } = await import("../src/components/pdf/CommercialInvoice");
  const { PackingList } = await import("../src/components/pdf/PackingList");

  const company = { id: "self-test", name: "Self-test Co", address: null, phone: null, email: null, website: null, taxId: null, currency: "USD", logoDataUri: null };
  const customer = { name: "Customer", businessName: null, contactPerson: null, address: null, city: null, country: null, phone: null, email: null };
  const terms = "50% advance, balance before shipment"; // legitimate — must NOT be flagged
  const price = {
    orderNumber: "PI-TEST-0001", status: "sent", createdAt: "2026-12-11", customer,
    items: [{ brandName: "Product", genericName: null, manufacturerName: null, country: null, unit: null, mfd: null, exp: null, quantity: 1000, sellingPriceUsd: 4, totalUsd: 4000 }],
    showMfd: false, showExp: false, showGenericName: false, showFreight: false, showBankDetails: false, showOtherDetails: true,
    airFreight: 0, totalCnf: 4000, amountInWords: "US DOLLARS FOUR THOUSAND ONLY", cnfDestination: null,
    paymentTerms: terms, marks: null, notes: null, bank: null, signature: null, stamp: null,
    advances: [{ receivedOn: "2026-12-05", reference: "TT 1", amountUsd: 1000 }, { receivedOn: "2026-12-08", reference: null, amountUsd: 500 }],
    balancePayableUsd: 2500,
  };
  const ci = {
    invoiceNumber: "1/TEST/12/2026", proformaNumber: "PI-TEST-0001", status: "issued" as const, createdAt: "2026-12-11",
    cnfDestination: null, paymentTerms: terms, marks: null, notes: null, consignee: ["Customer"], notify: [], ordering: [],
    items: [{ productId: "p", brandName: "Product", genericName: null, unit: null, country: null, manufacturerName: null, batchNumber: "B1", mfd: null, exp: null, quantity: 1000, sellingPriceUsd: 4, lineTotal: 4000 }],
    airFreight: 0, totalAmountUsd: 4000, amountInWords: "US DOLLARS FOUR THOUSAND ONLY", showGenericName: false, bank: null, signature: null, stamp: null,
  };
  const pl = {
    documentNumber: "PI-TEST-0001", shipmentReference: "AIR SHIPMENT PI-TEST-0001", date: "2026-12-11", totalCartons: "1CTN", containerInfo: null,
    grossWeightKg: null, netWeightKg: null, cbm: null, marks: null,
    items: [{ cartonNo: "1", sharesCarton: false, description: "Product", packingDetails: null }], signature: null, stamp: null,
  };
  const text = async (el: import("react").ReactElement) => visibleText(await pdfHtml(el));

  const cases: { name: string; text: string; expected: number | null; mustPass: boolean }[] = [
    // Positive: a PI with 2 advances must print the phrases — and the rule must notice if it doesn't.
    { name: "PI with 2 advances", text: await text(createElement(ProformaInvoice, { company, data: price })), expected: 2, mustPass: true },
    { name: "PI with 2 advances, checked as a non-PI (must be caught)", text: await text(createElement(ProformaInvoice, { company, data: price })), expected: null, mustPass: false },
    { name: "PI without advances, checked as having 2 (must be caught)", text: await text(createElement(ProformaInvoice, { company, data: { ...price, advances: [] } })), expected: 2, mustPass: false },
    // Negative: QT / CI / packing list never print advances, even when advance data is passed in.
    { name: "Quotation (advance data passed in)", text: await text(createElement(QuotationPdf, { company, data: price })), expected: null, mustPass: true },
    { name: 'CI with payment terms "50% advance"', text: await text(createElement(CommercialInvoice, { company, data: ci })), expected: null, mustPass: true },
    { name: "Packing list", text: await text(createElement(PackingList, { company, data: pl })), expected: null, mustPass: true },
  ];
  let failures = 0;
  for (const c of cases) {
    const problems = advanceProblems(c.text, c.expected);
    const ok = (problems.length === 0) === c.mustPass;
    if (!ok) failures++;
    console.log(`${ok ? "✓" : "✗"} self-test  ${c.name}${problems.length ? ` → ${problems.join("; ")}` : " → no advance problems"}`);
  }
  if (!/50% advance/i.test(cases[4].text)) {
    failures++;
    console.log(`✗ self-test  the CI text does not contain the "50% advance" payment terms (test data not printed)`);
  }
  return failures;
}

async function main() {
  const { ids, limit } = parseArgs(process.argv.slice(2));
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../src/db");
  const { pdfHtml } = await import("../src/lib/pdf");
  const docs = await import("../src/lib/pdf-documents");

  const selfTestFailures = await advanceSelfTest(pdfHtml);
  console.log(selfTestFailures ? `Advance self-test FAILED (${selfTestFailures})\n` : "Advance self-test passed\n");

  const rows = async (q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as Row[];

  // ---- which documents
  const latest: Record<Kind, ReturnType<typeof sql>> = {
    quotation: sql`select id from app.quotations where is_deleted = false order by created_at desc limit ${limit}`,
    order: sql`select id from app.orders where is_deleted = false and document_type = 'proforma_invoice'
               order by created_at desc limit ${limit}`,
    preview: sql`select id from app.orders where is_deleted = false and status = 'batch_assigned'
                 order by updated_at desc limit ${limit}`,
    invoice: sql`select id from app.invoices where is_deleted = false order by created_at desc limit ${limit}`,
    packing: sql`select id from app.packing_lists order by created_at desc limit ${limit}`,
  };
  const explicit = Object.keys(ids).length > 0;
  const targets: { kind: Kind; id: string }[] = [];
  for (const kind of KINDS) {
    const list = explicit ? (ids[kind] ?? []) : (await rows(latest[kind])).map((r) => String(r.id));
    for (const id of list) targets.push({ kind, id });
  }

  // ---- what must not appear, per document
  /**
   * Names the document legitimately prints (customer, consignee/notify/ordering, products, manufacturers). A supplier
   * name that is also one of these (test data like a supplier and a product both called "test") is a coincidence.
   */
  /** Product ids on the document. */
  function productsOf(kind: Kind, id: string): ReturnType<typeof sql> {
    return kind === "quotation"
        ? sql`select product_id from app.quotation_items where quotation_id = ${id}::uuid`
        : kind === "order" || kind === "preview"
          ? sql`select product_id from app.order_items where order_id = ${id}::uuid`
          : kind === "invoice"
            ? sql`select product_id from app.invoice_items where invoice_id = ${id}::uuid`
            : sql`select oi.product_id from app.order_items oi join app.packing_lists p on p.order_id = oi.order_id
                  where p.id = ${id}::uuid`;
  }

  async function ownNames(kind: Kind, id: string): Promise<string> {
    const items = productsOf(kind, id);
    const customer =
      kind === "quotation"
        ? sql`select customer_id from app.quotations where id = ${id}::uuid`
        : kind === "order" || kind === "preview"
          ? sql`select customer_id from app.orders where id = ${id}::uuid`
          : kind === "invoice"
            ? sql`select o.customer_id from app.invoices i join app.orders o on o.id = i.order_id where i.id = ${id}::uuid`
            : sql`select o.customer_id from app.packing_lists p join app.orders o on o.id = p.order_id
                  where p.id = ${id}::uuid`;
    const found = await rows(sql`
      select concat_ws(' | ', p.brand_name, p.generic_name, m.name) as t
        from app.products p left join app.manufacturers m on m.id = p.manufacturer_id where p.id in (${items})
      union all
      select concat_ws(' | ', c.name, c.business_name, c.contact_person, c.address, c.city, c.country)
        from app.customers c where c.id in (${customer})
      union all
      select concat_ws(' | ', i.consignee_name, i.consignee_address, i.notify_name, i.notify_address, i.notify_contact_person,
                       i.ordering_name, i.ordering_address)
        from app.invoices i
       where i.id = ${id}::uuid or i.id in (select invoice_id from app.packing_lists where id = ${id}::uuid)`);
    return found.map((r) => String(r.t ?? "")).join(" | ");
  }

  async function forbidden(kind: Kind, id: string): Promise<{ companyId: string; costs: number[]; suppliers: string[] }> {
    let q: ReturnType<typeof sql>;
    switch (kind) {
      case "quotation":
        q = sql`select q.company_id, qi.cost_price_lkr as cost, null::text as batch_supplier
                from app.quotations q left join app.quotation_items qi on qi.quotation_id = q.id where q.id = ${id}::uuid`;
        break;
      case "order":
      case "preview":
        q = sql`select o.company_id, unnest(array[oi.cost_price_lkr, b.cost_price]) as cost, s.name as batch_supplier
                from app.orders o left join app.order_items oi on oi.order_id = o.id
                left join app.product_batches b on b.id = oi.batch_id left join app.suppliers s on s.id = b.supplier_id
                where o.id = ${id}::uuid`;
        break;
      case "invoice":
        q = sql`select i.company_id, unnest(array[ii.supplier_price_lkr, b.cost_price]) as cost, s.name as batch_supplier
                from app.invoices i left join app.invoice_items ii on ii.invoice_id = i.id
                left join app.product_batches b on b.id = ii.batch_id left join app.suppliers s on s.id = b.supplier_id
                where i.id = ${id}::uuid`;
        break;
      case "packing":
        // Phase 7: the list belongs to the order — its batches (and, once invoiced, the CI's line costs).
        q = sql`select p.company_id, unnest(array[ii.supplier_price_lkr, b.cost_price]) as cost, s.name as batch_supplier
                from app.packing_lists p left join app.order_items oi on oi.order_id = p.order_id
                left join app.invoice_items ii on ii.invoice_id = p.invoice_id
                left join app.product_batches b on b.id = coalesce(ii.batch_id, oi.batch_id)
                left join app.suppliers s on s.id = b.supplier_id
                where p.id = ${id}::uuid`;
        break;
    }
    const found = await rows(q);
    if (found.length === 0) throw new Error(`${kind} ${id} not found`);
    const companyId = String(found[0].company_id);
    // Suppliers are shared (Phase 3): every supplier name is forbidden on every document.
    const companySuppliers = await rows(sql`select name from app.suppliers`);
    // Delivery costs (Phase 6) of every receipt of the document's products — the source of batch and invoice costs.
    const receiptCosts = await rows(sql`
      select distinct cost_price_lkr as cost from app.stock_receipts
      where cost_price_lkr is not null and product_id in (${productsOf(kind, id)})`);
    const costs = [
      ...new Set([...found, ...receiptCosts].map((r) => r.cost).filter((c) => c !== null).map(Number)),
    ].filter((c) => c > 0);
    const suppliers = [
      ...new Set(
        [...companySuppliers.map((r) => r.name), ...found.map((r) => r.batch_supplier)]
          .filter((n): n is string => typeof n === "string" && n.trim().length >= 3)
          .map((n) => n.trim()),
      ),
    ];
    return { companyId, costs, suppliers };
  }

  const build: Record<Kind, (id: string) => ReturnType<typeof docs.quotationPdf>> = {
    quotation: (id) => docs.quotationPdf(id, null),
    order: (id) => docs.proformaPdf(id, null),
    preview: (id) => docs.invoicePreviewPdf(id, null),
    invoice: (id) => docs.invoicePdf(id, null),
    packing: (id) => docs.packingListPdf(id, null),
  };

  let failed = 0;
  for (const { kind, id } of targets) {
    const doc = await build[kind](id);
    if (!doc) throw new Error(`${kind} ${id}: PDF builder found nothing`);
    const html = (await pdfHtml(doc.element)).replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, "data:");
    const text = `${visibleText(html)} ${doc.options.footerLabel ?? ""}`;
    const [{ costs, suppliers }, own] = await Promise.all([forbidden(kind, id), ownNames(kind, id)]);

    const printed = printedCents((doc.element.props as { data?: unknown }).data);
    const problems: string[] = [];
    const notes: string[] = [];
    if (/\bLKR\b/i.test(html) || /\bLKR\b/i.test(text)) problems.push(`contains "LKR"`);
    if (/GRN-/i.test(html)) problems.push(`contains "GRN-"`);
    for (const cost of costs) {
      for (const form of moneyForms(cost)) {
        if (!new RegExp(`(^|[^0-9.,])${escapeRe(form)}(?![0-9])`).test(text)) continue;
        if (printed.has(Math.round(cost * 100))) {
          notes.push(`cost ${form} equals one of the document's printed amounts (ignored)`);
        } else {
          problems.push(`contains cost value ${form}`);
        }
      }
    }
    for (const name of suppliers) {
      const word = new RegExp(`(^|\\W)${escapeRe(name)}(?=\\W|$)`, "i");
      if (!word.test(text)) continue;
      if (word.test(own)) notes.push(`supplier name "${name}" is also a customer/product/party name it prints (ignored)`);
      else problems.push(`contains supplier name "${name}"`);
    }

    // Phase 9a: advance payments are printed on the PI only (exact phrases, see advanceProblems).
    let expectedAdvances: number | null = null;
    if (kind === "order") {
      const [{ n }] = await rows(
        sql`select count(*)::int as n from app.order_advance_payments where order_id = ${id}::uuid and is_deleted = false`,
      );
      expectedAdvances = Number(n);
    }
    problems.push(...advanceProblems(text, expectedAdvances));
    if (expectedAdvances) notes.push(`${expectedAdvances} advance row(s) + "Balance payable" printed (PI only)`);

    const label = `${kind.padEnd(9)} ${doc.options.filename}`;
    const checked = `${costs.length} cost value${costs.length === 1 ? "" : "s"}, ${suppliers.length} supplier name${suppliers.length === 1 ? "" : "s"}`;
    if (problems.length > 0) {
      failed++;
      console.log(`✗ ${label} — ${problems.join("; ")}`);
    } else {
      console.log(`✓ ${label} (checked ${checked})`);
    }
    for (const n of notes) console.log(`    note: ${n}`);
  }

  console.log(
    targets.length === 0
      ? "No documents to check."
      : `\n${targets.length - failed}/${targets.length} PDFs clean${failed ? ` — ${failed} LEAK${failed === 1 ? "" : "S"}` : ""}.`,
  );
  process.exit(failed > 0 || selfTestFailures > 0 ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(2);
});
