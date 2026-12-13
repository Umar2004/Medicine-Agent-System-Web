import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { batchCountSql, batchStockSql, productStockSql, unbatchedStockSql } from "@/lib/products";
import { errors, isUuid } from "@/lib/api";
import { getAccessibleCompanies, resolveCompany } from "@/lib/company-context";
import { BUSINESS_TIMEZONE, NEAR_EXPIRY_MONTHS } from "@/lib/constants";
import type { SessionUser } from "@/lib/jwt";

// CLAUDE.md §11: 7 report types, 5-min cache, Excel/PDF export, owner cross-company view,
// time-series bucketing. Inventory/expiry/receiving/suppliers are warehouse-wide (shared); sales are per company.
// Phase 9b (client review 2026-12-11): no profit and no USD → LKR rate any more (LKR cost stays only as stock
// valuation: inventory, expiry, receiving, suppliers); the Manufacturer report is replaced by the Supplier report;
// every invoice / order / quotation value is the GOODS value (Σ line totals — no air freight, handling &
// documentation), like the dashboard's "Sales this month".

export const REPORT_TYPES = ["inventory", "expiry", "receiving", "suppliers", "orders", "customers", "invoice-value"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Footnote of every report that shows an invoice / order value (Phase 9b). */
export const GOODS_NOTE = "Values are goods only — excludes air freight, handling & documentation charges.";

export type ValueKind = "text" | "number" | "usd" | "lkr" | "date" | "percent";

export interface ReportResult {
  type: ReportType;
  title: string;
  subtitle: string;
  generatedAt: string;
  summary: { label: string; value: number | string; kind: ValueKind }[];
  chart: { kind: "bar" | "line"; title: string; categories: string[]; series: { name: string; kind: ValueKind; data: number[]; /** Drawn as a dashed neutral reference, not a colored series. */ reference?: boolean }[] } | null;
  columns: { key: string; header: string; kind: ValueKind }[];
  /** Rows may carry extra keys not in `columns` — `href` = the document page the row opens; exports skip them. */
  rows: Record<string, string | number | null>[];
  /** Footnote under the table and in the exports (e.g. `GOODS_NOTE`). */
  note?: string;
}

export interface ReportParams {
  dateFrom: string;
  dateTo: string;
  months: number;
  /** Receiving / supplier report filter. */
  supplierId: string | null;
  /** Receiving report filter. */
  productId: string | null;
  /** Customer report filter (Phase 9b): one customer's documents instead of the customer list. */
  customerId: string | null;
}

export interface ReportScope {
  /** null = every company (owner "All companies"). */
  companyIds: string[] | null;
  label: string;
  /** Companies whose order numbers the user may see (shared reports); null = all (owner). */
  visibleCompanyIds: string[] | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIMEZONE }).format(new Date());
}

export function parseReportParams(searchParams: URLSearchParams): ReportParams {
  const to = searchParams.get("dateTo") || today();
  const fromDefault = new Date(`${to}T00:00:00Z`);
  fromDefault.setUTCDate(fromDefault.getUTCDate() - 89);
  const from = searchParams.get("dateFrom") || fromDefault.toISOString().slice(0, 10);
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw errors.badRequest("Dates must be YYYY-MM-DD");
  if (from > to) throw errors.badRequest("'From' date must be before 'To' date");
  const months = Math.min(24, Math.max(1, Number(searchParams.get("months")) || NEAR_EXPIRY_MONTHS));
  const uuid = (key: string) => {
    const v = searchParams.get(key);
    if (v && !isUuid(v)) throw errors.badRequest(`Invalid ${key}`);
    return v || null;
  };
  return {
    dateFrom: from,
    dateTo: to,
    months,
    supplierId: uuid("supplierId"),
    productId: uuid("productId"),
    customerId: uuid("customerId"),
  };
}

/**
 * Owner: selected company or all. Admin may ask for `scope=all` = their assigned companies
 * combined (accepted default). Everyone else: the resolved company.
 */
export async function resolveReportScope(req: NextRequest, user: SessionUser): Promise<ReportScope> {
  const wantAll = req.nextUrl.searchParams.get("scope") === "all";
  const companies = await getAccessibleCompanies(user);
  const visibleCompanyIds = user.role === "owner" ? null : companies.map((c) => c.id);
  if (user.role === "admin" && wantAll) {
    return { companyIds: companies.map((c) => c.id), label: `${companies.length} assigned companies`, visibleCompanyIds };
  }
  const companyId = await resolveCompany(req, user);
  if (!companyId) return { companyIds: null, label: "All companies", visibleCompanyIds };
  return {
    companyIds: [companyId],
    label: companies.find((c) => c.id === companyId)?.name ?? "Company",
    visibleCompanyIds,
  };
}

function inCompanies(column: SQL, ids: string[] | null): SQL {
  if (ids === null) return sql`true`;
  if (ids.length === 0) return sql`false`;
  return sql`${column} in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`;
}
const inScope = (column: SQL, scope: ReportScope) => inCompanies(column, scope.companyIds);

const localDate = (column: SQL) => sql`(${column} at time zone ${BUSINESS_TIMEZONE})::date`;
const inRange = (column: SQL, p: ReportParams) =>
  sql`${localDate(column)} between ${p.dateFrom}::date and ${p.dateTo}::date`;

