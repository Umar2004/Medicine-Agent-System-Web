import "server-only";
import type { PriceType } from "@/lib/constants";
import type { SessionUser } from "@/lib/jwt";
import { hasPermission } from "@/lib/permissions";

// Internal LKR cost. Since Phase 6 it is entered per delivery (stock_receipts) and reaches invoice lines through the
// batch (weighted average); QT/PI lines no longer carry one. Only users with `manage_cost_prices` see it, and it never
// reaches a PDF (§6.7a): PDF builders map explicit columns and never get these fields.

export interface LineCost {
  costPriceLkr: number | null;
  costPriceType: PriceType | null;
}

/** A detail item as returned to a viewer: cost fields present only when they may see them. */
export type CostVisible<T extends LineCost> = Omit<T, keyof LineCost> & Partial<LineCost>;

export function canManageCosts(user: SessionUser): Promise<boolean> {
  return hasPermission(user, "manage_cost_prices");
}

/** Removes the cost fields from every item unless `costs` is true. */
export function visibleItemCosts<T extends LineCost>(items: T[], costs: boolean): CostVisible<T>[] {
  if (costs) return items;
  return items.map((item) => {
    const copy: CostVisible<T> & Partial<LineCost> = { ...item };
    delete copy.costPriceLkr;
    delete copy.costPriceType;
    return copy;
  });
}

/**
 * Revision snapshots are raw item rows (JSONB); those from Phase 2–5 carry costPriceLkr/costPriceType. QT/PI lines
 * have no cost any more, so they are dropped for every viewer.
 */
export function snapshotWithoutCosts<T extends { snapshot: unknown }>(revision: T): T {
  const snapshot = revision.snapshot as { items?: Record<string, unknown>[] } & Record<string, unknown>;
  if (!Array.isArray(snapshot?.items)) return revision;
  const items = snapshot.items.map((item) => {
    const copy = { ...item };
    delete copy.costPriceLkr;
    delete copy.costPriceType;
    return copy;
  });
  return { ...revision, snapshot: { ...snapshot, items } };
}
