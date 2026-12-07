"use client";

import { useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { formatValue } from "@/components/charts/EChart";
import { ErrorState } from "@/components/shared/ErrorState";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { formatDate, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

/** `GET /api/reports/invoice-profit/[id]` (mirrors `InvoiceProfit` in src/lib/reports.ts). */
interface InvoiceProfit {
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

const lkr = (v: number | null) => (v === null ? "—" : formatValue(v, "lkr"));
const pct = (v: number | null) => (v === null ? "—" : formatValue(v, "percent"));

/**
 * Per-invoice cost / profit (Phase 8) — opened from a row of the Orders or Invoice value report. Internal: the
 * Reports page is the only place that shows invoice cost and profit.
 */
export function InvoiceProfitSheet({
  invoiceId,
  rate,
  scopeParams,
  onClose,
}: {
  invoiceId: string | null;
  rate: string;
  scopeParams: Record<string, string>;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ["reports", "invoice-profit", invoiceId, rate, scopeParams],
    queryFn: () => api.get<InvoiceProfit>(`/api/reports/invoice-profit/${invoiceId}`, { usdLkrRate: rate, ...scopeParams }),
    enabled: !!invoiceId,
  });
  const d = query.data;

  return (
    <Sheet open={!!invoiceId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-5xl">
        <SheetHeader className="border-b">
          <SheetTitle>{d ? `Cost & profit — ${d.invoice.invoiceNumber}` : "Cost & profit"}</SheetTitle>
          <SheetDescription>
            {d
              ? `${d.invoice.customer ?? "—"} · ${d.invoice.orderNumber ?? "no order"} · ${formatDate(d.invoice.createdAt)} · ${d.invoice.status} · 1 USD = ${d.rate} LKR`
              : "Internal — cost per unit is the batch cost when the invoice was created."}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {query.isError ? (
            <ErrorState error={query.error} />
          ) : !d ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-4">
                <Stat label="Revenue (goods)" value={lkr(d.totals.revenueLkr)} hint={formatUsd(d.totals.goodsUsd)} />
                <Stat label="Cost" value={lkr(d.totals.costLkr)} />
                <Stat label="Profit" value={lkr(d.totals.profitLkr)} tone={d.totals.profitLkr < 0 ? "danger" : "default"} />
                <Stat label="Margin" value={pct(d.totals.margin)} />
              </div>
              {d.totals.uncostedLines > 0 && (
                <p className="flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  {d.totals.uncostedLines} line{d.totals.uncostedLines === 1 ? "" : "s"} without cost — counted at zero cost, so the
                  profit is overstated. Fill in the delivery cost on Stock Receiving; invoices keep the cost they were created with.
                </p>
              )}
              <p className="text-xs text-text-muted">
                Freight ({formatUsd(d.invoice.freightUsd)}) is not in revenue or profit: it has no recorded cost. Invoice
                total {formatUsd(d.invoice.totalUsd)}.
              </p>

              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-[13px]">
                  <thead className="text-xs text-text-secondary">
                    <tr className="border-b bg-muted/40">
                      <th className="px-2 py-2 text-left font-medium">Product</th>
                      <th className="px-2 py-2 text-left font-medium">Batch</th>
                      <th className="px-2 py-2 text-right font-medium">Qty</th>
                      <th className="px-2 py-2 text-right font-medium">Price (USD)</th>
                      <th className="px-2 py-2 text-right font-medium">Revenue (LKR)</th>
                      <th className="px-2 py-2 text-right font-medium">Cost / unit (LKR)</th>
                      <th className="px-2 py-2 text-right font-medium">Cost (LKR)</th>
                      <th className="px-2 py-2 text-right font-medium">Profit (LKR)</th>
                      <th className="px-2 py-2 text-right font-medium">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.lines.map((l, i) => (
                      <tr key={i} className={cn("border-b last:border-0", l.costLkr === null && "bg-warning/5")}>
                        <td className="px-2 py-1.5">
                          <div className="font-medium">{l.product}</div>
                          <div className="font-mono text-xs text-text-muted">{l.productNumber}</div>
                        </td>
                        <td className="px-2 py-1.5 font-mono text-xs">{l.batchNumber ?? "—"}</td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {l.quantity.toLocaleString()} {l.unit ?? ""}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">{formatUsd(l.priceUsd)}</td>
                        <td className="px-2 py-1.5 text-right font-mono">{lkr(l.revenueLkr)}</td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {l.costPerUnitLkr === null ? (
                            <span className="font-sans text-xs font-medium text-warning-text">No cost</span>
                          ) : (
                            <>
                              {lkr(l.costPerUnitLkr)}
                              {l.costType && <div className="font-sans text-xs text-text-muted capitalize">{l.costType}</div>}
                            </>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">{lkr(l.costLkr)}</td>
                        <td className={cn("px-2 py-1.5 text-right font-mono", (l.profitLkr ?? 0) < 0 && "text-destructive")}>
                          {lkr(l.profitLkr)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">{pct(l.margin)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Stat({ label, value, hint, tone = "default" }: { label: string; value: string; hint?: string; tone?: "default" | "danger" }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <div className="text-xs font-medium text-text-secondary">{label}</div>
      <div className={cn("mt-0.5 font-mono text-lg font-semibold", tone === "danger" && "text-destructive")}>{value}</div>
      {hint && <div className="text-xs text-text-muted">{hint}</div>}
    </div>
  );
}