/** Bucket size from the range length: ≤ 31 days → day, ≤ 180 → week, else month. */
function bucketFor(p: ReportParams): "day" | "week" | "month" {
  const days = (Date.parse(p.dateTo) - Date.parse(p.dateFrom)) / 86_400_000 + 1;
  return days <= 31 ? "day" : days <= 180 ? "week" : "month";
}

/** Every bucket in the range, so empty periods still show as 0. */
function bucketSeries(p: ReportParams, bucket: "day" | "week" | "month"): SQL {
  return sql`select generate_series(date_trunc(${bucket}, ${p.dateFrom}::date), date_trunc(${bucket}, ${p.dateTo}::date), ${`1 ${bucket}`}::interval)::date as bucket`;
}

function bucketLabel(d: string, bucket: "day" | "week" | "month"): string {
  const date = new Date(`${d}T00:00:00Z`);
  if (bucket === "month") return date.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

async function rowsOf<T extends Row>(query: SQL): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

const ACTIVE_BATCH = sql`b.is_deleted = false`;
const EXP_DATE = sql`(case when b.exp ~ '^(0[1-9]|1[0-2])/[0-9]{4}$' then to_date(b.exp, 'MM/YYYY') end)`;
const THIS_MONTH = sql`date_trunc('month', now() at time zone ${BUSINESS_TIMEZONE})::date`;

// ---------------------------------------------------------------- inventory

async function inventory(): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  // Phase 8: value at actual cost — batch stock × the batch's cost (weighted average of its deliveries) + unbatched
  // stock × its own delivery's cost. Stock without a cost is left out of the value and counted.
  const rows = await rowsOf(sql`
    select p.product_number, p.brand_name, p.generic_name, m.name as manufacturer, p.unit, p.low_stock_threshold,
           ${batchCountSql(sql`p.id`)} as batches,
           ${batchStockSql(sql`p.id`)} as batch_stock,
           ${unbatchedStockSql(sql`p.id`)} as unbatched,
           ${productStockSql(sql`p.id`)} as total_stock,
           (select coalesce(sum(b.stock_quantity * b.cost_price), 0)::float8 from app.product_batches b
              where b.product_id = p.id and ${ACTIVE_BATCH} and b.cost_price is not null) as batch_value,
           (select coalesce(sum(b.stock_quantity), 0)::int from app.product_batches b
              where b.product_id = p.id and ${ACTIVE_BATCH} and b.cost_price is null) as batch_uncosted,
           (select coalesce(sum(r.quantity_remaining * r.cost_price_lkr), 0)::float8 from app.stock_receipts r
              where r.product_id = p.id and r.is_deleted = false and r.cost_price_lkr is not null) as unbatched_value,
           (select coalesce(sum(r.quantity_remaining), 0)::int from app.stock_receipts r
              where r.product_id = p.id and r.is_deleted = false and r.cost_price_lkr is null) as unbatched_uncosted
    from app.products p
    left join app.manufacturers m on m.id = p.manufacturer_id
    where p.is_deleted = false
    order by p.brand_name`);
  const mapped = rows.map((r) => {
    const stock = n(r.total_stock);
    const threshold = n(r.low_stock_threshold);
    return {
      productNumber: s(r.product_number),
      brandName: s(r.brand_name),
      genericName: s(r.generic_name),
      manufacturer: s(r.manufacturer),
      unit: s(r.unit),
      batches: n(r.batches),
      batchStock: n(r.batch_stock),
      unbatched: n(r.unbatched),
      totalStock: stock,
      threshold,
      status: stock === 0 ? "Out of stock" : stock < threshold ? "Low stock" : "OK",
      stockValue: n(r.batch_value) + n(r.unbatched_value),
      uncostedUnits: n(r.batch_uncosted) + n(r.unbatched_uncosted),
    };
  });
  const top = [...mapped].sort((a, b) => b.totalStock - a.totalStock).slice(0, 15);
  const uncosted = mapped.reduce((t, r) => t + r.uncostedUnits, 0);
  return {
    title: "Inventory report",
    summary: [
      { label: "Products", value: mapped.length, kind: "number" },
      { label: "Units in stock (batches + unbatched)", value: mapped.reduce((t, r) => t + r.totalStock, 0), kind: "number" },
      { label: "Unbatched (received, not yet batched)", value: mapped.reduce((t, r) => t + r.unbatched, 0), kind: "number" },
      { label: "Low / out of stock", value: mapped.filter((r) => r.status !== "OK").length, kind: "number" },
      { label: "Stock value (actual cost)", value: mapped.reduce((t, r) => t + r.stockValue, 0), kind: "lkr" },
      {
        label: "Units without cost (not in the value)",
        value: uncosted,
        kind: "number",
      },
    ],
    chart: {
      kind: "bar",
      title: "Stock by product (top 15)",
      categories: top.map((r) => r.brandName ?? ""),
      series: [
        { name: "Stock", kind: "number", data: top.map((r) => r.totalStock) },
        { name: "Low-stock threshold", kind: "number", data: top.map((r) => r.threshold), reference: true },
      ],
    },
    columns: [
      { key: "productNumber", header: "Number", kind: "text" },
      { key: "brandName", header: "Brand name", kind: "text" },
      { key: "genericName", header: "Generic name", kind: "text" },
      { key: "manufacturer", header: "Manufacturer", kind: "text" },
      { key: "unit", header: "Unit", kind: "text" },
      { key: "batches", header: "Batches", kind: "number" },
      { key: "batchStock", header: "Batch stock", kind: "number" },
      { key: "unbatched", header: "Unbatched", kind: "number" },
      { key: "totalStock", header: "Total stock", kind: "number" },
      { key: "threshold", header: "Threshold", kind: "number" },
      { key: "status", header: "Status", kind: "text" },
      { key: "stockValue", header: "Value at cost (LKR)", kind: "lkr" },
      { key: "uncostedUnits", header: "Units without cost", kind: "number" },
    ],
    rows: mapped,
  };
}

