// Phase 3, Step A — duplicate supplier report. READ-ONLY (runs in a read-only transaction).
//
// Suppliers are becoming shared (no company), so the same supplier entered once per company must be merged.
// Groups non-deleted suppliers that share a normalised name (lower case, trimmed, single spaces, no punctuation),
// a phone number (digits only, 7+) or an email (lower case). Each group lists why it matched.
//
// Usage: npm run report:duplicate-suppliers [-- --out <file.csv>]
// Output: audit/phases/phase-3-supplier-duplicates.csv — review it with the client, fill `keep_id` on every row
// (the id of the supplier the row should merge into; its own id = keep it) or write "no merge", then run
// scripts/merge-suppliers.ts with it.
import { writeFileSync } from "node:fs";
import { config } from "dotenv";
import postgres from "postgres";

config({ path: ".env.local" });

const outArg = process.argv.indexOf("--out");
const OUT = outArg > -1 ? process.argv[outArg + 1] : "audit/phases/phase-3-supplier-duplicates.csv";

interface SupplierRow {
  id: string;
  supplier_number: string;
  name: string;
  company: string | null;
  phone: string | null;
  contact_number: string | null;
  email: string | null;
  created_at: Date;
  batches: number;
  price_history: number;
}

const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const normPhone = (s: string | null) => {
  const digits = (s ?? "").replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-9) : null; // last 9 digits: ignores +94 / 0 prefixes
};
const normEmail = (s: string | null) => (s && s.includes("@") ? s.trim().toLowerCase() : null);

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  const rows = await sql.begin("read only", async (tx) =>
    tx<SupplierRow[]>`
      select s.id, s.supplier_number, s.name, c.name as company, s.phone, s.contact_number, s.email, s.created_at,
             (select count(*)::int from app.product_batches b where b.supplier_id = s.id and b.is_deleted = false) as batches,
             (select count(*)::int from app.supplier_price_history h where h.supplier_id = s.id) as price_history
        from app.suppliers s left join app.companies c on c.id = s.company_id
       where s.is_deleted = false
       order by s.created_at, s.id`,
  );
  await sql.end();

  // Union-find over shared keys.
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const reasons = rows.map(() => new Set<string>());
  const byKey = new Map<string, number>();
  rows.forEach((r, i) => {
    const keys: [string, string | null][] = [
      ["name", normName(r.name)],
      ["phone", normPhone(r.phone)],
      ["phone", normPhone(r.contact_number)],
      ["email", normEmail(r.email)],
    ];
    for (const [kind, value] of keys) {
      if (!value) continue;
      const key = `${kind}:${value}`;
      const other = byKey.get(key);
      if (other === undefined) {
        byKey.set(key, i);
        continue;
      }
      parent[find(i)] = find(other);
      reasons[i].add(kind);
      reasons[other].add(kind);
    }
  });

  const groups = new Map<number, number[]>();
  rows.forEach((_, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  });
  const dupGroups = [...groups.values()].filter((g) => g.length > 1);

  const header = [
    "group", "supplier_id", "supplier_number", "name", "company", "phone", "email", "created_at",
    "batches", "price_history", "matched_on", "proposed_keep_id", "keep_id",
  ];
  const lines = [header.join(",")];
  dupGroups.forEach((g, gi) => {
    const keep = rows[g[0]]; // rows are ordered by created_at → the oldest
    for (const i of g) {
      const r = rows[i];
      lines.push(
        [
          gi + 1, r.id, r.supplier_number, r.name, r.company, [r.phone, r.contact_number].filter(Boolean).join(" / "),
          r.email, r.created_at, r.batches, r.price_history, [...reasons[i]].sort().join("+"), keep.id, "",
        ]
          .map(csvCell)
          .join(","),
      );
    }
  });
  writeFileSync(OUT, `${lines.join("\r\n")}\r\n`, "utf8");

  const inGroups = dupGroups.reduce((n, g) => n + g.length, 0);
  console.log(`${rows.length} active suppliers · ${dupGroups.length} duplicate groups covering ${inGroups} suppliers`);
  for (const [gi, g] of dupGroups.entries()) {
    console.log(`  #${gi + 1}: ${g.map((i) => `${rows[i].name} (${rows[i].company ?? "no company"}, ${rows[i].supplier_number})`).join(" | ")}`);
  }
  console.log(`Wrote ${OUT} — nothing in the database was changed.`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
