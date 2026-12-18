/**
 * Phase 9a: advance payments print on the Proforma Invoice only — never on the Commercial Invoice (or its preview),
 * the Quotation or the Packing List. Used by `npm run check:pdf-leaks`.
 *
 * Only the exact printed phrases count, case-insensitive. The bare word "advance" is NOT a leak: payment terms such
 * as "50% advance, balance before shipment" are legitimate on every document.
 */
export const ADVANCE_PHRASES: { label: string; re: RegExp }[] = [
  { label: "Advance received", re: /advance\s+received/i },
  { label: "Less: Advance", re: /less:\s*advance/i },
  { label: "Balance payable", re: /balance\s+payable/i },
];

/** The advance phrases found in a document's visible text. */
export function advancePhrasesIn(text: string): string[] {
  return ADVANCE_PHRASES.filter((p) => p.re.test(text)).map((p) => p.label);
}

/** Number of printed advance rows ("Less: Advance received …"), case-insensitive. */
export function advanceRowCount(text: string): number {
  return (text.match(/less:\s*advance\s+received/gi) ?? []).length;
}

/**
 * Problems with a document's advance text. `expectedAdvances` = the PI's advance count (PI only); `null` for every
 * other document, which must contain none of the phrases.
 */
export function advanceProblems(text: string, expectedAdvances: number | null): string[] {
  const found = advancePhrasesIn(text);
  if (expectedAdvances === null) {
    return found.length ? [`contains advance payment text (PI only): ${found.map((f) => `"${f}"`).join(", ")}`] : [];
  }
  if (expectedAdvances === 0) {
    return found.length ? [`PI has no advances but prints ${found.map((f) => `"${f}"`).join(", ")}`] : [];
  }
  const problems: string[] = [];
  const missing = ADVANCE_PHRASES.filter((p) => !p.re.test(text)).map((p) => p.label);
  if (missing.length) problems.push(`PI with ${expectedAdvances} advance(s) is missing ${missing.map((m) => `"${m}"`).join(", ")}`);
  const rows = advanceRowCount(text);
  if (rows !== expectedAdvances) problems.push(`PI prints ${rows} advance row(s), expected ${expectedAdvances}`);
  return problems;
}
