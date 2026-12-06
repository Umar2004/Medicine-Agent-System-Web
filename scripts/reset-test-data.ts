// Wipe the web app's TEST business data in `app.*` and seed fresh master data (audit/phases/reset-test-data.md).
// The legacy .NET data in `public.*` is never touched. Users, companies, access, bank details, signatures and
// permissions are kept.
//
// Usage: npm run db:reset-test-data -- [--dry-run | --confirm] [--user <username>]
//   --dry-run (default)  truncate + seed inside a transaction, print the new counts and samples, then ROLL BACK.
//   --confirm            the only way to commit.
//   --user               who the SeedReset audit row is recorded for (default: the oldest active owner).
// The seed is deterministic: a re-run produces the same set (only ids and timestamps differ).
import { config } from "dotenv";
import postgres from "postgres";
import { ACTION_TYPES } from "../src/lib/constants";

config({ path: ".env.local" });

const CONFIRM = process.argv.includes("--confirm");
const userArg = process.argv.indexOf("--user");
const RUN_AS = userArg > -1 ? process.argv[userArg + 1] : null;

const KEEP = [
  "users",
  "refresh_tokens",
  "companies",
  "user_company_access",
  "company_bank_details",
  "signatures",
  "role_function_permissions",
  "role_permissions",
  "dashboard_modules",
] as const;
/** Drizzle's migration journal, if it lives in `app` (it normally sits in the `drizzle` schema). */
const KEEP_MIGRATIONS = ["__drizzle_migrations"];

const WIPE = [
  "packing_list_items",
  "packing_lists",
  "invoice_files",
  "invoice_items",
  "invoices",
  "document_revisions",
  "order_items",
  "orders",
  "quotation_items",
  "quotations",
  "batch_intakes",
  "supplier_price_history",
  "stock_receipts",
  "product_batches",
  "products",
  "manufacturers",
  "suppliers",
  "customers",
  "user_logs",
] as const;

// ---------------------------------------------------------------- seed data (deterministic)

interface Manufacturer {
  name: string;
  country: string;
  contactInfo: string;
  /** [brand name, generic name, unit] — 10 each. */
  products: [string, string, string][];
}

