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
// time-series bucketing. Inventory/expiry/receiving are warehouse-wide (shared); sales are per company.
// Phase 8: cost & profit (orders, invoice value) from invoice_items.supplier_price_lkr — the batch cost snapshot at
// invoice creation — converted at a USD → LKR rate typed in the toolbar (never stored). The Reports page is the only
// place that shows invoice cost and profit.

export const REPORT_TYPES = ["inventory", "expiry", "receiving", "orders", "customers", "manufacturers", "invoice-value"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Reports with cost / revenue (LKR) / profit / margin columns: they need `usdLkrRate`. */
export const PROFIT_REPORTS: readonly ReportType[] = ["orders", "invoice-value"];

export type ValueKind = "text" | "number" | "usd" | "lkr" | "date" | "percent";

export interface ReportResult {
  type: ReportType;
  title: string;
  subtitle: string;
  generatedAt: string;
  summary: { label: string; value: number | string; kind: ValueKind }[];
  chart: { kind: "bar" | "line"; title: string; categories: string[]; series: { name: string; kind: ValueKind; data: number[]; /** Drawn as a dashed neutral reference, not a colored series. */ reference?: boolean }[] } | null;
  columns: { key: string; header: string; kind: ValueKind }[];
  /** Rows may carry extra keys not in `columns` (e.g. `invoiceId` for the cost/profit drill-down); exports skip them. */
  rows: Record<string, string | number | null>[];
}

export interface ReportParams {
  dateFrom: string;
  dateTo: string;
  months: number;
  /** USD → LKR rate for the profit columns (Phase 8). Not stored; null = not given. */
  usdLkrRate: number | null;
  /** Receiving report filters. */
  supplierId: string | null;
  productId: string | null;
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
  const rateText = searchParams.get("usdLkrRate")?.trim();
  let usdLkrRate: number | null = null;
  if (rateText) {
    usdLkrRate = Number(rateText);
    if (!Number.isFinite(usdLkrRate) || usdLkrRate <= 0 || usdLkrRate > 100_000) {
      throw errors.badRequest("The USD → LKR rate must be a positive number");
    }
  }
  const uuid = (key: string) => {
    const v = searchParams.get(key);
    if (v && !isUuid(v)) throw errors.badRequest(`Invalid ${key}`);
    return v || null;
  };
  return { dateFrom: from, dateTo: to, months, usdLkrRate, supplierId: uuid("supplierId"), productId: uuid("productId") };
}

/** "1 USD = 299.50 LKR" — printed in the subtitle, so in the Excel/PDF export header too. */
export const rateLabel = (rate: number) =>
  `Rate used: 1 USD = ${rate.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} LKR`;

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

// ---------------------------------------------------------------- cost & profit (Phase 8)

/**
 * One invoice's goods value (Σ line_total, USD), cost (Σ supplier_price_lkr × qty, LKR — the batch cost snapshot at
 * invoice creation) and lines without a cost. Use as `left join lateral ${invoiceCostSql(sql`v.id`)} ic on true`.
 */
const invoiceCostSql = (invoiceId: SQL) => sql`(
  select coalesce(sum(ii.line_total), 0)::float8 as goods,
         coalesce(sum(ii.supplier_price_lkr * ii.quantity), 0)::float8 as cost,
         (count(*) filter (where ii.supplier_price_lkr is null))::int as uncosted
  from app.invoice_items ii where ii.invoice_id = ${invoiceId})`;

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Revenue (LKR) = goods (USD) × rate; profit = revenue − cost; margin = profit / revenue. Freight is left out: it is
 * passed on to the customer and has no recorded cost.
 */
export function profitOf(goodsUsd: number, costLkr: number, rate: number) {
  const revenueLkr = round2(goodsUsd * rate);
  const profitLkr = round2(revenueLkr - costLkr);
  return { revenueLkr, profitLkr, margin: revenueLkr > 0 ? round2((profitLkr / revenueLkr) * 100) : null };
}

const PROFIT_COLUMNS: ReportResult["columns"] = [
  { key: "goodsUsd", header: "Goods (USD)", kind: "usd" },
  { key: "costLkr", header: "Cost (LKR)", kind: "lkr" },
  { key: "revenueLkr", header: "Revenue (LKR)", kind: "lkr" },
  { key: "profitLkr", header: "Profit (LKR)", kind: "lkr" },
  { key: "margin", header: "Margin %", kind: "percent" },
  { key: "uncostedLines", header: "Lines without cost", kind: "number" },
];

interface ProfitRow {
  goodsUsd: number | null;
  costLkr: number | null;
  revenueLkr: number | null;
  profitLkr: number | null;
  margin: number | null;
  uncostedLines: number | null;
}

const NO_PROFIT: ProfitRow = { goodsUsd: null, costLkr: null, revenueLkr: null, profitLkr: null, margin: null, uncostedLines: null };

function profitRow(r: Row, rate: number): ProfitRow {
  const goodsUsd = n(r.goods);
  const costLkr = n(r.cost);
  return { goodsUsd, costLkr, ...profitOf(goodsUsd, costLkr, rate), uncostedLines: n(r.uncosted) };
}

/** Summary cards over the rows that have an invoice. */
function profitSummary(rows: ProfitRow[], rate: number): ReportResult["summary"] {
  const costed = rows.filter((r) => r.goodsUsd !== null);
  const goods = costed.reduce((t, r) => t + (r.goodsUsd ?? 0), 0);
  const cost = costed.reduce((t, r) => t + (r.costLkr ?? 0), 0);
  const total = profitOf(goods, cost, rate);
  const uncosted = costed.reduce((t, r) => t + (r.uncostedLines ?? 0), 0);
  return [
    { label: "Revenue (LKR, goods)", value: total.revenueLkr, kind: "lkr" },
    { label: "Cost (LKR)", value: round2(cost), kind: "lkr" },
    { label: "Profit (LKR)", value: total.profitLkr, kind: "lkr" },
    { label: "Margin", value: total.margin ?? "—", kind: total.margin === null ? "text" : "percent" },
    {
      label: "Lines without cost",
      value: uncosted === 0 ? "None" : `${uncosted} line${uncosted === 1 ? "" : "s"} without cost — profit overstated`,
      kind: "text",
    },
  ];
}

// ---------------------------------------------------------------- orders

async function ordersReport(
  p: ReportParams,
  scope: ReportScope,
  rate: number,
): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const where = sql`o.is_deleted = false and ${inScope(sql`o.company_id`, scope)} and ${inRange(sql`o.created_at`, p)}`;
  // Cost/profit come from the order's live commercial invoice; orders without one show "—".
  const rows = await rowsOf(sql`
    select o.order_number, o.created_at, c.name as company, coalesce(nullif(cu.business_name, ''), cu.name) as customer,
           o.document_type, o.status, o.total_cnf::float8 as total_cnf,
           (select count(*)::int from app.order_items i where i.order_id = o.id) as lines,
           ci.id as invoice_id, ci.invoice_number, ic.goods, ic.cost, ic.uncosted
    from app.orders o
    join app.customers cu on cu.id = o.customer_id
    join app.companies c on c.id = o.company_id
    left join lateral (
      select v.id, v.invoice_number from app.invoices v
      where v.order_id = o.id and v.status <> 'cancelled' and v.is_deleted = false
      order by v.created_at desc limit 1
    ) ci on true
    left join lateral ${invoiceCostSql(sql`ci.id`)} ic on true
    where ${where}
    order by o.created_at desc`);
  const profits = rows.map((r) => (r.invoice_id ? profitRow(r, rate) : NO_PROFIT));
  const bucket = bucketFor(p);
  const series = await rowsOf(sql`
    with buckets as (${bucketSeries(p, bucket)})
    select to_char(bk.bucket, 'YYYY-MM-DD') as bucket,
           count(o.id)::int as orders,
           coalesce(sum(o.total_cnf) filter (where o.status <> 'cancelled'), 0)::float8 as value
    from buckets bk
    left join app.orders o on date_trunc(${bucket}, ${localDate(sql`o.created_at`)})::date = bk.bucket and ${where}
    group by bk.bucket order by bk.bucket`);
  const live = rows.filter((r) => r.status !== "cancelled");
  const count = (st: string) => rows.filter((r) => r.status === st).length;
  return {
    title: "Orders & sales report",
    summary: [
      { label: "Orders", value: rows.length, kind: "number" },
      { label: "Value (excl. cancelled)", value: live.reduce((t, r) => t + n(r.total_cnf), 0), kind: "usd" },
      {
        label: "Open (draft → confirmed)",
        value: ["draft", "sent", "negotiating", "confirmed"].reduce((t, st) => t + count(st), 0),
        kind: "number",
      },
      { label: "Invoiced / completed", value: count("invoiced") + count("completed"), kind: "number" },
      ...profitSummary(profits, rate),
    ],
    chart: {
      kind: "line",
      title: `C&F value per ${bucket} (excl. cancelled)`,
      categories: series.map((r) => bucketLabel(String(r.bucket), bucket)),
      series: [{ name: "C&F value (USD)", kind: "usd", data: series.map((r) => n(r.value)) }],
    },
    columns: [
      { key: "orderNumber", header: "Number", kind: "text" },
      { key: "date", header: "Date", kind: "date" },
      ...(scope.companyIds?.length === 1 ? [] : [{ key: "company", header: "Company", kind: "text" as const }]),
      { key: "customer", header: "Customer", kind: "text" },
      { key: "documentType", header: "Type", kind: "text" },
      { key: "status", header: "Status", kind: "text" },
      { key: "lines", header: "Lines", kind: "number" },
      { key: "totalCnf", header: "C&F total (USD)", kind: "usd" },
      { key: "invoiceNumber", header: "Invoice", kind: "text" },
      ...PROFIT_COLUMNS,
    ],
    rows: rows.map((r, i) => ({
      invoiceId: s(r.invoice_id),
      invoiceNumber: s(r.invoice_number),
      ...profits[i],
      orderNumber: s(r.order_number),
      date: new Date(String(r.created_at)).toISOString(),
      company: s(r.company),
      customer: s(r.customer),
      documentType: r.document_type === "commercial_invoice" ? "INV" : "PI",
      status: String(r.status).replace("_", " "),
      lines: n(r.lines),
      totalCnf: n(r.total_cnf),
    })),
  };
}

