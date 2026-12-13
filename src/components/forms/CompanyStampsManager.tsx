"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Stamp, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import type { CompanyStamp } from "@/types/entities";

/**
 * Phase 9a follow-up 2: the stamps (address seals) of ONE company, managed in its company form on the Companies page —
 * list, upload (label + PNG/JPG), delete. Every call names `companyId` (the company being edited, not the top-bar
 * company); upload / delete are owner-only on the server, as the Companies page is.
 */
export function CompanyStampsManager({ companyId, companyName }: { companyId: string; companyName: string }) {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState("");
  const query = `companyId=${encodeURIComponent(companyId)}`;

  const list = useQuery({
    queryKey: ["stamps", companyId],
    queryFn: () => api.get<CompanyStamp[]>(`/api/stamps?${query}`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["stamps"] });

  const upload = useMutation({
    mutationFn: ({ file, label: l }: { file: File; label: string }) => {
      const body = new FormData();
      body.set("file", file);
      body.set("label", l);
      return api.upload<CompanyStamp>(`/api/stamps/upload?${query}`, body);
    },
    onSuccess: () => {
      toast.success("Stamp uploaded");
      setLabel("");
      if (fileRef.current) fileRef.current.value = "";
      void refresh();
    },
    onError: (err) => showError(errorMessage(err), "Upload failed"),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.del<{ id: string }>(`/api/stamps/${id}?${query}`),
    onSuccess: () => {
      toast.success("Stamp removed");
      void refresh();
    },
    onError: (err) => showError(errorMessage(err)),
  });

  return (
    <div className="space-y-3 rounded-lg border p-3">
      {list.isError && <p className="text-sm text-destructive">{errorMessage(list.error)}</p>}
      {list.isPending ? (
        <p className="text-sm text-text-muted">Loading stamps…</p>
      ) : list.data?.length ? (
        <ul className="space-y-2">
          {list.data.map((stamp) => (
            <li key={stamp.id} className="flex items-center gap-3">
              <span className="flex h-12 w-28 shrink-0 items-center justify-center overflow-hidden rounded bg-paper ring-1 ring-border">
                {stamp.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
                  <img src={stamp.url} alt={stamp.label} className="max-h-12 max-w-28 object-contain" />
                ) : (
                  <Stamp className="size-5 text-text-muted" />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{stamp.label}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-destructive hover:text-destructive"
                aria-label={`Delete stamp ${stamp.label}`}
                disabled={remove.isPending}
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
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-secondary">No stamp for {companyName} yet.</p>
      )}

      <div className="flex flex-wrap items-end gap-2 border-t pt-3">
        <div className="min-w-40 flex-1 space-y-1">
          <label htmlFor="stamp-label" className="text-xs font-medium text-text-secondary">
            New stamp label
          </label>
          <Input
            id="stamp-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            // Inside the company form: Enter must not save the company.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            placeholder="e.g. Address seal"
          />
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
        <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
          {upload.isPending ? <Loader2 className="animate-spin" /> : <Upload />}
          Upload PNG/JPG
        </Button>
        <p className="w-full text-xs text-text-muted">
          Max 1 MB. Printed centred in the footer of proforma invoices, invoices and packing lists, up to 250 × 100 px — a
          wide address seal on a transparent PNG reads best. Every user of the company can pick it on their documents; only
          the owner can add or delete stamps.
        </p>
      </div>
    </div>
  );
}
