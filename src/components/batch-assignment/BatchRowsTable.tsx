"use client";

import { CircleAlert, Lock, Plus, Trash2, TriangleAlert } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
import { MonthYearInput } from "@/components/forms/MonthYearInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDate, monYY } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  availableIn,
  blockedReason,
  deliveryLeft,
  rowDates,
  type Analysis,
  type DraftRow,
  type PackingStock,
  type ProductPool,
} from "./allocation";

/** Keys a whole-number quantity field must never accept. */
const BLOCKED_KEYS = new Set([".", ",", "-", "+", "e", "E"]);

/**
 * The batch rows of one PI line (audit/09 §4.3): Batch no. (suggests the product's known batches) · MFD · EXP
 * (locked when the batch is already recorded) · Qty · Source · Delivery · delete. A received row draws from one
 * delivery (oldest with stock left pre-selected, Phase 7b); to take more than it has, add a row on the next one. Scanner-friendly: Enter moves to
 * the next field, Enter on the last field adds a row.
 */
export function BatchRowsTable({
  productId,
  rows,
  stock,
  pool,
  analysis,
  onChange,
  onAdd,
  onRemove,
}: {
  productId: string;
  rows: DraftRow[];
  stock: PackingStock;
  pool: ProductPool | undefined;
  analysis: Analysis;
  onChange: (key: string, patch: Partial<DraftRow>) => void;
  /** Adds an empty row and returns its key (focus moves to it). */
  onAdd: () => string;
  onRemove: (key: string) => void;
}) {
  const tableRef = useRef<HTMLTableElement>(null);
  const listId = `known-batches-${productId}`;

  function focusBatchInput(key: string) {
    requestAnimationFrame(() => document.getElementById(`batch-no-${key}`)?.focus());
  }

  function addRow() {
    focusBatchInput(onAdd());
  }

  /** Enter → next editable field in the table; on the last one, a new row. */
  function onKeyDown(e: KeyboardEvent<HTMLTableElement>) {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const inputs = [...(tableRef.current?.querySelectorAll<HTMLInputElement>("input:not([readonly]):not([disabled])") ?? [])];
    const next = inputs[inputs.indexOf(e.target) + 1];
    if (next) {
      next.focus();
      next.select();
    } else addRow();
  }

  // Suggestions: usable batches that still have stock not taken by rows on this page. A zero-stock number typed
  // by hand still works (top-up from received stock).
  const suggestions = stock.known.filter((b) => !blockedReason(b) && availableIn(b, pool) > 0);

  return (
    <div className="space-y-2">
      <datalist id={listId}>
        {suggestions.map((b) => (
          <option key={b.id} value={b.batchNumber}>
            {`${monYY(b.mfd)} – ${monYY(b.exp)} · ${availableIn(b, pool).toLocaleString()} available`}
          </option>
        ))}
      </datalist>

      <div className="overflow-x-auto rounded-md border">
        <table ref={tableRef} className="w-full min-w-[860px] text-sm" onKeyDown={onKeyDown}>
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs text-text-secondary">
              <th className="px-2 py-2 font-medium">Batch no.</th>
              <th className="w-28 px-2 py-2 font-medium">MFD</th>
              <th className="w-28 px-2 py-2 font-medium">EXP</th>
              <th className="w-24 px-2 py-2 text-right font-medium">Qty</th>
              <th className="w-32 px-2 py-2 font-medium">Source</th>
              <th className="w-72 px-2 py-2 font-medium">Delivery</th>
              <th className="w-10 px-2 py-2" aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const r = analysis.resolved.get(row.key) ?? { kind: "blank" as const };
              const error = analysis.errors.get(row.key);
              const warning = analysis.warnings.get(row.key);
              const dates = rowDates(row, r);
              const known = r.kind === "blank" ? null : r.batch;
              const canTopUp = !!known && r.kind !== "blocked" && known.stockQuantity > 0 && stock.received.total > 0;
              const isReceived = r.kind === "received" || r.kind === "blank";
              const qtyError = !!error && /^Only|quantity/.test(error);
              const deliveryError = !!error && /delivery/.test(error);
              return (
                <tr key={row.key} className="border-b align-top last:border-0">
                  <td className="px-2 py-2">
                    <Input
                      id={`batch-no-${row.key}`}
                      list={listId}
                      value={row.batchNumber}
                      inputMode="text"
                      autoComplete="off"
                      placeholder="From the box label"
                      aria-label="Batch number"
                      aria-invalid={(!!error && !qtyError && !deliveryError) || undefined}
                      className="h-8 font-mono"
                      onChange={(e) => onChange(row.key, { batchNumber: e.target.value, topUp: false })}
                    />
                    {(error || warning) && (
                      <p
                        className={cn(
                          "mt-1 flex items-start gap-1 text-xs",
                          error ? "font-medium text-destructive" : "text-warning-text",
                        )}
                      >
                        {error ? (
                          <CircleAlert className="mt-px size-3.5 shrink-0" />
                        ) : (
                          <TriangleAlert className="mt-px size-3.5 shrink-0" />
                        )}
                        {error ?? warning}
                      </p>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    {dates.mfdLocked ? (
                      <LockedMonth value={dates.mfd} label="MFD" />
                    ) : (
                      <MonthYearInput id={`mfd-${row.key}`} value={dates.mfd} onChange={(v) => onChange(row.key, { mfd: v })} />
                    )}
                  </td>
                  <td className="px-2 py-2">
                    {dates.expLocked ? (
                      <LockedMonth value={dates.exp} label="EXP" />
                    ) : (
                      <MonthYearInput id={`exp-${row.key}`} value={dates.exp} onChange={(v) => onChange(row.key, { exp: v })} />
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      value={row.quantity || ""}
                      placeholder="0"
                      aria-label="Quantity"
                      aria-invalid={qtyError || undefined}
                      className="h-8 text-right font-mono"
                      onKeyDown={(e) => BLOCKED_KEYS.has(e.key) && e.preventDefault()}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        onChange(row.key, { quantity: Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 });
                      }}
                    />
                  </td>
                  <td className="px-2 py-2">
                    {canTopUp ? (
                      <Select value={row.topUp ? "received" : "existing"} onValueChange={(v) => onChange(row.key, { topUp: v === "received" })}>
                        <SelectTrigger className="w-full text-xs" aria-label="Source">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="existing">Batch stock</SelectItem>
                          <SelectItem value="received">Received stock</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <SourceTag resolved={r.kind} isNew={r.kind === "received" && !known} />
                    )}
                  </td>
                  <td className="px-2 py-2">
                    {isReceived && stock.received.receipts.length > 0 ? (
                      <Select
                        value={analysis.receiptOf.get(row.key) ?? ""}
                        onValueChange={(v) => onChange(row.key, { receiptId: v })}
                      >
                        <SelectTrigger
                          className="w-full text-xs"
                          aria-label="Delivery"
                          aria-invalid={deliveryError || undefined}
                        >
                          <SelectValue placeholder="Select the delivery" />
                        </SelectTrigger>
                        <SelectContent>
                          {stock.received.receipts.map((d) => (
                            <SelectItem key={d.receiptId} value={d.receiptId}>
                              {formatDate(d.receivedAt)} · {d.supplierName} ·{" "}
                              {deliveryLeft(d, pool, row, analysis.receiptOf).toLocaleString()} left
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="block pt-1.5 text-xs text-text-secondary">
                        {r.kind === "existing" ? (r.batch.supplierName ?? "—") : isReceived ? "No received stock" : "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-1 py-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 text-text-muted hover:text-destructive"
                      aria-label="Remove row"
                      disabled={rows.length === 1 && row.batchNumber === "" && row.quantity === 0}
                      onClick={() => onRemove(row.key)}
                    >
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Button type="button" variant="ghost" size="sm" className="text-primary" onClick={addRow}>
        <Plus />
        Add batch
      </Button>
    </div>
  );
}

function LockedMonth({ value, label }: { value: string; label: string }) {
  return (
    <span
      className="flex h-8 items-center gap-1.5 rounded-md border bg-muted/40 px-2 font-mono text-sm"
      title={`${label} is recorded on this batch`}
    >
      <Lock className="size-3 text-text-muted" aria-hidden />
      {value}
    </span>
  );
}

function SourceTag({ resolved, isNew }: { resolved: string; isNew: boolean }) {
  if (resolved === "blank") return <span className="block pt-1.5 text-xs text-text-muted">—</span>;
  if (resolved === "blocked") return <span className="block pt-1.5 text-xs text-destructive">Can&apos;t use</span>;
  const existing = resolved === "existing";
  return (
    <span className="flex items-center gap-1.5 pt-1.5 text-xs text-text-secondary">
      <span className={cn("size-1.5 rounded-full", existing ? "bg-info" : "bg-success")} aria-hidden />
      {existing ? "Batch stock" : isNew ? "New · received" : "Top-up · received"}
    </span>
  );
}
