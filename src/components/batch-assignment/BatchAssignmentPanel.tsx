"use client";

import { ArrowLeft, ArrowRight, CircleAlert, Package, Sparkles, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { monYY } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { KnownBatch, OrderItemDetail } from "@/types/entities";
import { type Analysis, type DraftRow, type PackingStock } from "./allocation";
import { BatchRowsTable } from "./BatchRowsTable";
import { ExistingBatchesStrip } from "./ExistingBatchesStrip";
import { ProgressBar } from "./ProgressBar";

/**
 * Right panel (audit/09 §4.2): the selected line's requested / assigned / remaining, the product's pool (received
 * stock + batch stock, shared by every line of the product), the batch rows, existing batches, and a "not enough
 * stock" helper. Next only works once this line matches exactly.
 */
export function BatchAssignmentPanel({
  line,
  stock,
  rows,
  analysis,
  onRowChange,
  onAddRow,
  onRemoveRow,
  onUseBatch,
  onAutoFill,
  receive,
  position,
  total,
  onPrevious,
  onNext,
  nextLabel,
  nextDisabled,
  nextHint,
}: {
  line: OrderItemDetail;
  /** undefined while loading. */
  stock: PackingStock | undefined;
  rows: DraftRow[];
  analysis: Analysis;
  onRowChange: (key: string, patch: Partial<DraftRow>) => void;
  onAddRow: () => string;
  onRemoveRow: (key: string) => void;
  onUseBatch: (batch: KnownBatch, available: number) => void;
  onAutoFill: () => void;
  /** Receive-stock action (receive_stock), or the roles to ask. */
  receive: { onReceive: () => void } | { holders: string };
  /** 1-based position in the PI. */
  position: number;
  total: number;
  onPrevious: (() => void) | null;
  onNext: () => void;
  nextLabel: string;
  nextDisabled: boolean;
  nextHint?: string;
}) {
  const assigned = analysis.assigned[line.id] ?? 0;
  const remaining = line.quantity - assigned;
  const exact = analysis.statuses[line.id] === "done";
  const hasErrors = rows.some((r) => analysis.errors.has(r.key));
  const pool = analysis.pools.get(line.productId);
  const batchLeft = pool ? Math.max(0, pool.batchTotal - pool.batchUsed) : 0;
  const receivedLeft = pool ? Math.max(0, pool.receivedTotal - pool.receivedUsed) : 0;
  const short = !!stock && remaining > 0 && batchLeft + receivedLeft < remaining;
  const canAutoFill = !!stock && remaining > 0 && batchLeft > 0;

  return (
    <section aria-label={`Batches for ${line.brandName}`} className="flex min-h-0 flex-col rounded-lg border border-border bg-card">
      {/* Header */}
      <div className="space-y-3 border-b p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-medium">{line.brandName}</h2>
            <p className="text-[13px] text-text-secondary">
              {[line.genericName, line.unit, line.country].filter(Boolean).join(" · ") || "—"}
            </p>
            <p className="mt-0.5 text-xs text-text-muted">
              PI line MFD <span className="font-mono">{monYY(line.mfd)}</span> · EXP <span className="font-mono">{monYY(line.exp)}</span>
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" className="text-primary" disabled={!canAutoFill} onClick={onAutoFill}>
            <Sparkles />
            Auto-fill from batches
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Metric label="Requested" value={line.quantity.toLocaleString()} />
          <Metric label="Assigned" value={assigned.toLocaleString()} />
          <Metric
            label={remaining < 0 ? "Over" : "Remaining"}
            value={Math.abs(remaining).toLocaleString()}
            tone={remaining === 0 ? "success" : "danger"}
          />
        </div>
        <ProgressBar
          value={assigned}
          max={line.quantity}
          label={`${line.brandName}: ${assigned} of ${line.quantity} assigned`}
          tone={exact ? "success" : remaining < 0 || hasErrors ? "danger" : "warning"}
        />
        {pool && (
          <p className="rounded-md bg-muted px-3 py-1.5 text-xs text-text-secondary">
            Received (unbatched): <span className="font-mono text-foreground">{receivedLeft.toLocaleString()}</span>
            {pool.receivedUsed > 0 && <> of {pool.receivedTotal.toLocaleString()}</>} left · Existing batch stock:{" "}
            <span className="font-mono text-foreground">{batchLeft.toLocaleString()}</span>
            {pool.batchUsed > 0 && <> of {pool.batchTotal.toLocaleString()}</>} left
            <span className="text-text-muted"> — shared by every line of this product</span>
          </p>
        )}
      </div>

      {/* Rows */}
      <div key={line.id} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {!stock ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <>
            <BatchRowsTable
              productId={line.productId}
              rows={rows}
              stock={stock}
              pool={pool}
              analysis={analysis}
              onChange={onRowChange}
              onAdd={onAddRow}
              onRemove={onRemoveRow}
            />

            {remaining < 0 && (
              <Warning>
                Over-assigned by {(-remaining).toLocaleString()} — total must equal requested ({line.quantity.toLocaleString()})
              </Warning>
            )}

            {short && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm">
                <p className="flex items-start gap-2 text-warning-text">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  <span>
                    Not enough stock for this product — {(remaining - batchLeft - receivedLeft).toLocaleString()} short.
                    {"holders" in receive && (
                      <span className="block text-text-secondary">{receive.holders} can receive more stock.</span>
                    )}
                  </span>
                </p>
                {"onReceive" in receive && (
                  <Button type="button" variant="outline" size="sm" onClick={receive.onReceive}>
                    <Package />
                    Receive stock
                  </Button>
                )}
              </div>
            )}

            <ExistingBatchesStrip line={line} stock={stock} pool={pool} disabled={remaining <= 0} onUse={onUseBatch} />
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
        <span className="text-sm text-text-secondary">
          Product {position} of {total}
        </span>
        <div className="flex items-center gap-2">
          {nextDisabled && nextHint && <span className="hidden text-xs text-text-muted sm:inline">{nextHint}</span>}
          <Button type="button" variant="outline" size="sm" disabled={!onPrevious} onClick={() => onPrevious?.()}>
            <ArrowLeft />
            Previous
          </Button>
          <Button type="button" size="sm" disabled={nextDisabled} onClick={onNext}>
            {nextLabel}
            <ArrowRight />
          </Button>
        </div>
      </div>
    </section>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: "success" | "danger" }) {
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2">
      <div className="text-[11px] tracking-wide text-text-muted uppercase">{label}</div>
      <div
        className={cn(
          "font-mono text-lg font-semibold",
          tone === "success" && "text-success-text",
          tone === "danger" && "text-destructive",
        )}
      >
        {value}
      </div>
    </div>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 text-sm font-medium text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}
