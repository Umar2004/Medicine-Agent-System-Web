"use client";

import { Check, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface ItemOption {
  productId: string;
  label: string;
}

const norm = (s: string) => s.trim().toLowerCase();

/** The order product whose label is exactly this text (case-insensitive), if any. */
export function productForText(options: ItemOption[], text: string): string | null {
  const t = norm(text);
  return t ? (options.find((o) => norm(o.label) === t)?.productId ?? null) : null;
}

/**
 * "Description of item" on a packing-list line (Phase 7c): one field. Picking one of the order's products sets the
 * product and its text; typing anything else makes it a free-text "Other item" (`productId` null). Typing a product's
 * exact name links it again.
 */
export function ItemDescriptionCombobox({
  value,
  productId,
  options,
  onChange,
  invalid,
  disabled,
  ariaLabel,
}: {
  value: string;
  productId: string | null;
  options: ItemOption[];
  onChange: (next: { description: string; productId: string | null }) => void;
  invalid?: boolean;
  disabled?: boolean;
  ariaLabel: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  // Show every product while the text is empty or already a product; otherwise filter by the typed text.
  const q = norm(value);
  const filtered = !q || productForText(options, value) ? options : options.filter((o) => norm(o.label).includes(q));
  const showList = open && !disabled && filtered.length > 0;

  const pick = (o: ItemOption) => {
    onChange({ description: o.label, productId: o.productId });
    setOpen(false);
    setActive(-1);
  };

  return (
    <div>
      <Popover open={showList} onOpenChange={(next) => !next && setOpen(false)}>
        <PopoverAnchor asChild>
          <div className="relative">
            <Input
              role="combobox"
              aria-label={ariaLabel}
              aria-expanded={showList}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
              aria-invalid={invalid || undefined}
              placeholder="Pick an order product or type an item"
              className="pr-8"
              value={value}
              disabled={disabled}
              autoComplete="off"
              onFocus={() => setOpen(true)}
              onClick={() => setOpen(true)}
              onBlur={() => setOpen(false)}
              onChange={(e) => {
                const text = e.target.value;
                onChange({ description: text, productId: productForText(options, text) });
                setOpen(true);
                setActive(-1);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setOpen(true);
                  setActive((i) => Math.min(i + 1, filtered.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter" && showList && active >= 0) {
                  e.preventDefault(); // pick, don't submit the form
                  pick(filtered[active]);
                } else if (e.key === "Escape" && showList) {
                  e.preventDefault();
                  setOpen(false);
                }
              }}
            />
            <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-text-muted" />
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          className="w-(--radix-popover-trigger-width) p-1"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <ul id={listId} role="listbox" aria-label="Products on this order" className="max-h-60 overflow-y-auto">
            {filtered.map((o, i) => (
              <li
                key={o.productId}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={o.productId === productId}
                // Keep focus in the input (mousedown would blur it and close the list before the click).
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  "flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm",
                  i === active && "bg-accent text-accent-foreground",
                )}
              >
                {o.label}
                {o.productId === productId && <Check className="size-4 text-primary" />}
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
      {value.trim() && (
        <p className="mt-1 text-xs text-text-muted">{productId ? "Product on this order" : "Other item (free text)"}</p>
      )}
    </div>
  );
}