// ---------------------------------------------------------------- expiry

async function expiry(p: ReportParams): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const rows = await rowsOf(sql`
    select b.batch_number, p.brand_name, p.product_number, b.mfd, b.exp, b.stock_quantity,
           b.cost_price::float8 as cost_price, s.name as supplier,
           ${EXP_DATE} < ${THIS_MONTH} as expired,
           to_char(${EXP_DATE}, 'YYYY-MM') as exp_month
    from app.product_batches b
    join app.products p on p.id = b.product_id
    left join app.suppliers s on s.id = b.supplier_id
    where ${ACTIVE_BATCH} and b.stock_quantity > 0
      and ${EXP_DATE} < ${THIS_MONTH} + make_interval(months => ${p.months})
    order by ${EXP_DATE}, p.brand_name`);
  const mapped = rows.map((r) => ({
    batchNumber: s(r.batch_number),
    product: s(r.brand_name),
    productNumber: s(r.product_number),
    mfd: s(r.mfd),
    exp: s(r.exp),
    status: r.expired ? "Expired" : "Near expiry",
    stock: n(r.stock_quantity),
    costPrice: r.cost_price === null ? null : n(r.cost_price),
    value: n(r.stock_quantity) * n(r.cost_price),
    supplier: s(r.supplier),
    expMonth: s(r.exp_month) ?? "",
  }));
  const byMonth = new Map<string, number>();
  for (const r of mapped) byMonth.set(r.expMonth, (byMonth.get(r.expMonth) ?? 0) + r.stock);
  const months = [...byMonth.keys()].sort();
  return {
    title: "Expiry report",
    summary: [
      { label: "Expired batches (with stock)", value: mapped.filter((r) => r.status === "Expired").length, kind: "number" },
      { label: `Expiring within ${p.months} months`, value: mapped.filter((r) => r.status !== "Expired").length, kind: "number" },
      { label: "Units at risk", value: mapped.reduce((t, r) => t + r.stock, 0), kind: "number" },
      { label: "Value at risk (cost)", value: mapped.reduce((t, r) => t + r.value, 0), kind: "lkr" },
    ],
    chart: {
      kind: "bar",
      title: "Units by expiry month",
      categories: months.map((m) => bucketLabel(`${m}-01`, "month")),
      series: [{ name: "Units", kind: "number", data: months.map((m) => byMonth.get(m) ?? 0) }],
    },
    columns: [
      { key: "batchNumber", header: "Batch", kind: "text" },
      { key: "product", header: "Product", kind: "text" },
      { key: "mfd", header: "MFD", kind: "text" },
      { key: "exp", header: "EXP", kind: "text" },
      { key: "status", header: "Status", kind: "text" },
      { key: "stock", header: "Stock", kind: "number" },
      { key: "costPrice", header: "Cost (LKR)", kind: "lkr" },
      { key: "value", header: "Value (LKR)", kind: "lkr" },
      { key: "supplier", header: "Supplier", kind: "text" },
    ],
    rows: mapped.map((r) => ({
      batchNumber: r.batchNumber,
      product: r.product,
      mfd: r.mfd,
      exp: r.exp,
      status: r.status,
      stock: r.stock,
      costPrice: r.costPrice,
      value: r.value,
      supplier: r.supplier,
    })),
  };
}

// ---------------------------------------------------------------- goods value (Phase 9b)

/** Goods value of a document = Σ its line totals (USD) — never freight / handling & documentation. */
const invoiceGoodsSql = (invoiceId: SQL) =>
  sql`(select coalesce(sum(ii.line_total), 0) from app.invoice_items ii where ii.invoice_id = ${invoiceId})`;
const orderGoodsSql = (orderId: SQL) =>
  sql`(select coalesce(sum(oi.total_usd), 0) from app.order_items oi where oi.order_id = ${orderId})`;
const quotationGoodsSql = (quotationId: SQL) =>
  sql`(select coalesce(sum(qi.total_usd), 0) from app.quotation_items qi where qi.quotation_id = ${quotationId})`;

const round2 = (v: number) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- orders

