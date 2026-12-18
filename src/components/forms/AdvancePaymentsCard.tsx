"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banknote, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { FormField } from "@/components/forms/FormField";
import { FormSheet } from "@/components/shared/FormSheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { formatDate, formatUsd } from "@/lib/format";
import { advancePaymentFormSchema, type advancePaymentSchema } from "@/lib/validations/advance-payments";
import type { OrderDetail } from "@/types/entities";

type FormIn = z.input<typeof advancePaymentSchema>;
type FormOut = z.output<typeof advancePaymentSchema>;

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());

/**
 * Phase 9a: money the customer paid in advance against this PI. Recording one never creates a revision. Printed on
 * the PI PDF only (red "Less: Advance received" rows + bold "Balance payable"); never on the invoice, quotation or
 * packing list.
 */
export function AdvancePaymentsCard({ order, canEdit }: { order: OrderDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const detailKey = ["orders", "detail", order.id];
  const payments = order.advancePayments;
  const balanceCents = Math.round(order.balancePayableUsd * 100);
  const fullyPaid = balanceCents <= 0;

  const onSaved = (updated: OrderDetail, message: string) => {
    queryClient.setQueryData(detailKey, updated);
    void queryClient.invalidateQueries({ queryKey: ["orders"], predicate: (q) => q.queryKey.join("/") !== detailKey.join("/") });
    toast.success(message);
  };

  const add = useMutation({
    mutationFn: (body: FormOut) => api.post<OrderDetail>(`/api/orders/${order.id}/advance-payments`, body),
    onSuccess: (updated) => {
      onSaved(updated, "Advance payment recorded");
      setOpen(false);
    },
    onError: (err) => showError(errorMessage(err), "Could not record the payment"),
  });
  const remove = useMutation({
    mutationFn: (paymentId: string) => api.del<OrderDetail>(`/api/orders/${order.id}/advance-payments/${paymentId}`),
    onSuccess: (updated) => onSaved(updated, "Advance payment removed"),
    onError: (err) => showError(errorMessage(err)),
  });

  if (!canEdit && payments.length === 0) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Banknote className="size-4 text-primary" />
            Advance payments
          </CardTitle>
          <p className="mt-1 text-xs text-text-muted">Printed on the proforma invoice PDF only — not on the invoice.</p>
        </div>
        {canEdit &&
          (fullyPaid ? (
            <span className="flex items-center gap-1.5 text-sm font-medium text-success-text">
              <CheckCircle2 className="size-4" />
              Fully paid in advance
            </span>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
              <Plus />
              Add advance payment
            </Button>
          ))}
      </CardHeader>
      <CardContent className="space-y-3">
        {payments.length === 0 ? (
          <p className="text-sm text-text-secondary">No advance received yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-text-secondary">
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-medium">Date received</th>
                <th className="py-2 pr-3 text-left font-medium">Reference</th>
                <th className="py-2 pr-3 text-right font-medium">Amount</th>
                {canEdit && <th className="w-10" />}
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id} className="border-b last:border-0 align-top">
                  <td className="py-2 pr-3">{formatDate(p.receivedOn)}</td>
                  <td className="py-2 pr-3">
                    {p.reference ?? <span className="text-text-muted">—</span>}
                    {p.note && <div className="text-xs text-text-secondary">{p.note}</div>}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono">{formatUsd(p.amountUsd)}</td>
                  {canEdit && (
                    <td className="py-1 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive hover:text-destructive"
                        aria-label={`Remove advance of ${formatUsd(p.amountUsd)}`}
                        disabled={remove.isPending}
                        onClick={async () => {
                          if (await confirmDanger({ title: `Remove the advance of ${formatUsd(p.amountUsd)}?`, text: "The balance payable goes up again." }))
                            remove.mutate(p.id);
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="ml-auto max-w-sm space-y-1 rounded-lg border bg-muted/30 p-4 text-sm">
          <div className="flex justify-between">
            <span>PI total</span>
            <span className="font-mono">{formatUsd(order.piTotalUsd)}</span>
          </div>
          <div className="flex justify-between text-destructive">
            <span>Advance received</span>
            <span className="font-mono">-{formatUsd(order.advanceTotalUsd)}</span>
          </div>
          <div className="flex justify-between border-t pt-2 font-semibold">
            <span>Balance payable</span>
            <span className="font-mono">{formatUsd(order.balancePayableUsd)}</span>
          </div>
        </div>
      </CardContent>
      {canEdit && !fullyPaid && (
        <AddAdvanceSheet open={open} onOpenChange={setOpen} isPending={add.isPending} onSave={(v) => add.mutate(v)} remainingCents={balanceCents} />
      )}
    </Card>
  );
}

function AddAdvanceSheet({
  open,
  onOpenChange,
  isPending,
  onSave,
  remainingCents,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isPending: boolean;
  onSave: (values: FormOut) => void;
  /** Balance payable in cents — the most this payment may be (the server checks the same cap). */
  remainingCents: number;
}) {
  const maxLabel = `US${formatUsd(remainingCents / 100)}`;
  const schema = useMemo(() => advancePaymentFormSchema(remainingCents), [remainingCents]);
  const defaults = (): FormIn => ({ amountUsd: Number.NaN, receivedOn: today(), reference: "", note: "" });
  const { register, handleSubmit, reset, formState } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(schema),
    defaultValues: defaults(),
    mode: "onChange",
  });
  const { errors } = formState;
  useEffect(() => {
    if (open) reset(defaults());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add advance payment"
      description="Recorded on this proforma invoice without a new revision."
      formId="advance-payment-form"
      onSubmit={handleSubmit(onSave)}
      submitLabel="Save payment"
      isPending={isPending}
      submitDisabled={!formState.isValid}
    >
      <FormField
        label="Amount (USD)"
        htmlFor="amountUsd"
        error={errors.amountUsd?.message}
        hint={`Maximum: ${maxLabel} (balance payable)`}
        required
      >
        <Input
          id="amountUsd"
          type="number"
          min={0}
          max={remainingCents / 100}
          step="0.01"
          className="font-mono"
          autoFocus
          {...register("amountUsd", { valueAsNumber: true })}
        />
      </FormField>
      <FormField label="Date received" htmlFor="receivedOn" error={errors.receivedOn?.message} required>
        <Input id="receivedOn" type="date" {...register("receivedOn")} />
      </FormField>
      <FormField label="Reference" htmlFor="reference" error={errors.reference?.message} hint="Bank reference or TT no. — printed on the PI.">
        <Input id="reference" placeholder="e.g. TT 4471" {...register("reference")} />
      </FormField>
      <FormField label="Note" htmlFor="note" error={errors.note?.message} hint="Internal — not printed.">
        <Textarea id="note" rows={3} {...register("note")} />
      </FormField>
    </FormSheet>
  );
}
