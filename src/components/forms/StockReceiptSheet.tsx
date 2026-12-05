"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormField } from "@/components/forms/FormField";
import { SupplierFormSheet } from "@/components/forms/SupplierFormSheet";
import { EntityCombobox } from "@/components/shared/EntityCombobox";
import { FormSheet } from "@/components/shared/FormSheet";
import { PriceTypeToggle } from "@/components/shared/PriceTypeToggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/hooks/use-permissions";
import { showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import {
  stockReceiptCreateSchema,
  stockReceiptCreateWithCostSchema,
  type StockReceiptCreateInput,
  type StockReceiptRowInput,
} from "@/lib/validations/stock-receipts";
import type { Product, ReceivableOrder, StockReceipt, SupplierOption } from "@/types/entities";

/** Date → the value a <input type="datetime-local"> shows (local time, minutes). */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const emptyRow: StockReceiptRowInput = { productId: "", quantity: Number.NaN, costPriceLkr: null, costPriceType: "" };

function toFormValues(receipt: StockReceipt | null | undefined, defaults: StockReceiptDefaults): StockReceiptCreateInput {
  if (receipt) {
    return {
      supplierId: receipt.supplierId,
      receivedAt: toLocalInput(new Date(receipt.receivedAt)),
      notes: receipt.notes ?? "",
      rows: [
        {
          productId: receipt.productId,
          quantity: receipt.quantityReceived,
          // Cost is changed on the receipt page (its own action); kept here only so the form validates.
          costPriceLkr: receipt.costPriceLkr ?? null,
          costPriceType: receipt.costPriceType ?? "",
        },
      ],
    };
  }
  return {
    supplierId: "",
    receivedAt: toLocalInput(new Date()),
    notes: "",
    rows: [{ ...emptyRow, productId: defaults.productId ?? "" }],
  };
}

export interface StockReceiptDefaults {
  /** Prefill (and lock) the first product row — e.g. opened from a product page. */
  productId?: string;
  /** Pre-fill the rows with this PI's shortfall (opened from a confirmed PI). The receipts are not linked to it. */
  orderId?: string;
}

/**
 * "Receive stock" (audit/09 §1.3): one delivery (supplier, received date & time, note) with a row per product.
 * Each row becomes one GRN. Beside each product the sheet shows how much is still needed: what all confirmed PIs
 * ordered minus the stock already on hand (unbatched + batches).
 * Cost per unit (LKR) + wholesale/retail per row (Phase 6): shown and required only with `manage_cost_prices`;
 * others save without it and the receipt shows "Cost missing".
 * Edit mode handles a single receipt; once stock from it has been drawn only the date and note can change. The cost
 * is edited on the receipt page, not here.
 */
export function StockReceiptSheet({
  open,
  onOpenChange,
  receipt,
  defaults = {},
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this receipt (create when absent). */
  receipt?: StockReceipt | null;
  defaults?: StockReceiptDefaults;
  onSaved?: () => void;
}) {
  const isEdit = !!receipt;
  const drawn = !!receipt && receipt.quantityRemaining < receipt.quantityReceived;
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canAddSupplier = can("manage_suppliers") || can("receive_stock");
  // Cost columns on new deliveries only (edit mode changes the cost on the receipt page).
  const withCost = can("manage_cost_prices") && !isEdit;
  const [supplierSheetOpen, setSupplierSheetOpen] = useState(false);

  const { register, control, handleSubmit, reset, setValue, formState } = useForm<StockReceiptCreateInput>({
    resolver: zodResolver(withCost ? stockReceiptCreateWithCostSchema : stockReceiptCreateSchema),
    defaultValues: toFormValues(receipt, defaults),
  });
  const { errors } = formState;
  const { fields, append, remove, replace } = useFieldArray({ control, name: "rows" });
  const rows = useWatch({ control, name: "rows" });

  // Fill-from-order happens once per opening for a default order (after the options load).
  const prefilledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open) return;
    reset(toFormValues(receipt, defaults));
    prefilledFor.current = null;
    // `defaults` is a fresh object on each render of the parent; its fields are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, receipt, reset, defaults.productId, defaults.orderId]);

  const products = useQuery({
    queryKey: ["products", "options"],
    queryFn: () => api.list<Product>("/api/products", { pageSize: 200, sortBy: "brandName" }),
    enabled: open,
    staleTime: 60_000,
  });
  const suppliers = useQuery({
    queryKey: ["suppliers", "options"],
    queryFn: () => api.get<SupplierOption[]>("/api/suppliers/options"),
    enabled: open,
    staleTime: 60_000,
  });
  const orderOptions = useQuery({
    queryKey: ["stock-receipts", "order-options"],
    queryFn: () => api.get<ReceivableOrder[]>("/api/stock-receipts/order-options"),
    enabled: open && !drawn,
    staleTime: 30_000,
  });

  const productById = useMemo(() => new Map((products.data?.data ?? []).map((p) => [p.id, p])), [products.data]);
  const productOptions = useMemo(
    () => (products.data?.data ?? []).map((p) => ({ value: p.id, label: p.brandName, hint: p.productNumber })),
    [products.data],
  );
  const supplierOptions = useMemo(
    () => (suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.supplierNumber })),
    [suppliers.data],
  );

  /**
   * Demand per product: quantity ordered on confirmed PIs (batches not yet assigned, so none of it has left stock),
   * and how many PIs that is.
   */
  const demandByProduct = useMemo(() => {
    const map = new Map<string, { ordered: number; orders: string[] }>();
    for (const o of orderOptions.data ?? []) {
      for (const l of o.lines) {
        const d = map.get(l.productId) ?? { ordered: 0, orders: [] };
        d.ordered += l.ordered;
        d.orders.push(o.orderNumber);
        map.set(l.productId, d);
      }
    }
    return map;
  }, [orderOptions.data]);

  // Opened from a PI: rows = its products that are short (ordered − stock on hand), once orders and stock load.
  // Plain deliveries — no order link; stock is shared.
  useEffect(() => {
    const data = orderOptions.data;
    if (!open || isEdit || !defaults.orderId || !data || !products.data || prefilledFor.current === defaults.orderId) return;
    prefilledFor.current = defaults.orderId;
    const order = data.find((o) => o.id === defaults.orderId);
    if (!order) return;
    const short = order.lines
      .map((l) => ({
        ...emptyRow,
        productId: l.productId,
        quantity: l.ordered - (productById.get(l.productId)?.totalStock ?? 0),
      }))
      .filter((r) => r.quantity > 0);
    if (short.length === 0) toast.info(`There is already enough stock for ${order.orderNumber}`);
    else replace(short);
  }, [open, isEdit, defaults.orderId, orderOptions.data, products.data, productById, replace]);

  const save = useMutation({
    /** Resolves to the number of receipts written. */
    mutationFn: async (values: StockReceiptCreateInput): Promise<number> => {
      const receivedAt = new Date(values.receivedAt).toISOString();
      if (isEdit) {
        const [row] = values.rows;
        await api.put<StockReceipt>(`/api/stock-receipts/${receipt.id}`, {
          productId: row.productId,
          quantity: row.quantity,
          supplierId: values.supplierId,
          receivedAt,
          notes: values.notes,
        });
        return 1;
      }
      const res = await api.post<{ receipts: { receiptNumber: string; costMissing: boolean }[] }>("/api/stock-receipts", {
        ...values,
        rows: values.rows.map((r) => (withCost ? r : { ...r, costPriceLkr: null, costPriceType: "" })),
        receivedAt,
      });
      return res.receipts.length;
    },
    onSuccess: (n) => {
      if (isEdit) toast.success(`${receipt.receiptNumber} updated`);
      else toast.success(n === 1 ? "Delivery recorded" : `${n} receipts recorded`);
      if (!isEdit && !withCost) toast.info("Saved without cost — someone with the cost permission can add it later.");
      for (const key of ["stock-receipts", "products", "orders", "dashboard"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      onSaved?.();
      onOpenChange(false);
    },
    onError: (err) => showError(errorMessage(err)),
  });

  const lockedProduct = !isEdit ? defaults.productId : undefined;
  const totalQty = (rows ?? []).reduce((sum, r) => sum + (Number.isFinite(r.quantity) ? r.quantity : 0), 0);

  return (
    <>
      <FormSheet
        open={open}
        onOpenChange={onOpenChange}
        wide
        title={isEdit ? `Edit ${receipt.receiptNumber}` : "Receive stock"}
        description={
          isEdit
            ? drawn
              ? "Stock from this delivery has been used — only the date and note can change."
              : "Nothing has been used from this delivery yet, so everything can change."
            : withCost
              ? "Type the delivery from the warehouse book, with the cost per unit. Each row gets its own GRN. Batch number and dates come later, at packing."
              : "Record what arrived from the supplier. Each row gets its own GRN. Batch number and dates come later, at packing."
        }
        formId="stock-receipt-form"
        onSubmit={handleSubmit((values) => save.mutate(values))}
        submitLabel={isEdit ? "Save changes" : "Save delivery"}
        isPending={save.isPending}
      >
        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <FormField label="Supplier" htmlFor="supplierId" error={errors.supplierId?.message} required>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Controller
                  control={control}
                  name="supplierId"
                  render={({ field }) => (
                    <EntityCombobox
                      id="supplierId"
                      value={field.value}
                      onChange={field.onChange}
                      options={supplierOptions}
                      placeholder={suppliers.isLoading ? "Loading suppliers…" : "Search suppliers…"}
                      disabled={drawn}
                      invalid={!!errors.supplierId}
                      emptyAction={
                        canAddSupplier && !drawn
                          ? { label: "Add a new supplier", onSelect: () => setSupplierSheetOpen(true) }
                          : undefined
                      }
                    />
                  )}
                />
              </div>
              {canAddSupplier && !drawn && (
                <Button type="button" variant="outline" onClick={() => setSupplierSheetOpen(true)}>
                  <Plus />
                  New supplier
                </Button>
              )}
            </div>
          </FormField>

          <FormField label="Received date & time" htmlFor="receivedAt" error={errors.receivedAt?.message} required>
            <Input id="receivedAt" type="datetime-local" className="w-60" {...register("receivedAt")} />
          </FormField>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="text-sm font-medium">Products</span>
            </div>
            {drawn && (
              <span className="flex items-center gap-1 text-xs text-text-muted">
                <Lock className="size-3" />
                Can&apos;t change — stock has been used from this delivery
              </span>
            )}
          </div>

          <div className="overflow-x-auto rounded-md border">
            <table className={withCost ? "w-full min-w-[1040px] text-sm" : "w-full min-w-[760px] text-sm"}>
              <thead className="bg-muted text-xs text-text-secondary">
                <tr>
                  <th className="px-2 py-1.5 text-left font-medium">Product *</th>
                  <th className="w-56 px-2 py-1.5 text-left font-medium">Needed</th>
                  <th className="w-32 px-2 py-1.5 text-left font-medium">Quantity *</th>
                  <th className="w-20 px-2 py-1.5 text-left font-medium">Unit</th>
                  {withCost && (
                    <>
                      <th className="w-36 px-2 py-1.5 text-left font-medium text-warning-text" title="Internal — not printed">
                        Cost / unit (LKR) *
                      </th>
                      <th className="w-44 px-2 py-1.5 text-left font-medium text-warning-text">Wholesale / Retail *</th>
                    </>
                  )}
                  {!isEdit && <th className="w-10" />}
                </tr>
              </thead>
              <tbody>
                {fields.map((field, index) => {
                  const rowErr = errors.rows?.[index];
                  const row = rows?.[index];
                  const productId = row?.productId ?? "";
                  const product = productById.get(productId);
                  const locked = drawn || (index === 0 && !!lockedProduct);
                  const demand = demandByProduct.get(productId);
                  const inStock = product?.totalStock ?? 0;
                  const needed = demand ? Math.max(0, demand.ordered - inStock) : 0;
                  return (
                    <tr key={field.id} className="border-t align-top">
                      <td className="px-2 py-1.5">
                        <Controller
                          control={control}
                          name={`rows.${index}.productId`}
                          render={({ field: f }) => (
                            <EntityCombobox
                              value={f.value}
                              onChange={f.onChange}
                              options={productOptions}
                              placeholder={products.isLoading ? "Loading products…" : "Search products…"}
                              disabled={locked}
                              invalid={!!rowErr?.productId}
                            />
                          )}
                        />
                        {rowErr?.productId && <p className="mt-1 text-xs text-destructive">{rowErr.productId.message}</p>}
                      </td>
                      <td className="px-2 py-1.5 pt-2.5 text-xs">
                        {!productId ? (
                          <span className="text-text-muted">—</span>
                        ) : !demand ? (
                          <span className="text-text-muted">No confirmed PI needs it</span>
                        ) : (
                          <div title={demand.orders.join(", ")}>
                            <span
                              className={
                                needed > 0 ? "font-mono text-sm font-medium text-warning-text" : "font-mono text-sm text-success-text"
                              }
                            >
                              {needed > 0 ? needed.toLocaleString() : "Covered"}
                            </span>
                            <div className="text-text-muted">
                              {demand.ordered.toLocaleString()} ordered on {demand.orders.length} PI
                              {demand.orders.length === 1 ? "" : "s"} · {inStock.toLocaleString()} in stock
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          type="number"
                          min={1}
                          step={1}
                          inputMode="numeric"
                          className="font-mono"
                          aria-label={`Quantity, row ${index + 1}`}
                          aria-invalid={!!rowErr?.quantity || undefined}
                          disabled={drawn}
                          {...register(`rows.${index}.quantity`, { valueAsNumber: true })}
                        />
                        {rowErr?.quantity && <p className="mt-1 text-xs text-destructive">{rowErr.quantity.message}</p>}
                      </td>
                      <td className="px-2 py-1.5 pt-3 text-text-secondary">{product?.unit ?? "—"}</td>
                      {withCost && (
                        <>
                          <td className="px-2 py-1.5">
                            <Input
                              type="number"
                              min={0}
                              step="0.01"
                              inputMode="decimal"
                              className="font-mono"
                              aria-label={`Cost per unit in LKR, row ${index + 1}`}
                              aria-invalid={!!rowErr?.costPriceLkr || undefined}
                              {...register(`rows.${index}.costPriceLkr`, {
                                setValueAs: (v: unknown) => (v === "" || v === null || v === undefined ? null : Number(v)),
                              })}
                            />
                            {rowErr?.costPriceLkr && (
                              <p className="mt-1 text-xs text-destructive">{rowErr.costPriceLkr.message}</p>
                            )}
                          </td>
                          <td className="px-2 py-1.5">
                            <Controller
                              control={control}
                              name={`rows.${index}.costPriceType`}
                              render={({ field: f }) => (
                                <PriceTypeToggle
                                  value={f.value}
                                  onChange={f.onChange}
                                  label={`Price type, row ${index + 1}`}
                                  invalid={!!rowErr?.costPriceType}
                                />
                              )}
                            />
                            {rowErr?.costPriceType && (
                              <p className="mt-1 text-xs text-destructive">{rowErr.costPriceType.message}</p>
                            )}
                          </td>
                        </>
                      )}
                      {!isEdit && (
                        <td className="px-1 py-1.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove row ${index + 1}`}
                            disabled={fields.length === 1 || (index === 0 && !!lockedProduct)}
                            onClick={() => remove(index)}
                          >
                            <Trash2 />
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {!isEdit && fields.length > 1 && (
                <tfoot>
                  <tr className="border-t bg-muted/40 text-xs text-text-secondary">
                    <td className="px-2 py-1.5" colSpan={2}>
                      {fields.length} rows · {fields.length} GRNs will be recorded
                    </td>
                    <td className="px-2 py-1.5 font-mono">{totalQty.toLocaleString()}</td>
                    <td colSpan={withCost ? 4 : 2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {errors.rows?.root?.message && <p className="text-xs text-destructive">{errors.rows.root.message}</p>}
          {errors.rows?.message && <p className="text-xs text-destructive">{errors.rows.message}</p>}
          {!isEdit && (
            <Button type="button" variant="outline" size="sm" onClick={() => append({ ...emptyRow })}>
              <Plus />
              Add product
            </Button>
          )}
        </div>

        <FormField label="Note" htmlFor="notes" error={errors.notes?.message}>
          <Textarea id="notes" rows={2} placeholder="Delivery note number, condition, anything worth recording…" {...register("notes")} />
        </FormField>
      </FormSheet>

      {canAddSupplier && (
        <SupplierFormSheet
          open={supplierSheetOpen}
          onOpenChange={setSupplierSheetOpen}
          supplier={null}
          onSaved={(s) => setValue("supplierId", s.id, { shouldValidate: true, shouldDirty: true })}
        />
      )}
    </>
  );
}