async function ordersReport(p: ReportParams, scope: ReportScope): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const where = sql`o.is_deleted = false and ${inScope(sql`o.company_id`, scope)} and ${inRange(sql`o.created_at`, p)}`;
  const rows = await rowsOf(sql`
    select o.id, o.order_number, o.created_at, c.name as company, coalesce(nullif(cu.business_name, ''), cu.name) as customer,
           o.document_type, o.status, ${orderGoodsSql(sql`o.id`)}::float8 as goods,
           (select count(*)::int from app.order_items i where i.order_id = o.id) as lines,
           ci.invoice_number
    from app.orders o
    join app.customers cu on cu.id = o.customer_id
    join app.companies c on c.id = o.company_id
    left join lateral (
      select v.invoice_number from app.invoices v
      where v.order_id = o.id and v.status <> 'cancelled' and v.is_deleted = false
      order by v.created_at desc limit 1
    ) ci on true
    where ${where}
    order by o.created_at desc`);
  const bucket = bucketFor(p);
  const series = await rowsOf(sql`
    with buckets as (${bucketSeries(p, bucket)})
    select to_char(bk.bucket, 'YYYY-MM-DD') as bucket,
           coalesce(sum(${orderGoodsSql(sql`o.id`)}) filter (where o.status <> 'cancelled'), 0)::float8 as value
    from buckets bk
    left join app.orders o on date_trunc(${bucket}, ${localDate(sql`o.created_at`)})::date = bk.bucket and ${where}
    group by bk.bucket order by bk.bucket`);
  const live = rows.filter((r) => r.status !== "cancelled");
  const count = (st: string) => rows.filter((r) => r.status === st).length;
  return {
    title: "Orders & sales report",
    summary: [
      { label: "Orders", value: rows.length, kind: "number" },
      { label: "Value (goods, excl. cancelled)", value: round2(live.reduce((t, r) => t + n(r.goods), 0)), kind: "usd" },
      {
        label: "Open (draft → confirmed)",
        value: ["draft", "sent", "negotiating", "confirmed"].reduce((t, st) => t + count(st), 0),
        kind: "number",
      },
      { label: "Invoiced / completed", value: count("invoiced") + count("completed"), kind: "number" },
    ],
    chart: {
      kind: "line",
      title: `Goods value per ${bucket} (excl. cancelled)`,
      categories: series.map((r) => bucketLabel(String(r.bucket), bucket)),
      series: [{ name: "Value (USD)", kind: "usd", data: series.map((r) => n(r.value)) }],
    },
    columns: [
      { key: "orderNumber", header: "Number", kind: "text" },
      { key: "date", header: "Date", kind: "date" },
      ...(scope.companyIds?.length === 1 ? [] : [{ key: "company", header: "Company", kind: "text" as const }]),
      { key: "customer", header: "Customer", kind: "text" },
      { key: "documentType", header: "Type", kind: "text" },
      { key: "status", header: "Status", kind: "text" },
      { key: "lines", header: "Lines", kind: "number" },
      { key: "value", header: "Value (USD)", kind: "usd" },
      { key: "invoiceNumber", header: "Invoice", kind: "text" },
    ],
    rows: rows.map((r) => ({
      href: `/orders/${String(r.id)}`,
      orderNumber: s(r.order_number),
      date: new Date(String(r.created_at)).toISOString(),
      company: s(r.company),
      customer: s(r.customer),
      documentType: r.document_type === "commercial_invoice" ? "INV" : "PI",
      status: String(r.status).replace("_", " "),
      lines: n(r.lines),
      value: n(r.goods),
      invoiceNumber: s(r.invoice_number),
    })),
    note: GOODS_NOTE,
  };
}

// ---------------------------------------------------------------- customers

async function customersReport(p: ReportParams, scope: ReportScope): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  if (p.customerId) return customerDocuments(p, scope, p.customerId);
  const liveInvoice = sql`v.status <> 'cancelled' and v.is_deleted = false and ${inRange(sql`v.created_at`, p)}`;
  const rows = await rowsOf(sql`
    select cu.customer_number, cu.code, coalesce(nullif(cu.business_name, ''), cu.name) as customer, cu.country,
           co.name as company,
           (select count(*)::int from app.quotations q where q.customer_id = cu.id and q.is_deleted = false
              and ${inRange(sql`q.created_at`, p)}) as quotations,
           (select count(*)::int from app.orders o where o.customer_id = cu.id and o.is_deleted = false
              and ${inRange(sql`o.created_at`, p)}) as orders,
           (select count(*)::int from app.invoices v join app.orders o on o.id = v.order_id
              where o.customer_id = cu.id and ${liveInvoice}) as invoices,
           (select coalesce(sum(${invoiceGoodsSql(sql`v.id`)}), 0)::float8 from app.invoices v join app.orders o on o.id = v.order_id
              where o.customer_id = cu.id and ${liveInvoice}) as invoiced,
           (select max(o.created_at) from app.orders o where o.customer_id = cu.id and o.is_deleted = false) as last_order
    from app.customers cu
    join app.companies co on co.id = cu.company_id
    where cu.is_deleted = false and ${inScope(sql`cu.company_id`, scope)}
    order by invoiced desc, customer`);
  const mapped = rows.map((r) => ({
    customerNumber: s(r.customer_number),
    code: s(r.code),
    customer: s(r.customer),
    company: s(r.company),
    country: s(r.country),
    quotations: n(r.quotations),
    orders: n(r.orders),
    invoices: n(r.invoices),
    invoiced: n(r.invoiced),
    lastOrder: r.last_order ? new Date(String(r.last_order)).toISOString() : null,
  }));
  const top = mapped.filter((r) => r.invoiced > 0).slice(0, 10);
  return {
    title: "Customer report",
    summary: [
      { label: "Customers", value: mapped.length, kind: "number" },
      {
        label: "Active in period",
        value: mapped.filter((r) => r.quotations > 0 || r.orders > 0 || r.invoices > 0).length,
        kind: "number",
      },
      { label: "Invoiced in period (goods)", value: round2(mapped.reduce((t, r) => t + r.invoiced, 0)), kind: "usd" },
    ],
    chart: {
      kind: "bar",
      title: "Top customers by invoiced value",
      categories: top.map((r) => r.customer ?? ""),
      series: [{ name: "Invoiced (USD)", kind: "usd", data: top.map((r) => r.invoiced) }],
    },
    columns: [
      { key: "customerNumber", header: "Number", kind: "text" },
      { key: "code", header: "Code", kind: "text" },
      { key: "customer", header: "Customer", kind: "text" },
      ...(scope.companyIds?.length === 1 ? [] : [{ key: "company", header: "Company", kind: "text" as const }]),
      { key: "country", header: "Country", kind: "text" },
      { key: "quotations", header: "Quotations", kind: "number" },
      { key: "orders", header: "Orders (PI)", kind: "number" },
      { key: "invoices", header: "Invoices", kind: "number" },
      { key: "invoiced", header: "Invoiced (USD)", kind: "usd" },
      { key: "lastOrder", header: "Last order", kind: "date" },
    ],
    rows: mapped,
    note: GOODS_NOTE,
  };
}