const MANUFACTURERS: Manufacturer[] = [
  {
    name: "Cipla Ltd",
    country: "India",
    contactInfo: "Export desk · export@cipla.example · +91 22 2482 6000 · Mumbai",
    products: [
      ["Amoxicillin 500mg Capsule", "Amoxicillin", "100's"],
      ["Azithromycin 500mg Tablet", "Azithromycin", "3's"],
      ["Ciprofloxacin 500mg Tablet", "Ciprofloxacin", "100's"],
      ["Salbutamol 100mcg Inhaler", "Salbutamol", "200 doses"],
      ["Budesonide 200mcg Inhaler", "Budesonide", "200 doses"],
      ["Montelukast 10mg Tablet", "Montelukast", "30's"],
      ["Lamivudine/Zidovudine 150/300mg Tablet", "Lamivudine + Zidovudine", "60's"],
      ["Tenofovir 300mg Tablet", "Tenofovir Disoproxil Fumarate", "30's"],
      ["Efavirenz 600mg Tablet", "Efavirenz", "30's"],
      ["Levocetirizine 5mg Tablet", "Levocetirizine", "100's"],
    ],
  },
  {
    name: "Sun Pharmaceutical Industries Ltd",
    country: "India",
    contactInfo: "International business · intl@sunpharma.example · +91 22 4324 4324 · Mumbai",
    products: [
      ["Atorvastatin 20mg Tablet", "Atorvastatin", "30's"],
      ["Rosuvastatin 10mg Tablet", "Rosuvastatin", "30's"],
      ["Metformin 500mg Tablet", "Metformin Hydrochloride", "100's"],
      ["Glimepiride 2mg Tablet", "Glimepiride", "30's"],
      ["Pantoprazole 40mg Tablet", "Pantoprazole", "100's"],
      ["Omeprazole 20mg Capsule", "Omeprazole", "100's"],
      ["Clopidogrel 75mg Tablet", "Clopidogrel", "28's"],
      ["Telmisartan 40mg Tablet", "Telmisartan", "30's"],
      ["Losartan 50mg Tablet", "Losartan Potassium", "28's"],
      ["Amlodipine 5mg Tablet", "Amlodipine", "100's"],
    ],
  },
  {
    name: "Dr. Reddy's Laboratories Ltd",
    country: "India",
    contactInfo: "Emerging markets · em@drreddys.example · +91 40 4900 2900 · Hyderabad",
    products: [
      ["Ceftriaxone 1g Injection", "Ceftriaxone", "10 vials"],
      ["Cefixime 200mg Tablet", "Cefixime", "10's"],
      ["Cefuroxime 500mg Tablet", "Cefuroxime Axetil", "10's"],
      ["Levofloxacin 500mg Tablet", "Levofloxacin", "10's"],
      ["Ondansetron 4mg Tablet", "Ondansetron", "10's"],
      ["Ranitidine 150mg Tablet", "Ranitidine", "100's"],
      ["Esomeprazole 40mg Tablet", "Esomeprazole", "30's"],
      ["Ibuprofen 400mg Tablet", "Ibuprofen", "100's"],
      ["Diclofenac Sodium 50mg Tablet", "Diclofenac Sodium", "100's"],
      ["Naproxen 500mg Tablet", "Naproxen", "100's"],
    ],
  },
  {
    name: "State Pharmaceuticals Manufacturing Corporation",
    country: "Sri Lanka",
    contactInfo: "Sales · sales@spmc.example · +94 11 263 6060 · Ratmalana",
    products: [
      ["Paracetamol 500mg Tablet", "Paracetamol", "1000's"],
      ["Chlorpheniramine 4mg Tablet", "Chlorpheniramine Maleate", "1000's"],
      ["Prednisolone 5mg Tablet", "Prednisolone", "1000's"],
      ["Folic Acid 5mg Tablet", "Folic Acid", "1000's"],
      ["Ferrous Sulphate 200mg Tablet", "Ferrous Sulphate", "1000's"],
      ["Vitamin B Complex Tablet", "Vitamin B Complex", "1000's"],
      ["Metronidazole 400mg Tablet", "Metronidazole", "500's"],
      ["Cotrimoxazole 480mg Tablet", "Sulfamethoxazole + Trimethoprim", "500's"],
      ["Atenolol 50mg Tablet", "Atenolol", "500's"],
      ["Enalapril 5mg Tablet", "Enalapril Maleate", "500's"],
    ],
  },
  {
    name: "Getz Pharma (Pvt) Ltd",
    country: "Pakistan",
    contactInfo: "Export division · export@getzpharma.example · +92 21 3863 6363 · Karachi",
    products: [
      ["Artemether/Lumefantrine 20/120mg Tablet", "Artemether + Lumefantrine", "24's"],
      ["Doxycycline 100mg Capsule", "Doxycycline", "100's"],
      ["Fluconazole 150mg Capsule", "Fluconazole", "1's"],
      ["Clarithromycin 500mg Tablet", "Clarithromycin", "10's"],
      ["Moxifloxacin 400mg Tablet", "Moxifloxacin", "5's"],
      ["Gliclazide 80mg Tablet", "Gliclazide", "60's"],
      ["Sitagliptin 50mg Tablet", "Sitagliptin", "28's"],
      ["Bisoprolol 5mg Tablet", "Bisoprolol Fumarate", "30's"],
      ["Escitalopram 10mg Tablet", "Escitalopram", "28's"],
      ["Pregabalin 75mg Capsule", "Pregabalin", "14's"],
    ],
  },
  {
    name: "Square Pharmaceuticals PLC",
    country: "Bangladesh",
    contactInfo: "International marketing · intl@squarepharma.example · +880 2 883 3047 · Dhaka",
    products: [
      ["Cetirizine 10mg Tablet", "Cetirizine", "100's"],
      ["Loratadine 10mg Tablet", "Loratadine", "100's"],
      ["Domperidone 10mg Tablet", "Domperidone", "100's"],
      ["Albendazole 400mg Tablet", "Albendazole", "1's"],
      ["Mebendazole 100mg Tablet", "Mebendazole", "6's"],
      ["Zinc Sulphate 20mg Tablet", "Zinc Sulphate", "100's"],
      ["Oral Rehydration Salts Sachet", "Oral Rehydration Salts", "50 sachets"],
      ["Calcium Carbonate 500mg Tablet", "Calcium Carbonate", "100's"],
      ["Hyoscine Butylbromide 10mg Tablet", "Hyoscine Butylbromide", "100's"],
      ["Furosemide 40mg Tablet", "Furosemide", "100's"],
    ],
  },
  {
    name: "Beximco Pharmaceuticals Ltd",
    country: "Bangladesh",
    contactInfo: "Export · export@beximcopharma.example · +880 2 5861 1001 · Dhaka",
    products: [
      ["Flucloxacillin 500mg Capsule", "Flucloxacillin", "100's"],
      ["Cephalexin 500mg Capsule", "Cephalexin", "100's"],
      ["Erythromycin 250mg Tablet", "Erythromycin", "100's"],
      ["Nitrofurantoin 100mg Capsule", "Nitrofurantoin", "30's"],
      ["Tramadol 50mg Capsule", "Tramadol Hydrochloride", "100's"],
      ["Aceclofenac 100mg Tablet", "Aceclofenac", "100's"],
      ["Carvedilol 6.25mg Tablet", "Carvedilol", "30's"],
      ["Spironolactone 25mg Tablet", "Spironolactone", "100's"],
      ["Hydrochlorothiazide 25mg Tablet", "Hydrochlorothiazide", "100's"],
      ["Levothyroxine 50mcg Tablet", "Levothyroxine Sodium", "100's"],
    ],
  },
  {
    name: "STADA Arzneimittel AG",
    country: "Germany",
    contactInfo: "Export sales · export@stada.example · +49 6101 603 0 · Bad Vilbel",
    products: [
      ["Simvastatin 20mg Tablet", "Simvastatin", "30's"],
      ["Lisinopril 10mg Tablet", "Lisinopril", "30's"],
      ["Ramipril 5mg Capsule", "Ramipril", "28's"],
      ["Valsartan 80mg Tablet", "Valsartan", "28's"],
      ["Candesartan 8mg Tablet", "Candesartan Cilexetil", "28's"],
      ["Allopurinol 100mg Tablet", "Allopurinol", "100's"],
      ["Diazepam 5mg Tablet", "Diazepam", "100's"],
      ["Sertraline 50mg Tablet", "Sertraline", "30's"],
      ["Fluoxetine 20mg Capsule", "Fluoxetine", "30's"],
      ["Gabapentin 300mg Capsule", "Gabapentin", "50's"],
    ],
  },
  {
    name: "Accord Healthcare Ltd",
    country: "United Kingdom",
    contactInfo: "Export · export@accord-healthcare.example · +44 1271 385 200 · Barnstaple",
    products: [
      ["Methotrexate 2.5mg Tablet", "Methotrexate", "100's"],
      ["Tamoxifen 20mg Tablet", "Tamoxifen", "30's"],
      ["Letrozole 2.5mg Tablet", "Letrozole", "30's"],
      ["Anastrozole 1mg Tablet", "Anastrozole", "28's"],
      ["Capecitabine 500mg Tablet", "Capecitabine", "120's"],
      ["Hydroxychloroquine 200mg Tablet", "Hydroxychloroquine Sulphate", "60's"],
      ["Warfarin 5mg Tablet", "Warfarin Sodium", "28's"],
      ["Propranolol 40mg Tablet", "Propranolol Hydrochloride", "28's"],
      ["Haloperidol 5mg Tablet", "Haloperidol", "28's"],
      ["Quetiapine 100mg Tablet", "Quetiapine", "60's"],
    ],
  },
  {
    name: "Lupin Ltd",
    country: "India",
    contactInfo: "Institutional business · inst@lupin.example · +91 22 6640 2323 · Mumbai",
    products: [
      ["Rifampicin/Isoniazid 150/75mg Tablet", "Rifampicin + Isoniazid", "28's"],
      ["Ethambutol 400mg Tablet", "Ethambutol", "100's"],
      ["Pyrazinamide 500mg Tablet", "Pyrazinamide", "100's"],
      ["Isoniazid 300mg Tablet", "Isoniazid", "100's"],
      ["Cefpodoxime 200mg Tablet", "Cefpodoxime Proxetil", "10's"],
      ["Amoxicillin/Clavulanate 625mg Tablet", "Amoxicillin + Clavulanic Acid", "14's"],
      ["Levonorgestrel/Ethinylestradiol Tablet", "Levonorgestrel + Ethinylestradiol", "28's"],
      ["Misoprostol 200mcg Tablet", "Misoprostol", "28's"],
      ["Oxytocin 10IU Injection", "Oxytocin", "10 ampoules"],
      ["Dexamethasone 4mg Injection", "Dexamethasone", "10 ampoules"],
    ],
  },
];

