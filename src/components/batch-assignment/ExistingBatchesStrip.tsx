import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { monYY } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { KnownBatch, OrderItemDetail } from "@/types/entities";
import { existingCandidates, isNearExpiryMonth, matchKind, type PackingStock, type ProductPool } from "./allocation";

/**
 * Batches of the product that already have stock (audit/09 §4.4): MFD/EXP matches first, then earliest expiry.
 * "Use" adds a row for the batch. Never shows cost or receipt data.
 */
export function ExistingBatchesStrip({
  line,
  stock,
  pool,
  disabled,
  onUse,
}: {
  line: OrderItemDetail;
  stock: PackingStock;
  pool: ProductPool | undefined;
  /** The line already has its full quantity. */
  disabled: boolean;
  onUse: (batch: KnownBatch, available: number) => void;
}) {
  const batches = existingCandidates(line, stock);
  if (batches.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">Existing batches with stock</h3>
      <div className="flex flex-wrap gap-3">
        {batches.map((b) => {
          const available = Math.max(0, b.stockQuantity - (pool?.byBatch.get(b.id) ?? 0));
          const match = matchKind(line, b);
          return (
            <div
              key={b.id}
              className={cn(
                "min-w-56 flex-1 rounded-lg border bg-card p-3 sm:max-w-72",
                match === "full" && "border-primary/40 bg-primary/5 ring-2 ring-primary/30",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-sm font-medium">{b.batchNumber}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-primary"
                  disabled={disabled || available === 0}
                  onClick={() => onUse(b, available)}
                >
                  Use
                  <ArrowRight />
                </Button>
              </div>
              <div className="mt-1 text-xs text-text-secondary">
                <span className="font-mono">
                  {monYY(b.mfd)} — {monYY(b.exp)}
                </span>
                {" · "}
                <span className="font-mono">{available.toLocaleString()}</span>
                {available < b.stockQuantity && <span className="text-text-muted"> of {b.stockQuantity.toLocaleString()}</span>} left
              </div>
              {match === "full" && (
                <p className="mt-1 flex items-center gap-1 text-xs font-medium text-primary">
                  <Check className="size-3" aria-hidden />
                  MFD/EXP match
                </p>
              )}
              {(match === "mfd" || match === "exp") && (
                <p className="mt-1 text-xs text-primary">{match === "mfd" ? "MFD match" : "EXP match"}</p>
              )}
              {isNearExpiryMonth(b.exp) && <p className="mt-1 text-xs text-warning-text">Near expiry</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