/**
 * One customer (Phase 9b): its quotations, PIs and invoices created in the period, each with its goods value and the
 * linked document. "Advance received" = advances (Phase 9a) received in the period on the customer's orders that are
 * not deleted or cancelled.
 */
async function customerDocuments(
  p: ReportParams,
  scope: ReportScope,
  customerId: string,
): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const [customer] = await rowsOf(sql`
    select coalesce(nullif(cu.business_name, ''), cu.name) as name from app.customers cu
    where cu.id = ${customerId}::uuid and cu.is_deleted = false and ${inScope(sql`cu.company_id`, scope)}`);
  if (!customer) throw errors.notFound("Customer");
  const cid = sql`${customerId}::uuid`;

  const [docs, [advance], series] = await Promise.all([
    rowsOf(sql`
      select * from (
        select 'QT' as type, q.created_at, q.quotation_number as number, q.status,
               ${quotationGoodsSql(sql`q.id`)}::float8 as value,
               (select o.order_number from app.orders o where o.id = q.converted_to_order_id) as linked,
               '/quotations/' || q.id as href
        from app.quotations q
        where q.customer_id = ${cid} and q.is_deleted = false and ${inScope(sql`q.company_id`, scope)}
          and ${inRange(sql`q.created_at`, p)}
        union all
        select 'PI', o.created_at, o.order_number, o.status, ${orderGoodsSql(sql`o.id`)}::float8,
               (select v.invoice_number from app.invoices v where v.order_id = o.id and v.status <> 'cancelled'
                  and v.is_deleted = false order by v.created_at desc limit 1),
               '/orders/' || o.id
        from app.orders o
        where o.customer_id = ${cid} and o.is_deleted = false and ${inScope(sql`o.company_id`, scope)}
          and ${inRange(sql`o.created_at`, p)}
        union all
        select 'Invoice', v.created_at, v.invoice_number, v.status, ${invoiceGoodsSql(sql`v.id`)}::float8,
               o.order_number, '/invoices/' || v.id
        from app.invoices v join app.orders o on o.id = v.order_id
        where o.customer_id = ${cid} and v.is_deleted = false and ${inScope(sql`v.company_id`, scope)}
          and ${inRange(sql`v.created_at`, p)}
      ) d
      order by d.created_at desc`),
    rowsOf(sql`
      select coalesce(sum(a.amount_usd), 0)::float8 as total
      from app.order_advance_payments a join app.orders o on o.id = a.order_id
      where a.is_deleted = false and o.is_deleted = false and o.status <> 'cancelled'
        and o.customer_id = ${cid} and ${inScope(sql`o.company_id`, scope)}
        and a.received_on between ${p.dateFrom}::date and ${p.dateTo}::date`),
    rowsOf(sql`
      with buckets as (${bucketSeries(p, "month")})
      select to_char(bk.bucket, 'YYYY-MM-DD') as bucket, coalesce(sum(${invoiceGoodsSql(sql`v.id`)}), 0)::float8 as value
      from buckets bk
      left join (app.invoices v join app.orders o on o.id = v.order_id and o.customer_id = ${cid})
        on date_trunc('month', ${localDate(sql`v.created_at`)})::date = bk.bucket
        and v.is_deleted = false and v.status <> 'cancelled' and ${inScope(sql`v.company_id`, scope)}
        and ${inRange(sql`v.created_at`, p)}
      group by bk.bucket order by bk.bucket`),
  ]);
  const of = (type: string) => docs.filter((d) => d.type === type);
  const liveInvoices = of("Invoice").filter((d) => d.status !== "cancelled");
  return {
    title: `Customer report — ${String(customer.name)}`,
    summary: [
      { label: "Quotations", value: of("QT").length, kind: "number" },
      { label: "Proforma invoices", value: of("PI").length, kind: "number" },
      { label: "Invoices (excl. cancelled)", value: liveInvoices.length, kind: "number" },
      { label: "Invoiced value (goods)", value: round2(liveInvoices.reduce((t, d) => t + n(d.value), 0)), kind: "usd" },
      { label: "Advance received (PIs, in period)", value: n(advance?.total), kind: "usd" },
    ],
    chart: {
      kind: "bar",
      title: "Invoiced value by month",
      categories: series.map((r) => bucketLabel(String(r.bucket), "month")),
      series: [{ name: "Invoiced (USD)", kind: "usd", data: series.map((r) => n(r.value)) }],
    },
    columns: [
      { key: "date", header: "Date", kind: "date" },
      { key: "type", header: "Type", kind: "text" },
      { key: "number", header: "Number", kind: "text" },
      { key: "status", header: "Status", kind: "text" },
      { key: "value", header: "Value (USD)", kind: "usd" },
      { key: "linked", header: "Linked invoice / PI", kind: "text" },
    ],
    rows: docs.map((d) => ({
      href: s(d.href),
      date: new Date(String(d.created_at)).toISOString(),
      type: s(d.type),
      number: s(d.number),
      status: String(d.status).replace("_", " "),
      value: n(d.value),
      linked: s(d.linked),
    })),
    note: GOODS_NOTE,
  };
}

