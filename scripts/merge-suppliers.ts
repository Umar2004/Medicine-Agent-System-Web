// Phase 3, Step B — merge duplicate suppliers, using the reviewed CSV from report-duplicate-suppliers.ts.
//
// One transaction: for every row whose keep_id names another supplier, repoint product_batches.supplier_id and
// supplier_price_history.supplier_id to the kept supplier, soft-delete the duplicate and write a SupplierMerged
// audit entry. Rows with an empty keep_id, "no merge" or their own id are left alone.
//
// Usage: npm run db:merge-suppliers -- [--map <file.csv>] [--dry-run]
//   --dry-run  prints the counts per merge and rolls everything back.
import { config } from "dotenv";
import postgres from "postgres";
import { ACTION_TYPES } from "../src/lib/constants";
import { DEFAULT_SUPPLIER_MAP, readSupplierMergeMap } from "./supplier-merge-map";

config({ path: ".env.local" });

const DRY_RUN = process.argv.includes("--dry-run");
const mapArg = process.argv.indexOf("--map");
const MAP = mapArg > -1 ? process.argv[mapArg + 1] : DEFAULT_SUPPLIER_MAP;
const ROLLBACK = Symbol("rollback");

interface SupplierRef {
  id: string;
  supplier_number: string;
  name: string;
  is_deleted: boolean;
}

async function main() {
  const merges = readSupplierMergeMap(MAP);
  console.log(`${MAP}: ${merges.size} supplier${merges.size === 1 ? "" : "s"} to merge${DRY_RUN ? " (dry run)" : ""}`);
  if (merges.size === 0) {
    console.log("Nothing to merge.");
    return;
  }

  const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
  try {
    await sql.begin(async (tx) => {
      const ids = [...new Set([...merges.keys(), ...merges.values()])];
      const found = await tx<SupplierRef[]>`
        select id, supplier_number, name, is_deleted from app.suppliers where id = any(${ids}::uuid[])`;
      const byId = new Map(found.map((s) => [s.id, s]));
      for (const id of ids) if (!byId.has(id)) throw new Error(`Supplier ${id} not found`);
      for (const keep of new Set(merges.values())) {
        if (byId.get(keep)!.is_deleted) throw new Error(`Kept supplier ${byId.get(keep)!.name} is deleted`);
      }

      let batches = 0;
      let history = 0;
      for (const [from, keep] of merges) {
        const a = byId.get(from)!;
        const b = byId.get(keep)!;
        const movedBatches = await tx`update app.product_batches set supplier_id = ${keep}::uuid, updated_at = now()
                                      where supplier_id = ${from}::uuid`;
        const movedHistory = await tx`update app.supplier_price_history set supplier_id = ${keep}::uuid
                                      where supplier_id = ${from}::uuid`;
        await tx`update app.suppliers set is_deleted = true, updated_at = now() where id = ${from}::uuid`;
        await tx`
          insert into app.user_logs (username, action_type, entity_name, entity_id, old_value, new_value, page)
          values ('system:merge-suppliers', ${ACTION_TYPES.SUPPLIER_MERGED}, 'Supplier', ${from},
                  ${JSON.stringify({ id: a.id, supplierNumber: a.supplier_number, name: a.name })},
                  ${JSON.stringify({ mergedInto: b.id, supplierNumber: b.supplier_number, name: b.name,
                                     batchesMoved: movedBatches.count, priceHistoryMoved: movedHistory.count })},
                  'scripts/merge-suppliers.ts')`;
        batches += movedBatches.count;
        history += movedHistory.count;
        console.log(
          `  ${a.supplier_number} ${a.name} → ${b.supplier_number} ${b.name}: ` +
            `${movedBatches.count} batches, ${movedHistory.count} price records`,
        );
      }
      console.log(`Total: ${merges.size} suppliers soft-deleted, ${batches} batches and ${history} price records repointed.`);
      if (DRY_RUN) throw ROLLBACK;
    });
    console.log("Merged.");
  } catch (err) {
    if (err !== ROLLBACK) throw err;
    console.log("Dry run — rolled back, nothing changed.");
  } finally {
    await sql.end();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
