"use client";

import { ChevronRight, Lock } from "lucide-react";
import { useState } from "react";
import { formatLkr } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LineCostFields } from "@/types/entities";

export interface CostLine {
  /** "01", "02" … — the line number as printed. */
  no: string;
  brandName: string;
  costPriceLkr: number | null;
  costPriceType: string | null;
}

/**
 * One entry per QT/PI line. Rows of a line split across batches share `sortOrder` and the line's
 * cost, so the first row stands for the line.
 */
export function costLinesOf(
  items: (LineCostFields & { sortOrder: number; brandName: string })[],
): CostLine[] {
  const seen = new Set<number>();
  const lines: CostLine[] = [];
  for (const item of items) {
    if (seen.has(item.sortOrder)) continue;
    seen.add(item.sortOrder);
    lines.push({
      no: String(lines.length + 1).padStart(2, "0"),
      brandName: item.brandName,
      costPriceLkr: item.costPriceLkr ?? null,
      costPriceType: item.costPriceType ?? null,
    });
  }
  return lines;
}

/** Lines a PI can't be confirmed without (cost and price type both needed — mirrors the server). */
export function linesMissingCost(lines: CostLine[]): string[] {
  return lines.filter((l) => l.costPriceLkr === null || !l.costPriceType).map((l) => `${l.no} ${l.brandName}`);
}

/**
 * Collapsible "Internal cost details" for the QT / PI pages (audit/09 §3.3). Render it only for users with
 * `manage_cost_prices` — the API leaves costs out for everyone else. Never part of a PDF.
 */
export function InternalCostPanel({ lines }: { lines: CostLine[] }) {
  const [open, setOpen] = useState(false);
  const missing = linesMissingCost(lines).length;
  return (
    <div className="rounded-lg border border-l-4 border-l-warning bg-warning/5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm"
      >
        <ChevronRight className={cn("size-4 text-text-secondary transition-transform", open && "rotate-90")} />
        <span className="font-medium">Internal cost details</span>
        <span className="flex items-center gap-1 text-xs text-warning-text">
          <Lock className="size-3" />
          not printed
        </span>
        {missing > 0 && (
          <span className="ml-auto text-xs text-warning-text">
            {missing} line{missing === 1 ? "" : "s"} without a cost
          </span>
        )}
      </button>
      {open && (
        <div className="overflow-x-auto border-t px-4 pb-3">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-xs text-text-secondary">
              <tr>
                <th className="py-2 pr-3 text-left font-medium">#</th>
                <th className="py-2 pr-3 text-left font-medium">Product</th>
                <th className="py-2 pr-3 text-right font-medium">Cost (LKR)</th>
                <th className="py-2 pr-3 text-left font-medium">Type</th>
                <th className="py-2 text-left font-medium">Supplier</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.no} className="border-t">
                  <td className="py-1.5 pr-3 font-mono text-xs text-text-muted">{l.no}</td>
                  <td className="py-1.5 pr-3">{l.brandName}</td>
                  <td className="py-1.5 pr-3 text-right font-mono">
                    {l.costPriceLkr === null ? <span className="text-warning-text">Missing</span> : formatLkr(l.costPriceLkr)}
                  </td>
                  <td className="py-1.5 pr-3 capitalize text-text-secondary">{l.costPriceType ?? "—"}</td>
                  {/* The actual supplier is only known once batches come from received stock (Phase 5). */}
                  <td className="py-1.5 text-text-muted">—</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
