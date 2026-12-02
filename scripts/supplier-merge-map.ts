// Reads the reviewed duplicate-supplier CSV (scripts/report-duplicate-suppliers.ts → audit/phases/…csv, returned
// with `keep_id` filled in). Shared by merge-suppliers.ts and import-legacy.ts.
import { existsSync, readFileSync } from "node:fs";

export const DEFAULT_SUPPLIER_MAP = "audit/phases/phase-3-supplier-duplicates.csv";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Minimal RFC 4180 parser (quoted cells, doubled quotes, CRLF). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

/**
 * supplier id → the id it merges into. Rows whose keep_id is empty, "no merge" or their own id are not merged.
 * A missing file = no merges. Throws on a malformed keep_id or a chain (A→B while B→C).
 */
export function readSupplierMergeMap(path: string = DEFAULT_SUPPLIER_MAP): Map<string, string> {
  const merges = new Map<string, string>();
  if (!existsSync(path)) return merges;
  const [header, ...rows] = parseCsv(readFileSync(path, "utf8").replace(/^﻿/, ""));
  if (!header) return merges;
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const idCol = col("supplier_id");
  const keepCol = col("keep_id");
  if (idCol < 0 || keepCol < 0) throw new Error(`${path}: needs supplier_id and keep_id columns`);

  for (const [n, r] of rows.entries()) {
    const id = (r[idCol] ?? "").trim();
    const keep = (r[keepCol] ?? "").trim();
    if (!keep || /^no[\s_-]*merge$/i.test(keep) || keep.toLowerCase() === id.toLowerCase()) continue;
    if (!UUID.test(id) || !UUID.test(keep)) throw new Error(`${path} row ${n + 2}: supplier_id/keep_id must be UUIDs`);
    merges.set(id.toLowerCase(), keep.toLowerCase());
  }
  for (const [from, to] of merges) {
    if (merges.has(to)) throw new Error(`${path}: ${from} merges into ${to}, which itself merges into ${merges.get(to)}`);
  }
  return merges;
}