// ---------------------------------------------------------------- customers

async function customersReport(p: ReportParams, scope: ReportScope): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const rows = await rowsOf(sql`
    select cu.customer_number, cu.code, coalesce(nullif(cu.business_name, ''), cu.name) as customer, cu.country,
           co.name as company,
           (select count(*)::int from app.orders o where o.customer_id = cu.id and o.is_deleted = false
              and ${inRange(sql`o.created_at`, p)}) as quotations,
           (select count(*)::int from app.invoices v join app.orders o on o.id = v.order_id
              where o.customer_id = cu.id and v.status <> 'cancelled' and v.is_deleted = false
              and ${inRange(sql`v.created_at`, p)}) as invoices,
           (select coalesce(sum(v.total_amount_usd), 0)::float8 from app.invoices v join app.orders o on o.id = v.order_id
              where o.customer_id = cu.id and v.status <> 'cancelled' and v.is_deleted = false
              and ${inRange(sql`v.created_at`, p)}) as invoiced,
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
    invoices: n(r.invoices),
    invoiced: n(r.invoiced),
    lastOrder: r.last_order ? new Date(String(r.last_order)).toISOString() : null,
  }));
  const top = mapped.filter((r) => r.invoiced > 0).slice(0, 10);
  return {
    title: "Customer report",
    summary: [
      { label: "Customers", value: mapped.length, kind: "number" },
      { label: "Active in period", value: mapped.filter((r) => r.quotations > 0 || r.invoices > 0).length, kind: "number" },
      { label: "Invoiced in period", value: mapped.reduce((t, r) => t + r.invoiced, 0), kind: "usd" },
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
      { key: "invoices", header: "Invoices", kind: "number" },
      { key: "invoiced", header: "Invoiced (USD)", kind: "usd" },
      { key: "lastOrder", header: "Last order", kind: "date" },
    ],
    rows: mapped,
  };
}

// ---------------------------------------------------------------- manufacturers

async function manufacturersReport(p: ReportParams, scope: ReportScope): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const rows = await rowsOf(sql`
    select m.manufacturer_number, m.name, m.country,
           (select count(*)::int from app.products p where p.manufacturer_id = m.id and p.is_deleted = false) as products,
           (select coalesce(sum(${productStockSql(sql`p.id`)}), 0)::int from app.products p
              where p.manufacturer_id = m.id and p.is_deleted = false) as stock,
           coalesce(sales.units, 0)::int as units_sold,
           coalesce(sales.value, 0)::float8 as sales
    from app.manufacturers m
    left join lateral (
      select sum(ii.quantity) as units, sum(ii.line_total) as value
      from app.invoice_items ii
      join app.invoices v on v.id = ii.invoice_id
      join app.products p on p.id = ii.product_id
      where p.manufacturer_id = m.id and v.status <> 'cancelled' and v.is_deleted = false
        and ${inScope(sql`v.company_id`, scope)} and ${inRange(sql`v.created_at`, p)}
    ) sales on true
    where m.is_deleted = false
    order by sales desc, m.name`);
  const mapped = rows.map((r) => ({
    manufacturerNumber: s(r.manufacturer_number),
    name: s(r.name),
    country: s(r.country),
    products: n(r.products),
    stock: n(r.stock),
    unitsSold: n(r.units_sold),
    sales: n(r.sales),
  }));
  const top = mapped.slice(0, 10);
  return {
    title: "Manufacturer report",
    summary: [
      { label: "Manufacturers", value: mapped.length, kind: "number" },
      { label: "Units sold in period", value: mapped.reduce((t, r) => t + r.unitsSold, 0), kind: "number" },
      { label: "Sales in period (goods)", value: mapped.reduce((t, r) => t + r.sales, 0), kind: "usd" },
    ],
    chart: {
      kind: "bar",
      title: "Sales by manufacturer",
      categories: top.map((r) => r.name ?? ""),
      series: [{ name: "Sales (USD)", kind: "usd", data: top.map((r) => r.sales) }],
    },
    columns: [
      { key: "manufacturerNumber", header: "Number", kind: "text" },
      { key: "name", header: "Manufacturer", kind: "text" },
      { key: "country", header: "Country", kind: "text" },
      { key: "products", header: "Products", kind: "number" },
      { key: "stock", header: "Stock (all batches)", kind: "number" },
      { key: "unitsSold", header: "Units sold", kind: "number" },
      { key: "sales", header: "Sales (USD)", kind: "usd" },
    ],
    rows: mapped,
  };
}

// ---------------------------------------------------------------- invoice value

async function invoiceValue(
  p: ReportParams,
  scope: ReportScope,
  rate: number,
): Promise<Omit<ReportResult, "type" | "generatedAt" | "subtitle">> {
  const where = sql`v.is_deleted = false and ${inScope(sql`v.company_id`, scope)} and ${inRange(sql`v.created_at`, p)}`;
  const rows = await rowsOf(sql`
    select v.id, v.invoice_number, v.created_at, v.status, v.total_amount_usd::float8 as amount, c.name as company,
           coalesce(nullif(cu.business_name, ''), cu.name, v.consignee_name) as customer, o.order_number,
           ic.goods, ic.cost, ic.uncosted
    from app.invoices v
    join app.companies c on c.id = v.company_id
    left join app.orders o on o.id = v.order_id
    left join app.customers cu on cu.id = o.customer_id
    left join lateral ${invoiceCostSql(sql`v.id`)} ic on true
    where ${where}
    order by v.created_at desc`);
  // Cancelled invoices are listed but carry no cost/profit and stay out of the totals.
  const profits = rows.map((r) => (r.status === "cancelled" ? NO_PROFIT : profitRow(r, rate)));
  const bucket = bucketFor(p);
  const series = await rowsOf(sql`
    with buckets as (${bucketSeries(p, bucket)})
    select to_char(bk.bucket, 'YYYY-MM-DD') as bucket,
           count(v.id)::int as invoices,
           coalesce(sum(v.total_amount_usd), 0)::float8 as value
    from buckets bk
    left join app.invoices v on date_trunc(${bucket}, ${localDate(sql`v.created_at`)})::date = bk.bucket
      and ${where} and v.status <> 'cancelled'
    group by bk.bucket order by bk.bucket`);
  const live = rows.filter((r) => r.status !== "cancelled");
  const total = live.reduce((t, r) => t + n(r.amount), 0);
  return {
    title: "Invoice value report",
    summary: [
      { label: "Invoices (excl. cancelled)", value: live.length, kind: "number" },
      { label: "Total value (C&F)", value: total, kind: "usd" },
      { label: "Average invoice", value: live.length ? total / live.length : 0, kind: "usd" },
      { label: "Cancelled", value: rows.length - live.length, kind: "number" },
      ...profitSummary(profits, rate),
    ],
    chart: {
      kind: "line",
      title: `Invoice value per ${bucket} (excl. cancelled)`,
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
      { key: "amount", header: "Amount (USD)", kind: "usd" },
      ...PROFIT_COLUMNS,
    ],
    rows: rows.map((r, i) => ({
      invoiceId: s(r.id),
      ...profits[i],
      invoiceNumber: s(r.invoice_number),
      date: new Date(String(r.created_at)).toISOString(),
      company: s(r.company),
      customer: s(r.customer),
      orderNumber: s(r.order_number),
      status: s(r.status),
      amount: n(r.amount),
    })),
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
           case when ${inCompanies(sql`lo.company_id`, scope.visibleCompanyIds)} then lo.order_number end as for_order,
           (r.order_id is not null) as has_order,
           (select string_agg(distinct uo.order_number, ', ') from app.batch_intakes bi
              join app.orders uo on uo.id = bi.order_id
              where bi.receipt_id = r.id and ${inCompanies(sql`uo.company_id`, scope.visibleCompanyIds)}) as used_for
    from app.stock_receipts r
    join app.products pr on pr.id = r.product_id
    join app.suppliers s on s.id = r.supplier_id
    left join app.orders lo on lo.id = r.order_id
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
      // Receipts are not linked to orders (Phase 4 revision): only legacy rows name one.
      receivedFor: r.has_order ? (r.for_order ? `Order ${String(r.for_order)}` : "Order (other company)") : "General",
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
      { label: "Received for an order / general", value: `${mapped.filter((r) => r.receivedFor !== "General").length} / ${mapped.filter((r) => r.receivedFor === "General").length}`, kind: "text" },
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
      { key: "receivedFor", header: "For", kind: "text" },
      { key: "usedFor", header: "Used for", kind: "text" },
      { key: "costPerUnit", header: "Cost / unit (LKR)", kind: "lkr" },
      { key: "costType", header: "Price type", kind: "text" },
      { key: "costTotal", header: "Cost total (LKR)", kind: "lkr" },
    ],
    rows: mapped,
  };
}

// ---------------------------------------------------------------- invoice cost/profit drill-down (Phase 8)

export interface InvoiceProfit {
  invoice: {
    id: string;
    invoiceNumber: string;
    status: string;
    orderNumber: string | null;
    customer: string | null;
    createdAt: string;
    freightUsd: number;
    totalUsd: number;
  };
  rate: number;
  lines: {
    product: string;
    productNumber: string;
    batchNumber: string | null;
    quantity: number;
    unit: string | null;
    priceUsd: number;
    totalUsd: number;
    costPerUnitLkr: number | null;
    costType: string | null;
    costLkr: number | null;
    revenueLkr: number;
    profitLkr: number | null;
    margin: number | null;
  }[];
  totals: { goodsUsd: number; costLkr: number; revenueLkr: number; profitLkr: number; margin: number | null; uncostedLines: number };
}

/** Per-line cost/profit of one invoice in the scope — the report row drill-down. null = not found / out of scope. */
export async function invoiceProfit(invoiceId: string, rate: number, scope: ReportScope): Promise<InvoiceProfit | null> {
  const [head] = await rowsOf(sql`
    select v.id, v.invoice_number, v.status, v.created_at, v.air_freight::float8 as freight,
           v.total_amount_usd::float8 as total, o.order_number,
           coalesce(nullif(cu.business_name, ''), cu.name, v.consignee_name) as customer
    from app.invoices v
    left join app.orders o on o.id = v.order_id
    left join app.customers cu on cu.id = o.customer_id
    where v.id = ${invoiceId}::uuid and v.is_deleted = false and ${inScope(sql`v.company_id`, scope)}`);
  if (!head) return null;
  const items = await rowsOf(sql`
    select p.brand_name, p.product_number, b.batch_number, ii.quantity, ii.unit,
           ii.selling_price_usd::float8 as price, ii.line_total::float8 as total,
           ii.supplier_price_lkr::float8 as cost, ii.cost_price_type
    from app.invoice_items ii
    join app.products p on p.id = ii.product_id
    left join app.product_batches b on b.id = ii.batch_id
    where ii.invoice_id = ${invoiceId}::uuid
    order by ii.sort_order, p.brand_name`);
  const lines = items.map((r) => {
    const quantity = n(r.quantity);
    const totalUsd = n(r.total);
    const costPerUnitLkr = r.cost === null ? null : n(r.cost);
    const costLkr = costPerUnitLkr === null ? null : round2(costPerUnitLkr * quantity);
    const p = profitOf(totalUsd, costLkr ?? 0, rate);
    return {
      product: String(r.brand_name),
      productNumber: String(r.product_number),
      batchNumber: s(r.batch_number),
      quantity,
      unit: s(r.unit),
      priceUsd: n(r.price),
      totalUsd,
      costPerUnitLkr,
      costType: s(r.cost_price_type),
      costLkr,
      revenueLkr: p.revenueLkr,
      profitLkr: costLkr === null ? null : p.profitLkr,
      margin: costLkr === null ? null : p.margin,
    };
  });
  const goodsUsd = round2(lines.reduce((t, l) => t + l.totalUsd, 0));
  const costLkr = round2(lines.reduce((t, l) => t + (l.costLkr ?? 0), 0));
  const total = profitOf(goodsUsd, costLkr, rate);
  return {
    invoice: {
      id: String(head.id),
      invoiceNumber: String(head.invoice_number),
      status: String(head.status),
      orderNumber: s(head.order_number),
      customer: s(head.customer),
      createdAt: new Date(String(head.created_at)).toISOString(),
      freightUsd: n(head.freight),
      totalUsd: n(head.total),
    },
    rate,
    lines,
    totals: { goodsUsd, costLkr, ...total, uncostedLines: lines.filter((l) => l.costLkr === null).length },
  };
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
  const rate = params.usdLkrRate;
  const profit = PROFIT_REPORTS.includes(type);
  if (profit && rate === null) {
    throw errors.badRequest("Enter the USD → LKR rate to run this report (it is needed for the profit columns)");
  }
  // Key only on what each report actually uses, so equivalent requests share a cache entry. The rate is part of the
  // key, so changing it recomputes the profit columns.
  const shared = type === "inventory" || type === "expiry" || type === "receiving";
  const key = JSON.stringify([
    type,
    shared ? null : scope.companyIds,
    type === "expiry" ? params.months : null,
    type === "inventory" || type === "expiry" ? null : [params.dateFrom, params.dateTo],
    profit ? rate : null,
    type === "receiving" ? [params.supplierId, params.productId, scope.visibleCompanyIds] : null,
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
          : type === "orders"
          ? await ordersReport(params, scope, rate!)
          : type === "customers"
            ? await customersReport(params, scope)
            : type === "manufacturers"
              ? await manufacturersReport(params, scope)
              : await invoiceValue(params, scope, rate!);

  const period = `${params.dateFrom} to ${params.dateTo}`;
  const subtitle =
    type === "inventory"
      ? "Shared warehouse — all companies"
      : type === "expiry"
        ? `Shared warehouse — expired or expiring within ${params.months} months`
        : type === "receiving"
          ? `Shared warehouse — deliveries ${period}${params.supplierId || params.productId ? " (filtered)" : ""}`
          : `${scope.label} · ${period}${type === "manufacturers" ? " (stock is warehouse-wide)" : ""}${profit ? ` · ${rateLabel(rate!)}` : ""}`;

  const result: ReportResult = { ...body, type, subtitle, generatedAt: new Date().toISOString() };
  cache.set(key, { at: Date.now(), result });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return { result, cached: false };
}
