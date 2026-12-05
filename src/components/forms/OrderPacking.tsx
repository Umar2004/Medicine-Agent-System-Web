"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Building2, CheckCircle2, Info, Lock } from "lucide-react";
import Link from "next/link";
import { BatchesSection } from "@/components/forms/BatchesSection";
import { PackingListSection } from "@/components/forms/PackingListSection";
import { ErrorState } from "@/components/shared/ErrorState";
import { PageHeader } from "@/components/shared/PageHeader";
import { PipelineProgress, rolesText } from "@/components/shared/PipelineProgress";
import { OrderStatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompany } from "@/hooks/use-company";
import { usePermissions } from "@/hooks/use-permissions";
import { api } from "@/lib/api-client";
import { PACKING_LIST_EDITABLE_STATUSES, type PermissionKey, type Role } from "@/lib/constants";
import { monYY } from "@/lib/format";
import type { OrderDetail } from "@/types/entities";

const PACKING_STATUSES = ["confirmed", "batch_assigned", "invoiced", "completed"] as const;

/**
 * Packing page `/orders/[id]/packing` (Phase 7, audit/08 §13): the packing list and the batches of a confirmed PI on
 * one page, before the invoice. Packing list = `manage_packing_lists` (no stock); batches = `approve_orders`
 * (deducts stock → "Packed"). Once invoiced the batches are fixed; the packing list stays editable until completed.
 */
export function OrderPacking({ id }: { id: string }) {
  const { can } = usePermissions();
  const { companyId, isAllCompanies, switchCompany } = useCompany();
  const order = useQuery({
    queryKey: ["orders", "detail", id],
    queryFn: () => api.get<OrderDetail>(`/api/orders/${id}`),
  });
  const holders = useQuery({
    queryKey: ["permissions", "holders"],
    queryFn: () => api.get<Partial<Record<PermissionKey, Role[]>>>("/api/permissions/holders"),
    staleTime: 5 * 60_000,
    enabled: !can("approve_orders"),
  });

  const back = (
    <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
      <Link href={`/orders/${id}`}>
        <ArrowLeft />
        {order.data?.orderNumber ?? "Proforma invoice"}
      </Link>
    </Button>
  );

  if (order.isLoading) return <Skeleton className="h-96 w-full" />;
  if (order.isError || !order.data) return <ErrorState error={order.error} />;
  const o = order.data;
  const s = o.status;

  if (!(PACKING_STATUSES as readonly string[]).includes(s)) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-text-secondary">
          {s === "cancelled"
            ? "This order was cancelled — it can no longer be packed."
            : "An order can be packed once the customer has confirmed the proforma invoice."}
        </div>
      </div>
    );
  }

  const inCompany = !isAllCompanies && companyId === o.companyId;
  const batchesOpen = s === "confirmed" || s === "batch_assigned";
  const canBatches = inCompany && batchesOpen && can("approve_orders");
  const listEditable = inCompany && can("manage_packing_lists") && PACKING_LIST_EDITABLE_STATUSES.includes(s);
  const packed = s !== "confirmed";

  return (
    <div className="space-y-6">
      <div>
        {back}
        <PageHeader
          title={`Packing — ${o.orderNumber}`}
          description={`${o.customer.businessName || o.customer.name} · ${o.companyName}`}
          action={<OrderStatusBadge status={s} />}
        />
      </div>

      <PipelineProgress
        here="packing"
        canAct={inCompany}
        deal={{
          quotation: o.sourceQuotation ? { id: o.sourceQuotation.id, status: "converted" } : null,
          order: { id: o.id, status: s },
          invoice: o.activeInvoice ? { id: o.activeInvoice.id, status: o.activeInvoice.status } : null,
        }}
      />

      {!inCompany && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-info/30 bg-info/5 px-4 py-3 text-sm">
          <span className="flex items-center gap-2 text-text-secondary">
            <Building2 className="size-4 text-info" />
            This order belongs to {o.companyName}. Switch to that company to pack it.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => switchCompany(o.companyId)}>
            Switch to {o.companyName}
          </Button>
        </div>
      )}

      {s === "batch_assigned" && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-success/10 px-4 py-3 text-sm"
          role="status"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-success-text" />
            {o.packingList ? (
              <span className="font-medium">Packed — create the invoice.</span>
            ) : (
              <span>
                <span className="font-medium">Batches saved.</span>{" "}
                <span className="text-text-secondary">The packing list isn&apos;t saved yet.</span>
              </span>
            )}
          </span>
          <Button asChild size="sm">
            <Link href={`/orders/${o.id}`}>Go to the proforma invoice</Link>
          </Button>
        </div>
      )}

      <PackingListSection order={o} editable={listEditable} />

      {canBatches ? (
        <BatchesSection key={`${o.id}:${o.updatedAt}`} order={o} />
      ) : (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">2. Batches</h2>
            <p className="flex items-center gap-1.5 text-sm text-text-secondary">
              {!batchesOpen ? (
                <>
                  <Lock className="size-3.5" />
                  Batches are fixed once the invoice exists — cancel the invoice to change them.
                </>
              ) : !inCompany ? (
                "Switch to the order's company to enter batches."
              ) : (
                <>
                  <Info className="size-3.5" />
                  Batches are entered by {holders.data ? rolesText(holders.data.approve_orders) : "someone with the approve_orders permission"}.
                </>
              )}
            </p>
          </div>
          {packed ? <AssignedBatches order={o} /> : null}
        </section>
      )}
    </div>
  );
}

/** Read-only view of the assigned batches (no supplier or cost — warehouse data only). */
function AssignedBatches({ order }: { order: OrderDetail }) {
  const rows = [...order.items].sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="text-xs text-text-secondary">
            <tr className="border-b">
              <th className="px-4 py-2 text-left font-medium">Product</th>
              <th className="px-4 py-2 text-left font-medium">Batch no.</th>
              <th className="px-4 py-2 text-left font-medium">MFD</th>
              <th className="px-4 py-2 text-left font-medium">EXP</th>
              <th className="px-4 py-2 text-right font-medium">Quantity</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id} className="border-b last:border-0">
                <td className="px-4 py-2">
                  {i.brandName}
                  {i.unit && <span className="text-text-secondary"> {i.unit}</span>}
                </td>
                <td className="px-4 py-2 font-mono text-xs">{i.batchNumber ?? "—"}</td>
                <td className="px-4 py-2 font-mono text-xs">{monYY(i.batchMfd)}</td>
                <td className="px-4 py-2 font-mono text-xs">{monYY(i.batchExp)}</td>
                <td className="px-4 py-2 text-right font-mono">{i.quantity.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
