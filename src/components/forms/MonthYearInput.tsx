"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** "082028" → "08/2028" as the user types. */
function formatMonthYear(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 6);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

export function MonthYearInput({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  className?: string;
}) {
  return (
    <Input
      id={id}
      inputMode="numeric"
      placeholder="MM/YYYY"
      maxLength={7}
      className={cn("font-mono", className)}
      value={value}
      aria-invalid={invalid || undefined}
      onChange={(e) => onChange(formatMonthYear(e.target.value))}
      onBlur={onBlur}
    />
  );
}
