import { Badge } from "@/components/ui/badge";

/** Product stock (CLAUDE.md §7.9). Phase 9b: no "Low stock" state any more — out of stock or in stock. */
export function StockBadge({ totalStock }: { totalStock: number }) {
  if (totalStock === 0) {
    return <Badge className="bg-destructive/10 text-destructive">Out of stock</Badge>;
  }
  return <Badge className="bg-success/15 text-success-text">In stock</Badge>;
}
