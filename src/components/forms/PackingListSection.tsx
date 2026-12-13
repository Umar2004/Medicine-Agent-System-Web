"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowDown, ArrowUp, Check, CornerDownRight, Loader2, PenTool, Plus, Save, Stamp, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormField } from "@/components/forms/FormField";
import { ItemDescriptionCombobox, type ItemOption } from "@/components/forms/ItemDescriptionCombobox";
import { SignaturePicker } from "@/components/forms/SignaturePicker";
import { StampPicker } from "@/components/forms/StampPicker";
import { ErrorState } from "@/components/shared/ErrorState";
import { FormSheet } from "@/components/shared/FormSheet";
import { PdfButtons } from "@/components/shared/PdfButtons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { shipmentReferenceFor } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { packingListSchema, type PackingListInput, type PackingListSignStampInput } from "@/lib/validations/packing-lists";
import type { OrderDetail, PackingListDetail } from "@/types/entities";

const optionalNumber = { setValueAs: (v: unknown) => (v === "" || v === null || v === undefined ? null : Number(v)) };
type ProductOption = ItemOption;

type Line = PackingListInput["items"][number];

const emptyLine = (sharesCarton = false): Line => ({ cartonNo: "", sharesCarton, productId: null, description: "", packingDetails: "" });

/** The order's products, in PI order — the choices of the "Description of Item" picker (audit/08 §6.10). */
function productOptions(order: OrderDetail): ProductOption[] {
  const seen = new Map<string, string>();
  for (const i of [...order.items].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (!seen.has(i.productId)) seen.set(i.productId, [i.brandName, i.unit].filter(Boolean).join(" "));
  }
  return [...seen].map(([productId, label]) => ({ productId, label }));
}

/** A new list starts with one line per product; the user adds, groups, reorders and removes lines. */
function fromOrder(order: OrderDetail, options: ProductOption[]): PackingListInput {
  return {
    shipmentReference: "",
    totalCartons: "",
    containerInfo: "",
    grossWeightKg: null,
    netWeightKg: null,
    cbm: null,
    marks: order.marks ?? "",
    date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()),
    items: options.map((o) => ({ ...emptyLine(), productId: o.productId, description: o.label })),
  };
}

function fromList(pl: PackingListDetail): PackingListInput {
  return {
    shipmentReference: pl.shipmentReference ?? "",
    totalCartons: pl.totalCartons ?? "",
    containerInfo: pl.containerInfo ?? "",
    grossWeightKg: pl.grossWeightKg,
    netWeightKg: pl.netWeightKg,
    cbm: pl.cbm,
    marks: pl.marks ?? "",
    date: pl.date ?? "",
    items: pl.items.map((i, index) => ({
      cartonNo: i.cartonNo ?? "",
      sharesCarton: index > 0 && i.sharesCarton,
      productId: i.productId,
      description: i.description ?? "",
      packingDetails: i.packingDetails ?? "",
    })),
  };
}

/**
 * The carton group of line `index` (Phase 9a): its carton line and the sub-lines under it (`sharesCarton`).
 * Returns [first, last] indices.
 */
function groupOf(lines: Pick<Line, "sharesCarton">[], index: number): [number, number] {
  let start = index;
  while (start > 0 && lines[start]?.sharesCarton) start--;
  let end = start;
  while (end + 1 < lines.length && lines[end + 1]?.sharesCarton) end++;
  return [start, end];
}

/**
 * Section 1 of the Packing page (Phase 7): the order's packing list in the layout of the client's sample. Phase 9a:
 * the carton no. is typed ("1 - 2"), never calculated; "+" adds another product to the same carton(s) (a sub-line,
 * printed under one merged Carton No cell); the list has its own e-signature and company stamp. Saving never touches
 * stock. Editable from `confirmed` until the order is completed (`editable` decided by the page).
 */
