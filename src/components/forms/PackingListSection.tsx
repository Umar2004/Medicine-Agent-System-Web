"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowDown, ArrowUp, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useMemo } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormField } from "@/components/forms/FormField";
import { ErrorState } from "@/components/shared/ErrorState";
import { PdfButtons } from "@/components/shared/PdfButtons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { shipmentReferenceFor } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { packingListSchema, type PackingListInput } from "@/lib/validations/packing-lists";
import type { OrderDetail, PackingListDetail } from "@/types/entities";

const optionalNumber = { setValueAs: (v: unknown) => (v === "" || v === null || v === undefined ? null : Number(v)) };
const OTHER = "__other";

interface ProductOption {
  productId: string;
  label: string;
}

type Line = PackingListInput["items"][number];

const emptyLine = (): Line => ({ cartonStart: null, cartonEnd: null, productId: null, description: "", packingDetails: "" });

/** The order's products, in PI order — the choices of the "Description of Item" picker (audit/08 §6.10). */
function productOptions(order: OrderDetail): ProductOption[] {
  const seen = new Map<string, string>();
  for (const i of [...order.items].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (!seen.has(i.productId)) seen.set(i.productId, [i.brandName, i.unit].filter(Boolean).join(" "));
  }
  return [...seen].map(([productId, label]) => ({ productId, label }));
}

/** A new list starts with one line per product; the user adds, splits, reorders and removes lines. */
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
    items: pl.items.map((i) => ({
      cartonStart: i.cartonStart,
      cartonEnd: i.cartonEnd,
      productId: i.productId,
      description: i.description ?? "",
      packingDetails: i.packingDetails ?? "",
    })),
  };
}

const cartonCount = (l: Pick<Line, "cartonStart" | "cartonEnd">) =>
  l.cartonStart !== null && l.cartonEnd !== null && l.cartonEnd >= l.cartonStart ? l.cartonEnd - l.cartonStart + 1 : null;

/**
 * Section 1 of the Packing page (Phase 7): the order's packing list in the layout of the client's sample — carton
 * ranges, item picked from the order's products (or "Other item"), packing details, then the typed summary. Saving
 * never touches stock. Editable from `confirmed` until the order is completed (`editable` decided by the page).
 */
