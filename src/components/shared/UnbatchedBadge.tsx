import { cn } from "@/lib/utils";

/**
 * How much of a delivery is still unbatched (audit/09 §1.1): full = nothing used yet, partly used, used up.
 */
export function UnbatchedBadge({ received, remaining, className }: { received: number; remaining: number; className?: string }) {
  const state = remaining === 0 ? "used" : remaining < received ? "partial" : "full";
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 font-mono text-xs whitespace-nowrap",
        state === "full" && "bg-warning/15 text-warning-text",
        state === "partial" && "bg-info/10 text-info-text",
        state === "used" && "bg-muted font-sans text-text-secondary",
        className,
      )}
    >
      {state === "used" ? "Used up" : `${remaining.toLocaleString()} left`}
    </span>
  );
}
