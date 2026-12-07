"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, Loader2, PackageOpen } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { StockReceiptSheet } from "@/components/forms/StockReceiptSheet";
import { DataTable } from "@/components/shared/DataTable";
import { EntityCombobox } from "@/components/shared/EntityCombobox";
import { ErrorState } from "@/components/shared/ErrorState";
import { PageHeader } from "@/components/shared/PageHeader";
import { SearchInput } from "@/components/shared/SearchInput";
import { UnbatchedBadge } from "@/components/shared/UnbatchedBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { usePermissions } from "@/hooks/use-permissions";
import { useServerTable } from "@/hooks/use-server-table";
import { showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { formatDate, formatLkr } from "@/lib/format";
import type { Product, StockReceipt, SupplierOption } from "@/types/entities";

const muted = <span className="text-text-muted">—</span>;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** The warehouse book: every delivery (GRN), newest first. Shared across companies. */
/** Initial filters from the URL: `?productId=`, and `?unbatched=1` / `?costMissing=1` from the dashboard (Phase 8). */
export function StockReceiptsTable({
  initialProductId = "",
  initialUnbatched = false,
  initialCostMissing = false,
}: {
  initialProductId?: string;
  initialUnbatched?: boolean;
  initialCostMissing?: boolean;
}) {
  const router = useRouter();
  const { can } = usePermissions();
  const canReceive = can("receive_stock");
  // Internal cost column + "Cost missing" filter (Phase 6): manage_cost_prices only — the API omits cost otherwise.
  const canCost = can("manage_cost_prices");
  const { params, search, setSearch, resetPage, tableProps } = useServerTable({ id: "receivedAt", desc: true });
  const [productId, setProductId] = useState(initialProductId);
  const [supplierId, setSupplierId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [unbatched, setUnbatched] = useState(initialUnbatched);
  const [costMissing, setCostMissing] = useState(initialCostMissing);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const filters = {
    productId,
    supplierId,
    dateFrom,
    dateTo,
    unbatched: unbatched ? 1 : "",
    costMissing: canCost && costMissing ? 1 : "",
  };
  const query = useQuery({
    queryKey: ["stock-receipts", "list", params, filters],
    queryFn: () => api.list<StockReceipt>("/api/stock-receipts", { ...params, ...filters }),
    placeholderData: keepPreviousData,
  });

  const products = useQuery({
    queryKey: ["products", "options"],
    queryFn: () => api.list<Product>("/api/products", { pageSize: 200, sortBy: "brandName" }),
    staleTime: 60_000,
  });
  const suppliers = useQuery({
    queryKey: ["suppliers", "options"],
    queryFn: () => api.get<SupplierOption[]>("/api/suppliers/options"),
    staleTime: 60_000,
  });
  const productOptions = useMemo(
    () => (products.data?.data ?? []).map((p) => ({ value: p.id, label: p.brandName, hint: p.productNumber })),
    [products.data],
  );
  const supplierOptions = useMemo(
    () => (suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.supplierNumber })),
    [suppliers.data],
  );

  const columns = useMemo<ColumnDef<StockReceipt, unknown>[]>(
    () => [
      {
        id: "receivedAt",
        header: "Received on",
        cell: ({ row }) => (
          <div className="whitespace-nowrap">
            <div>{formatDate(row.original.receivedAt)}</div>
            <div className="font-mono text-xs text-text-muted">{time(row.original.receivedAt)}</div>
          </div>
        ),
      },
      {
        id: "receiptNumber",
        header: "GRN no.",
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.receiptNumber}</span>,
      },
      {
        id: "productName",
        header: "Product",
        cell: ({ row }) => (
          <div>
            <div className="font-medium">{row.original.productName}</div>
            <div className="font-mono text-xs text-text-muted">{row.original.productNumber}</div>
          </div>
        ),
      },
      { id: "supplierName", header: "Supplier", cell: ({ row }) => row.original.supplierName },
      {
        id: "quantityReceived",
        header: "Received qty",
        cell: ({ row }) => (
          <span className="font-mono whitespace-nowrap">
            {row.original.quantityReceived.toLocaleString()}
            {row.original.productUnit && <span className="ml-1 font-sans text-xs text-text-muted">{row.original.productUnit}</span>}
          </span>
        ),
      },
      {
        id: "quantityRemaining",
        header: "Unbatched left",
        cell: ({ row }) => <UnbatchedBadge received={row.original.quantityReceived} remaining={row.original.quantityRemaining} />,
      },
      ...(canCost
        ? [
            {
              id: "cost",
              header: "Cost / unit",
              enableSorting: false,
              cell: ({ row }) =>
                row.original.costPriceLkr == null ? (
                  <span className="rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-warning-text">
                    Cost missing
                  </span>
                ) : (
                  <div className="whitespace-nowrap">
                    <div className="font-mono">{formatLkr(row.original.costPriceLkr)}</div>
                    {row.original.costPriceType && (
                      <div className="text-xs text-text-muted capitalize">{row.original.costPriceType}</div>
                    )}
                  </div>
                ),
            } satisfies ColumnDef<StockReceipt, unknown>,
          ]
        : []),
      {
        id: "receivedBy",
        header: "Received by",
        enableSorting: false,
        cell: ({ row }) => row.original.createdByName ?? muted,
      },
    ],
    [canCost],
  );

  const filtered = !!(search || productId || supplierId || dateFrom || dateTo || unbatched || (canCost && costMissing));

  async function exportXlsx() {
    setExporting(true);
    try {
      await api.download("/api/stock-receipts", { search, sortBy: params.sortBy, sortDir: params.sortDir, ...filters, format: "xlsx" });
    } catch (err) {
      showError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stock Receiving"
        description="Record incoming deliveries from suppliers. Batch numbers and dates are recorded later, at packing."
        action={
          canReceive && (
            <Button onClick={() => setSheetOpen(true)}>
              <PackageOpen />
              Receive stock
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput onSearch={setSearch} placeholder="Search GRN, product, supplier, note…" />
        <div className="w-56">
          <EntityCombobox
            value={productId}
            onChange={(v) => {
              setProductId(v);
              resetPage();
            }}
            options={productOptions}
            placeholder="All products"
            searchPlaceholder="Search products…"
            noneLabel="All products"
          />
        </div>
        <div className="w-56">
          <EntityCombobox
            value={supplierId}
            onChange={(v) => {
              setSupplierId(v);
              resetPage();
            }}
            options={supplierOptions}
            placeholder="All suppliers"
            searchPlaceholder="Search suppliers…"
            noneLabel="All suppliers"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            type="date"
            aria-label="Received from"
            className="w-40"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(e) => {
              setDateFrom(e.target.value);
              resetPage();
            }}
          />
          <span className="text-xs text-text-muted">to</span>
          <Input
            type="date"
            aria-label="Received to"
            className="w-40"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(e) => {
              setDateTo(e.target.value);
              resetPage();
            }}
          />
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="unbatched-only"
            checked={unbatched}
            onCheckedChange={(v) => {
              setUnbatched(v);
              resetPage();
            }}
          />
          <Label htmlFor="unbatched-only" className="text-sm font-normal">
            Has unbatched stock
          </Label>
        </div>
        {canCost && (
          <div className="flex items-center gap-2">
            <Switch
              id="cost-missing-only"
              checked={costMissing}
              onCheckedChange={(v) => {
                setCostMissing(v);
                resetPage();
              }}
            />
            <Label htmlFor="cost-missing-only" className="text-sm font-normal">
              Cost missing
            </Label>
          </div>
        )}
        <Button variant="outline" className="ml-auto" onClick={exportXlsx} disabled={exporting}>
          {exporting ? <Loader2 className="animate-spin" /> : <Download />}
          Export
        </Button>
      </div>

      {query.isError ? (
        <ErrorState error={query.error} />
      ) : (
        <DataTable
          columns={columns}
          data={query.data?.data ?? []}
          totalCount={query.data?.totalCount ?? 0}
          isLoading={query.isLoading}
          emptyMessage={
            filtered
              ? "No deliveries match these filters."
              : canReceive
                ? "No deliveries recorded yet. Use Receive stock to record an incoming delivery."
                : "No deliveries recorded yet."
          }
          getRowId={(r) => r.id}
          onRowClick={(r) => router.push(`/stock-receipts/${r.id}`)}
          {...tableProps}
        />
      )}

      {canReceive && <StockReceiptSheet open={sheetOpen} onOpenChange={setSheetOpen} />}
    </div>
  );
}