/** Low-stock thresholds cycle through these (50–500). */
const THRESHOLDS = [50, 100, 150, 200, 250, 300, 400, 500];

const SUPPLIERS = [
  ["Ceylon Medical Distributors (Pvt) Ltd", "Nimal Perera", "+94 11 257 4410", "+94 77 341 2290", "No. 45, Galle Road", "Colombo 03"],
  ["Lanka Pharma Traders (Pvt) Ltd", "Sunil Fernando", "+94 11 243 8812", "+94 71 552 0193", "No. 112, Baseline Road", "Colombo 10"],
  ["Island Healthcare Supplies", "Chamari Wijesinghe", "+94 81 222 4567", "+94 76 803 1145", "No. 18, Peradeniya Road", "Kandy"],
  ["Serendib Pharmaceuticals (Pvt) Ltd", "Ruwan Jayasuriya", "+94 11 258 9031", "+94 77 920 4478", "No. 7, Havelock Road", "Colombo 05"],
  ["Wellcare Drug House", "Dilani Gunawardena", "+94 31 222 7754", "+94 72 418 6630", "No. 64, Main Street", "Negombo"],
  ["Ruhuna Medical Agencies", "Kasun Abeywardena", "+94 91 223 1198", "+94 77 655 2017", "No. 23, Wakwella Road", "Galle"],
  ["Kelani Pharma Distributors", "Pradeep Silva", "+94 11 291 5520", "+94 70 334 8891", "No. 301, Kandy Road", "Kelaniya"],
  ["Mount Lavinia Medical Stores", "Anoma Rathnayake", "+94 11 273 6642", "+94 71 908 3356", "No. 9, Hotel Road", "Dehiwala-Mount Lavinia"],
  ["Jaffna Pharmacy Wholesale", "Sivakumar Rajendran", "+94 21 222 6083", "+94 77 712 4402", "No. 56, Hospital Road", "Jaffna"],
  ["Central Medi Supplies (Pvt) Ltd", "Tharindu Bandara", "+94 37 222 4310", "+94 76 245 9917", "No. 88, Colombo Road", "Kurunegala"],
] as const;

