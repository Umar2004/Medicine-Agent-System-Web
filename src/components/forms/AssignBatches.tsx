"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AssignmentSummaryBar } from "@/components/batch-assignment/AssignmentSummaryBar";
import { BatchAssignmentPanel } from "@/components/batch-assignment/BatchAssignmentPanel";
import { ProductList } from "@/components/batch-assignment/ProductList";
import { ProgressBar } from "@/components/batch-assignment/ProgressBar";
import {
  analyze,
  autoFillLine,
  isBlankRow,
  newRow,
  toPayloadRows,
  type DraftRow,
  type DraftRows,
  type PackingStock,
} from "@/components/batch-assignment/allocation";
import { StockReceiptSheet } from "@/components/forms/StockReceiptSheet";
import { ErrorState } from "@/components/shared/ErrorState";
import { PageHeader } from "@/components/shared/PageHeader";
import { rolesText } from "@/components/shared/PipelineProgress";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompany } from "@/hooks/use-company";
import { usePermissions } from "@/hooks/use-permissions";
import { showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import type { PermissionKey, Role } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type { LowStockWarning, OrderDetail, OrderItemDetail, ValidBatches } from "@/types/entities";

/**
 * Packing / batch assignment for a confirmed PI (CLAUDE.md §7.8, Phase 5) — master-detail: product list on the
 * left, the selected line's batch rows on the right. Rows take existing batch stock or turn received stock into
 * new or topped-up batches. Saving needs every line assigned exactly its quantity. The draft is kept in
 * localStorage until it is saved.
 */
export function AssignBatches({ id }: { id: string }) {
  const { companyId } = useCompany();
  const order = useQuery({
    queryKey: ["orders", "detail", id],
    queryFn: () => api.get<OrderDetail>(`/api/orders/${id}`),
  });

  const back = (
    <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
      <Link href={`/orders/${id}`}>
        <ArrowLeft />
        {order.data?.orderNumber ?? "Proforma invoice"}
      </Link>
    </Button>
  );

  if (order.isLoading) return <Skeleton className="h-96 w-full" />;
  if (order.isError || !order.data) return <ErrorState error={order.error} />;
  const o = order.data;

  if (o.status !== "confirmed" && o.status !== "batch_assigned") {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-text-secondary">
          Batches can only be assigned once the customer has confirmed the proforma invoice. This one is {o.status.replace("_", " ")}.
        </div>
      </div>
    );
  }
  if (companyId !== o.companyId) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-text-secondary">
          Switch to {o.companyName} in the top bar to assign batches.
        </div>
      </div>
    );
  }
  // Mounted once the order is loaded (client only), so the draft can be read on first render.
  return <PackingForm key={`${o.id}:${o.updatedAt}`} order={o} back={back} />;
}

