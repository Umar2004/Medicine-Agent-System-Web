import { z } from "zod";

// Form-friendly helpers: optional text fields are '' when empty; the API stores NULL.

export const optionalText = (max: number) => z.string().trim().max(max, `Must be ${max} characters or fewer`);

export const optionalEmail = z.union([z.literal(""), z.email("Enter a valid email address").max(200)]);

export const requiredText = (label: string, max: number) =>
  z.string().trim().min(1, `${label} is required`).max(max, `Must be ${max} characters or fewer`);

export const optionalUuid = (message: string) => z.union([z.literal(""), z.uuid(message)]);

/** A money amount: ≥ 0, at most 2 decimals (lives here, not in quotations.ts, to avoid a batches ↔ quotations import cycle). */
export const moneyField = (label: string) =>
  z
    .number({ error: `Enter ${label}` })
    .min(0, "Cannot be negative")
    .max(1_000_000_000)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "At most 2 decimal places");
