"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Loader2, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { EChart, formatValue, type ValueKind } from "@/components/charts/EChart";
import { EntityCombobox } from "@/components/shared/EntityCombobox";
import { ErrorState } from "@/components/shared/ErrorState";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useSession } from "@/hooks/use-auth";
import { useCompany } from "@/hooks/use-company";
import { usePermissions } from "@/hooks/use-permissions";
import { showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Customer, Product, SupplierOption } from "@/types/entities";

/**
 * `shared`: warehouse-wide. Phase 9b: no profit / USD → LKR rate; the Manufacturer report was replaced by the
 * Supplier report; the Customer report takes a customer filter.
 */
const TYPES = [
  { id: "inventory", label: "Inventory", dated: false, shared: true },
  { id: "expiry", label: "Expiry", dated: false, shared: true },
  { id: "receiving", label: "Stock receiving", dated: true, shared: true },
  { id: "suppliers", label: "Suppliers", dated: true, shared: true },
  { id: "orders", label: "Orders & sales", dated: true, shared: false },
  { id: "customers", label: "Customers", dated: true, shared: false },
  { id: "invoice-value", label: "Invoice value", dated: true, shared: false },
] as const;
type ReportType = (typeof TYPES)[number]["id"];

interface ReportResult {
  type: ReportType;
  title: string;
  subtitle: string;
  generatedAt: string;
  cached: boolean;
  summary: { label: string; value: number | string; kind: ValueKind }[];
  chart: { kind: "bar" | "line"; title: string; categories: string[]; series: { name: string; kind: ValueKind; data: number[]; reference?: boolean }[] } | null;
  columns: { key: string; header: string; kind: ValueKind }[];
  rows: Record<string, string | number | null>[];
  note?: string;
}

/** On-screen paging (Phase 9b) — exports always hold every row. The choice is remembered per user in localStorage. */
const PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 10;
const pageSizeKey = (userId: string) => `reports.pageSize.${userId}`;
function readPageSize(userId: string | undefined): number | null {
  if (!userId) return null;
  try {
    const v = Number(window.localStorage.getItem(pageSizeKey(userId)));
    return (PAGE_SIZES as readonly number[]).includes(v) ? v : null;
  } catch {
    return null;
  }
}
function writePageSize(userId: string | undefined, size: number) {
  if (!userId) return;
  try {
    window.localStorage.setItem(pageSizeKey(userId), String(size));
  } catch {
    // Private mode / storage full: the choice just isn't remembered.
  }
}

const isoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(d);

function display(value: string | number | null | undefined, kind: ValueKind): string {
  if (value === null || value === undefined || value === "") return "—";
  if (kind === "date") return formatDate(String(value));
  if (kind === "text") return String(value);
  return formatValue(Number(value), kind);
}

