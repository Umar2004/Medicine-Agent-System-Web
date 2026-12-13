"use client";

import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCompany } from "@/hooks/use-company";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { CompanyStamp } from "@/types/entities";

/**
 * Phase 9a: pick the company stamp (address seal) for a PI / invoice / packing list, as `SignaturePicker` does for
 * signatures. Lists the stamps of the document's company (the selected company). Uploading and deleting stamps happens
 * in the company form on the Companies page (`CompanyStampsManager`, follow-up 2), not here.
 */
export function StampPicker({
  value = "",
  onChange,
  disabled,
}: {
  value?: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const { companyId } = useCompany();
  const list = useQuery({
    queryKey: ["stamps", companyId],
    queryFn: () => api.get<CompanyStamp[]>("/api/stamps"),
    enabled: !!companyId,
  });

  return (
    <div className="space-y-3">
      {list.isError && <p className="text-sm text-destructive">{errorMessage(list.error)}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {(list.data ?? []).map((stamp) => (
          <button
            key={stamp.id}
            type="button"
            disabled={disabled}
            onClick={() => onChange(stamp.id)}
            aria-pressed={value === stamp.id}
            className={cn(
              "flex items-center gap-3 rounded-lg border p-2 text-left transition-colors",
              value === stamp.id ? "border-primary ring-2 ring-primary/30" : "hover:bg-muted",
              disabled && "opacity-60",
            )}
          >
            <span className="flex size-16 items-center justify-center overflow-hidden rounded bg-paper">
              {stamp.url ? (
                // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
                <img src={stamp.url} alt={stamp.label} className="max-h-16 max-w-16 object-contain" />
              ) : (
                <span className="text-xs text-text-muted">No preview</span>
              )}
            </span>
            <span className="text-sm font-medium">{stamp.label}</span>
            {value === stamp.id && <Check className="ml-auto size-4 text-primary" />}
          </button>
        ))}
        {list.data?.length === 0 && (
          <p className="text-sm text-text-secondary sm:col-span-2">
            No company stamp yet — an owner or admin can add one in Companies → edit company.
          </p>
        )}
      </div>
      {value && !disabled && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-text-secondary">
            Selected: <span className="font-medium text-foreground">{list.data?.find((s) => s.id === value)?.label ?? "stamp"}</span>
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")}>
            Clear selection
          </Button>
        </div>
      )}
    </div>
  );
}
