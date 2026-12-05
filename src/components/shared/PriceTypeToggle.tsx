"use client";

import { PRICE_TYPES, type PriceType } from "@/lib/constants";
import { cn } from "@/lib/utils";

export const PRICE_TYPE_LABELS: Record<PriceType, string> = { wholesale: "Wholesale", retail: "Retail" };

/** Wholesale / Retail segmented choice for an internal cost. Clicking the chosen one clears it. */
export function PriceTypeToggle({
  value,
  onChange,
  label,
  invalid,
  disabled,
}: {
  value: "" | PriceType;
  onChange: (value: "" | PriceType) => void;
  /** Accessible name, e.g. "Price type, row 2". */
  label: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-invalid={invalid || undefined}
      className={cn("inline-flex rounded-md border bg-card p-0.5", invalid && "border-destructive")}
    >
      {PRICE_TYPES.map((t) => (
        <button
          key={t}
          type="button"
          role="radio"
          aria-checked={value === t}
          disabled={disabled}
          onClick={() => onChange(value === t ? "" : t)}
          className={cn(
            "rounded px-2.5 py-1 text-xs transition-colors disabled:opacity-50",
            value === t ? "bg-primary text-primary-foreground" : "text-text-secondary hover:bg-muted",
          )}
        >
          {PRICE_TYPE_LABELS[t]}
        </button>
      ))}
    </div>
  );
}