export function ReportsView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const { data: session } = useSession();
  const { companyId } = useCompany();
  const isAdmin = session?.user.role === "admin";

  const [type, setType] = useState<ReportType>("orders");
  const [dateTo, setDateTo] = useState(() => isoDay(new Date()));
  const [dateFrom, setDateFrom] = useState(() => isoDay(new Date(Date.now() - 89 * 86_400_000)));
  const [months, setMonths] = useState("6");
  const [allMine, setAllMine] = useState(false);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState("");
  const [customerId, setCustomerId] = useState("");

  const meta = TYPES.find((t) => t.id === type)!;
  const scopeParams: Record<string, string> = isAdmin && allMine && !meta.shared ? { scope: "all" } : {};
  const params = {
    ...(meta.dated ? { dateFrom, dateTo } : {}),
    ...(type === "expiry" ? { months } : {}),
    ...(type === "receiving" ? { supplierId, productId } : {}),
    ...(type === "suppliers" ? { supplierId } : {}),
    ...(type === "customers" ? { customerId } : {}),
    ...scopeParams,
  };

  // Paging: the page resets to 1 whenever the report or a filter changes (the key changes).
  const userId = session?.user.id;
  const storedPageSize = useMemo(() => readPageSize(userId), [userId]);
  const [chosenPageSize, setChosenPageSize] = useState<number | null>(null);
  const pageSize = chosenPageSize ?? storedPageSize ?? DEFAULT_PAGE_SIZE;
  const pageKey = JSON.stringify([type, companyId, params, pageSize]);
  const [paging, setPaging] = useState({ key: pageKey, page: 1 });
  const page = paging.key === pageKey ? paging.page : 1;
  const setPage = (next: number) => setPaging({ key: pageKey, page: next });

  const query = useQuery({
    queryKey: ["reports", type, companyId, params],
    queryFn: () => api.get<ReportResult>(`/api/reports/${type}`, params),
    enabled: can("view_reports"),
    placeholderData: keepPreviousData,
  });

  const receiving = type === "receiving" && can("view_reports");
  const supplierFilter = (type === "receiving" || type === "suppliers") && can("view_reports");
  const products = useQuery({
    queryKey: ["products", "options"],
    queryFn: () => api.list<Product>("/api/products", { pageSize: 200, sortBy: "brandName" }),
    staleTime: 60_000,
    enabled: receiving,
  });
  const suppliers = useQuery({
    queryKey: ["suppliers", "options"],
    queryFn: () => api.get<SupplierOption[]>("/api/suppliers/options"),
    staleTime: 60_000,
    enabled: supplierFilter,
  });
  const customers = useQuery({
    queryKey: ["customers", "options", companyId],
    queryFn: () => api.list<Customer>("/api/customers", { pageSize: 200, sortBy: "name" }),
    staleTime: 60_000,
    enabled: type === "customers" && can("view_reports"),
  });
  const customerOptions = useMemo(
    () =>
      (customers.data?.data ?? []).map((c) => ({
        value: c.id,
        label: c.businessName || c.name,
        hint: companyId ? c.code : `${c.code} · ${c.companyName}`,
      })),
    [customers.data, companyId],
  );
  const productOptions = useMemo(
    () => (products.data?.data ?? []).map((p) => ({ value: p.id, label: p.brandName, hint: p.productNumber })),
    [products.data],
  );
  const supplierOptions = useMemo(
    () => (suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.supplierNumber })),
    [suppliers.data],
  );

  async function exportAs(format: "xlsx" | "pdf") {
    setExporting(format);
    try {
      await api.download(`/api/reports/${type}`, { ...params, format });
    } catch (err) {
      showError(errorMessage(err), "Export failed");
    } finally {
      setExporting(null);
    }
  }

  if (!can("view_reports")) {
    return (
      <div className="space-y-6">
        <PageHeader title="Reports" />
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-text-secondary">
          You need the “View reports” permission to see reports.
        </div>
      </div>
    );
  }

  // Don't keep another report type on screen while this one loads.
  const r = query.data?.type !== type ? undefined : query.data;
  const totalRows = r?.rows.length ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalRows / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = r ? r.rows.slice((currentPage - 1) * pageSize, currentPage * pageSize) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Filter, chart and export. Results are cached for 5 minutes — use refresh for live numbers. Exports always contain every row."
        action={
          <>
            <Button variant="outline" disabled={!r || !!exporting} onClick={() => void exportAs("xlsx")}>
              {exporting === "xlsx" ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />}
              Excel
            </Button>
            <Button variant="outline" disabled={!r || !!exporting} onClick={() => void exportAs("pdf")}>
              {exporting === "pdf" ? <Loader2 className="animate-spin" /> : <FileText />}
              PDF
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap gap-1 border-b">
        {TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setType(t.id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              type === t.id ? "border-primary text-primary" : "border-transparent text-text-secondary hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filters — one row above the content */}
      <div className="flex flex-wrap items-end gap-4">
        {meta.dated && (
          <>
            <div className="space-y-1">
              <Label htmlFor="r-from" className="text-xs text-text-secondary">
                From
              </Label>
              <Input id="r-from" type="date" className="h-9 w-40" value={dateFrom} max={dateTo} onChange={(e) => setDateFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="r-to" className="text-xs text-text-secondary">
                To
              </Label>
              <Input id="r-to" type="date" className="h-9 w-40" value={dateTo} min={dateFrom} onChange={(e) => setDateTo(e.target.value)} />
            </div>
          </>
        )}
        {type === "expiry" && (
          <div className="space-y-1">
            <Label className="text-xs text-text-secondary">Expiring within</Label>
            <Select value={months} onValueChange={setMonths}>
              <SelectTrigger className="h-9 w-36" aria-label="Expiring within">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["1", "3", "6", "9", "12", "18", "24"].map((m) => (
                  <SelectItem key={m} value={m}>
                    {m} month{m === "1" ? "" : "s"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {(type === "receiving" || type === "suppliers") && (
          <>
            <div className="w-56 space-y-1">
              <Label className="text-xs text-text-secondary">Supplier</Label>
              <EntityCombobox
                value={supplierId}
                onChange={setSupplierId}
                options={supplierOptions}
                placeholder="All suppliers"
                searchPlaceholder="Search suppliers…"
                noneLabel="All suppliers"
              />
            </div>
            {type === "receiving" && (
              <div className="w-56 space-y-1">
                <Label className="text-xs text-text-secondary">Product</Label>
                <EntityCombobox
                  value={productId}
                  onChange={setProductId}
                  options={productOptions}
                  placeholder="All products"
                  searchPlaceholder="Search products…"
                  noneLabel="All products"
                />
              </div>
            )}
          </>
        )}
        {type === "customers" && (
          <div className="w-64 space-y-1">
            <Label className="text-xs text-text-secondary">Customer</Label>
            <EntityCombobox
              value={customerId}
              onChange={setCustomerId}
              options={customerOptions}
              placeholder="All customers"
              searchPlaceholder="Search customers…"
              noneLabel="All customers"
            />
          </div>
        )}
        {isAdmin && meta.dated && !meta.shared && (
          <div className="flex h-9 items-center gap-2">
            <Switch id="r-all" checked={allMine} onCheckedChange={setAllMine} />
            <Label htmlFor="r-all" className="text-sm">
              All my companies
            </Label>
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="h-9"
          disabled={query.isFetching}
          onClick={async () => {
            const data = await api.get<ReportResult>(`/api/reports/${type}`, { ...params, refresh: 1 });
            queryClient.setQueryData(["reports", type, companyId, params], data);
          }}
        >
          <RefreshCw className={cn(query.isFetching && "animate-spin")} />
          Refresh
        </Button>
        {r && (
          <span className="ml-auto text-xs text-text-muted">
            {r.subtitle} · {r.cached ? "cached" : "generated"} {new Date(r.generatedAt).toLocaleTimeString()}
          </span>
        )}
      </div>

      {query.isError ? (
        <ErrorState error={query.error} />
      ) : !r ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <div className={cn("space-y-6 transition-opacity", query.isFetching && "opacity-60")}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {r.summary.map((s) => (
              <Card key={s.label} className="gap-1 py-4">
                <CardContent className="px-4">
                  <div className="text-xs font-medium text-text-secondary">{s.label}</div>
                  <div
                    className={cn(
                      "mt-1 font-semibold tracking-tight",
                      s.kind === "text" ? "text-base" : "font-mono text-2xl",
                    )}
                  >
                    {display(s.value, s.kind)}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {r.chart && r.chart.categories.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{r.chart.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <EChart kind={r.chart.kind} categories={r.chart.categories} series={r.chart.series} ariaLabel={r.chart.title} />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">{r.title}</CardTitle>
              <span className="text-xs text-text-muted">
                {r.rows.some((row) => typeof row.href === "string") && "Click a row to open the document · "}
                {totalRows.toLocaleString()} row{totalRows === 1 ? "" : "s"}
              </span>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="text-xs text-text-secondary">
                  <tr className="border-b">
                    {r.columns.map((c) => (
                      <th key={c.key} className={cn("py-2 pr-3 font-medium", c.kind === "text" || c.kind === "date" ? "text-left" : "text-right")}>
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row, i) => {
                    const href = typeof row.href === "string" ? row.href : null;
                    return (
                    <tr
                      key={(currentPage - 1) * pageSize + i}
                      className={cn("border-b last:border-0 hover:bg-muted/50", href && "cursor-pointer")}
                      onClick={href ? () => router.push(href) : undefined}
                      onKeyDown={href ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), router.push(href)) : undefined}
                      tabIndex={href ? 0 : undefined}
                      title={href ? "Open the document" : undefined}
                    >
                      {r.columns.map((c) => (
                        <td
                          key={c.key}
                          className={cn(
                            "py-1.5 pr-3",
                            c.kind === "text" || c.kind === "date" ? "text-left" : "text-right font-mono",
                          )}
                        >
                          {display(row[c.key], c.kind)}
                        </td>
                      ))}
                    </tr>
                    );
                  })}
                  {r.rows.length === 0 && (
                    <tr>
                      <td colSpan={r.columns.length} className="py-10 text-center text-text-secondary">
                        No data for these filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {r.note && <p className="mt-3 text-xs text-text-muted">{r.note}</p>}
              {totalRows > 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="text-text-secondary">Rows per page</span>
                    <Select
                      value={String(pageSize)}
                      onValueChange={(v) => {
                        setChosenPageSize(Number(v));
                        writePageSize(userId, Number(v));
                      }}
                    >
                      <SelectTrigger className="h-8 w-20" aria-label="Rows per page">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PAGE_SIZES.map((size) => (
                          <SelectItem key={size} value={String(size)}>
                            {size}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-text-secondary">
                      Page {currentPage} of {pageCount}
                    </span>
                    <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
                      <ChevronLeft />
                      Prev
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={currentPage >= pageCount}
                      onClick={() => setPage(currentPage + 1)}
                    >
                      Next
                      <ChevronRight />
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