/** 4 / 3 / 3 over the three companies (matched by name). [code, name, business name, contact, phone, address, city, country] */
const CUSTOMERS: Record<string, [string, string, string, string, string, string, string, string][]> = {
  "Alpha Pharma Ltd": [
    ["NMS", "Nairobi MedSupplies", "Nairobi MedSupplies Ltd", "James Mwangi", "+254 20 445 7120", "Mombasa Road, Industrial Area", "Nairobi", "Kenya"],
    ["MHD", "Mombasa Health Distributors", "Mombasa Health Distributors Ltd", "Fatuma Omar", "+254 41 231 6655", "Moi Avenue, Plot 214", "Mombasa", "Kenya"],
    ["KPT", "Kampala Pharma Traders", "Kampala Pharma Traders (U) Ltd", "Moses Okello", "+256 41 434 9087", "Plot 12, Nkrumah Road", "Kampala", "Uganda"],
    ["HMS", "Honiara Medical Stores", "Honiara Medical Stores Ltd", "Peter Tafea", "+677 21 455", "Mendana Avenue, Point Cruz", "Honiara", "Solomon Islands"],
  ],
  "Global Medicine Corp": [
    ["DSP", "Dar es Salaam Pharmaceuticals", "Dar es Salaam Pharmaceuticals Ltd", "Neema Mushi", "+255 22 286 3301", "Nyerere Road, Plot 88", "Dar es Salaam", "Tanzania"],
    ["KHI", "Kigali Health Imports", "Kigali Health Imports Ltd", "Eric Habimana", "+250 788 314 552", "KN 4 Avenue, Nyarugenge", "Kigali", "Rwanda"],
    ["AMS", "Addis Medical Supplies", "Addis Medical Supplies PLC", "Selam Tesfaye", "+251 11 552 7740", "Bole Road, Woreda 03", "Addis Ababa", "Ethiopia"],
  ],
  "Medi Scop 2": [
    ["LPW", "Lusaka Pharma Wholesale", "Lusaka Pharma Wholesale Ltd", "Mwila Banda", "+260 211 236 418", "Cairo Road, Stand 4471", "Lusaka", "Zambia"],
    ["LDD", "Lilongwe Drug Distributors", "Lilongwe Drug Distributors Ltd", "Chikondi Phiri", "+265 1 754 220", "Kamuzu Procession Road", "Lilongwe", "Malawi"],
    ["PMM", "Port Moresby Medical", "Port Moresby Medical Supplies Ltd", "John Kila", "+675 321 4480", "Waigani Drive, Section 21", "Port Moresby", "Papua New Guinea"],
  ],
};

