"use client";

import { CircleAlert, Lock, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Fragment, useRef, type KeyboardEvent } from "react";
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
 * delivery (oldest with stock left pre-selected, Phase 7b); to take more than it has, add a row on the next one.
 * Fixed column widths (Phase 7c). Scanner-friendly: Enter moves to the next field, Enter on the last field adds a row.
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

      <div className="@container overflow-x-auto rounded-md border">
        {/* Fixed layout (Phase 7c/7d): a 20-character batch no., MM/YYYY in MFD/EXP, 7 digits in Qty. The Delivery
            column takes the rest (truncated, full text on hover); when the table is narrower than 52rem (e.g. 1366 px
            with the sidebar open) it moves to a second line under its row — no horizontal scroll. */}
        <table ref={tableRef} className="w-full min-w-[640px] table-fixed text-sm" onKeyDown={onKeyDown}>
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs text-text-secondary">
              <th className="w-48 px-1.5 py-2 font-medium">Batch no.</th>
              <th className="w-[100px] px-1.5 py-2 font-medium">MFD</th>
              <th className="w-[100px] px-1.5 py-2 font-medium">EXP</th>
              <th className="w-24 px-1.5 py-2 text-right font-medium">Qty</th>
              <th className="w-[108px] px-1.5 py-2 font-medium">Source</th>
              <th className="hidden px-1.5 py-2 font-medium @min-[52rem]:table-cell">Delivery</th>
              <th className="w-9 px-0.5 py-2" aria-label="Remove" />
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
              const deliveryLabel = (d: PackingStock["received"]["receipts"][number]) =>
                `${formatDate(d.receivedAt)} · ${d.supplierName} · ${deliveryLeft(d, pool, row, analysis.receiptOf).toLocaleString()} left`;
              const chosenDelivery = stock.received.receipts.find((d) => d.receiptId === analysis.receiptOf.get(row.key));
              const delivery =
                isReceived && stock.received.receipts.length > 0 ? (
                  <Select value={analysis.receiptOf.get(row.key) ?? ""} onValueChange={(v) => onChange(row.key, { receiptId: v })}>
                    <SelectTrigger
                      className="w-full min-w-0 px-2 text-xs *:data-[slot=select-value]:block *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate"
                      aria-label="Delivery"
                      aria-invalid={deliveryError || undefined}
                      title={chosenDelivery ? deliveryLabel(chosenDelivery) : undefined}
                    >
                      <SelectValue placeholder="Select the delivery" />
                    </SelectTrigger>
                    <SelectContent>
                      {stock.received.receipts.map((d) => (
                        <SelectItem key={d.receiptId} value={d.receiptId}>
                          {deliveryLabel(d)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="block truncate pt-1.5 text-xs text-text-secondary">
                    {r.kind === "existing" ? (r.batch.supplierName ?? "—") : isReceived ? "No received stock" : "—"}
                  </span>
                );
              return (
                <Fragment key={row.key}>
                  <tr className="align-top @min-[52rem]:border-b">
                    <td className="px-1.5 py-2">
                      <Input
                        id={`batch-no-${row.key}`}
                        list={listId}
                        value={row.batchNumber}
                        inputMode="text"
                        autoComplete="off"
                        placeholder="From the box label"
                        aria-label="Batch number"
                        aria-invalid={(!!error && !qtyError && !deliveryError) || undefined}
                        className="h-8 px-2 font-mono text-[13px]"
                        title={row.batchNumber || undefined}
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
                    <td className="px-1.5 py-2">
                      {dates.mfdLocked ? (
                        <LockedMonth value={dates.mfd} label="MFD" />
                      ) : (
                        <MonthYearInput
                          id={`mfd-${row.key}`}
                          className="h-8 px-2 text-[13px]"
                          value={dates.mfd}
                          onChange={(v) => onChange(row.key, { mfd: v })}
                        />
                      )}
                    </td>
                    <td className="px-1.5 py-2">
                      {dates.expLocked ? (
                        <LockedMonth value={dates.exp} label="EXP" />
                      ) : (
                        <MonthYearInput
                          id={`exp-${row.key}`}
                          className="h-8 px-2 text-[13px]"
                          value={dates.exp}
                          onChange={(v) => onChange(row.key, { exp: v })}
                        />
                      )}
                    </td>
                    <td className="px-1.5 py-2">
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        step={1}
                        value={row.quantity || ""}
                        placeholder="0"
                        aria-label="Quantity"
                        aria-invalid={qtyError || undefined}
                        className="h-8 px-2 text-right font-mono text-[13px]"
                        onKeyDown={(e) => BLOCKED_KEYS.has(e.key) && e.preventDefault()}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          onChange(row.key, { quantity: Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 });
                        }}
                      />
                    </td>
                    <td className="px-1.5 py-2">
                      {canTopUp ? (
                        <Select value={row.topUp ? "received" : "existing"} onValueChange={(v) => onChange(row.key, { topUp: v === "received" })}>
                          {/* "Batch" (not "Batch stock"): the long label was cut off in the 108 px column. */}
                          <SelectTrigger className="w-full px-2 text-xs" aria-label="Source" title="Source: batch stock or received">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="existing">Batch</SelectItem>
                            <SelectItem value="received">Received</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <SourceTag resolved={r.kind} isNew={r.kind === "received" && !known} />
                      )}
                    </td>
                    <td className="hidden min-w-0 px-1.5 py-2 @min-[52rem]:table-cell">{delivery}</td>
                    <td className="px-0.5 py-2">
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
                  {/* Narrow table: the Delivery select on its own line under the row. */}
                  <tr className="border-b @min-[52rem]:hidden">
                    <td colSpan={6} className="px-1.5 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="shrink-0 text-xs text-text-secondary">Delivery</span>
                        <div className="min-w-0 flex-1">{delivery}</div>
                      </div>
                    </td>
                  </tr>
                </Fragment>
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
