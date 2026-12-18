// Money is stored as DECIMAL(18,2). Do arithmetic in integer cents to avoid float drift.

export function toCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  return Math.round(Number(value) * 100);
}

export function centsToDecimal(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** qty × unit price, rounded to cents. */
export function lineTotalCents(quantity: number, unitPrice: number | string | null): number {
  return quantity * toCents(unitPrice);
}

/**
 * The PI total as the PI PDF prints it (Phase 9a): the C&F total with the freight section on, the goods total
 * (Σ line totals) with it off. `total_cnf` is saved by the same rule (documentTotals), so the two agree; the advance
 * cap, the balance payable and the PDF all go through this one function.
 */
export function piTotalCents(order: { showFreight: boolean | null; totalCnf: number | string | null }, goodsCents: number): number {
  return order.showFreight === false ? goodsCents : toCents(order.totalCnf);
}

/** "US$1,000.00" — amounts in advance-payment messages. */
export const formatUsdLabel = (cents: number) => `US${formatUsd(cents / 100)}`;

export interface OrderTotals {
  itemsTotalCents: number;
  totalCnfCents: number;
}

/**
 * C&F total = goods + freight. `airFreight` is the single combined "air freight, handling &
 * documentation" amount (the separate handling field was folded into it — migration 0008).
 */
export function orderTotals(
  items: { quantity: number; sellingPriceUsd: number | string | null }[],
  airFreight: number | string | null,
): OrderTotals {
  const itemsTotalCents = items.reduce((sum, i) => sum + lineTotalCents(i.quantity, i.sellingPriceUsd), 0);
  return { itemsTotalCents, totalCnfCents: itemsTotalCents + toCents(airFreight) };
}

export const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const formatUsd = (value: number | string | null | undefined) => usd.format(Number(value ?? 0));
