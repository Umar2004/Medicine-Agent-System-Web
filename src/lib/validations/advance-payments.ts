import { z } from "zod";
import { moneyField, optionalText } from "./common";

/**
 * Phase 9a: an advance payment received against a PI. The order and company come from the URL and the order row on
 * the server — never from the body.
 */
export const advancePaymentSchema = z.object({
  amountUsd: moneyField("the amount").refine((v) => v > 0, "Enter an amount above 0"),
  receivedOn: z.iso.date("Enter the date received"),
  reference: optionalText(100),
  note: optionalText(500),
});
export type AdvancePaymentInput = z.infer<typeof advancePaymentSchema>;