/** "Lanka Pharma Traders (Pvt) Ltd" → "lankapharmatraders" (for the .example contact emails). */
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/\b(ltd|plc|pvt)\b/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 30);
const d = (prefix: string, n: number, width: number) => `${prefix}-${String(n).padStart(width, "0")}`;

// ---------------------------------------------------------------- script

class Rollback extends Error {}

function describeHost(url: string) {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || "5432"} / database "${u.pathname.replace(/^\//, "")}" / user "${decodeURIComponent(u.username)}" (password hidden)`;
  } catch {
    return "(could not parse DATABASE_URL)";
  }
}

type Sql = postgres.Sql | postgres.TransactionSql;

async function counts(sql: Sql, tables: readonly string[]) {
  const parts = tables.map((t) => `select '${t}' as t, count(*)::int as n from app.${t}`).join(" union all ");
  const rows = await sql.unsafe<{ t: string; n: number }[]>(parts);
  return new Map(rows.map((r) => [r.t, r.n]));
}

function printCounts(title: string, before: Map<string, number>, after?: Map<string, number>) {
  console.log(`\n${title}`);
  for (const [t, n] of before) {
    const a = after?.get(t);
    console.log(`  ${t.padEnd(28)} ${String(n).padStart(7)}${a === undefined ? "" : `  →  ${String(a).padStart(5)}`}`);
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (.env.local)");
  console.log(`Mode: ${CONFIRM ? "CONFIRM — changes will be COMMITTED" : "DRY RUN — everything is rolled back"}`);
  console.log(`Database: ${describeHost(url)}`);

  const products = MANUFACTURERS.flatMap((m) => m.products.map((p) => p[0]));
  if (MANUFACTURERS.length !== 10 || SUPPLIERS.length !== 10 || products.length !== 100) throw new Error("Seed sizes are wrong");
  if (new Set(products.map((p) => p.toLowerCase())).size !== products.length) throw new Error("Duplicate product brand name");

  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    // Every app table must be known.
    const tables = (await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'app' and table_type = 'BASE TABLE'`).map((r) => r.table_name);
    const known = new Set<string>([...KEEP, ...KEEP_MIGRATIONS, ...WIPE]);
    const unknown = tables.filter((t) => !known.has(t));
    if (unknown.length) throw new Error(`Unknown app table(s): ${unknown.join(", ")} — not in the Keep or Wipe list. Stopping.`);
    const missing = [...KEEP, ...WIPE].filter((t) => !tables.includes(t));
    if (missing.length) throw new Error(`Expected app table(s) missing: ${missing.join(", ")}. Stopping.`);

    const keepBefore = await counts(sql, KEEP);
    const wipeBefore = await counts(sql, WIPE);
    printCounts("KEEP tables (must not change):", keepBefore);
    printCounts("WIPE tables (before):", wipeBefore);

    const companies = await sql<{ id: string; name: string }[]>`
      select id, name from app.companies where is_deleted = false order by name`;
    const companyId = new Map(companies.map((c) => [c.name, c.id]));
    for (const name of Object.keys(CUSTOMERS)) if (!companyId.has(name)) throw new Error(`Company "${name}" not found`);

    const [runner] = RUN_AS
      ? await sql<{ id: string; username: string }[]>`select id, username from app.users where username = ${RUN_AS} and is_deleted = false`
      : await sql<{ id: string; username: string }[]>`
          select id, username from app.users where role = 'owner' and status = 'active' and is_deleted = false
          order by created_at limit 1`;
    if (!runner) throw new Error(RUN_AS ? `User "${RUN_AS}" not found` : "No active owner found");
    console.log(`\nSeedReset audit row recorded for: ${runner.username}`);

    
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(`truncate ${WIPE.map((t) => `app.${t}`).join(", ")}`); // no CASCADE on purpose

        // Timestamps step one second apart so lists sort in seed order (number 1 oldest).
        const base = Date.now() - 1000 * 1000;
        let tick = 0;
        const at = () => new Date(base + 1000 * tick++);

        const mfgRows = MANUFACTURERS.map((m, i) => ({
          manufacturer_number: d("MFG", i + 1, 8),
          name: m.name,
          country: m.country,
          contact_info: m.contactInfo,
          created_at: at(),
        }));
        const mfgs = await tx<{ id: string; name: string }[]>`
          insert into app.manufacturers ${tx(mfgRows)} returning id, name`;
        const mfgId = new Map(mfgs.map((m) => [m.name, m.id]));

        const supplierRows = SUPPLIERS.map(([name, contact, phone, mobile, address, city], i) => ({
          supplier_number: d("SUPP", i + 1, 7),
          name,
          contact_person: contact,
          phone,
          contact_number: mobile,
          email: `orders@${slug(name)}.example`,
          address,
          city,
          country: "Sri Lanka",
          created_at: at(),
        }));
        await tx`insert into app.suppliers ${tx(supplierRows)}`;

        let n = 0;
        const productRows = MANUFACTURERS.flatMap((m) =>
          m.products.map(([brand, generic, unit]) => {
            n++;
            return {
              product_number: d("PROD", n, 7),
              brand_name: brand,
              generic_name: generic,
              manufacturer_id: mfgId.get(m.name)!,
              unit,
              country: m.country,
              low_stock_threshold: THRESHOLDS[(n - 1) % THRESHOLDS.length],
              created_at: at(),
            };
          }),
        );
        await tx`insert into app.products ${tx(productRows)}`;

        const customerRows = Object.entries(CUSTOMERS).flatMap(([company, list]) =>
          list.map(([code, name, business, contact, phone, address, city, country], i) => ({
            company_id: companyId.get(company)!,
            customer_number: d("CUSTOMER", i + 1, 7),
            code,
            name,
            business_name: business,
            contact_person: contact,
            phone,
            email: `purchasing@${slug(name)}.example`,
            address,
            city,
            country,
            created_at: at(),
          })),
        );
        await tx`insert into app.customers ${tx(customerRows)}`;

        const seeded = {
          manufacturers: mfgRows.length,
          suppliers: supplierRows.length,
          products: productRows.length,
          customers: customerRows.length,
          customersPerCompany: Object.fromEntries(Object.entries(CUSTOMERS).map(([c, l]) => [c, l.length])),
          wipedRows: Object.fromEntries(wipeBefore),
        };
        await tx`
          insert into app.user_logs (user_id, username, action_type, entity_name, new_value, page)
          values (${runner.id}::uuid, ${runner.username}, ${ACTION_TYPES.SEED_RESET}, 'TestData',
                  ${JSON.stringify(seeded)}, 'scripts/reset-test-data.ts')`;

        const wipeAfter = await counts(tx, WIPE);
        const keepAfterInTx = await counts(tx, KEEP);
        printCounts("WIPE tables (before → after, inside the transaction):", wipeBefore, wipeAfter);
        if (!checkKeep(keepBefore, keepAfterInTx, "inside the transaction")) throw new Error("Keep tables changed — rolled back.");

        console.log("\nSamples (first 5 of each new table):");
        console.table(await tx`select manufacturer_number, name, country, contact_info from app.manufacturers order by manufacturer_number limit 5`);
        console.table(await tx`select supplier_number, name, contact_person, phone, contact_number, email, city from app.suppliers order by supplier_number limit 5`);
        console.table(await tx`
          select p.product_number, p.brand_name, p.generic_name, p.unit, m.name as manufacturer, p.country, p.low_stock_threshold
          from app.products p join app.manufacturers m on m.id = p.manufacturer_id order by p.product_number limit 5`);
        console.table(await tx`
          select co.name as company, c.customer_number, c.code, c.business_name, c.contact_person, c.city, c.country
          from app.customers c join app.companies co on co.id = c.company_id order by co.name, c.customer_number`);
        console.table(await tx`select username, action_type, entity_name, left(new_value, 90) as new_value from app.user_logs`);

        if (!CONFIRM) throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
      console.log("\nDRY RUN — rolled back. Nothing was changed. Run with --confirm to commit.");
      const wipeNow = await counts(sql, WIPE);
      const unchanged = [...wipeBefore].every(([t, c]) => wipeNow.get(t) === c);
      console.log(unchanged ? "Verified: wipe-table counts are back to the 'before' values." : "WARNING: counts differ from before!");
      return;
    }

    console.log("\nCOMMITTED.");
    printCounts("All tables after commit:", await counts(sql, [...KEEP, ...WIPE]));
    checkKeep(keepBefore, await counts(sql, KEEP), "after commit");
  } finally {
    await sql.end();
  }
}

function checkKeep(before: Map<string, number>, after: Map<string, number>, when: string): boolean {
  const changed = [...before].filter(([t, n]) => after.get(t) !== n);
  if (changed.length) {
    console.error(`\n!!! KEEP TABLE COUNTS CHANGED ${when.toUpperCase()}: ${changed.map(([t, n]) => `${t} ${n} → ${after.get(t)}`).join(", ")} !!!`);
    process.exitCode = 1;
    return false;
  }
  console.log(`
Keep tables unchanged ${when} ✓`);
  return true;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
