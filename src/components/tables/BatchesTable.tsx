"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BatchFormSheet } from "@/components/forms/BatchFormSheet";
import { BATCH_STATUS_LABELS, BatchStatusBadge } from "@/components/shared/BatchStatusBadge";
import { DataTable } from "@/components/shared/DataTable";
import { EntityCombobox } from "@/components/shared/EntityCombobox";
import { ErrorState } from "@/components/shared/ErrorState";
import { PageHeader } from "@/components/shared/PageHeader";
import { RowActions } from "@/components/shared/RowActions";
import { SearchInput } from "@/components/shared/SearchInput";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { usePermissions } from "@/hooks/use-permissions";
import { useServerTable } from "@/hooks/use-server-table";
import { confirmAction, confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import type { Batch, BatchStatus, Product } from "@/types/entities";

const ALL = "__all__";
const muted = <span className="text-text-muted">—</span>;

export function BatchesTable({
  productId,
  initialStatus = "",
}: {
  /** Embedded on a product page: fixed product, no page header. */
  productId?: string;
  /** From the URL (`/batches?status=near_expiry`, dashboard tile — Phase 8). */
  initialStatus?: BatchStatus | "";
}) {
  const embedded = !!productId;
  const queryClient = useQueryClient();
  const { can, role } = usePermissions();
  const canManage = can("manage_batches");
  // Adding a batch by hand bypasses Stock Receiving: owner/admin only, as a correction tool (Phase 8b).
  const canAddByHand = canManage && (role === "owner" || role === "admin");
  const { params, search, setSearch, resetPage, tableProps } = useServerTable({ id: "exp" });
  const [productFilter, setProductFilter] = useState("");
  const [status, setStatus] = useState<BatchStatus | "">(initialStatus);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Batch | null>(null);
  // "Show deleted" lists only soft-deleted batches, each with a Restore action (manage_batches).
  const [showDeleted, setShowDeleted] = useState(false);

  const filters = { ...params, productId: productId ?? productFilter, status, deleted: showDeleted ? "1" : "" };
  const query = useQuery({
    queryKey: ["batches", filters],
    queryFn: () => api.list<Batch>("/api/batches", filters),
    placeholderData: keepPreviousData,
  });

  const products = useQuery({
    queryKey: ["products", "options"],
    queryFn: () => api.list<Product>("/api/products", { pageSize: 200, sortBy: "brandName" }),
    enabled: !embedded,
    staleTime: 60_000,
  });
  const productOptions = useMemo(
    () => (products.data?.data ?? []).map((p) => ({ value: p.id, label: p.brandName, hint: p.productNumber })),
    [products.data],
  );

  const { mutate: remove, isPending: isDeleting } = useMutation({
    mutationFn: (b: Batch) => api.del<{ id: string }>(`/api/batches/${b.id}`),
    onSuccess: (_d, b) => {
      toast.success(`Batch ${b.batchNumber} deleted`);
      void queryClient.invalidateQueries({ queryKey: ["batches"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (err) => showError(errorMessage(err), "Cannot delete batch"),
  });

  const { mutate: restore, isPending: isRestoring } = useMutation({
    mutationFn: (b: Batch) => api.post<Batch>(`/api/batches/${b.id}/restore`),
    onSuccess: (_d, b) => {
      toast.success(`Batch ${b.batchNumber} restored`);
      void queryClient.invalidateQueries({ queryKey: ["batches"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (err) => showError(errorMessage(err), "Cannot restore batch"),
  });

  const columns = useMemo<ColumnDef<Batch, unknown>[]>(() => {
    const cols: ColumnDef<Batch, unknown>[] = [
      {
        id: "batchNumber",
        header: "Batch",
        cell: ({ row }) => <span className="font-mono text-xs font-medium">{row.original.batchNumber}</span>,
      },
    ];
    if (!embedded) {
      cols.push({
        id: "productName",
        header: "Product",
        cell: ({ row }) => (
          <Link
            href={`/products/${row.original.productId}`}
            className="font-medium hover:text-primary hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {row.original.productName}
          </Link>
        ),
      });
    }
    cols.push(
      {
        id: "mfd",
        header: "MFD",
        enableSorting: false,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.mfd ?? "—"}</span>,
      },
      { id: "exp", header: "EXP", cell: ({ row }) => <span className="font-mono text-xs">{row.original.exp ?? "—"}</span> },
      {
        id: "stockQuantity",
        header: "Stock",
        cell: ({ row }) => (
          <span className="font-mono">
            {row.original.stockQuantity.toLocaleString()}
            {row.original.productUnit && (
              <span className="ml-1 font-sans text-xs text-text-muted">{row.original.productUnit}</span>
            )}
          </span>
        ),
      },
      {
        id: "supplierName",
        header: "Supplier",
        cell: ({ row }) =>
          row.original.supplierName ? (
            <div>{row.original.supplierName}</div>
          ) : (
            muted
          ),
      },
      {
        id: "status",
        header: "Status",
        enableSorting: false,
        cell: ({ row }) => <BatchStatusBadge status={row.original.status} />,
      },
    );
    if (canManage && showDeleted) {
      cols.push({
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            variant="outline"
            size="sm"
            disabled={isRestoring}
            onClick={async (e) => {
              e.stopPropagation();
              const confirmed = await confirmAction({
                title: `Restore batch ${row.original.batchNumber}?`,
                text: "It comes back with its stock and can be used for packing again.",
                confirmText: "Restore",
              });
              if (confirmed) restore(row.original);
            }}
          >
            <RotateCcw />
            Restore
          </Button>
        ),
      });
    } else if (canManage) {
      cols.push({
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <RowActions
            label={`batch ${row.original.batchNumber}`}
            disabled={isDeleting}
            onEdit={() => {
              setEditing(row.original);
              setSheetOpen(true);
            }}
            onDelete={async () => {
              const confirmed = await confirmDanger({
                title: `Delete batch ${row.original.batchNumber}?`,
                text: "Batches used in orders or invoices cannot be deleted — mark them inactive instead.",
              });
              if (confirmed) remove(row.original);
            }}
          />
        ),
      });
    }
    return cols;
  }, [embedded, canManage, isDeleting, remove, showDeleted, isRestoring, restore]);

  const addButton = canAddByHand && (
    <Button
      size={embedded ? "sm" : "default"}
      variant="outline"
      title="Correction tool: record deliveries on Stock Receiving — batches are made at packing"
      onClick={() => {
        setEditing(null);
        setSheetOpen(true);
      }}
    >
      <Plus />
      Add batch (correction)
    </Button>
  );

  return (
    <div className={embedded ? "space-y-4" : "space-y-6"}>
      {!embedded && (
        <PageHeader
          title="Batches"
          description="Stock in the shared warehouse, by batch. Stock is deducted when batches are assigned to an order."
          action={addButton}
        />
      )}

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput onSearch={setSearch} placeholder="Search batch number or product…" />
        {!embedded && (
          <div className="w-64">
            <EntityCombobox
              value={productFilter}
              onChange={(v) => {
                setProductFilter(v);
                resetPage();
              }}
              options={productOptions}
              placeholder="All products"
              searchPlaceholder="Search products…"
              noneLabel="All products"
            />
          </div>
        )}
        <Select
          value={status || ALL}
          onValueChange={(v) => {
            setStatus(v === ALL ? "" : (v as BatchStatus));
            resetPage();
          }}
        >
          <SelectTrigger className="w-44" aria-label="Status filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {(Object.keys(BATCH_STATUS_LABELS) as BatchStatus[]).map((s) => (
              <SelectItem key={s} value={s}>
                {BATCH_STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canManage && (
          <div className="flex items-center gap-2">
            <Switch
              id={embedded ? "batches-deleted-embedded" : "batches-deleted"}
              checked={showDeleted}
              onCheckedChange={(v) => {
                setShowDeleted(v);
                resetPage();
              }}
            />
            <Label htmlFor={embedded ? "batches-deleted-embedded" : "batches-deleted"} className="text-sm font-normal">
              Show deleted
            </Label>
          </div>
        )}
        {embedded && <div className="ml-auto">{addButton}</div>}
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
            showDeleted
              ? "No deleted batches."
              : search || status || productFilter
                ? "No batches match these filters."
                : "No batches yet."
          }
          getRowId={(b) => b.id}
          {...tableProps}
        />
      )}

      <BatchFormSheet open={sheetOpen} onOpenChange={setSheetOpen} batch={editing} productId={productId} />
    </div>
  );
}
