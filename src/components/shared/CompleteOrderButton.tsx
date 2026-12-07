"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirmAction, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import type { InvoiceStatus } from "@/lib/constants";

/** DOM id of the button — PipelineProgress's "Next: mark as paid & complete" scrolls to it. */
export const COMPLETE_ORDER_ANCHOR = "complete-order";

/**
 * "Mark as paid & complete" (Phase 7d) — on the order page and the invoice page. `POST /api/orders/[id]/complete`
 * (`manage_orders`, checked by the caller). Disabled with "Issue the invoice first" while the CI is still a draft.
 */
export function CompleteOrderButton({
  orderId,
  orderNumber,
  invoiceStatus,
  disabled,
}: {
  orderId: string;
  orderNumber: string;
  invoiceStatus: InvoiceStatus | null | undefined;
  disabled?: boolean;
}) {
  const queryClient = useQueryClient();
  const complete = useMutation({
    mutationFn: () => api.post<unknown>(`/api/orders/${orderId}/complete`, {}),
    onSuccess: () => {
      toast.success(`${orderNumber} completed — payment received`);
      for (const key of ["orders", "invoices", "packing-lists", "quotations", "dashboard"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (err) => showError(errorMessage(err), "Could not complete the order"),
  });

  const notIssued = invoiceStatus !== "issued";
  return (
    // A disabled button gets no pointer events, so the reason sits on a wrapper.
    <span title={notIssued ? "Issue the invoice first" : undefined} className="inline-flex">
      <Button
        id={COMPLETE_ORDER_ANCHOR}
        type="button"
        disabled={disabled || notIssued || complete.isPending}
        onClick={async () => {
          if (
            await confirmAction({
              title: `Mark ${orderNumber} as paid & complete?`,
              text: "Use this once payment has been received.",
              confirmText: "Mark as paid & complete",
            })
          )
            complete.mutate();
        }}
      >
        {complete.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
        Mark as paid &amp; complete
      </Button>
    </span>
  );
}
