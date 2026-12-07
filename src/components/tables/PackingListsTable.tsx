"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { DataTable } from "@/components/shared/DataTable";
import { ErrorState } from "@/components/shared/ErrorState";
import { PageHeader } from "@/components/shared/PageHeader";
import { SearchInput } from "@/components/shared/SearchInput";
import { InvoiceStatusBadge, OrderStatusBadge } from "@/components/shared/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { useCompany } from "@/hooks/use-company";
import { useServerTable } from "@/hooks/use-server-table";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PackingOrderSummary } from "@/types/entities";

/** Packing states (`GET /api/packing-lists?state=`); "Packed" = batch_assigned. */
const TABS = [
  { state: "all", label: "All" },
  { state: "to_pack", label: "To pack" },
  { state: "packed", label: "Packed" },
  { state: "invoiced", label: "Invoiced" },
  { state: "completed", label: "Completed" },
] as const;
export type PackingState = (typeof TABS)[number]["state"];

/** "To pack" split by stock (Phase 8, `?stock=`): same "short" rule as the PI page's stock card. */
const STOCK_FILTERS = [
  { value: "", label: "All" },
  { value: "short", label: "Waiting for stock" },
  { value: "ready", label: "Ready to pack" },
] as const;
export type PackingStockFilter = (typeof STOCK_FILTERS)[number]["value"];

/**
 * Sidebar "Packing" (Phase 7): confirmed orders and later, by packing state, with their packing list. A row opens
 * the order's Packing page. `initialState` / `initialStock` come from the URL (dashboard tiles, Phase 8).
 */
export function PackingListsTable({
  initialState = "all",
  initialStock = "",
}: {
  initialState?: PackingState;
  initialStock?: PackingStockFilter;
}) {
  const router = useRouter();
  const { companyId, isAllCompanies } = useCompany();
  const [tab, setTab] = useState(() => Math.max(0, TABS.findIndex((t) => t.state === initialState)));
  const [stockFilter, setStockFilter] = useState<PackingStockFilter>(initialStock);
  const { params, search, setSearch, resetPage, tableProps } = useServerTable({ id: "updatedAt", desc: true });
  const state = TABS[tab].state;
  const stock = state === "to_pack" ? stockFilter : "";

  const query = useQuery({
    queryKey: ["packing-lists", "orders", companyId, state, stock, params],
    queryFn: () => api.list<PackingOrderSummary>("/api/packing-lists", { ...params, state, stock }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<ColumnDef<PackingOrderSummary, unknown>[]>(() => {
    const cols: ColumnDef<PackingOrderSummary, unknown>[] = [
      {
        id: "order",
        header: "Order",
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-medium">{row.original.orderNumber}</span>
            <OrderStatusBadge status={row.original.orderStatus} />
            {row.original.stockShort && <Badge className="bg-warning/15 text-warning-text">Waiting for stock</Badge>}
          </div>
        ),
      },
      { id: "customer", header: "Customer", enableSorting: false, cell: ({ row }) => row.original.customerName ?? "—" },
      {
        id: "packingList",
        header: "Packing list",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.packingListId ? (
            <span>
              {row.original.lineCount ?? 0} line{row.original.lineCount === 1 ? "" : "s"}
              {row.original.totalCartons && <span className="text-text-secondary"> · {row.original.totalCartons}</span>}
            </span>
          ) : (
            <Badge className="bg-warning/15 text-warning-text">Not made</Badge>
          ),
      },
      { id: "shipment", header: "Shipment", enableSorting: false, cell: ({ row }) => row.original.shipmentReference ?? "—" },
      {
        id: "invoice",
        header: "Invoice",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.invoiceNumber && row.original.invoiceStatus ? (
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs">{row.original.invoiceNumber}</span>
              <InvoiceStatusBadge status={row.original.invoiceStatus} />
            </div>
          ) : (
            "—"
          ),
      },
      { id: "date", header: "Packing date", enableSorting: false, cell: ({ row }) => formatDate(row.original.date) },
    ];
    if (isAllCompanies) {
      cols.splice(1, 0, {
        id: "company",
        header: "Company",
        enableSorting: false,
        cell: ({ row }) => <span className="text-text-secondary">{row.original.companyName}</span>,
      });
    }
    return cols;
  }, [isAllCompanies]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Packing"
        description="Confirmed orders to pack, and their packing lists. Open an order to enter its packing list and batches."
      />

      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map((t, i) => (
          <button
            key={t.state}
            type="button"
            onClick={() => {
              setTab(i);
              resetPage();
            }}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === i ? "border-primary text-primary" : "border-transparent text-text-secondary hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput onSearch={setSearch} placeholder="Search order, invoice, shipment or customer…" />
        {state === "to_pack" && (
          <div className="flex items-center gap-1 rounded-md border p-0.5" role="group" aria-label="Stock">
            {STOCK_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={stockFilter === f.value}
                onClick={() => {
                  setStockFilter(f.value);
                  resetPage();
                }}
                className={cn(
                  "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                  stockFilter === f.value ? "bg-primary text-primary-foreground" : "text-text-secondary hover:text-foreground",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {query.isError ? (
        <ErrorState error={query.error} />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.data ?? []}
          totalCount={query.data?.totalCount ?? 0}
          isLoading={query.isLoading}
          emptyMessage={search ? `No orders match “${search}”.` : "No orders in this state."}
          onRowClick={(p) => router.push(`/orders/${p.orderId}/packing`)}
          getRowId={(p) => p.orderId}
          {...tableProps}
        />
      )}
    </div>
  );
}
