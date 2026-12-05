"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleCheck, PackageOpen } from "lucide-react";
import { useState } from "react";
import { ProgressBar } from "@/components/batch-assignment/ProgressBar";
import { StockReceiptSheet } from "@/components/forms/StockReceiptSheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/hooks/use-permissions";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { OrderStockLine } from "@/types/entities";

/**
 * Per product of a confirmed PI: ordered vs stock on hand (unbatched + batches) and what is short. Stock is shared,
 * so this is what the warehouse has now, not stock reserved for this order. "Receive stock" pre-fills the shortfall.
 */
export function OrderStockCard({ orderId }: { orderId: string }) {
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["orders", "stock", orderId],
    queryFn: () => api.get<OrderStockLine[]>(`/api/orders/${orderId}/stock`),
  });
  const showReceive = can("receive_stock");
  const lines = query.data ?? [];
  const short = lines.filter((l) => l.inStock < l.ordered);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2 text-base">
          Stock for this order
          {lines.length > 0 && short.length === 0 && (
            <CircleCheck className="size-4 text-success" aria-label="Enough stock for every product" />
          )}
        </CardTitle>
        {showReceive && short.length > 0 && (
          <Button size="sm" onClick={() => setOpen(true)}>
            <PackageOpen />
            Receive stock
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {query.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : query.isError ? (
          <p className="text-sm text-destructive">{errorMessage(query.error)}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-text-secondary">
                <th className="py-2 font-medium">Product</th>
                <th className="w-36 py-2 font-medium" />
                <th className="py-2 text-right font-medium">Ordered</th>
                <th className="py-2 text-right font-medium">In stock</th>
                <th className="py-2 text-right font-medium">Short</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const missing = Math.max(0, l.ordered - l.inStock);
                return (
                  <tr key={l.productId} className="border-b last:border-0">
                    <td className="py-2 font-medium">{l.brandName}</td>
                    <td className="py-2 pr-4">
                      <ProgressBar value={Math.min(l.inStock, l.ordered)} max={l.ordered} label={`${l.brandName} in stock`} />
                    </td>
                    <td className="py-2 text-right font-mono">
                      {l.ordered.toLocaleString()}
                      {l.unit && <span className="ml-1 font-sans text-xs text-text-muted">{l.unit}</span>}
                    </td>
                    <td className="py-2 text-right font-mono">{l.inStock.toLocaleString()}</td>
                    <td className={cn("py-2 text-right font-mono", missing > 0 ? "text-warning-text" : "text-success-text")}>
                      {missing > 0 ? missing.toLocaleString() : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-text-muted">
          In stock = received but not yet batched + in batches. Stock is shared, so other orders may need it too.
        </p>
      </CardContent>
      {showReceive && <StockReceiptSheet open={open} onOpenChange={setOpen} defaults={{ orderId }} />}
    </Card>
  );
}
