"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Lock, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { StockReceiptSheet } from "@/components/forms/StockReceiptSheet";
import { PriceTypeToggle } from "@/components/shared/PriceTypeToggle";
import { UnbatchedBadge } from "@/components/shared/UnbatchedBadge";
import { actionLabel } from "@/components/tables/AuditLogTable";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/hooks/use-permissions";
import { confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import type { PriceType } from "@/lib/constants";
import { formatDateTime, formatLkr, monYY } from "@/lib/format";
import { stockReceiptCostSchema } from "@/lib/validations/stock-receipts";
import type { AuditLogEntry, StockReceiptDetail as Receipt } from "@/types/entities";

function Detail({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs font-medium text-text-secondary">{label}</dt>
      <dd className={mono ? "mt-1 font-mono text-sm" : "mt-1 text-sm"}>
        {value ?? <span className="text-text-muted">—</span>}
      </dd>
    </div>
  );
}

const linkClass = "text-primary hover:underline";

export function StockReceiptDetail({ id }: { id: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canReceive = can("receive_stock");
  const canAudit = can("view_audit_log");
  const canCost = can("manage_cost_prices");
  const [editOpen, setEditOpen] = useState(false);

  const query = useQuery({
    queryKey: ["stock-receipts", "detail", id],
    queryFn: () => api.get<Receipt>(`/api/stock-receipts/${id}`),
  });

  const history = useQuery({
    queryKey: ["audit-log", "entity", id],
    queryFn: () => api.list<AuditLogEntry>("/api/audit-log", { entityId: id, pageSize: 50 }),
    enabled: canAudit,
  });

  const remove = useMutation({
    mutationFn: () => api.del<{ id: string }>(`/api/stock-receipts/${id}`),
    onSuccess: () => {
      toast.success("Receipt deleted");
      for (const key of ["stock-receipts", "products", "orders", "dashboard"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      router.push("/stock-receipts");
    },
    onError: (err) => showError(errorMessage(err), "Cannot delete receipt"),
  });

  const back = (
    <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
      <Link href="/stock-receipts">
        <ArrowLeft />
        Stock Receiving
      </Link>
    </Button>
  );

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        {back}
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-destructive">{errorMessage(query.error)}</div>
      </div>
    );
  }

  const r = query.data;
  const drawn = r.quantityRemaining < r.quantityReceived;
  const unit = r.productUnit ? ` ${r.productUnit}` : "";

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-text-secondary">{r.receiptNumber}</p>
          <h1 className="text-2xl font-semibold tracking-tight">
            {r.quantityReceived.toLocaleString()}
            {unit} · {r.productName}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Received on {formatDateTime(r.receivedAt)} from {r.supplierName}
          </p>
        </div>
        {canReceive && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil />
              Edit
            </Button>
            {!drawn && (
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={async () => {
                  const ok = await confirmDanger({
                    title: "Delete this receipt?",
                    text: `The stock will be removed (${r.quantityReceived.toLocaleString()}${unit} of ${r.productName}).`,
                  });
                  if (ok) remove.mutate();
                }}
              >
                <Trash2 />
                Delete
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3">
              <Detail
                label="Product"
                value={
                  <Link href={`/products/${r.productId}`} className={linkClass}>
                    {r.productName}
                  </Link>
                }
              />
              <Detail label="Supplier" value={`${r.supplierName} (${r.supplierNumber})`} />
              {r.orderId && r.orderNumber && (
                <Detail
                  label="For order"
                  value={
                    <Link href={`/orders/${r.orderId}`} className={`font-mono ${linkClass}`}>
                      {r.orderNumber}
                    </Link>
                  }
                />
              )}
              <Detail label="Received on" value={formatDateTime(r.receivedAt)} />
              <Detail label="Received by" value={r.createdByName} />
              <Detail label="Recorded" value={formatDateTime(r.createdAt)} />
              <div className="col-span-2 md:col-span-3">
                <Detail label="Note" value={r.notes} />
              </div>
            </dl>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Quantity</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-4">
                <Detail label="Received" value={`${r.quantityReceived.toLocaleString()}${unit}`} mono />
                <Detail
                  label="Not yet batched"
                  value={
                    <span className="flex items-center gap-2">
                      <span className="font-mono">{r.quantityRemaining.toLocaleString()}</span>
                      <UnbatchedBadge received={r.quantityReceived} remaining={r.quantityRemaining} />
                    </span>
                  }
                />
                <Detail label="Batched" value={(r.quantityReceived - r.quantityRemaining).toLocaleString()} mono />
              </dl>
              {drawn && (
                <p className="mt-4 text-xs text-text-secondary">
                  Stock from this delivery has been batched, so only the date and note can be changed and it can&apos;t be
                  deleted.
                </p>
              )}
            </CardContent>
          </Card>
          {canCost && <ReceiptCostCard receipt={r} />}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Used for</CardTitle>
        </CardHeader>
        <CardContent>
          {r.usedFor.length === 0 ? (
            <p className="py-4 text-center text-sm text-text-secondary">No stock has been used from this delivery yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-text-secondary">
                  <th className="py-2 font-medium">Batch</th>
                  <th className="py-2 font-medium">MFD</th>
                  <th className="py-2 font-medium">EXP</th>
                  <th className="py-2 font-medium">Order</th>
                  <th className="py-2 text-right font-medium">Quantity</th>
                  <th className="py-2 text-right font-medium">On</th>
                </tr>
              </thead>
              <tbody>
                {r.usedFor.map((u) => (
                  <tr key={`${u.batchId}-${u.createdAt}`} className="border-b last:border-0">
                    <td className="py-2 font-mono">{u.batchNumber}</td>
                    <td className="py-2 font-mono">{monYY(u.mfd)}</td>
                    <td className="py-2 font-mono">{monYY(u.exp)}</td>
                    <td className="py-2">
                      {u.orderId && u.orderNumber ? (
                        <Link href={`/orders/${u.orderId}`} className={`font-mono ${linkClass}`}>
                          {u.orderNumber}
                        </Link>
                      ) : (
                        <span className="text-text-muted">—</span>
                      )}
                    </td>
                    <td className="py-2 text-right font-mono">{u.quantity.toLocaleString()}</td>
                    <td className="py-2 text-right text-text-secondary">{formatDateTime(u.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {canAudit && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">History</CardTitle>
          </CardHeader>
          <CardContent>
            {history.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : history.isError ? (
              <p className="text-sm text-destructive">{errorMessage(history.error)}</p>
            ) : (history.data?.data.length ?? 0) === 0 ? (
              <p className="py-4 text-center text-sm text-text-secondary">No history recorded.</p>
            ) : (
              <ol className="space-y-2">
                {history.data?.data.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-baseline gap-x-3 text-sm">
                    <span className="font-mono text-xs text-text-secondary">{formatDateTime(h.createdAt)}</span>
                    <span className="font-medium">{actionLabel(h.actionType)}</span>
                    <span className="text-text-secondary">by {h.username ?? "—"}</span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      )}

      {canReceive && <StockReceiptSheet open={editOpen} onOpenChange={setEditOpen} receipt={r} />}
    </div>
  );
}

/**
 * Internal cost per unit of a delivery (Phase 6) — `manage_cost_prices` only, editable at any time. Saving updates
 * the supplier price history row and the cost of every batch made from this delivery; invoices already created keep
 * their cost.
 */
function ReceiptCostCard({ receipt }: { receipt: Receipt }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [cost, setCost] = useState("");
  const [type, setType] = useState<"" | PriceType>("");
  const [error, setError] = useState<string | null>(null);
  const missing = receipt.costPriceLkr == null;

  const save = useMutation({
    mutationFn: (body: { costPriceLkr: number; costPriceType: "" | PriceType }) =>
      api.put(`/api/stock-receipts/${receipt.id}/cost`, body),
    onSuccess: () => {
      toast.success(`Cost saved for ${receipt.receiptNumber}`);
      setEditing(false);
      for (const key of ["stock-receipts", "supplier-prices", "products", "batches"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (err) => showError(errorMessage(err)),
  });

  function startEdit() {
    setCost(receipt.costPriceLkr == null ? "" : String(receipt.costPriceLkr));
    setType(receipt.costPriceType ?? "");
    setError(null);
    setEditing(true);
  }

  function submit() {
    const parsed = stockReceiptCostSchema.safeParse({
      costPriceLkr: cost.trim() === "" ? null : Number(cost),
      costPriceType: type,
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the cost");
    if (parsed.data.costPriceLkr === null) return setError("Enter the cost per unit");
    setError(null);
    save.mutate({ costPriceLkr: parsed.data.costPriceLkr, costPriceType: parsed.data.costPriceType });
  }

  return (
    <Card className="border-warning/30">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">Cost</CardTitle>
        <span className="flex items-center gap-1 text-xs font-medium text-warning-text">
          <Lock className="size-3" />
          Internal — not printed
        </span>
      </CardHeader>
      <CardContent className="space-y-3">
        {editing ? (
          <>
            <label className="block space-y-1 text-xs font-medium text-text-secondary">
              Cost per unit (LKR)
              <Input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                className="font-mono"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                aria-invalid={!!error || undefined}
                autoFocus
              />
            </label>
            <PriceTypeToggle value={type} onChange={setType} label="Price type" />
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button size="sm" onClick={submit} disabled={save.isPending}>
                {save.isPending && <Loader2 className="animate-spin" />}
                Save cost
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={save.isPending}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            {missing ? (
              <span className="inline-block rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning-text">
                Cost missing
              </span>
            ) : (
              <div>
                <div className="font-mono text-lg font-semibold">{formatLkr(receipt.costPriceLkr)}</div>
                <div className="text-xs text-text-secondary capitalize">{receipt.costPriceType ?? "—"} · per unit</div>
              </div>
            )}
            <Button size="sm" variant="outline" onClick={startEdit}>
              <Pencil />
              {missing ? "Add cost" : "Change cost"}
            </Button>
          </>
        )}
        <p className="text-xs text-text-secondary">
          Recorded as this supplier&apos;s price. Changing it also updates the cost of batches made from this delivery;
          invoices already created keep their cost.
        </p>
      </CardContent>
    </Card>
  );
}