export function PackingListSection({ order, editable }: { order: OrderDetail; editable: boolean }) {
  const queryClient = useQueryClient();
  const options = useMemo(() => productOptions(order), [order]);
  const labelOf = useMemo(() => new Map(options.map((o) => [o.productId, o.label])), [options]);
  const listId = order.packingList?.id ?? null;
  const detailKey = ["packing-lists", "detail", listId];

  const existing = useQuery({
    queryKey: detailKey,
    queryFn: () => api.get<PackingListDetail>(`/api/packing-lists/${listId}`),
    enabled: !!listId,
  });
  const pl = listId ? (existing.data ?? null) : null;

  const form = useForm<PackingListInput>({ resolver: zodResolver(packingListSchema), defaultValues: fromOrder(order, options) });
  const { register, control, handleSubmit, reset, setValue, getValues, formState } = form;
  const { errors } = formState;
  const { fields, append, remove, move } = useFieldArray({ control, name: "items" });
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

  const removeList = useMutation({
    mutationFn: () => api.del<{ id: string }>(`/api/packing-lists/${listId}`),
    onSuccess: () => {
      toast.success("Packing list deleted");
      reset(fromOrder(order, options));
      refresh();
    },
    onError: (err) => showError(errorMessage(err)),
  });

  const totalFromRanges = (items ?? []).reduce((sum, l) => sum + (cartonCount(l) ?? 0), 0);
  const missing = options.filter((o) => !(items ?? []).some((l) => l.productId === o.productId));
  const printedNumber = order.activeInvoice?.invoiceNumber ?? order.orderNumber;
  const itemErrors = errors.items;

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
              : "Not saved yet — one line per product to start with; add, split or reorder lines as packed."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pl && <PdfButtons path={`/api/packing-lists/${pl.id}/pdf`} label="Packing list PDF" />}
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
              Pick the item from this order, or “Other item” for free text. The same product can be on several lines.
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="text-xs text-text-secondary">
                  <tr className="border-b">
                    <th className="w-24 py-2 pr-2 text-left font-medium">From CTN</th>
                    <th className="w-24 py-2 pr-2 text-left font-medium">To CTN</th>
                    <th className="py-2 pr-2 text-left font-medium">Description of item</th>
                    <th className="w-64 py-2 pr-2 text-left font-medium">Packing details</th>
                    <th className="w-28" />
                  </tr>
                </thead>
                <tbody>
                  {fields.map((field, index) => {
                    const err = Array.isArray(itemErrors) ? itemErrors[index] : undefined;
                    const line = items?.[index];
                    const count = line ? cartonCount(line) : null;
                    return (
                      <tr key={field.id} className="align-top">
                        <td className="py-1.5 pr-2">
                          <Input
                            type="number"
                            min={1}
                            className="font-mono"
                            aria-label={`From carton, line ${index + 1}`}
                            {...register(`items.${index}.cartonStart`, optionalNumber)}
                          />
                        </td>
                        <td className="py-1.5 pr-2">
                          <Input
                            type="number"
                            min={1}
                            className="font-mono"
                            aria-label={`To carton, line ${index + 1}`}
                            aria-invalid={!!err?.cartonEnd || undefined}
                            {...register(`items.${index}.cartonEnd`, optionalNumber)}
                          />
                          {err?.cartonEnd && <p className="mt-1 text-xs text-destructive">{err.cartonEnd.message}</p>}
                        </td>
                        <td className="space-y-1.5 py-1.5 pr-2">
                          <Controller
                            control={control}
                            name={`items.${index}.productId`}
                            render={({ field: f }) => (
                              <Select
                                value={f.value ?? OTHER}
                                onValueChange={(v) => {
                                  const productId = v === OTHER ? null : v;
                                  f.onChange(productId);
                                  // Picking a product fills the printed text (still editable).
                                  if (productId) {
                                    setValue(`items.${index}.description`, labelOf.get(productId) ?? "", { shouldDirty: true, shouldValidate: true });
                                  }
                                }}
                                disabled={!editable}
                              >
                                <SelectTrigger className="w-full" aria-label={`Item, line ${index + 1}`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {options.map((o) => (
                                    <SelectItem key={o.productId} value={o.productId}>
                                      {o.label}
                                    </SelectItem>
                                  ))}
                                  <SelectItem value={OTHER}>Other item (free text)</SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                          />
                          <Input
                            aria-label={`Description, line ${index + 1}`}
                            placeholder="Printed description"
                            aria-invalid={!!err?.description || undefined}
                            {...register(`items.${index}.description`)}
                          />
                          {err?.description && <p className="text-xs text-destructive">{err.description.message}</p>}
                        </td>
                        <td className="py-1.5 pr-2">
                          <Input
                            className="font-mono"
                            placeholder="(10X1)X10CTN=100 CTN"
                            aria-label={`Packing details, line ${index + 1}`}
                            {...register(`items.${index}.packingDetails`)}
                          />
                          {count !== null && (
                            <p className="mt-1 text-xs text-text-muted">
                              {count.toLocaleString()} carton{count === 1 ? "" : "s"}
                            </p>
                          )}
                        </td>
                        <td className="py-1.5">
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move line ${index + 1} up`}
                              disabled={index === 0}
                              onClick={() => move(index, index - 1)}
                            >
                              <ArrowUp />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move line ${index + 1} down`}
                              disabled={index === fields.length - 1}
                              onClick={() => move(index, index + 1)}
                            >
                              <ArrowDown />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-destructive hover:text-destructive"
                              aria-label={`Remove line ${index + 1}`}
                              onClick={() => remove(index)}
                              disabled={fields.length === 1}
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
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                // A new line continues the carton numbering of the last one.
                const last = getValues("items").at(-1);
                const next = last?.cartonEnd ?? null;
                append({ ...emptyLine(), cartonStart: next === null ? null : next + 1 });
              }}
            >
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
            <FormField
              label="Total number of cartons"
              htmlFor="totalCartons"
              error={errors.totalCartons?.message}
              hint={totalFromRanges > 0 ? `Carton ranges add up to ${totalFromRanges.toLocaleString()}` : undefined}
            >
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
    </form>
  );
}