// ---------------------------------------------------------------- invoice value

async function invoiceValue(p: ReportParams, scope: ReportScope): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const where = sql`v.is_deleted = false and ${inScope(sql`v.company_id`, scope)} and ${inRange(sql`v.created_at`, p)}`;
  const rows = await rowsOf(sql`
    select v.id, v.invoice_number, v.created_at, v.status, ${invoiceGoodsSql(sql`v.id`)}::float8 as amount, c.name as company,
           coalesce(nullif(cu.business_name, ''), cu.name, v.consignee_name) as customer, o.order_number
    from app.invoices v
    join app.companies c on c.id = v.company_id
    left join app.orders o on o.id = v.order_id
    left join app.customers cu on cu.id = o.customer_id
    where ${where}
    order by v.created_at desc`);
  const bucket = bucketFor(p);
  const series = await rowsOf(sql`
    with buckets as (${bucketSeries(p, bucket)})
    select to_char(bk.bucket, 'YYYY-MM-DD') as bucket, coalesce(sum(${invoiceGoodsSql(sql`v.id`)}), 0)::float8 as value
    from buckets bk
    left join app.invoices v on date_trunc(${bucket}, ${localDate(sql`v.created_at`)})::date = bk.bucket
      and ${where} and v.status <> 'cancelled'
    group by bk.bucket order by bk.bucket`);
  const live = rows.filter((r) => r.status !== "cancelled");
  const total = round2(live.reduce((t, r) => t + n(r.amount), 0));
  return {
    title: "Invoice value report",
    summary: [
      { label: "Invoices (excl. cancelled)", value: live.length, kind: "number" },
      { label: "Total value (goods)", value: total, kind: "usd" },
      { label: "Average invoice", value: live.length ? round2(total / live.length) : 0, kind: "usd" },
      { label: "Cancelled", value: rows.length - live.length, kind: "number" },
    ],
    chart: {
      kind: "line",
      title: `Invoice value per ${bucket} (goods, excl. cancelled)`,
      categories: series.map((r) => bucketLabel(String(r.bucket), bucket)),
      series: [{ name: "Value (USD)", kind: "usd", data: series.map((r) => n(r.value)) }],
    },
    columns: [
      { key: "invoiceNumber", header: "Invoice", kind: "text" },
      { key: "date", header: "Date", kind: "date" },
      ...(scope.companyIds?.length === 1 ? [] : [{ key: "company", header: "Company", kind: "text" as const }]),
      { key: "customer", header: "Customer", kind: "text" },
      { key: "orderNumber", header: "Order", kind: "text" },
      { key: "status", header: "Status", kind: "text" },
      { key: "amount", header: "Value (USD)", kind: "usd" },
    ],
    rows: rows.map((r) => ({
      href: `/invoices/${String(r.id)}`,
      invoiceNumber: s(r.invoice_number),
      date: new Date(String(r.created_at)).toISOString(),
      company: s(r.company),
      customer: s(r.customer),
      orderNumber: s(r.order_number),
      status: s(r.status),
      amount: n(r.amount),
    })),
    note: GOODS_NOTE,
  };
}

// ---------------------------------------------------------------- stock receiving (Phase 8)

