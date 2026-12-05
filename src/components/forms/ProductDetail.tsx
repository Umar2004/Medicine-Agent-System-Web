"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, PackageOpen, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ProductFormSheet } from "@/components/forms/ProductFormSheet";
import { StockReceiptSheet } from "@/components/forms/StockReceiptSheet";
import { BatchesTable } from "@/components/tables/BatchesTable";
import { StockBadge } from "@/components/shared/StockBadge";
import { UnbatchedBadge } from "@/components/shared/UnbatchedBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/hooks/use-permissions";
import { confirmDanger, showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { Product, StockReceipt } from "@/types/entities";

function Detail({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs font-medium text-text-secondary">{label}</dt>
      <dd className={mono ? "mt-1 font-mono text-sm" : "mt-1 text-sm"}>
        {value ?? <span className="text-text-muted">—</span>}
      </dd>
    </div>
  );
}

export function ProductDetail({ id }: { id: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canManage = can("manage_products");
  const canReceive = can("receive_stock");
  const [editOpen, setEditOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);

  const query = useQuery({
    queryKey: ["products", "detail", id],
    queryFn: () => api.get<Product>(`/api/products/${id}`),
  });

  // Deliveries of this product not yet (fully) turned into batches, oldest first.
  const unbatched = useQuery({
    queryKey: ["stock-receipts", "unbatched", id],
    queryFn: () =>
      api.list<StockReceipt>("/api/stock-receipts", {
        productId: id,
        unbatched: 1,
        pageSize: 200,
        sortBy: "receivedAt",
        sortDir: "asc",
      }),
  });

  const remove = useMutation({
    mutationFn: () => api.del<{ id: string }>(`/api/products/${id}`),
    onSuccess: () => {
      toast.success("Product deleted");
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      router.push("/products");
    },
    onError: (err) => showError(errorMessage(err), "Cannot delete product"),
  });

  const back = (
    <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
      <Link href="/products">
        <ArrowLeft />
        Products
      </Link>
    </Button>
  );

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        {back}
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-destructive">
          {errorMessage(query.error)}
        </div>
      </div>
    );
  }

  const p = query.data;

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-text-secondary">{p.productNumber}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{p.brandName}</h1>
          {p.genericName && <p className="mt-1 text-sm text-muted-foreground">{p.genericName}</p>}
        </div>
        {(canManage || canReceive) && (
          <div className="flex gap-2">
            {canReceive && (
              <Button onClick={() => setReceiveOpen(true)}>
                <PackageOpen />
                Receive stock
              </Button>
            )}
            {canManage && (
              <>
                <Button variant="outline" onClick={() => setEditOpen(true)}>
                  <Pencil />
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  disabled={remove.isPending}
                  onClick={async () => {
                    const ok = await confirmDanger({
                      title: `Delete ${p.brandName}?`,
                      text: "Products that still have batches cannot be deleted.",
                    });
                    if (ok) remove.mutate();
                  }}
                >
                  <Trash2 />
                  Delete
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3">
              <Detail label="Brand name" value={p.brandName} />
              <Detail label="Generic name" value={p.genericName} />
              <Detail label="Manufacturer" value={p.manufacturerName} />
              <Detail label="Unit" value={p.unit} />
              <Detail label="Country of origin" value={p.country} />
              <Detail label="Created" value={new Date(p.createdAt).toLocaleDateString()} />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Stock</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-4">
              <Detail
                label="Total stock"
                value={
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-lg">{p.totalStock.toLocaleString()}</span>
                    <StockBadge totalStock={p.totalStock} threshold={p.lowStockThreshold} />
                  </span>
                }
              />
              <div className="grid grid-cols-2 gap-4">
                <Detail label="Received, not yet batched" value={p.unbatchedStock.toLocaleString()} mono />
                <Detail label="In batches" value={p.batchStock.toLocaleString()} mono />
              </div>
              <Detail label="Low stock threshold" value={p.lowStockThreshold.toLocaleString()} mono />
              <Detail label="Batches" value={p.batchCount.toLocaleString()} mono />
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Received, not yet batched</CardTitle>
        </CardHeader>
        <CardContent>
          {unbatched.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : unbatched.isError ? (
            <p className="text-sm text-destructive">{errorMessage(unbatched.error)}</p>
          ) : (unbatched.data?.data.length ?? 0) === 0 ? (
            <p className="py-4 text-center text-sm text-text-secondary">No unbatched stock for this product.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-text-secondary">
                  <th className="py-2 font-medium">Received on</th>
                  <th className="py-2 font-medium">GRN no.</th>
                  <th className="py-2 font-medium">Supplier</th>
                  <th className="py-2 text-right font-medium">Received</th>
                  <th className="py-2 text-right font-medium">Left</th>
                </tr>
              </thead>
              <tbody>
                {unbatched.data?.data.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="py-2">{formatDateTime(r.receivedAt)}</td>
                    <td className="py-2">
                      <Link href={`/stock-receipts/${r.id}`} className="font-mono text-xs text-primary hover:underline">
                        {r.receiptNumber}
                      </Link>
                    </td>
                    <td className="py-2">{r.supplierName}</td>
                    <td className="py-2 text-right font-mono">{r.quantityReceived.toLocaleString()}</td>
                    <td className="py-2 text-right">
                      <UnbatchedBadge received={r.quantityReceived} remaining={r.quantityRemaining} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-medium">
                  <td className="py-2" colSpan={4}>
                    Total unbatched
                  </td>
                  <td className="py-2 text-right font-mono">{p.unbatchedStock.toLocaleString()}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Batches</CardTitle>
        </CardHeader>
        <CardContent>
          <BatchesTable productId={p.id} />
        </CardContent>
      </Card>

      <ProductFormSheet open={editOpen} onOpenChange={setEditOpen} product={p} />
      {canReceive && (
        <StockReceiptSheet open={receiveOpen} onOpenChange={setReceiveOpen} defaults={{ productId: p.id }} />
      )}
    </div>
  );
}