export function PackingListSection({ order, editable }: { order: OrderDetail; editable: boolean }) {
  const queryClient = useQueryClient();
  const options = useMemo(() => productOptions(order), [order]);
  const listId = order.packingList?.id ?? null;
  const detailKey = ["packing-lists", "detail", listId];
  const [signSheet, setSignSheet] = useState<"signature" | "stamp" | null>(null);

  const existing = useQuery({
    queryKey: detailKey,
    queryFn: () => api.get<PackingListDetail>(`/api/packing-lists/${listId}`),
    enabled: !!listId,
  });
  const pl = listId ? (existing.data ?? null) : null;

  const form = useForm<PackingListInput>({ resolver: zodResolver(packingListSchema), defaultValues: fromOrder(order, options) });
  const { register, control, handleSubmit, reset, setValue, getValues, formState } = form;
  const { errors } = formState;
  const { fields, append, insert, remove, move } = useFieldArray({ control, name: "items" });
  const items = useWatch({ control, name: "items" });

  useEffect(() => {
    if (pl) reset(fromList(pl));
  }, [pl, reset]);

  const refresh = () => {
    for (const key of ["orders", "packing-lists", "invoices", "quotations"]) void queryClient.invalidateQueries({ queryKey: [key] });
  };

  const save = useMutation({
    mutationFn: (values: PackingListInput) =>
      listId
        ? api.put<PackingListDetail>(`/api/packing-lists/${listId}`, values)
        : api.post<PackingListDetail>("/api/packing-lists", { ...values, orderId: order.id }),
    onSuccess: (saved) => {
      toast.success(listId ? "Packing list saved" : "Packing list created");
      queryClient.setQueryData(["packing-lists", "detail", saved.id], saved);
      reset(fromList(saved));
      refresh();
    },
    onError: (err) => showError(errorMessage(err), "Could not save the packing list"),
  });

  const signStamp = useMutation({
    mutationFn: (body: PackingListSignStampInput) => api.patch<PackingListDetail>(`/api/packing-lists/${listId}`, body),
    onSuccess: (saved, body) => {
      // Only the sign/stamp fields changed — keep any unsaved line edits in the form.
      queryClient.setQueryData(["packing-lists", "detail", saved.id], (old: PackingListDetail | undefined) =>
        old ? { ...old, signatureId: saved.signatureId, stampId: saved.stampId, signature: saved.signature, stamp: saved.stamp, updatedAt: saved.updatedAt } : saved,
      );
      const what = body.signatureId !== undefined ? "E-signature" : "Company stamp";
      const removed = body.signatureId === null || body.stampId === null;
      toast.success(removed ? `${what} removed` : `${what} saved`);
      setSignSheet(null);
    },
    onError: (err) => showError(errorMessage(err), "Could not save"),
  });

  const removeList = useMutation({
    mutationFn: () => api.del<{ id: string }>(`/api/packing-lists/${listId}`),
    onSuccess: () => {
      toast.success("Packing list deleted");
      reset(fromOrder(order, options));
      refresh();
    },
    onError: (err) => showError(errorMessage(err)),
  });

  const lines = items ?? [];
  const missing = options.filter((o) => !lines.some((l) => l.productId === o.productId));
  const printedNumber = order.activeInvoice?.invoiceNumber ?? order.orderNumber;
  const itemErrors = errors.items;

  /** Move a whole carton group past the previous / next group (react-hook-form `move`, one line at a time). */
  const moveGroup = (index: number, direction: -1 | 1) => {
    const all = getValues("items");
    const [start, end] = groupOf(all, index);
    if (direction === -1) {
      if (start === 0) return;
      const [prevStart] = groupOf(all, start - 1);
      for (let i = 0; i < start - prevStart; i++) move(prevStart, end);
    } else {
      if (end === all.length - 1) return;
      const [, nextEnd] = groupOf(all, end + 1);
      for (let i = 0; i < end - start + 1; i++) move(start, nextEnd);
    }
  };

  const removeLine = async (index: number) => {
    const all = getValues("items");
    if (all[index]?.sharesCarton) {
      remove(index);
      return;
    }
    const [start, end] = groupOf(all, index);
    const subLines = end - start;
    if (subLines > 0) {
      const ok = await confirmDanger({
        title: `Remove this carton and its ${subLines + 1} products?`,
        text: "The carton line and every product packed in it are removed from the list.",
      });
      if (!ok) return;
    }
    remove(Array.from({ length: subLines + 1 }, (_, i) => start + i));
  };

  if (listId && existing.isLoading) return <Skeleton className="h-80 w-full" />;
  if (listId && existing.isError) return <ErrorState error={existing.error} />;

  return (
    <form onSubmit={handleSubmit((v) => save.mutate(v))} noValidate className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">1. Packing list</h2>
          <p className="text-sm text-text-secondary">
            {pl
              ? `Last saved ${formatDate(pl.updatedAt)}${pl.invoiceNumber ? ` · Printed for invoice ${pl.invoiceNumber}` : ""}`
              : "Not saved yet — one line per product to start with; add, group or reorder lines as packed."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pl && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!editable}
                onClick={() => setSignSheet("signature")}
                title={pl.signature ? `E-signature: ${pl.signature.label}` : "Add an e-signature to the packing list"}
              >
                {pl.signature ? <Check className="text-success-text" /> : <PenTool />}
                {pl.signature ? `E-signature: ${pl.signature.label}` : "E-signature"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!editable}
                onClick={() => setSignSheet("stamp")}
                title={pl.stamp ? `Company stamp: ${pl.stamp.label}` : "Add the company stamp to the packing list"}
              >
                {pl.stamp ? <Check className="text-success-text" /> : <Stamp />}
                {pl.stamp ? `Stamp: ${pl.stamp.label}` : "Company stamp"}
              </Button>
              <PdfButtons path={`/api/packing-lists/${pl.id}/pdf`} label="Packing list PDF" />
            </>
          )}
          {editable && pl && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-destructive hover:text-destructive"
              aria-label="Delete packing list"
              disabled={removeList.isPending}
              onClick={async () => {
                if (await confirmDanger({ title: "Delete this packing list?", text: "Batches and stock are not affected." }))
                  removeList.mutate();
              }}
            >
              <Trash2 />
            </Button>
          )}
          {editable && (
            <Button type="submit" disabled={save.isPending || (!!pl && !formState.isDirty)}>
              {save.isPending ? <Loader2 className="animate-spin" /> : <Save />}
              Save packing list
            </Button>
          )}
        </div>
      </div>

      <fieldset disabled={!editable} className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cartons</CardTitle>
            <p className="text-xs text-text-muted">
              Type the carton number as packed (e.g. 1 - 2, 3, 15-20). Use + to add another product packed in the same
              carton. Pick a product of this order, or type any other item as free text.
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="text-xs text-text-secondary">
                  <tr className="border-b">
                    <th className="w-36 py-2 pr-2 text-left font-medium">Carton No</th>
                    <th className="py-2 pr-2 text-left font-medium">Description of item</th>
                    <th className="w-64 py-2 pr-2 text-left font-medium">Packing details</th>
                    <th className="w-36" />
                  </tr>
                </thead>
                <tbody>
                  {fields.map((field, index) => {
                    const err = Array.isArray(itemErrors) ? itemErrors[index] : undefined;
                    const line = lines[index];
                    const sub = !!line?.sharesCarton;
                    const [gStart, gEnd] = groupOf(lines, index);
                    const groupCount = gEnd - gStart + 1;
                    const canUp = sub ? index - 1 > gStart : gStart > 0;
                    const canDown = sub ? index < gEnd : gEnd < fields.length - 1;
                    return (
                      <tr key={field.id} className={sub ? "align-top" : "border-t align-top first:border-t-0"}>
                        <td className="py-1.5 pr-2">
                          {sub ? (
                            <span className="flex h-9 items-center gap-1 pl-2 text-xs text-text-muted">
                              <CornerDownRight className="size-3.5" />
                              same carton
                            </span>
                          ) : (
                            <>
                              <Input
                                className="font-mono"
                                placeholder="1 - 2"
                                maxLength={50}
                                aria-label={`Carton No, line ${index + 1}`}
                                aria-invalid={!!err?.cartonNo || undefined}
                                {...register(`items.${index}.cartonNo`)}
                              />
                              {err?.cartonNo && <p className="mt-1 text-xs text-destructive">{err.cartonNo.message}</p>}
                            </>
                          )}
                        </td>
                        <td className={sub ? "py-1.5 pr-2 pl-6" : "py-1.5 pr-2"}>
                          <Controller
                            control={control}
                            name={`items.${index}.description`}
                            render={({ field: f }) => (
                              <ItemDescriptionCombobox
                                value={f.value ?? ""}
                                productId={line?.productId ?? null}
                                options={options}
                                disabled={!editable}
                                invalid={!!err?.description}
                                ariaLabel={`Description of item, line ${index + 1}`}
                                onChange={(next) => {
                                  f.onChange(next.description);
                                  setValue(`items.${index}.productId`, next.productId, { shouldDirty: true });
                                }}
                              />
                            )}
                          />
                          {err?.description && <p className="mt-1 text-xs text-destructive">{err.description.message}</p>}
                        </td>
                        <td className="py-1.5 pr-2">
                          <Input
                            className="font-mono"
                            placeholder="(10X1)X10CTN=100 CTN"
                            aria-label={`Packing details, line ${index + 1}`}
                            {...register(`items.${index}.packingDetails`)}
                          />
                        </td>
                        <td className="py-1.5">
                          <div className="flex justify-end">
                            {!sub && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Add another product to this carton, line ${index + 1}`}
                                title="Add another product to this carton"
                                onClick={() => insert(gEnd + 1, emptyLine(true))}
                              >
                                <Plus />
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move line ${index + 1} up`}
                              disabled={!canUp}
                              onClick={() => (sub ? move(index, index - 1) : moveGroup(index, -1))}
                            >
                              <ArrowUp />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move line ${index + 1} down`}
                              disabled={!canDown}
                              onClick={() => (sub ? move(index, index + 1) : moveGroup(index, 1))}
                            >
                              <ArrowDown />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-destructive hover:text-destructive"
                              aria-label={`Remove line ${index + 1}`}
                              onClick={() => void removeLine(index)}
                              disabled={!sub && groupCount === fields.length}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!Array.isArray(itemErrors) && itemErrors?.message && <p className="text-sm text-destructive">{itemErrors.message}</p>}
            <Button type="button" variant="outline" onClick={() => append(emptyLine())}>
              <Plus />
              Add line
            </Button>

            {missing.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm" role="status">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" />
                <span>
                  <span className="font-medium">Not on the packing list:</span> {missing.map((m) => m.label).join(", ")}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Shipment summary</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-4">
            <FormField
              label="Shipment reference"
              htmlFor="shipmentReference"
              error={errors.shipmentReference?.message}
              hint={`Leave empty to print “${shipmentReferenceFor(printedNumber)}”. When the invoice is created, an empty or default reference becomes AIR SHIPMENT {invoice no.}.`}
              className="md:col-span-2"
            >
              <Input id="shipmentReference" placeholder={shipmentReferenceFor(printedNumber)} {...register("shipmentReference")} />
            </FormField>
            <FormField label="Date" htmlFor="date" error={errors.date?.message}>
              <Input id="date" type="date" {...register("date")} />
            </FormField>
            <FormField label="Marks" htmlFor="marks" error={errors.marks?.message}>
              <Input id="marks" placeholder="e.g. APP/Solomon Islands" {...register("marks")} />
            </FormField>
            <FormField label="Total number of cartons" htmlFor="totalCartons" error={errors.totalCartons?.message}>
              <Input id="totalCartons" placeholder="e.g. 2800CTN" {...register("totalCartons")} />
            </FormField>
            <FormField label="Container info" htmlFor="containerInfo" error={errors.containerInfo?.message} className="md:col-span-3">
              <Input id="containerInfo" placeholder="e.g. Stuffed in 40HQ - Container (Full container)" {...register("containerInfo")} />
            </FormField>
            <FormField label="Gross weight (kg)" htmlFor="grossWeightKg" error={errors.grossWeightKg?.message}>
              <Input id="grossWeightKg" type="number" min={0} step="0.01" className="font-mono" {...register("grossWeightKg", optionalNumber)} />
            </FormField>
            <FormField label="Net weight (kg)" htmlFor="netWeightKg" error={errors.netWeightKg?.message}>
              <Input id="netWeightKg" type="number" min={0} step="0.01" className="font-mono" {...register("netWeightKg", optionalNumber)} />
            </FormField>
            <FormField label="CBM" htmlFor="cbm" error={errors.cbm?.message}>
              <Input id="cbm" type="number" min={0} step="0.01" className="font-mono" {...register("cbm", optionalNumber)} />
            </FormField>
          </CardContent>
        </Card>
      </fieldset>

      {pl && editable && (
        <SignStampSheet
          kind={signSheet}
          onOpenChange={(open) => !open && setSignSheet(null)}
          current={signSheet === "stamp" ? pl.stampId : pl.signatureId}
          isPending={signStamp.isPending}
          onSave={(id) => signStamp.mutate(signSheet === "stamp" ? { stampId: id } : { signatureId: id })}
        />
      )}
    </form>
  );
}

/**
 * Phase 9a: the packing list's own e-signature / company stamp. Saved on the list only (`PATCH`); "Remove" clears it.
 * Rendered outside the main form's submit flow (FormSheet has its own form id).
 */
function SignStampSheet({
  kind,
  onOpenChange,
  current,
  isPending,
  onSave,
}: {
  kind: "signature" | "stamp" | null;
  onOpenChange: (open: boolean) => void;
  current: string | null;
  isPending: boolean;
  onSave: (id: string | null) => void;
}) {
  const [value, setValue] = useState(current ?? "");
  useEffect(() => {
    if (kind) setValue(current ?? "");
  }, [kind, current]);
  const isStamp = kind === "stamp";

  return (
    <FormSheet
      open={kind !== null}
      onOpenChange={onOpenChange}
      title={isStamp ? "Company stamp on the packing list" : "E-signature on the packing list"}
      description={
        isStamp
          ? "Printed left of the signature on this packing list only."
          : "Printed bottom-right on this packing list only. Pick one of your own signatures."
      }
      formId={isStamp ? "packing-stamp-form" : "packing-signature-form"}
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!value) {
          showError(isStamp ? "Pick a stamp, or use Remove." : "Pick a signature, or use Remove.");
          return;
        }
        onSave(value);
      }}
      submitLabel={isStamp ? "Save stamp" : "Save signature"}
      isPending={isPending}
    >
      {isStamp ? <StampPicker value={value} onChange={setValue} /> : <SignaturePicker value={value} onChange={setValue} />}
      {current && (
        <Button
          type="button"
          variant="outline"
          className="text-destructive hover:text-destructive"
          disabled={isPending}
          onClick={() => onSave(null)}
        >
          <Trash2 />
          {isStamp ? "Remove stamp from the packing list" : "Remove signature from the packing list"}
        </Button>
      )}
    </FormSheet>
  );
}