async function receivingReport(p: ReportParams, scope: ReportScope): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  // Same rows as the Stock Receiving page with the same filters (received_at local date, supplier, product).
  const where = sql`r.is_deleted = false and ${inRange(sql`r.received_at`, p)}
    and ${p.supplierId ? sql`r.supplier_id = ${p.supplierId}::uuid` : sql`true`}
    and ${p.productId ? sql`r.product_id = ${p.productId}::uuid` : sql`true`}`;
  const rows = await rowsOf(sql`
    select r.receipt_number, r.received_at, s.name as supplier, pr.product_number, pr.brand_name, pr.unit,
           r.quantity_received, r.quantity_remaining, r.cost_price_lkr::float8 as cost, r.cost_price_type,
           (select string_agg(distinct uo.order_number, ', ') from app.batch_intakes bi
              join app.orders uo on uo.id = bi.order_id
              where bi.receipt_id = r.id and ${inCompanies(sql`uo.company_id`, scope.visibleCompanyIds)}) as used_for
    from app.stock_receipts r
    join app.products pr on pr.id = r.product_id
    join app.suppliers s on s.id = r.supplier_id
    where ${where}
    order by r.received_at desc, r.receipt_number desc`);
  const bucket = bucketFor(p);
  const series = await rowsOf(sql`
    with buckets as (${bucketSeries(p, bucket)})
    select to_char(bk.bucket, 'YYYY-MM-DD') as bucket, coalesce(sum(r.quantity_received), 0)::int as units
    from buckets bk
    left join app.stock_receipts r on date_trunc(${bucket}, ${localDate(sql`r.received_at`)})::date = bk.bucket and ${where}
    group by bk.bucket order by bk.bucket`);
  const mapped = rows.map((r) => {
    const received = n(r.quantity_received);
    const unbatched = n(r.quantity_remaining);
    const cost = r.cost === null ? null : n(r.cost);
    return {
      receiptNumber: s(r.receipt_number),
      receivedAt: new Date(String(r.received_at)).toISOString(),
      supplier: s(r.supplier),
      productNumber: s(r.product_number),
      product: s(r.brand_name),
      unit: s(r.unit),
      received,
      drawn: received - unbatched,
      unbatched,
      usedFor: s(r.used_for),
      costPerUnit: cost,
      costType: s(r.cost_price_type),
      costTotal: cost === null ? null : round2(cost * received),
    };
  });
  const costMissing = mapped.filter((r) => r.costPerUnit === null).length;
  return {
    title: "Stock receiving report",
    summary: [
      { label: "Deliveries", value: mapped.length, kind: "number" },
      { label: "Units received", value: mapped.reduce((t, r) => t + r.received, 0), kind: "number" },
      { label: "Drawn into batches", value: mapped.reduce((t, r) => t + r.drawn, 0), kind: "number" },
      { label: "Unbatched balance", value: mapped.reduce((t, r) => t + r.unbatched, 0), kind: "number" },
      { label: "Cost of deliveries", value: round2(mapped.reduce((t, r) => t + (r.costTotal ?? 0), 0)), kind: "lkr" },
      { label: "Deliveries without cost", value: costMissing, kind: "number" },
    ],
    chart: {
      kind: "bar",
      title: `Units received per ${bucket}`,
      categories: series.map((r) => bucketLabel(String(r.bucket), bucket)),
      series: [{ name: "Units received", kind: "number", data: series.map((r) => n(r.units)) }],
    },
    columns: [
      { key: "receivedAt", header: "Received on", kind: "date" },
      { key: "receiptNumber", header: "GRN no.", kind: "text" },
      { key: "supplier", header: "Supplier", kind: "text" },
      { key: "product", header: "Product", kind: "text" },
      { key: "unit", header: "Unit", kind: "text" },
      { key: "received", header: "Received", kind: "number" },
      { key: "drawn", header: "Drawn", kind: "number" },
      { key: "unbatched", header: "Unbatched", kind: "number" },
      { key: "usedFor", header: "Used for", kind: "text" },
      { key: "costPerUnit", header: "Cost / unit (LKR)", kind: "lkr" },
      { key: "costType", header: "Price type", kind: "text" },
      { key: "costTotal", header: "Cost total (LKR)", kind: "lkr" },
    ],
    rows: mapped,
  };
}

// ---------------------------------------------------------------- suppliers (Phase 9b)

/**
 * One row per supplier × product over the deliveries (stock_receipts) received in the period — the same delivery
 * costs as Supplier Prices and the receiving report. Last price = the latest costed delivery in the period (by
 * received date, then entry time); lowest / highest over the costed deliveries in the period. Shared (warehouse-wide).
 */