function PackingForm({ order: o, back }: { order: OrderDetail; back: React.ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canReceive = can("receive_stock");
  const editing = o.status === "batch_assigned";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [receiveProductId, setReceiveProductId] = useState<string | null>(null);

  const { lines, initialRows, committed } = useMemo(() => planFromOrder(o), [o]);
  const [draft] = useState(() => readDraft(o, lines));
  const [rows, setRows] = useState<DraftRows>(() => draft ?? initialRows);
  const [dirty, setDirty] = useState(!!draft);
  const update = (fn: (r: DraftRows) => DraftRows) => {
    setRows(fn);
    setDirty(true);
  };

  // Restored draft → tell the user, with a way back to the saved state.
  const announced = useRef(false);
  useEffect(() => {
    if (!draft || announced.current) return;
    announced.current = true;
    toast("Draft restored — you have unsaved batch assignments.", {
      duration: 10_000,
      action: {
        label: "Discard",
        onClick: () => {
          clearDraft(o.id);
          setRows(initialRows);
          setDirty(false);
        },
      },
    });
  }, [draft, o.id, initialRows]);

  useEffect(() => {
    if (dirty) writeDraft(o, rows);
  }, [dirty, o, rows]);

  const productIds = useMemo(() => [...new Set(lines.map((l) => l.productId))], [lines]);
  // Every product's packing stock up front (instant switching). Keyed under "products" so receiving stock
  // (StockReceiptSheet invalidates ["products"]) refreshes it.
  const stockQueries = useQueries({
    queries: productIds.map((pid) => ({
      queryKey: ["products", "packing-stock", pid],
      queryFn: () => api.get<ValidBatches>(`/api/products/${pid}/valid-batches`),
    })),
  });
  const stockMap = useMemo(() => {
    const map = new Map<string, PackingStock>();
    stockQueries.forEach((q, i) => q.data && map.set(productIds[i], withCommittedStock(q.data, committed)));
    return map;
  }, [stockQueries, productIds, committed]);
  const stockOf = (productId: string) => stockMap.get(productId);
  const allLoaded = productIds.every((pid) => stockMap.has(pid));

  const analysis = useMemo(() => analyze(lines, rows, (pid) => stockMap.get(pid)), [lines, rows, stockMap]);
  const counts = useMemo(() => {
    const c = { done: 0, partial: 0, pending: 0 };
    for (const l of lines) c[analysis.statuses[l.id]]++;
    return c;
  }, [lines, analysis]);

  const holders = useQuery({
    queryKey: ["permissions", "holders"],
    queryFn: () => api.get<Partial<Record<PermissionKey, Role[]>>>("/api/permissions/holders"),
    staleTime: 5 * 60_000,
    enabled: !canReceive,
  });

  const assign = useMutation({
    mutationFn: () =>
      api.post<OrderDetail & { lowStock: LowStockWarning[] }>(`/api/orders/${o.id}/assign-batches`, {
        allocations: lines.map((l) => ({ orderItemId: l.id, rows: toPayloadRows(rows[l.id] ?? [], stockOf(l.productId)) })),
      }),
    onSuccess: () => {
      clearDraft(o.id);
      setDirty(false);
      toast.success(editing ? "Batch assignment updated — stock adjusted" : "Batches assigned successfully");
      for (const key of ["orders", "quotations", "batches", "products", "stock-receipts", "dashboard"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      router.push(`/orders/${o.id}`);
    },
    onError: (err) => showError(errorMessage(err), "Could not assign batches"),
  });

  /** Saves straight away (no confirmation) — only once every line has exactly its quantity. */
  function save() {
    if (assign.isPending || lines.some((l) => analysis.statuses[l.id] !== "done")) return;
    assign.mutate();
  }

  const index = Math.max(0, lines.findIndex((l) => l.id === selectedId));
  const line = lines[index];
  const isLast = index === lines.length - 1;
  const allDone = counts.done === lines.length;
  const currentDone = line ? analysis.statuses[line.id] === "done" : false;
  const firstUnfinished = lines.find((l) => analysis.statuses[l.id] !== "done");

  function next() {
    if (!currentDone) return;
    if (!isLast) setSelectedId(lines[index + 1].id);
    else if (allDone) save();
    else if (firstUnfinished) setSelectedId(firstUnfinished.id);
  }

  const setLineRows = (lineId: string, fn: (rs: DraftRow[]) => DraftRow[]) =>
    update((r) => {
      const next = fn(r[lineId] ?? []);
      return { ...r, [lineId]: next.length ? next : [newRow()] };
    });

  function autoFillAll() {
    update((r) => {
      let acc = r;
      for (const l of lines) acc = autoFillLine(acc, l, stockOf(l.productId), analyze(lines, acc, stockOf).pools.get(l.productId));
      return acc;
    });
  }

  return (
    <div className="space-y-4">
      <div>
        {back}
        <PageHeader
          title={`${editing ? "Edit batches" : "Assign batches"} — ${o.orderNumber}`}
          description={
            editing
              ? "Change the batches below and save. The previous assignment's stock is put back and the new batches are deducted in one step."
              : `${o.customer.businessName || o.customer.name} · ${lines.length} product${lines.length === 1 ? "" : "s"} · Created ${formatDate(o.createdAt)} · Enter the batch number from each box label`
          }
          action={
            <div className="flex flex-wrap items-center gap-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-primary"
                disabled={!allLoaded || allDone}
                title="Fills from batches that already have stock. Received stock needs the batch number from the box."
                onClick={autoFillAll}
              >
                <Sparkles />
                Auto-fill all from batches
              </Button>
              <div className="w-44 space-y-1.5">
                <div className="text-right text-sm">
                  <span className="font-mono font-medium">
                    {counts.done} / {lines.length}
                  </span>{" "}
                  <span className="text-text-secondary">assigned</span>
                </div>
                <ProgressBar value={counts.done} max={lines.length} label="Products fully assigned" />
              </div>
            </div>
          }
        />
      </div>

      {line && (
        <div className="grid gap-4 lg:h-[calc(100dvh-19rem)] lg:min-h-[560px] lg:grid-cols-[340px_minmax(0,1fr)]">
          <ProductList
            lines={lines}
            statuses={analysis.statuses}
            assigned={analysis.assigned}
            selectedId={line.id}
            onSelect={setSelectedId}
          />
          <BatchAssignmentPanel
            line={line}
            stock={stockOf(line.productId)}
            rows={rows[line.id] ?? []}
            analysis={analysis}
            onRowChange={(key, patch) => setLineRows(line.id, (rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))}
            onAddRow={() => {
              const row = newRow();
              setLineRows(line.id, (rs) => [...rs, row]);
              return row.key;
            }}
            onRemoveRow={(key) => setLineRows(line.id, (rs) => rs.filter((r) => r.key !== key))}
            onUseBatch={(b, available) => {
              const take = Math.min(available, Math.max(0, line.quantity - (analysis.assigned[line.id] ?? 0)));
              const row = { batchNumber: b.batchNumber, mfd: b.mfd ?? "", exp: b.exp ?? "", quantity: take, topUp: false };
              setLineRows(line.id, (rs) => {
                const blank = rs.findIndex(isBlankRow);
                return blank >= 0 ? rs.map((r, i) => (i === blank ? { ...r, ...row } : r)) : [...rs, newRow(row)];
              });
            }}
            onAutoFill={() =>
              update((r) => autoFillLine(r, line, stockOf(line.productId), analysis.pools.get(line.productId)))
            }
            receive={
              canReceive
                ? { onReceive: () => setReceiveProductId(line.productId) }
                : { holders: holders.data ? rolesText(holders.data.receive_stock) : "Someone with the receive_stock permission" }
            }
            position={index + 1}
            total={lines.length}
            onPrevious={index > 0 ? () => setSelectedId(lines[index - 1].id) : null}
            onNext={next}
            nextLabel={isLast ? (allDone ? "Save all assignments" : "Next unfinished") : "Next"}
            nextDisabled={!currentDone || assign.isPending}
            nextHint={`Assign exactly ${line.quantity.toLocaleString()} to continue`}
          />
        </div>
      )}

      <AssignmentSummaryBar
        done={counts.done}
        partial={counts.partial}
        pending={counts.pending}
        total={lines.length}
        saving={assign.isPending}
        onSave={save}
      />

      {canReceive && (
        <StockReceiptSheet
          key={receiveProductId ?? "none"}
          open={!!receiveProductId}
          onOpenChange={(open) => !open && setReceiveProductId(null)}
          defaults={receiveProductId ? { productId: receiveProductId } : {}}
        />
      )}
    </div>
  );
}

/** batchId → quantity this PI currently holds (edit mode). */
type Committed = Map<string, number>;

/**
 * PI lines for the page. A batch-assigned PI has one row per batch; those rows are merged back into one line per
 * sort_order (the server maps any row id of a line to the same line), and the current split becomes the starting
 * rows. Every line starts with at least one (blank) row.
 */
function planFromOrder(o: OrderDetail): { lines: OrderItemDetail[]; initialRows: DraftRows; committed: Committed } {
  const sorted = [...o.items].sort((a, b) => a.sortOrder - b.sortOrder);
  const initialRows: DraftRows = {};
  const committed: Committed = new Map();
  if (o.status !== "batch_assigned") {
    for (const l of sorted) initialRows[l.id] = [newRow()];
    return { lines: sorted, initialRows, committed };
  }

  const bySort = new Map<number, OrderItemDetail>();
  for (const item of sorted) {
    let line = bySort.get(item.sortOrder);
    if (line) {
      line.quantity += item.quantity;
      line.totalUsd += item.totalUsd;
    } else {
      line = { ...item, batchId: null, batchNumber: null, batchMfd: null, batchExp: null };
      bySort.set(item.sortOrder, line);
      initialRows[line.id] = [];
    }
    if (!item.batchId) continue;
    initialRows[line.id].push(
      newRow({ batchNumber: item.batchNumber ?? "", mfd: item.batchMfd ?? "", exp: item.batchExp ?? "", quantity: item.quantity }),
    );
    committed.set(item.batchId, (committed.get(item.batchId) ?? 0) + item.quantity);
  }
  for (const id of Object.keys(initialRows)) if (initialRows[id].length === 0) initialRows[id] = [newRow()];
  return { lines: [...bySort.values()], initialRows, committed };
}

/**
 * Stock as it will be once this PI's current assignment is released: what it holds goes back on its batches
 * (a batch it emptied shows its stock again). The server re-checks everything on save.
 */
function withCommittedStock(data: ValidBatches, committed: Committed): PackingStock {
  const known = committed.size
    ? data.knownBatches.map((b) => {
        const held = committed.get(b.id);
        return held ? { ...b, stockQuantity: b.stockQuantity + held } : b;
      })
    : data.knownBatches;
  return { known, received: data.received };
}

// ---- Local draft (per order; dropped when the order changes or on save) ----

const draftKey = (orderId: string) => `medicine-agent:assign-batches:${orderId}`;

interface StoredDraft {
  orderUpdatedAt: string;
  rows: DraftRows;
}

function isDraftRow(v: unknown): v is DraftRow {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.key === "string" &&
    typeof r.batchNumber === "string" &&
    typeof r.mfd === "string" &&
    typeof r.exp === "string" &&
    typeof r.quantity === "number" &&
    typeof r.supplierId === "string" &&
    typeof r.topUp === "boolean"
  );
}

function readDraft(o: OrderDetail, lines: OrderItemDetail[]): DraftRows | null {
  try {
    const raw = window.localStorage.getItem(draftKey(o.id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDraft>;
    if (parsed.orderUpdatedAt !== o.updatedAt || typeof parsed.rows !== "object" || parsed.rows === null) return null;
    const rows: DraftRows = {};
    for (const l of lines) {
      const lineRows: unknown = parsed.rows[l.id];
      if (!Array.isArray(lineRows) || lineRows.length === 0 || !lineRows.every(isDraftRow)) return null;
      rows[l.id] = lineRows;
    }
    // Nothing typed → nothing to restore.
    return Object.values(rows).some((rs) => rs.some((r) => !isBlankRow(r))) ? rows : null;
  } catch {
    return null;
  }
}

function writeDraft(o: OrderDetail, rows: DraftRows) {
  try {
    const stored: StoredDraft = { orderUpdatedAt: o.updatedAt, rows };
    window.localStorage.setItem(draftKey(o.id), JSON.stringify(stored));
  } catch {
    // Storage full or blocked — the page still works without a draft.
  }
}

function clearDraft(orderId: string) {
  try {
    window.localStorage.removeItem(draftKey(orderId));
  } catch {
    // ignore
  }
}
