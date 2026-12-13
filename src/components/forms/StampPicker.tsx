"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCompany } from "@/hooks/use-company";
import { usePermissions } from "@/hooks/use-permissions";
import { confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { CompanyStamp } from "@/types/entities";

function uploadStamp(file: File, label: string): Promise<CompanyStamp> {
  const body = new FormData();
  body.set("file", file);
  body.set("label", label);
  return api.upload<CompanyStamp>("/api/stamps/upload", body);
}

/**
 * Phase 9a: pick the company stamp (address seal), as `SignaturePicker` does for signatures. A stamp belongs to the
 * company — every user may pick it — but only an owner or admin sees the upload / delete controls.
 * Without `onChange` it only manages them (Settings).
 */
export function StampPicker({
  value = "",
  onChange,
  disabled,
}: {
  value?: string;
  onChange?: (id: string) => void;
  disabled?: boolean;
}) {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState("");
  const { role } = usePermissions();
  const canManage = role === "owner" || role === "admin";

  const { companyId } = useCompany();
  const list = useQuery({
    queryKey: ["stamps", companyId],
    queryFn: () => api.get<CompanyStamp[]>("/api/stamps"),
    enabled: !!companyId,
  });

  const upload = useMutation({
    mutationFn: ({ file, label: l }: { file: File; label: string }) => uploadStamp(file, l),
    onSuccess: (stamp) => {
      toast.success("Stamp uploaded");
      setLabel("");
      if (fileRef.current) fileRef.current.value = "";
      void queryClient.invalidateQueries({ queryKey: ["stamps"] });
      onChange?.(stamp.id);
    },
    onError: (err) => showError(errorMessage(err), "Upload failed"),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.del<{ id: string }>(`/api/stamps/${id}`),
    onSuccess: (_d, id) => {
      toast.success("Stamp removed");
      if (value === id) onChange?.("");
      void queryClient.invalidateQueries({ queryKey: ["stamps"] });
    },
    onError: (err) => showError(errorMessage(err)),
  });

  return (
    <div className="space-y-3">
      {list.isError && <p className="text-sm text-destructive">{errorMessage(list.error)}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {(list.data ?? []).map((stamp) => (
          <div
            key={stamp.id}
            className={cn(
              "group relative flex items-center gap-3 rounded-lg border p-2 text-left transition-colors",
              value === stamp.id ? "border-primary ring-2 ring-primary/30" : onChange && "hover:bg-muted",
              disabled && "opacity-60",
            )}
          >
            <button
              type="button"
              disabled={disabled || !onChange}
              onClick={() => onChange?.(stamp.id)}
              className="flex flex-1 items-center gap-3 text-left"
              aria-pressed={onChange ? value === stamp.id : undefined}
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
            {canManage && !disabled && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-destructive opacity-0 group-hover:opacity-100 hover:text-destructive"
                aria-label={`Delete stamp ${stamp.label}`}
                onClick={async () => {
                  if (
                    await confirmDanger({
                      title: `Delete stamp “${stamp.label}”?`,
                      text: "Documents already stamped keep printing it. It is no longer offered for new documents.",
                    })
                  )
                    remove.mutate(stamp.id);
                }}
              >
                <Trash2 />
              </Button>
            )}
          </div>
        ))}
        {list.data?.length === 0 && (
          <p className="text-sm text-text-secondary sm:col-span-2">
            {canManage ? "No company stamp uploaded yet." : "Ask an owner or admin to upload the company stamp."}
          </p>
        )}
      </div>
      {onChange && value && !disabled && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-text-secondary">
            Selected: <span className="font-medium text-foreground">{list.data?.find((s) => s.id === value)?.label ?? "stamp"}</span>
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")}>
            Clear selection
          </Button>
        </div>
      )}

      {canManage && !disabled && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-dashed p-3">
          <div className="min-w-40 flex-1 space-y-1">
            <label htmlFor="stamp-label" className="text-xs font-medium text-text-secondary">
              New stamp label
            </label>
            <Input id="stamp-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Address seal" />
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            className="hidden"
            aria-label="Stamp image"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (!label.trim()) {
                showError("Enter a label for the stamp first.");
                e.target.value = "";
                return;
              }
              upload.mutate({ file, label: label.trim() });
            }}
          />
          <Button type="button" variant="outline" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
            {upload.isPending ? <Loader2 className="animate-spin" /> : <Upload />}
            Upload PNG/JPG
          </Button>
          <p className="w-full text-xs text-text-muted">Max 1 MB. A transparent PNG prints best (printed up to 250 × 100 px; a wide address seal reads best).</p>
        </div>
      )}
    </div>
  );
}