async function suppliersReport(p: ReportParams): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const where = sql`r.is_deleted = false and ${inRange(sql`r.received_at`, p)}
    and ${p.supplierId ? sql`r.supplier_id = ${p.supplierId}::uuid` : sql`true`}`;
  const latest = sql`order by r.received_at desc, r.created_at desc`;
  const rows = await rowsOf(sql`
    select s.name as supplier, pr.brand_name, pr.product_number, pr.unit,
           count(*)::int as deliveries, sum(r.quantity_received)::int as units, max(r.received_at) as last_received,
           min(r.cost_price_lkr)::float8 as lowest, max(r.cost_price_lkr)::float8 as highest,
           ((array_agg(r.cost_price_lkr ${latest}) filter (where r.cost_price_lkr is not null))[1])::float8 as last_price,
           (array_agg(r.cost_price_type ${latest}) filter (where r.cost_price_lkr is not null))[1] as last_type
    from app.stock_receipts r
    join app.suppliers s on s.id = r.supplier_id
    join app.products pr on pr.id = r.product_id
    where ${where}
    group by s.id, s.name, pr.id, pr.brand_name, pr.product_number, pr.unit
    order by s.name, pr.brand_name`);
  const mapped = rows.map((r) => ({
    supplier: s(r.supplier),
    product: s(r.brand_name),
    productNumber: s(r.product_number),
    unit: s(r.unit),
    lastPrice: r.last_price === null ? null : n(r.last_price),
    priceType: s(r.last_type),
    lowest: r.lowest === null ? null : n(r.lowest),
    highest: r.highest === null ? null : n(r.highest),
    deliveries: n(r.deliveries),
    units: n(r.units),
    lastReceived: new Date(String(r.last_received)).toISOString(),
  }));
  const bySupplier = new Map<string, number>();
  for (const r of mapped) bySupplier.set(r.supplier ?? "", (bySupplier.get(r.supplier ?? "") ?? 0) + r.units);
  const top = [...bySupplier.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  return {
    title: "Supplier report",
    summary: [
      { label: "Suppliers", value: bySupplier.size, kind: "number" },
      { label: "Products", value: new Set(mapped.map((r) => r.productNumber)).size, kind: "number" },
      { label: "Deliveries", value: mapped.reduce((t, r) => t + r.deliveries, 0), kind: "number" },
      { label: "Units received", value: mapped.reduce((t, r) => t + r.units, 0), kind: "number" },
    ],
    chart: {
      kind: "bar",
      title: "Units received by supplier (top 10)",
      categories: top.map(([name]) => name),
      series: [{ name: "Units received", kind: "number", data: top.map(([, units]) => units) }],
    },
    columns: [
      ...(p.supplierId ? [] : [{ key: "supplier", header: "Supplier", kind: "text" as const }]),
      { key: "product", header: "Product", kind: "text" },
      { key: "unit", header: "Unit", kind: "text" },
      { key: "lastPrice", header: "Last price / unit (LKR)", kind: "lkr" },
      { key: "priceType", header: "Price type", kind: "text" },
      { key: "lowest", header: "Lowest (LKR)", kind: "lkr" },
      { key: "highest", header: "Highest (LKR)", kind: "lkr" },
      { key: "deliveries", header: "Deliveries", kind: "number" },
      { key: "units", header: "Units received", kind: "number" },
      { key: "lastReceived", header: "Last received on", kind: "date" },
    ],
    rows: mapped,
  };
}

/** Name of the supplier in the subtitle (one supplier selected). */
async function supplierName(id: string): Promise<string> {
  const [row] = await rowsOf(sql`select name from app.suppliers where id = ${id}::uuid`);
  if (!row) throw errors.notFound("Supplier");
  return String(row.name);
}

/** Customer name for the subtitle (one customer selected); scope is checked in `customerDocuments`. */
async function customerName(id: string): Promise<string> {
  const [row] = await rowsOf(sql`select coalesce(nullif(business_name, ''), name) as name from app.customers where id = ${id}::uuid`);
  return row ? String(row.name) : "Customer";
}

// ---------------------------------------------------------------- runner + cache

const CACHE_TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; result: ReportResult }>();

export async function runReport(
  type: ReportType,
  params: ReportParams,
  scope: ReportScope,
  refresh = false,
): Promise<{ result: ReportResult; cached: boolean }> {
  // Key only on what each report actually uses, so equivalent requests share a cache entry.
  const shared = type === "inventory" || type === "expiry" || type === "receiving" || type === "suppliers";
  const key = JSON.stringify([
    type,
    shared ? null : scope.companyIds,
    type === "expiry" ? params.months : null,
    type === "inventory" || type === "expiry" ? null : [params.dateFrom, params.dateTo],
    type === "receiving" ? [params.supplierId, params.productId, scope.visibleCompanyIds] : null,
    type === "suppliers" ? params.supplierId : null,
    type === "customers" ? params.customerId : null,
  ]);
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return { result: hit.result, cached: true };

  const body =
    type === "inventory"
      ? await inventory()
      : type === "expiry"
        ? await expiry(params)
        : type === "receiving"
          ? await receivingReport(params, scope)
          : type === "suppliers"
            ? await suppliersReport(params)
            : type === "orders"
              ? await ordersReport(params, scope)
              : type === "customers"
                ? await customersReport(params, scope)
                : await invoiceValue(params, scope);

  const period = `${params.dateFrom} to ${params.dateTo}`;
  const subtitle =
    type === "inventory"
      ? "Shared warehouse — all companies"
      : type === "expiry"
        ? `Shared warehouse — expired or expiring within ${params.months} months`
        : type === "receiving"
          ? `Shared warehouse — deliveries ${period}${params.supplierId || params.productId ? " (filtered)" : ""}`
          : type === "suppliers"
            ? `Shared warehouse — deliveries ${period}${params.supplierId ? ` · ${await supplierName(params.supplierId)}` : " · all suppliers"}`
            : type === "customers" && params.customerId
              ? `${scope.label} · ${await customerName(params.customerId)} · ${period}`
              : `${scope.label} · ${period}`;

  const result: ReportResult = { ...body, type, subtitle, generatedAt: new Date().toISOString() };
  cache.set(key, { at: Date.now(), result });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return { result, cached: false };
}
