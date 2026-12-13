# CLAUDE.md — Medicine Agent System (Next.js Rebuild)

> **Project:** Medicine Agent System — Web Rebuild  
> **Brand:** Vexora Labs  
> **Version:** 3.0 (based on corrected owner specification)  
> **Last Updated:** November 2026

---

## 1. PROJECT OVERVIEW

Medicine Agent is a **pharmaceutical export/trading management system** for companies that:
- Source medicines from suppliers (pay in **LKR** — Sri Lankan Rupees)
- Store them in a **single shared warehouse** (batch-level tracking)
- Sell to international customers, primarily in East Africa/Kenya (price in **USD**)
- Generate Quotations, Proforma Invoices and Commercial Invoices for C&F export (QT → PI → CI, §7.2)

This is a full rebuild of the existing .NET 8 (ASP.NET Core API + WPF Desktop) system into a modern Next.js 15 web application.

---

## 2. TECH STACK

| Layer | Technology | Notes |
|-------|-----------|-------|
| **Framework** | Next.js 15 (App Router) | TypeScript, Server Components, API Routes |
| **Language** | TypeScript (strict mode) | No `any` types |
| **Database** | PostgreSQL via Supabase | Fresh database for dev (migrate data later) |
| **ORM** | Drizzle ORM | Type-safe queries, snake_case columns |
| **Auth** | JWT (access + refresh tokens) | BCrypt password hashing, refresh token rotation |
| **UI Framework** | Tailwind CSS v4 + shadcn/ui | Radix primitives underneath |
| **Tables** | TanStack Table v8 | Server-side pagination, sorting, filtering |
| **Data Fetching** | TanStack Query v5 | Caching, optimistic updates |
| **Charts** | ECharts (via echarts-for-react) | Dashboard analytics |
| **PDF Generation** | Puppeteer (server-side) | HTML-to-PDF rendering |
| **File Storage** | Supabase Storage | Company logos, e-signatures, company stamps |
| **Forms** | React Hook Form + Zod | Schema-based validation |
| **Icons** | Lucide React | Consistent icon set |
| **Date Handling** | date-fns | MM/YYYY formatting |
| **Alerts** | SweetAlert2 | Confirmations, success/error/warning popups |
| **Toasts** | Sonner | Quick background notifications (auto-dismiss) |
| **State** | Zustand | Client-side stores |
| **Excel Export** | ExcelJS | Report/data exports |
| **Hosting** | AWS EC2 + Docker | Puppeteer works natively, no cold-start |

### Security

- httpOnly cookies for JWT tokens (not localStorage)
- Login rate-limiting: 5 attempts per 15 minutes per username
- One-time owner setup route disabled after first owner exists
- Log `PERMISSION_DENIED` events in audit trail

---

## 3. PROJECT STRUCTURE

```
medicine-agent/
├── CLAUDE.md
├── next.config.ts
├── package.json
├── tsconfig.json
├── drizzle.config.ts
├── .env.local                         # Never commit
├── .env.example
│
├── src/
│   ├── app/                           # Next.js App Router
│   │   ├── layout.tsx                 # Root layout (fonts, providers)
│   │   ├── page.tsx                   # Redirect to /login or /dashboard
│   │   │
│   │   ├── (auth)/
│   │   │   ├── login/page.tsx
│   │   │   └── layout.tsx             # Centered layout, no sidebar
│   │   │
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx             # Sidebar + topbar + company selector
│   │   │   ├── dashboard/page.tsx
│   │   │   ├── products/
│   │   │   │   ├── page.tsx           # Product list
│   │   │   │   └── [id]/page.tsx      # Product detail/edit
│   │   │   ├── stock-receipts/        # Stock Receiving (GRN book) + [id] detail
│   │   │   ├── batches/
│   │   │   ├── customers/
│   │   │   ├── suppliers/
│   │   │   ├── manufacturers/
│   │   │   ├── quotations/            # QT
│   │   │   │   ├── page.tsx           # Quotation list/history
│   │   │   │   ├── new/page.tsx       # Quotation wizard
│   │   │   │   └── [id]/
│   │   │   │       ├── page.tsx       # View quotation (send / accept / convert to PI)
│   │   │   │       └── edit/page.tsx  # Edit / revise quotation
│   │   │   ├── orders/                # PI (and the CI it becomes)
│   │   │   │   ├── page.tsx           # Orders list (PIs + CIs)
│   │   │   │   ├── new/page.tsx       # PI wizard (direct, no quotation)
│   │   │   │   └── [id]/
│   │   │   │       ├── page.tsx       # View PI (send / confirm / batches / create CI)
│   │   │   │       ├── edit/page.tsx  # Edit / revise PI
│   │   │   │       ├── packing/page.tsx   # Packing: packing list + batches (Phase 7)
│   │   │   │       └── assign-batches/page.tsx  # → redirects to packing
│   │   │   ├── invoices/              # CI
│   │   │   │   ├── page.tsx
│   │   │   │   ├── [id]/page.tsx
│   │   │   │   └── [id]/packing/page.tsx  # → redirects to the order's packing page
│   │   │   ├── supplier-prices/          # Supplier price comparison
│   │   │   ├── bank-accounts/
│   │   │   ├── reports/
│   │   │   ├── audit-log/
│   │   │   ├── users/
│   │   │   ├── roles/
│   │   │   ├── companies/             # owner: company details, logo, company stamps (CompanyFormSheet)
│   │   │   └── settings/              # the user's own e-signatures
│   │   │
│   │   └── api/                       # Route Handlers
│   │       ├── auth/
│   │       │   ├── login/route.ts
│   │       │   ├── refresh/route.ts
│   │       │   ├── logout/route.ts
│   │       │   └── register-owner/route.ts
│   │       ├── users/route.ts
│   │       ├── companies/route.ts
│   │       ├── products/route.ts
│   │       ├── batches/route.ts
│   │       ├── customers/route.ts
│   │       ├── suppliers/route.ts
│   │       ├── manufacturers/route.ts
│   │       ├── quotations/route.ts        # QT (+ [id]/send|accept|reject|convert|pdf)
│   │       ├── orders/route.ts            # PI/CI (+ [id]/send|confirm|assign-batches|undo-batches|finalize|complete|cancel|pdf)
│   │       ├── revisions/route.ts
│   │       ├── invoices/route.ts
│   │       ├── bank-details/route.ts
│   │       ├── dashboard/route.ts
│   │       ├── reports/route.ts
│   │       ├── audit-log/route.ts
│   │       ├── supplier-price-history/route.ts
│   │       ├── permissions/route.ts
│   │       ├── signatures/route.ts
│   │       └── packing-lists/route.ts
│   │       # PDFs are served by each document's own …/[id]/pdf route
│   │
│   ├── components/
│   │   ├── ui/                        # shadcn/ui (kebab-case, as generated)
│   │   ├── layout/
│   │   │   ├── Sidebar.tsx
│   │   │   ├── Topbar.tsx
│   │   │   └── CompanySelector.tsx
│   │   ├── forms/
│   │   ├── tables/
│   │   ├── modals/
│   │   ├── pdf/                       # PDF template components
│   │   │   ├── ProformaInvoice.tsx    # shared PriceDocument (PI) …
│   │   │   ├── QuotationPdf.tsx       # … and its quotation variant
│   │   │   ├── CommercialInvoice.tsx
│   │   │   └── PackingList.tsx
│   │   └── shared/
│   │       ├── DataTable.tsx
│   │       ├── PageHeader.tsx
│   │       ├── SearchInput.tsx
│   │       ├── StatusBadge.tsx
│   │       └── ConfirmDialog.tsx
│   │
│   ├── db/
│   │   ├── index.ts                   # Drizzle client
│   │   ├── schema/
│   │   │   ├── users.ts
│   │   │   ├── companies.ts
│   │   │   ├── products.ts
│   │   │   ├── batches.ts
│   │   │   ├── customers.ts
│   │   │   ├── suppliers.ts
│   │   │   ├── manufacturers.ts
│   │   │   ├── orders.ts
│   │   │   ├── invoices.ts
│   │   │   ├── packing-lists.ts
│   │   │   ├── bank-details.ts
│   │   │   ├── audit-logs.ts
│   │   │   ├── permissions.ts
│   │   │   └── index.ts
│   │   └── migrations/
│   │
│   ├── lib/
│   │   ├── auth.ts                    # JWT issue/verify, BCrypt, middleware
│   │   ├── refresh-tokens.ts          # Refresh token rotation
│   │   ├── permissions.ts             # Permission checking
│   │   ├── company-context.ts         # Company ID resolution
│   │   ├── audit.ts                   # Audit logging (fire-and-forget)
│   │   ├── number-generator.ts        # PROD-0000001 etc.
│   │   ├── pdf.ts                     # Puppeteer PDF generation
│   │   ├── supabase-storage.ts        # File upload/download
│   │   ├── utils.ts
│   │   ├── constants.ts               # Action types, roles, statuses
│   │   └── validations/               # Zod schemas
│   │       ├── auth.ts
│   │       ├── products.ts
│   │       ├── batches.ts
│   │       ├── customers.ts
│   │       ├── orders.ts
│   │       ├── invoices.ts
│   │       └── index.ts
│   │
│   ├── hooks/
│   │   ├── use-auth.ts
│   │   ├── use-company.ts
│   │   ├── use-permissions.ts
│   │   └── use-debounce.ts
│   │
│   ├── stores/
│   │   ├── auth-store.ts
│   │   └── company-store.ts
│   │
│   ├── types/
│   │   ├── api.ts
│   │   ├── entities.ts
│   │   └── index.ts
│   │
│   └── styles/
│       └── globals.css
│
├── public/
│   ├── logo.svg
│   └── favicon.ico
│
└── scripts/
    ├── seed.ts
    └── migrate.ts
```

---

## 4. DESIGN SYSTEM

### Brand: Vexora Labs

| Token | Value | Usage |
|-------|-------|-------|
| **Primary** | `#0F766E` (Deep Teal) | Buttons, links, active states |
| **Primary Hover** | `#0D6D64` | Hover states |
| **Primary Light** | `#CCFBF1` | Badges, light backgrounds |
| **Sidebar BG** | `#0F172A` (Dark Slate) | Sidebar background |
| **Sidebar Hover** | `#1E293B` | Sidebar item hover |
| **Sidebar Active** | `#0F766E` on dark | Active sidebar item |
| **Background** | `#F8FAFC` | Page background |
| **Card BG** | `#FFFFFF` | Card/panel background |
| **Border** | `#E2E8F0` | Borders, dividers |
| **Text Primary** | `#0F172A` | Headings, body text |
| **Text Secondary** | `#64748B` | Labels, descriptions |
| **Text Muted** | `#94A3B8` | Placeholders, hints |
| **Success** | `#10B981` | Approved, in-stock |
| **Warning** | `#F59E0B` | Near-expiry, pending |
| **Danger** | `#EF4444` | Expired, errors, cancel |
| **Info** | `#3B82F6` | Information badges |

**Dark theme (Obsidian + Teal):** `next-themes` toggles `.dark` on `<html>` (Topbar sun/moon). All colours are tokens in `src/styles/globals.css` (`:root` / `.dark`) — never hard-code Tailwind palette colours in components. Status text uses `text-success-text` / `text-warning-text` / `text-info-text` / `text-violet-text`; logo and signature previews use `bg-paper` (white in both themes); chart colours live in `EChart.tsx` per theme.

### Typography

| Element | Font | Weight | Size |
|---------|------|--------|------|
| Headings | Inter | 600–700 | 24–32px |
| Body | Inter | 400 | 14–16px |
| Labels | Inter | 500 | 12–14px |
| Code/Numbers | IBM Plex Mono | 400 | 13–14px |
| Table Data | Inter | 400 | 13–14px |

### Layout

- **Sidebar:** 260px wide, collapsible to 64px icons, dark `#0F172A`
- **Topbar:** 64px height, company selector + user avatar/menu
- **Content:** Max-width 1400px centered, 24px padding
- **Cards:** White bg, 1px border, 8px radius, subtle shadow
- **Tables:** Full-width in cards, alternating row hover, sticky header
- **Forms:** Single-column default, two-column for related fields
- **Modals:** shadcn Sheet for create/edit, Dialog for confirmations

---

## 5. DATABASE SCHEMA

### Multi-Tenancy Model

```
SHARED (No company scope — one physical warehouse):
  ├── products
  ├── product_batches
  ├── manufacturers
  ├── suppliers                             (shared since Phase 3; legacy company_id column unused)
  ├── stock_receipts                        (Phase 4 — warehouse delivery book, GRN-…)
  └── batch_intakes                         (Phase 5 — received stock → batch, per receipt; order_id = the packing PI)

COMPANY-SCOPED (Has company_id — filtered in ALL queries):
  ├── customers
  ├── quotations + quotation_items          (QT — never touch inventory)
  ├── orders + order_items                  (PI and CI — see document_type)
  ├── document_revisions                    (QT/PI version history; scoped via the parent document)
  ├── invoices + invoice_items + invoice_files
  ├── company_bank_details
  ├── company_stamps                        (Phase 9a — address seal; the company's, any member may pick it)
  ├── order_advance_payments                (Phase 9a — advances received against a PI; PI PDF only)
  ├── supplier_price_history                (delivery costs since Phase 6: company_id NULL → shown in every company;
  │                                          older rows: company_id = the company whose order recorded the price)
  └── packing_lists + packing_list_items     (one per order since Phase 7; invoice_id = the CI it prints for)
```

### Tables

```sql
-- ===================== USERS & AUTH =====================

CREATE TABLE users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username          TEXT NOT NULL UNIQUE,
  password_hash     TEXT NOT NULL,
  full_name         TEXT NOT NULL,
  email             TEXT,
  phone             TEXT,
  role              TEXT NOT NULL DEFAULT 'staff',
    -- 'owner','admin','manager','office_staff','warehouse_staff','staff'
  status            TEXT NOT NULL DEFAULT 'active',  -- 'active','inactive'
  last_login_at     TIMESTAMPTZ,
  password_changed_at TIMESTAMPTZ,                  -- access tokens issued before this are rejected
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  updated_at        TIMESTAMPTZ DEFAULT NOW(),
  is_deleted        BOOLEAN DEFAULT FALSE
);

CREATE TABLE refresh_tokens (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id),
  token_hash        TEXT NOT NULL,        -- SHA-256 of plaintext
  expires_at        TIMESTAMPTZ NOT NULL,
  revoked_at        TIMESTAMPTZ,
  replaced_by_id    UUID REFERENCES refresh_tokens(id),
  user_agent        TEXT,
  ip_address        TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE user_company_access (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id),
  company_id        UUID NOT NULL REFERENCES companies(id),
  is_default        BOOLEAN DEFAULT FALSE,
  UNIQUE(user_id, company_id)
);

CREATE TABLE role_function_permissions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role              TEXT NOT NULL,              -- one of the 6 roles
  permission_key    TEXT NOT NULL,              -- e.g. 'manage_quotations'
  UNIQUE(role, permission_key)
);

-- ===================== COMPANIES =====================

CREATE TABLE companies (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT NOT NULL,
  address           TEXT,
  phone             TEXT,
  email             TEXT,
  website           TEXT,
  tax_id            TEXT,
  currency          TEXT DEFAULT 'USD',
  logo_url          TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  updated_at        TIMESTAMPTZ DEFAULT NOW(),
  is_deleted        BOOLEAN DEFAULT FALSE
);

CREATE TABLE company_bank_details (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL REFERENCES companies(id),
  bank_name         TEXT NOT NULL,
  account_number    TEXT NOT NULL,
  swift_code        TEXT,
  branch_name       TEXT,
  other_details     TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW()
  -- HARD DELETE only (not soft-delete)
);

CREATE TABLE signatures (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL REFERENCES companies(id),
  user_id           UUID NOT NULL REFERENCES users(id),
  label             TEXT NOT NULL,             -- e.g. 'Director', 'Manager'
  image_url         TEXT NOT NULL,             -- Supabase storage URL
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  is_deleted        BOOLEAN DEFAULT FALSE
);

CREATE TABLE company_stamps (                  -- Phase 9a: company stamp (address seal), printed centred in the footer row
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL REFERENCES companies(id),   -- index company_stamps_company_idx
  label             TEXT NOT NULL,             -- e.g. 'Address seal'
  image_url         TEXT NOT NULL,             -- Supabase storage path stamps/{companyId}/…
  uploaded_by       UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  is_deleted        BOOLEAN DEFAULT FALSE
  -- Belongs to the COMPANY (unlike signatures): every user of the company may pick it. Managed in the company form on
  -- the Companies page (CompanyStampsManager, follow-up 2): OWNER only (client decision 2026-12-13).
  -- Soft-deleted stamps leave the picker but still print where already used.
);

-- ===================== SHARED ENTITIES =====================

CREATE TABLE manufacturers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manufacturer_number   TEXT NOT NULL UNIQUE,  -- MFG-00000001
  name                  TEXT NOT NULL,
  country               TEXT,
  contact_info          TEXT,
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE
);

CREATE TABLE products (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_number        TEXT NOT NULL UNIQUE,   -- PROD-0000001
  brand_name            TEXT NOT NULL,
  generic_name          TEXT,
  manufacturer_id       UUID REFERENCES manufacturers(id),
  unit                  TEXT,                   -- '28''s', '100''s', etc.
  country               TEXT,                   -- Country of origin
  low_stock_threshold   INTEGER DEFAULT 100,    -- Per product. Phase 9b: not read or shown anywhere (field hidden; the form still sends it); kept
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE
  -- NO company_id
);

CREATE TABLE product_batches (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_number          TEXT NOT NULL,
  product_id            UUID NOT NULL REFERENCES products(id),
  supplier_id           UUID REFERENCES suppliers(id),
  mfd                   TEXT,                   -- MM/YYYY (e.g. "09/2025")
  exp                   TEXT,                   -- MM/YYYY (e.g. "08/2028")
  stock_quantity        INTEGER NOT NULL CHECK(stock_quantity >= 0),
  cost_price            DECIMAL(18,2),          -- INTERNAL (Phase 6): weighted average of its intakes' delivery costs
                                                --   (+ the hand-made part, below); batches without intakes keep their value
  price_type            TEXT,                   -- type of the latest costed intake (else manual_price_type)
  manual_quantity       INTEGER CHECK(manual_quantity IS NULL OR manual_quantity > 0),
                                                -- Phase 8b: batch added by hand — quantity at creation (never changed)
  manual_cost_price     DECIMAL(18,2),          --   … its entered cost per unit (LKR)
  manual_price_type     TEXT,                   --   … wholesale | retail; all three NULL = not hand-made / before 8b
  is_active             BOOLEAN DEFAULT TRUE,
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE,
  UNIQUE(product_id, batch_number)
  -- NO company_id, NO selling_price
);

CREATE TABLE stock_receipts (                  -- SHARED: one row per product per delivery (Phase 4)
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number        TEXT NOT NULL UNIQUE,    -- GRN-0000001 (system-wide)
  product_id            UUID NOT NULL REFERENCES products(id),
  supplier_id           UUID NOT NULL REFERENCES suppliers(id),
  order_id              UUID REFERENCES orders(id),  -- LEGACY: not written since 2026-12-05 (receipts are not linked to orders)
  quantity_received     INTEGER NOT NULL CHECK(quantity_received > 0),
  quantity_remaining    INTEGER NOT NULL,        -- not yet turned into a batch ("unbatched"); 0..quantity_received
  received_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),  -- date/time in the book (editable for back-entry)
  notes                 TEXT,
  cost_price_lkr        DECIMAL(18,2),           -- INTERNAL cost per unit (Phase 6, manage_cost_prices); NULL = "Cost missing"
  cost_price_type       TEXT,                    -- 'wholesale' | 'retail' (both or neither)
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE
  -- NO batch number or MFD/EXP: those are known only at packing (Phase 5).
  -- The cost can be set or changed at any time (PUT …/cost), also after the stock was drawn.
  -- Once drawn (remaining < received) only received_at/notes can change and it can't be deleted.
);

CREATE TABLE batch_intakes (                   -- SHARED (Phase 5): received stock drawn into a batch at packing
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id              UUID NOT NULL REFERENCES product_batches(id),
  receipt_id            UUID NOT NULL REFERENCES stock_receipts(id),
  quantity              INTEGER NOT NULL CHECK(quantity > 0),
  order_id              UUID REFERENCES orders(id),   -- the PI being packed (a receipt's "Used for")
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ DEFAULT NOW()
  -- Kept on undo/cancel (the batch is real); stock then goes back to the batch, not the receipt.
);

-- ===================== COMPANY-SCOPED ENTITIES =====================

CREATE TABLE customers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID NOT NULL REFERENCES companies(id),
  customer_number       TEXT NOT NULL,           -- CUSTOMER-0000001
  code                  TEXT NOT NULL,            -- short code for invoice numbers, e.g. 'SFL', 'APP'
  name                  TEXT NOT NULL,
  business_name         TEXT,
  contact_person        TEXT,
  phone                 TEXT,
  email                 TEXT,
  address               TEXT,
  city                  TEXT,
  country               TEXT,
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE,
  UNIQUE(company_id, customer_number),
  UNIQUE(company_id, code)
);

CREATE TABLE suppliers (                       -- SHARED (no company scope)
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID REFERENCES companies(id),  -- LEGACY, nullable, not read or written (drop later)
  supplier_number       TEXT NOT NULL UNIQUE,    -- SUPP-0000001, system-wide (renumbered by created_at in migration 0010)
  name                  TEXT NOT NULL,
  contact_person        TEXT,
  phone                 TEXT,
  contact_number        TEXT,
  email                 TEXT,
  address               TEXT,
  city                  TEXT,
  country               TEXT,
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE
);

CREATE TABLE supplier_price_history (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id           UUID NOT NULL REFERENCES suppliers(id),
  product_id            UUID NOT NULL REFERENCES products(id),
  company_id            UUID REFERENCES companies(id), -- NULL for delivery costs (shared); set on older rows
  price_lkr             DECIMAL(18,2),
  price_type            TEXT,
  recorded_at           TIMESTAMPTZ DEFAULT NOW(),  -- = the receipt's received_at for delivery costs
  notes                 TEXT,
  source                TEXT,                     -- 'stock_receipt' | 'batch_assigned' | 'manual' | 'legacy_batch' (pre-Phase-2)
                                                  -- stock_receipt (Phase 6): one row per costed receipt (syncReceiptPrices) —
                                                  --   updated with the receipt, removed when its cost is cleared or it is deleted
                                                  -- batch_assigned: Phase 5 only, no longer written (shown "Legacy (packing)")
  order_id              UUID REFERENCES orders(id), -- the PI (source = batch_assigned)
  receipt_id            UUID REFERENCES stock_receipts(id) -- the delivery (source = stock_receipt); unique when set
);

-- ===================== QUOTATIONS (QT) =====================
-- Exploratory price offers. Own table so they never inflate order/revenue metrics and never touch stock.

CREATE TABLE quotations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID NOT NULL REFERENCES companies(id),
  quotation_number      TEXT NOT NULL,            -- QT-{customerCode}-{D4}, e.g. QT-SFL-0001 (legacy rows keep QUOT-0000001)
  customer_id           UUID NOT NULL REFERENCES customers(id),
  status                TEXT NOT NULL DEFAULT 'draft',
    -- 'draft','sent','negotiating','accepted','rejected','expired','converted'
  show_freight          BOOLEAN DEFAULT FALSE,    -- optional sections: OFF by default on quotations
  show_bank_details     BOOLEAN DEFAULT FALSE,
  show_other_details    BOOLEAN DEFAULT FALSE,
  air_freight           DECIMAL(18,2) DEFAULT 0,  -- ONE combined "air freight, handling & documentation charges" amount
  handling_documentation DECIMAL(18,2) DEFAULT 0, -- RETIRED (migration 0008 folded it into air_freight; always 0, not read/written; drop later)
  total_cnf             DECIMAL(18,2) DEFAULT 0,  -- freight counts only when show_freight
  cnf_destination       TEXT,
  shipping_type         TEXT,                     -- always 'By Air' (no UI choice; SHIPPING_MODE)
  show_mfd              BOOLEAN DEFAULT TRUE,
  show_exp              BOOLEAN DEFAULT TRUE,
  show_generic_name     BOOLEAN DEFAULT TRUE,
  marks                 TEXT,
  payment_terms         TEXT,
  notes                 TEXT,
  bank_detail_id        UUID REFERENCES company_bank_details(id) ON DELETE SET NULL,
  rejection_reason      TEXT,                     -- reason given on reject (older rows may hold "changes requested" text)
  rejected_by           UUID REFERENCES users(id),
  rejected_at           TIMESTAMPTZ,
  revision_number       INTEGER DEFAULT 1,
  sent_at               TIMESTAMPTZ,              -- last "Mark as sent"
  converted_to_order_id UUID REFERENCES orders(id), -- set on QT → PI
  converted_at          TIMESTAMPTZ,
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE,
  UNIQUE(company_id, quotation_number)
);

CREATE TABLE quotation_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id          UUID NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  product_id            UUID NOT NULL REFERENCES products(id),
  mfd                   TEXT,              -- MM/YYYY, indicative only
  exp                   TEXT,              -- MM/YYYY, indicative only
  quantity              INTEGER NOT NULL,
  unit                  TEXT,
  selling_price_usd     DECIMAL(18,2),
  total_usd             DECIMAL(18,2),
  cost_price_lkr        DECIMAL(18,2),     -- UNUSED since Phase 6 (Phase 2 line cost; not read or written — drop later)
  cost_price_type       TEXT,              -- UNUSED since Phase 6
  sort_order            INTEGER DEFAULT 0
  -- NO batch_id: quotations never touch inventory
);

-- ===================== ORDERS: PROFORMA (PI) & COMMERCIAL (CI) =====================
-- One row per deal. Starts as a PI; finalizing turns it into a CI (document_type) and creates an invoice record.

CREATE TABLE orders (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID NOT NULL REFERENCES companies(id),
  order_number          TEXT NOT NULL,            -- PI-{customerCode}-{D4}, e.g. PI-SFL-0001 (legacy rows keep QUOT-0000001)
  document_type         TEXT NOT NULL DEFAULT 'proforma_invoice',
    -- 'proforma_invoice' | 'commercial_invoice' (set at finalize; back to proforma_invoice if the CI is cancelled)
  status                TEXT NOT NULL DEFAULT 'draft',
    -- PI: 'draft','sent','negotiating','confirmed','batch_assigned'
    -- CI: 'invoiced','completed'      any stage: 'cancelled'
  customer_id           UUID NOT NULL REFERENCES customers(id),
  air_freight           DECIMAL(18,2) DEFAULT 0,  -- ONE combined "air freight, handling & documentation charges" amount
  handling_documentation DECIMAL(18,2) DEFAULT 0, -- RETIRED (migration 0008 folded it into air_freight; always 0, not read/written; drop later)
  total_cnf             DECIMAL(18,2) DEFAULT 0,
  cnf_destination       TEXT,
  show_mfd              BOOLEAN DEFAULT TRUE,
  show_exp              BOOLEAN DEFAULT TRUE,
  show_generic_name     BOOLEAN DEFAULT TRUE,
  show_freight          BOOLEAN DEFAULT TRUE,     -- optional sections: ON by default on PIs;
  show_bank_details     BOOLEAN DEFAULT TRUE,     -- any left OFF must be completed on the CI (section enforcement)
  show_other_details    BOOLEAN DEFAULT TRUE,
  shipping_type         TEXT,                     -- always 'By Air' (no UI choice; SHIPPING_MODE)
  marks                 TEXT,
  payment_terms         TEXT,
  notes                 TEXT,
  bank_detail_id        UUID REFERENCES company_bank_details(id) ON DELETE SET NULL,
  stamp_id              UUID REFERENCES company_stamps(id),  -- Phase 9a: PI stamp (section "stamp"); copied to the CI at finalize
  rejection_reason      TEXT,                     -- legacy "changes requested" text (feature removed; no longer written)
  rejected_by           UUID REFERENCES users(id),
  rejected_at           TIMESTAMPTZ,
  revision_number       INTEGER DEFAULT 1,
  sent_at               TIMESTAMPTZ,              -- last "Mark as sent" of the PI
  converted_from_quotation_id UUID REFERENCES quotations(id),  -- NULL when the PI was created directly
  created_by            UUID REFERENCES users(id),
  approved_by           UUID REFERENCES users(id),  -- who recorded the customer's confirmation
  approved_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE,
  UNIQUE(company_id, order_number)
);

CREATE TABLE order_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id            UUID NOT NULL REFERENCES products(id),
  mfd                   TEXT,              -- MM/YYYY manually entered
  exp                   TEXT,              -- MM/YYYY manually entered
  quantity              INTEGER NOT NULL,
  unit                  TEXT,
  selling_price_usd     DECIMAL(18,2),     -- Per-customer price USD
  total_usd             DECIMAL(18,2),     -- qty × price
  batch_id              UUID REFERENCES product_batches(id),  -- NULL until batches are assigned
  cost_price_lkr        DECIMAL(18,2),     -- UNUSED since Phase 6 (Phase 2 line cost; not read or written — drop later)
  cost_price_type       TEXT,              -- UNUSED since Phase 6
  sort_order            INTEGER DEFAULT 0  -- a line split across batches keeps one sort_order
);

CREATE TABLE order_advance_payments (          -- Phase 9a: money paid in advance against a PI (several allowed)
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES orders(id),   -- index order_advance_payments_order_idx
  company_id            UUID NOT NULL REFERENCES companies(id),-- from the order row on the server, never the request
  amount_usd            NUMERIC(12,2) NOT NULL CHECK (amount_usd > 0),
  received_on           DATE NOT NULL,
  reference             TEXT,              -- bank ref / TT no. (printed on the PI)
  note                  TEXT,              -- internal, not printed
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE
  -- Σ advances ≤ the PI total as printed (piTotalCents: total C&F with freight on, goods total with it off), checked
  -- under the order lock. Any status except cancelled, also after the CI; no revision. Follow-up 2: a PI edit / revision
  -- (incl. switching freight OFF) that would put the total below Σ advances is refused (409). Printed on the PI PDF only.
);

-- ===================== REVISIONS =====================

CREATE TABLE document_revisions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type         TEXT NOT NULL,     -- 'quotation' | 'proforma_invoice'
  document_id           UUID NOT NULL,     -- quotations.id or orders.id (polymorphic, no FK)
  revision_number       INTEGER NOT NULL,
  snapshot              JSONB NOT NULL,    -- document + items at that revision
  change_summary        TEXT,
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(document_type, document_id, revision_number)
);

-- ===================== INVOICES =====================

CREATE TABLE invoices (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID NOT NULL REFERENCES companies(id),
  invoice_number        TEXT NOT NULL,
  order_id              UUID REFERENCES orders(id),
  status                TEXT NOT NULL DEFAULT 'draft',  -- 'draft','issued','cancelled'
  air_freight           DECIMAL(18,2) DEFAULT 0,  -- ONE combined "air freight, handling & documentation charges" amount
  handling_documentation DECIMAL(18,2) DEFAULT 0, -- RETIRED (migration 0008 folded it into air_freight; always 0, not read/written; drop later)
  total_cnf             DECIMAL(18,2) DEFAULT 0,
  cnf_destination       TEXT,
  total_amount_usd      DECIMAL(18,2),
  amount_in_words       TEXT,
  shipping_type         TEXT,                     -- always 'By Air' (no UI choice; SHIPPING_MODE)
  marks                 TEXT,
  payment_terms         TEXT,
  consignee_name        TEXT,
  consignee_address     TEXT,
  consignee_country     TEXT,
  consignee_phone       TEXT,
  consignee_email       TEXT,
  notify_name           TEXT,
  notify_address        TEXT,
  notify_country        TEXT,
  notify_phone          TEXT,
  notify_contact_person TEXT,
  ordering_name         TEXT,
  ordering_address      TEXT,
  ordering_country      TEXT,
  ordering_phone        TEXT,
  signature_id          UUID REFERENCES signatures(id),  -- user picks from their uploaded signatures
  stamp_id              UUID REFERENCES company_stamps(id),  -- Phase 9a: from the PI at finalize; changeable on the draft
  bank_detail_id        UUID REFERENCES company_bank_details(id),
  notes                 TEXT,
  section_enforcement   JSONB,             -- sections the PI had OFF that this CI must complete, e.g. {"freight": true}
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW(),
  is_deleted            BOOLEAN DEFAULT FALSE,
  UNIQUE(company_id, invoice_number)
);

CREATE TABLE invoice_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id            UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id            UUID NOT NULL REFERENCES products(id),
  batch_id              UUID REFERENCES product_batches(id),
  mfd                   TEXT,
  exp                   TEXT,
  quantity              INTEGER NOT NULL,
  unit                  TEXT,
  supplier_price_lkr    DECIMAL(18,2),     -- cost per unit = the batch's cost_price at finalize (snapshot; NULL = no cost).
                                           --   Phase 2–5 rows hold the PI line cost
  cost_price_type       TEXT,              -- the batch's price_type at finalize
  selling_price_usd     DECIMAL(18,2),
  line_total            DECIMAL(18,2),
  sort_order            INTEGER DEFAULT 0
);

CREATE TABLE invoice_files (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id            UUID NOT NULL REFERENCES invoices(id),
  file_path             TEXT NOT NULL,
  file_type             TEXT,
  created_at            TIMESTAMPTZ DEFAULT NOW()
);

-- ===================== PACKING LISTS =====================
-- Phase 7: one per ORDER, filled on the Packing page before the invoice (migration 0014 backfilled order_id).

CREATE TABLE packing_lists (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES orders(id),   -- UNIQUE (packing_lists_order_uq)
  invoice_id            UUID REFERENCES invoices(id),          -- set at finalize (re-pointed after a cancelled CI); NULL before
  company_id            UUID NOT NULL REFERENCES companies(id),
  shipment_reference    TEXT,       -- empty → prints "AIR SHIPMENT {PI no. / CI no.}"; at finalize empty/default → "AIR SHIPMENT {CI no.}"
  total_cartons         TEXT,       -- typed (e.g. "2800CTN"), never computed
  container_info        TEXT,
  gross_weight_kg       DECIMAL(10,2),
  net_weight_kg         DECIMAL(10,2),
  cbm                   DECIMAL(10,2),
  marks                 TEXT,
  date                  DATE,
  signature_id          UUID REFERENCES signatures(id),       -- Phase 9a: the list's own e-signature (prefilled from the PI)
  stamp_id              UUID REFERENCES company_stamps(id),   -- Phase 9a: the list's own stamp (prefilled from the PI)
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  updated_at            TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE packing_list_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  packing_list_id       UUID NOT NULL REFERENCES packing_lists(id) ON DELETE CASCADE,
  carton_no             TEXT,       -- Phase 9a: typed, never calculated: "3" / "1 - 2" (normalised); NULL on a sub-line
  shares_carton         BOOLEAN NOT NULL DEFAULT FALSE,  -- Phase 9a: sub-line = same carton(s) as the line above
                                    --   CHECK (NOT shares_carton OR carton_no IS NULL); the first line is never a sub-line
  product_id            UUID REFERENCES products(id),  -- the order product picked; NULL = "Other item"
  description           TEXT,       -- printed text (filled from the product, editable)
  packing_details       TEXT,       -- Formula: "(10X1)X10CTN=100 CTN"
  sort_order            INTEGER DEFAULT 0
);

-- ===================== AUDIT & PERMISSIONS =====================

CREATE TABLE user_logs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID REFERENCES users(id),
  username              TEXT,
  company_id            UUID REFERENCES companies(id),
  action_type           TEXT NOT NULL,
  entity_name           TEXT,
  entity_id             TEXT,
  old_value             TEXT,
  new_value             TEXT,
  ip_address            TEXT,
  user_agent            TEXT,
  page                  TEXT,
  created_at            TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE dashboard_modules (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title                 TEXT NOT NULL,
  icon                  TEXT,
  route                 TEXT,
  sort_order            INTEGER DEFAULT 0,
  is_active             BOOLEAN DEFAULT TRUE,
  is_default            BOOLEAN DEFAULT FALSE
);

CREATE TABLE role_permissions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role                  TEXT NOT NULL,
  module_id             UUID NOT NULL REFERENCES dashboard_modules(id),
  UNIQUE(role, module_id)
);
```

---

## 6. AUTHENTICATION & AUTHORIZATION

### JWT Flow

1. **Login** → `POST /api/auth/login` → issue access token + refresh token
2. **Access token:** Short-lived JWT (configurable via `JWT_ACCESS_TOKEN_DAYS`)
3. **Refresh token:** Long-lived, SHA-256 hashed in DB, rotation on each use
4. **Breach detection:** Revoked token presented → revoke ALL user tokens
5. **Logout** → revoke refresh token

### JWT Payload

```typescript
{ sub: string; username: string; role: string; fullName: string; iat: number; exp: number }
```

### Company Context

Every request (except auth/companies) needs company context:
- **Header:** `X-Company-Id: <uuid>` (or cookie)
- `owner` → unrestricted access (null = all companies)
- Others → validated against `user_company_access`
- Single-company users → auto-resolved

### Permission System (Two Types)

**1. FunctionKey Permissions** (stored in `role_function_permissions` DB table, NOT a JSON file):

```typescript
const PERMISSION_KEYS = [
  'manage_quotations', 'approve_quotations', 'manage_orders', 'approve_orders',
  'manage_invoices', 'manage_products', 'manage_batches', 'manage_customers',
  'manage_suppliers', 'manage_manufacturers', 'view_reports', 'manage_bank_details',
  'manage_users', 'view_audit_log', 'manage_packing_lists',
  'manage_proforma_invoices', 'approve_proforma_invoices', 'manage_cost_prices', 'receive_stock'
] as const;
```

Default role → permission mapping (`DEFAULT_ROLE_PERMISSIONS` in `src/lib/constants.ts`; the live grants are edited on the Roles page):

| Permission | owner | admin | manager | office_staff | warehouse_staff | staff |
|-----------|-------|-------|---------|-------------|----------------|-------|
| manage_quotations | ✓ | ✓ | ✓ | ✓ | | |
| approve_quotations | ✓ | ✓ | ✓ | | | |
| manage_proforma_invoices | ✓ | ✓ | ✓ | ✓ | | |
| approve_proforma_invoices | ✓ | ✓ | ✓ | | | |
| manage_orders | ✓ | ✓ | ✓ | | | |
| approve_orders | ✓ | ✓ | | | ✓ | |
| manage_invoices | ✓ | ✓ | ✓ | | | |
| manage_products | ✓ | ✓ | | | ✓ | |
| manage_batches | ✓ | ✓ | | | ✓ | |
| manage_customers | ✓ | ✓ | ✓ | ✓ | | |
| manage_suppliers | ✓ | ✓ | ✓ | | | |
| manage_manufacturers | ✓ | ✓ | | | ✓ | |
| view_reports | ✓ | ✓ | ✓ | | | |
| manage_bank_details | ✓ | ✓ | | | | |
| manage_users | ✓ | ✓ | | | | |
| view_audit_log | ✓ | ✓ | | | | |
| manage_packing_lists | ✓ | ✓ | ✓ | | ✓ | |
| manage_cost_prices | ✓ | ✓ | ✓ | ✓ | | |
| receive_stock | ✓ | ✓ | ✓ | ✓ | ✓ | |

**Notes on permission keys** — which key each pipeline action needs:

| Document | Action | Key |
|---|---|---|
| QT | create / edit / revise / mark sent / delete draft | `manage_quotations` |
| QT | add bank details / notes & other details without revising (`PATCH …/sections`, any status before converted) | `manage_quotations` |
| QT | accept / reject | `approve_quotations` |
| QT → PI | convert | `manage_proforma_invoices` |
| PI | create directly / edit / revise / mark sent / delete draft / cancel (before batches) | `manage_proforma_invoices` |
| PI | add bank details / notes & other details / e-signature without revising (`PATCH …/sections`, draft → `batch_assigned`) | `manage_proforma_invoices` |
| PI | confirm (customer agreed) | `approve_proforma_invoices` |
| PI | packing: batches on the Packing page / undo batches / cancel when `batch_assigned` | `approve_orders` |
| PI | packing list (from `confirmed` until the order is completed; also after the CI) | `manage_packing_lists` |
| PI → CI | create commercial invoice (finalize) | `manage_invoices` |
| CI | edit draft / issue / cancel | `manage_invoices` |
| CI | complete (payment received) | `manage_orders` |

- `manage_*` keys control create/update/delete. **Read access** is granted by sidebar visibility — any role that can see a page can read its data.
- `manage_cost_prices` — see and enter the internal cost per unit (LKR + wholesale/retail) of deliveries: required on
  the Receive-stock sheet for these users, Cost column + "Cost missing" filter on Stock Receiving, `PUT
  /api/stock-receipts/[id]/cost` at any time. The CI page no longer shows cost (Phase 7b); the invoice API still
  returns the snapshot cost to these users. Without it the API leaves the cost fields out (`receiptCostVisibility`, `{ costs }` on `getInvoiceDetail`) and a new
  receipt is saved without cost ("Cost missing"). QT/PI lines have no cost (Phase 6).
- `receive_stock` — record, edit and delete stock receipts (`/stock-receipts`), and create a supplier from the
  Receive-stock sheet (`POST /api/suppliers` accepts `manage_suppliers` **or** `receive_stock`). Reading receipts needs
  one of the `/stock-receipts`, `/products` or `/orders` modules. Receipts are not linked to orders (an old row's
  link is shown only to users with access to that order's company).
- **Actions without a dedicated key:** companies & roles = owner only; signatures = any user (own signatures only); company stamps = pick: any user of the company, upload / delete: owner only, in Companies → edit company (Phase 9a; client decision 2026-12-13); advance payments on a PI = `manage_proforma_invoices` or `manage_orders` (Phase 9a); supplier price comparison = `manage_suppliers` or `view_reports`

**2. Dashboard Module Permissions** (DB via `role_permissions` junction table):
- Controls sidebar visibility per role
- Managed via Roles management page

### Six Roles

| Role | Description |
|------|------------|
| `owner` | Full access, all companies, user management, companies (incl. logo and company stamps) |
| `admin` | Near-full access within assigned companies |
| `manager` | Quotations, PIs (incl. confirming), commercial invoices, customers |
| `office_staff` | Day-to-day quotations and PIs (create/send), customers, typing deliveries into Receive stock (with cost) |
| `warehouse_staff` | Products, stock receiving, batches, batch assignment |
| `staff` | Basic read access (sidebar-visible pages only) |

### Owner "All Companies" Mode

- When no company is selected, the owner sees aggregated data (dashboard, reports, audit log)
- **Creating or editing** anything (customers, quotations, invoices, etc.) requires picking a company first
- UI: show company selector prompt if owner tries to create without a company selected

---

## 7. CORE BUSINESS RULES

### 7.1 Pricing Model

```
QT / PI Line Item = SELLING PRICE only (what the customer pays, USD) — no cost on QT/PI since Phase 6
  └── Selling price per customer, per product
      └── Existing customer: auto-load last quoted price; new customer: starts at 0

COST (what we pay, LKR) is entered at RECEIVING (Phase 6, audit/08 §13.4) — internal, manage_cost_prices only
  Delivery (stock_receipts) ── cost per unit + wholesale/retail, typed from the warehouse book by office staff
      └── required for manage_cost_prices users; others save without it → "Cost missing", filled in later
      └── supplier price history: one row per costed receipt (source 'stock_receipt', company NULL, recorded_at =
          received_at) — kept in step by syncReceiptPrices (edit cost/supplier/product/date, clear, delete)
  Batch ── cost_price = weighted average of its intakes' delivery costs (uncosted intakes left out; none → NULL),
           price_type = the latest costed intake's. A batch added by hand (§7.14) also counts manual_quantity at
           manual_cost_price (its type is used when no intake has a cost). Recomputed on packing (applyBatchAssignment) and on a cost edit
           (recomputeBatchCosts in src/lib/stock-receipts.ts). Batches without intakes keep their legacy cost.
  Invoice ── finalize copies the batch cost to invoice_items.supplier_price_lkr / cost_price_type (snapshot: later
             delivery cost edits don't change it). Not shown on the CI page (Phase 7b) nor in any report since Phase 9b
             (profit reporting removed) — kept in the DB.

NO customer-level pricing table exists.
```

**Cost is never printed.** No QT/PI/CI/packing-list PDF or preview carries cost or supplier data: the builders in
`src/lib/pdf-documents.ts` read invoices with `costs: false` (QT/PI details have no cost) and map printed columns
explicitly. `npm run check:pdf-leaks` (read-only) renders the latest documents' PDF HTML and fails on `LKR`, cost
values (incl. the delivery costs of the document's products), supplier names or `GRN-`.

### 7.2 Quotation → Proforma Invoice → Commercial Invoice Lifecycle

Three documents. A quotation lives in `quotations`; the PI and CI are the same `orders` row at different
stages (`document_type`), and the CI also has an `invoices` record.

```
QUOTATION (QT)              quotations table — /quotations
  draft → sent → negotiating → accepted → converted
                  ↑      │          │
                  └──────┘          └── rejected (a later edit starts a new draft revision)
  - No stock impact, no batch selection
  - Product + quantity + price (USD); MFD/EXP indicative only
  - Edits after sending create a revision (document_revisions) and move it to negotiating
  - Accept, then "Convert to PI" → creates a draft PI with the same lines (QT → converted)

PROFORMA INVOICE (PI)       orders row, document_type = proforma_invoice — /orders
  draft → sent → negotiating → confirmed → batch_assigned (shown "Packed")
  - Created from a QT conversion OR directly (some clients skip the quotation)
  - Optional sections (freight / bank / other details) default ON
  - Confirm = the customer agreed to the terms (no stock movement; no cost needed since Phase 6)
  - Changes are made by editing directly: editing a sent PI creates a revision and moves it to negotiating; re-send it
  - Exception (Phase 7c): bank details, notes & other details (payment terms required) and the e-signature can be
    added or changed from the QT/PI page ("Add bank details" / "Add notes & other details" / "Add e-signature" →
    `SectionSheet`, `PATCH /api/{quotations|orders}/[id]/sections`) without a revision or status change — lines,
    prices and totals untouched; the section turns ON. PI: draft → batch_assigned; QT: any status before converted.
    Audited PI_UPDATED / QuotationUpdated with old/new values + "sections updated (no revision)". Freight still needs Revise
  - Packing happens here (Phase 7, below): confirmed → batch_assigned ("Packed"), stock deducted
  - Undo batches: stock restored, back to confirmed (the packing list is kept)
  - Deleting a draft PI that came from a QT puts that QT back to accepted

COMMERCIAL INVOICE (CI)     same orders row, document_type = commercial_invoice + invoices row — /invoices
  finalize (batch_assigned → invoiced) → issue the invoice → completed
  - Exact copy of the PI lines + assigned batches (MFD/EXP from the batch)
  - Add invoice parties (consignee / notify / ordering), e-signature, bank details
  - Sections the PI left OFF are enforced: they must be filled before the CI can be issued
  - Complete = payment received (only once the CI is issued): "Mark as paid & complete" (`CompleteOrderButton`,
    `manage_orders`) on BOTH the order page and the invoice page; disabled with "Issue the invoice first" while the
    CI is a draft. The pipeline's "Next: Mark as paid & complete" scrolls to it (or opens the invoice page). Orders
    tab / Invoices status filter "Issued — awaiting payment" (`awaitingPayment=1`; badge in both lists) (Phase 7d)
  - Cancel the CI → order back to batch_assigned + proforma_invoice (stock stays deducted, the packing
    list stays on the order); finalizing again creates a new CI with a new number and re-links the packing
    list (a default shipment reference moves to the new number). Cancelling the CI of a completed order
    shows an extra "this will reopen a paid order" warning first.

PACKING (Phase 7)           /orders/[id]/packing — between Confirm and Invoice (OrderPacking.tsx)
  1. Packing list (manage_packing_lists, PackingListSection) — one packing_lists row per ORDER. Lines: Carton No
     (typed "1 - 2" / "3", `/^\d+(\s*-\s*\d+)?$/`, saved "15 - 20"; Phase 9a) · description of item = ONE combobox (`ItemDescriptionCombobox`, Phase 7c): pick an order product
     (brand + unit → product_id + text) or type free text (product_id NULL; typing a product's exact name links it)
     · packing details. Same product on several lines OK; reorder/remove. "+" on a carton line adds a sub-line
     (`shares_carton`, "↳ same carton", no Carton No) — another product in the same carton(s); removing a carton line
     with sub-lines asks and removes the group; groups move together. No carton calculation anywhere (Phase 9a).
     Typed summary: total cartons, container info, gross/net weight, CBM, marks, date. Header buttons "E-signature" /
     "Company stamp" (`PATCH /api/packing-lists/[id]`) set the list's own signature / stamp — prefilled from the PI
     at creation; the PDF prints only these (Phase 9a). Warning
     (not a block) for order products on no line. No stock effect. Editable from confirmed until the order is
     completed or cancelled (also after the CI is issued — every edit audited PackingListUpdated).
  2. Batches (approve_orders, BatchesSection = the Phase 5 rows, §7.8) — confirmed / batch_assigned only;
     saving deducts stock → "Packed". After both: "Packed — create the invoice".
  - Finalize links the list to the CI; an empty or default reference (AIR SHIPMENT {PI no. or an earlier CI
    no.}) becomes AIR SHIPMENT {CI no.}; a typed one is kept (attachPackingListToInvoice).
  - Sidebar "Packing" lists orders from confirmed on by state (To pack · Packed · Invoiced · Completed). The Phase 8
    `?stock=short|ready` split and the "Waiting for stock" row badge were removed in 9b.
```

**Pipeline UI:** `PipelineProgress` (QT, PI, packing and CI pages) shows the five steps
`Quotation → Proforma invoice → Packing → Invoice → Complete` with links between the deal's documents. The next step comes from `describePipeline` in `src/lib/pipeline.ts`; if the viewer lacks its
permission, a hand-off banner names the roles that hold it (`GET /api/permissions/holders`, live grants).

### 7.3 Number Generation

All use count of ALL records (including soft-deleted) + 1:

| Entity | Format | Example |
|--------|--------|---------|
| Product | `PROD-{D7}` | PROD-0000001 |
| Customer | `CUSTOMER-{D7}` | CUSTOMER-0000001 |
| Supplier | `SUPP-{D7}` | SUPP-0000001 (system-wide; suppliers are shared) |
| Manufacturer | `MFG-{D8}` | MFG-00000001 |
| Quotation | `QT-{customerCode}-{D4}` | QT-SFL-0001 (seq per company, counts only `QT-` numbers) |
| Proforma Invoice | `PI-{customerCode}-{D4}` | PI-SFL-0001 (seq per company, counts only `PI-` numbers; the CI keeps this order number) |
| Commercial Invoice | Custom | `13/SFL/08/2026` — `{seq}/{customerCode}/{MM}/{YYYY}` (seq resets monthly per company; customerCode from `customers.code`) |

Legacy rows imported from the .NET app keep their numbers (`QUOT-0000001`, `INV - 00000001`).

### 7.4 Soft Delete

- All entities use `is_deleted` flag (except `company_bank_details` = HARD delete)
- Batch deletion blocked if used in orders/invoices
- Product deletion blocked if has active batches
- Always filter `WHERE is_deleted = FALSE` in queries

### 7.5 Invoice Cancellation

- Cancel → order returns to `batch_assigned` (stock stays deducted, batches stay assigned)
- Stock is ONLY restored via "Undo batch assignment" on the order, never by invoice cancellation
- MUST show SweetAlert2 confirmation dialog
- Audit trail recorded

### 7.6 Batch Editing After Deduction

- ALLOWED with: confirmation dialog, audit trail, validation (new qty ≥ committed)

### 7.7 Duplicate Checks

- **Products:** block if same `brand_name` + same `manufacturer_id` already exists
- **Customers:** soft warn (toast) if `name` or `business_name` closely match, but allow saving
- **Batch numbers:** block if `batch_number` already exists for the same product

### 7.8 Batch Assignment Rules

Batches are entered at packing (Phase 5). Each PI line gets **batch rows** (batch no. from the box label · MFD · EXP ·
qty), sent as `{ source: "existing", batchId, quantity }` or `{ source: "received", batchNumber, mfd, exp, quantity,
receiptId }` (`applyBatchAssignment` in `src/lib/batch-assignment.ts`, one transaction):
- **Received** rows turn unbatched stock into a batch, drawn from **one delivery** (`receiptId`, required, Phase 7b):
  the chosen receipts are locked `FOR UPDATE`; deleted / other product → 409 / 400; a delivery without enough left for
  all rows that use it → 409 naming product, delivery date and supplier. To take more than one delivery has, the UI
  adds another row (same batch number allowed) on the next delivery. Receipts are not linked to orders. The batch is matched on (product, batch number, case-insensitive): new → created;
  existing → **topped up** (also zero-stock), but its stored MFD/EXP must match (409 "recorded as …"); deleted /
  inactive / expired → blocked (a deleted batch can be restored on the Batches page, `manage_batches`). Each draw →
  `batch_intakes` (+ audit `BatchCreatedFromReceipt` per batch)
- Then every row is a batch draw: batches locked, active / not expired / stock checked (409 "Stock changed"),
  deducted, lines split per batch, batch costs recomputed from their intakes (§7.1), status → `batch_assigned`.
  No supplier price history here (it is written per delivery since Phase 6)
- **Undo / cancel / edit** (`releaseBatches`): stock goes back to the **batches** (not receipts), intakes stay (and
  so does the batch cost)
- On the Commercial Invoice PDF, MFD/EXP come from the **assigned batch**, not the PI
- Section 2 of the Packing page `/orders/[id]/packing` (`BatchesSection` + `src/components/batch-assignment/`;
  the old `/orders/[id]/assign-batches` redirects there): product list (search, status
  filters, done → partial → pending) beside the selected line's `BatchRowsTable` (fixed column widths: 20-char batch no., MFD/EXP 100 px (MM/YYYY), Qty 96 px (7 digits), Source;
  Delivery takes the rest, truncated with a tooltip; a container query moves Delivery to a second line under its row
  when the table is under 52rem (1366 px with the sidebar open) — no horizontal scroll; product list 280 px below 2xl; batch no. suggests usable
  batches with stock still available on the page — a zero-stock number typed by hand is a top-up; MFD/EXP locked when
  the batch is recorded; source Batch stock / Received (new or top-up); **Delivery** select "03 Dec 2026 · Supplier ·
  300 left", oldest first, a new row pre-selects the oldest delivery with stock left after the other rows (the first
  edit stores it), "left" counts live across rows and lines of the product, a row can't exceed its delivery; Enter →
  next field, last field → new row), a pool box (received + batch stock, shared by every line of the product),
  `ExistingBatchesStrip` (only batches with available stock > 0; MFD/EXP matches first, then FEFO; Use),
  a "not enough stock" strip (Receive stock with `receive_stock`, else the roles that hold it) and near-expiry
  warnings. Auto-fill uses existing batch stock only (received stock needs the box's number). The draft is kept in
  localStorage per order ("Draft restored" toast + Discard). Next and "Save all assignments" stay disabled until each
  line's assigned quantity equals its requested quantity exactly and every row is valid
- Data: `GET /api/products/[id]/valid-batches` → `batches` (usable), `knownBatches` (all, incl. deleted / inactive /
  expired / zero-stock) and `received` (`{ total, receipts }`: open deliveries — receipt id, received date, supplier,
  remaining — oldest first; no GRN number or cost)

### 7.9 Product Stock (low-stock threshold retired in Phase 9b)

- **Product stock = unbatched + batch stock**: `stock_receipts.quantity_remaining` (not deleted) + `product_batches.stock_quantity`
  (not deleted). Always use the helpers in `src/lib/products.ts` (`productStockSql`, `unbatchedStockSql`,
  `batchStockSql`) — never sum batches alone. Product list/detail show the split (tooltip / Stock card)
- Phase 9b (client review 2026-12-11) + follow-up: no low-stock tile, chart, filter, badge, threshold field, inventory
  report threshold / "Low stock" status, warnings after saving batches, or `lowStockThreshold` in `valid-batches`.
  `StockBadge` shows Out of stock / In stock only. The column `products.low_stock_threshold` stays, unused
- **Stock for this order** (a confirmed PI): per product, ordered on the PI vs product stock — `GET /api/orders/[id]/stock`
  (the PI's card). The Packing list's "Waiting for stock" badge and `orderShortOfStockSql` were removed (9b follow-up)

### 7.10 Deletion & Cancellation

- **Delete:** only `draft` quotations and `draft` PIs (soft delete). Deleting a draft PI converted from a QT reopens that QT (`accepted`).
- **Cancel a PI:** `POST /api/orders/[id]/cancel` — from `draft`, `sent`, `negotiating`, `confirmed` or `batch_assigned`
  - If `batch_assigned`: releases the batches (restores stock) first, then `status=cancelled`
  - The packing list stays on a cancelled order but can no longer be edited or deleted (same once `completed`)
- An `invoiced` order can't be cancelled directly — cancel its commercial invoice first.
- **Order number:** a PI keeps its `PI-…` number when it becomes a CI.

### 7.11 Sent Tracking

- "Mark as sent" (not automatic on PDF download) sets `status = 'sent'` on quotations (`POST /api/quotations/[id]/send`)
  and on PIs (`POST /api/orders/[id]/send`); re-sending a revised document goes from `negotiating` back to `sent`.
- Each send also sets `sent_at` (quotations and orders) — the latest send, so a re-sent revision moves it forward.
  Shown as "Sent on …" in the QT/PI headers and as a "Sent" column in both lists. Rows sent before the column
  existed were backfilled from the audit log where an entry existed (imported legacy rows have none → "—").
- "Sent before invoicing" is enforced by the status chain: a PI can only be confirmed from `sent`/`negotiating`,
  and only a confirmed PI can get batches and be finalized.

### 7.12 Invoice Creation from Order

- Items and quantities are an **exact copy** from the order — no changes at finalize
- Needs the order packed (`batch_assigned`); the packing list is optional but, if made, is linked to the CI and its
  default shipment reference becomes `AIR SHIPMENT {CI no.}` (§7.2 PACKING)
- If changes needed: cancel invoice, undo batches if needed, revise the PI, re-finalize
- Parties at finalize: consignee from the customer record; notify + ordering copied from the customer's latest
  **issued** invoice in the company (none → only `notify_contact_person` = customer's contact person). On the draft,
  "Same as consignee" switches (UI-only, not stored) mirror the consignee into notify/ordering. Issuing needs a
  consignee name; with unsaved changes the button is "Save & issue" (save, then confirm issue)
- Section enforcement: sections the PI had OFF (a section added on the PI page without revising is ON, so not enforced) (`show_freight`, `show_bank_details`, `show_other_details`) are recorded
  in `invoices.section_enforcement`; the CI can't be issued until they're filled (freight → C&F destination,
  bank → bank account, other details → payment terms)

### 7.13 Invoice Editing & Revisions

- Editable only while `status = 'draft'`
- After cancellation, a new invoice gets a **new number** (not same number + revision)

### 7.14 `is_active` on Batches

- Auto-set to `false` when expired (checked on access)
- Can be manually toggled by warehouse_staff/manager (e.g. quality issue, recall)
- Inactive batches excluded from batch assignment
- **Adding a batch by hand** (Batches page "Add batch (correction)", `POST /api/batches`) bypasses Stock Receiving (no
  delivery / GRN): owner/admin only (+ `manage_batches`; others → 403, audited `PermissionDenied`), and it requires a
  supplier, cost per unit (LKR) and wholesale/retail, stored as the batch's `cost_price` / `price_type` and kept in
  `manual_quantity` (the quantity at creation, never changed) / `manual_cost_price` / `manual_price_type` (migration
  0015). When the batch is later topped up from deliveries, its hand-made part is one more term of the weighted average
  (§7.1). Editing a batch never changes its cost (Phase 8b)

### 7.15 QT / PI Wizard (`forms/DocumentWizard.tsx`, also used by the edit pages)

- Steps: `Customer → Products → Sections → Preview`. A "Print options" bar (Generic name · MFD · EXP) sits at the top
  of the Products step.
- MFD/EXP switched off → hidden in the line editor and **not required**; switched on → required MM/YYYY, EXP after MFD.
  Rule lives in `checkLineDates` (`superRefine`) on both schemas; `clearHiddenLineDates` (transform) saves hidden
  MFD/EXP as empty (the form keeps what was typed until save).
- Freight section: one input "Air freight, handling & documentation charges (USD)" + C&F destination.
- Customer step: "+ New customer" (and "No customers yet — add one" in the empty list) opens `CustomerFormSheet`
  (`onSaved`) and selects the new customer; shown only with `manage_customers`, create mode only.

---

## 8. AUDIT LOGGING

### Action Types (source of truth: `ACTION_TYPES` in `src/lib/constants.ts`)

```typescript
export const ACTION_TYPES = {
  LOGIN: 'Login', LOGOUT: 'Logout', LOGIN_FAILED: 'LoginFailed',
  PERMISSION_DENIED: 'PermissionDenied',
  TOKEN_REFRESHED: 'TokenRefreshed',
  USER_CREATED: 'UserCreated', USER_UPDATED: 'UserUpdated',
  USER_DELETED: 'UserDeleted', USER_ROLE_CHANGED: 'UserRoleChanged',
  USER_DEACTIVATED: 'UserDeactivated', USER_REACTIVATED: 'UserReactivated',
  PASSWORD_CHANGED: 'PasswordChanged', PASSWORD_RESET: 'PasswordReset',
  PERMISSIONS_UPDATED: 'PermissionsUpdated',
  COMPANY_CREATED: 'CompanyCreated', COMPANY_UPDATED: 'CompanyUpdated',
  // Quotations
  QUOTATION_CREATED: 'QuotationCreated', QUOTATION_UPDATED: 'QuotationUpdated',
  QUOTATION_DELETED: 'QuotationDeleted', QUOTATION_SENT: 'QuotationSent',
  QUOTATION_ACCEPTED: 'QuotationAccepted', QUOTATION_REJECTED: 'QuotationRejected',
  QUOTATION_CONVERTED: 'QuotationConverted',
  // Proforma invoices
  PI_CREATED: 'ProformaInvoiceCreated', PI_UPDATED: 'ProformaInvoiceUpdated',
  PI_SENT: 'ProformaInvoiceSent', PI_CONFIRMED: 'ProformaInvoiceConfirmed',
  PI_REJECTED: 'ProformaInvoiceRejected', PI_DELETED: 'ProformaInvoiceDeleted',
  REVISION_CREATED: 'RevisionCreated',
  BATCHES_ASSIGNED: 'BatchesAssigned', BATCHES_UNASSIGNED: 'BatchesUnassigned',
  ORDER_CANCELLED: 'OrderCancelled', ORDER_COMPLETED: 'OrderCompleted',
  // Commercial invoices & packing
  INVOICE_CREATED: 'InvoiceCreated', INVOICE_UPDATED: 'InvoiceUpdated',
  INVOICE_ISSUED: 'InvoiceIssued', INVOICE_CANCELLED: 'InvoiceCancelled',
  PACKING_LIST_CREATED: 'PackingListCreated', PACKING_LIST_UPDATED: 'PackingListUpdated',
  PACKING_LIST_DELETED: 'PackingListDeleted',
  SIGNATURE_UPLOADED: 'SignatureUploaded', SIGNATURE_DELETED: 'SignatureDeleted',
  STAMP_UPLOADED: 'StampUploaded', STAMP_DELETED: 'StampDeleted',                       // Phase 9a
  ADVANCE_PAYMENT_ADDED: 'AdvancePaymentAdded', ADVANCE_PAYMENT_REMOVED: 'AdvancePaymentRemoved', // Phase 9a
  MANUFACTURER_CREATED: 'ManufacturerCreated', MANUFACTURER_UPDATED: 'ManufacturerUpdated',
  MANUFACTURER_DELETED: 'ManufacturerDeleted',
  BANK_DETAIL_CREATED: 'BankDetailCreated', BANK_DETAIL_UPDATED: 'BankDetailUpdated',
  BANK_DETAIL_DELETED: 'BankDetailDeleted',
  PRODUCT_CREATED: 'ProductCreated', PRODUCT_UPDATED: 'ProductUpdated',
  PRODUCT_DELETED: 'ProductDeleted', BATCH_CREATED: 'BatchCreated',
  BATCH_UPDATED: 'BatchUpdated', BATCH_DELETED: 'BatchDeleted',
  STOCK_UPDATED: 'StockUpdated',
  CUSTOMER_CREATED: 'CustomerCreated', CUSTOMER_UPDATED: 'CustomerUpdated',
  CUSTOMER_DELETED: 'CustomerDeleted',
  SUPPLIER_CREATED: 'SupplierCreated', SUPPLIER_UPDATED: 'SupplierUpdated',
  SUPPLIER_DELETED: 'SupplierDeleted', SUPPLIER_MERGED: 'SupplierMerged',
  STOCK_RECEIVED: 'StockReceived', STOCK_RECEIPT_UPDATED: 'StockReceiptUpdated',
  STOCK_RECEIPT_DELETED: 'StockReceiptDeleted', BATCH_CREATED_FROM_RECEIPT: 'BatchCreatedFromReceipt',
  REPORT_GENERATED: 'ReportGenerated', REPORT_EXPORTED: 'ReportExported',
} as const;
```

**Implementation:** Fire-and-forget async logging, JSON serialize old/new values, denormalize username, track IP + user agent.

**Company scoping:** `company_id` is nullable on `user_logs` (login/logout events have no company). Filter by company when set; `owner` role sees all logs across companies. With a company selected, company-less
events (logins, shared products / batches / stock receipts) are included when made by a member of that company or by
an owner — for the owner only shared-entity events (stock receipts, batches, stock, products, suppliers,
manufacturers: `OWNER_SHARED_ACTIONS`), not logins / password / token events. The owner viewing a company sees every
company-less event (Phase 8b).

---

## 9. API ROUTES

### Auth
| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/auth/login` | Login → JWT + refresh |
| POST | `/api/auth/refresh` | Rotate refresh token |
| POST | `/api/auth/logout` | Revoke refresh token |
| POST | `/api/auth/register-owner` | One-time owner setup |

### Users
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/users` | List (paginated) |
| GET/POST/PUT/DELETE | `/api/users/[id]` | CRUD |
| PUT | `/api/users/[id]/companies` | Update company assignments |
| POST | `/api/users/[id]/change-password` | Self password change |
| POST | `/api/users/[id]/reset-password` | Admin reset |
| POST | `/api/users/[id]/deactivate` | Deactivate |
| POST | `/api/users/[id]/reactivate` | Reactivate |

### Products (SHARED)
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/products` | List (paginated, search; the `lowStock` filter was removed in Phase 9b and is ignored) |
| GET/POST/PUT/DELETE | `/api/products/[id]` | CRUD |
| GET | `/api/products/[id]/valid-batches` | Packing data: usable batches (active, in stock, not expired) + `knownBatches` (all) + `received` (open deliveries, oldest first) |
| GET | `/api/products/[id]/best-supplier-price` | Best supplier price |
| GET | `/api/products/[id]/supplier-history` | Price history |

### Batches (SHARED)
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/batches` | List (filters: expiry/stock/active) |
| POST | `/api/batches` | Add a batch by hand — owner/admin only, supplier + cost required (§7.14) |
| GET/PUT/DELETE | `/api/batches/[id]` | Detail / edit (cost unchanged) / soft-delete |
| PATCH | `/api/batches/[id]/stock` | Update stock only |
| POST | `/api/batches/[id]/restore` | Restore a soft-deleted batch (`manage_batches`; audited `BatchUpdated` with `restored: true`). `GET /api/batches?deleted=1` lists deleted batches (Batches page "Show deleted") |

### Stock Receipts (SHARED) — Phase 4
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/stock-receipts` | List (productId, supplierId, dateFrom/dateTo, `unbatched=1`, `costMissing=1` — the page's own switches; the dashboard deep links were removed in 9b — search; `format=xlsx` exports). Cost fields + `costMissing` only with `manage_cost_prices` |
| POST | `/api/stock-receipts` | Receive a delivery: `{ supplierId, receivedAt, notes, rows[{productId, quantity, costPriceLkr, costPriceType}] }` (cost + type required with `manage_cost_prices`, ignored without) → one `GRN-` receipt per row, one transaction (`receive_stock`). No order field: receipts are not linked to orders (stock is shared; drawn oldest-first at packing). The sheet shows per product "Needed" = ordered on all confirmed PIs − stock on hand |
| GET/PUT/DELETE | `/api/stock-receipts/[id]` | Detail (+ `usedFor`: batches made from it, from `batch_intakes`) / edit (drawn: date + note only; not the cost) / soft-delete (undrawn only; removes its price history row) |
| PUT | `/api/stock-receipts/[id]/cost` | Set or clear the cost per unit + type at any time (`manage_cost_prices`): updates the price history row and the cost of every batch fed from it; audited `StockReceiptUpdated` with old/new cost |
| GET | `/api/stock-receipts/order-options` | Confirmed PIs (accessible companies) with their ordered quantities per product — source of the sheet's "Needed" column (`receive_stock`) |

### Customers, Suppliers, Manufacturers — Standard CRUD

Customers are company-scoped. Suppliers and manufacturers are SHARED: no `X-Company-Id` needed, and the owner can
create and edit them in "All companies" mode. `GET /api/suppliers/options` lists every supplier (batch form).
Supplier price comparison (`/api/products/[id]/best-supplier-price`, `/supplier-history`): delivery costs (Phase 6,
`company_id` NULL) show in every company; older rows stay with their company. The owner in "All companies" mode sees
every row with a Company column ("All companies" for delivery costs). Source "Delivery" links to the GRN.

Duplicate suppliers (Phase 3): `npm run report:duplicate-suppliers` (read-only CSV) → review, fill `keep_id` →
`npm run db:merge-suppliers -- [--dry-run]`. `db:import-legacy` maps legacy duplicates through the same CSV.

### Quotations (COMPANY-SCOPED) — QT
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/quotations` | List (status, customer, date, search filters) |
| POST | `/api/quotations` | Create → `draft`, number `QT-{code}-{seq}` |
| GET/PUT/DELETE | `/api/quotations/[id]` | Detail / edit (after sending: new revision, → `negotiating`; rejected → new `draft` revision) / delete draft |
| PATCH | `/api/quotations/[id]/sections` | Bank or other details (as for orders, no signature) without a revision or status change (`manage_quotations`; any status before converted) |
| POST | `/api/quotations/[id]/send` | Mark as sent: `draft`/`negotiating` → `sent` |
| POST | `/api/quotations/[id]/accept` | Customer accepted: `sent`/`negotiating` → `accepted` |
| POST | `/api/quotations/[id]/reject` | Reject (`{ reason }`): `sent`/`negotiating` → `rejected` |
| POST | `/api/quotations/[id]/convert` | `accepted` → `converted`; creates a draft PI with the same lines → `{ quotation, order }` |
| GET | `/api/quotations/[id]/pdf` | Quotation PDF |
| GET | `/api/quotations/next-number?customerId=` | Preview of the next QT number |
| GET | `/api/quotations/last-price?customerId=&productId=` | Last price quoted to this customer |

### Orders (COMPANY-SCOPED) — PI and CI
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/orders` | List PIs and CIs (documentType, status, customer, date, search filters; `awaitingPayment=1` = invoiced with an issued CI; rows carry `awaitingPayment`) |
| POST | `/api/orders` | Create a PI directly (no quotation) → `draft`, number `PI-{code}-{seq}` |
| GET/PUT/DELETE | `/api/orders/[id]` | Detail / edit PI (after sending: new revision, → `negotiating`) / delete draft PI |
| PATCH | `/api/orders/[id]/sections` | `{ section: "bank", bankDetailId }` \| `{ section: "other", paymentTerms, marks, notes }` \| `{ section: "signature", signatureId }` (own signature) \| `{ section: "stamp", stampId }` (a live stamp of the order's company, Phase 9a): fill in a section without a revision or status change; turns it ON (`manage_proforma_invoices`; draft → batch_assigned) |
| POST | `/api/orders/[id]/send` | Mark PI as sent: `draft`/`negotiating` → `sent` |
| POST | `/api/orders/[id]/confirm` | Customer confirmed: `sent`/`negotiating` → `confirmed` |
| POST | `/api/orders/[id]/assign-batches` | `{ allocations: [{ orderItemId, rows }] }` (§7.8) — `confirmed` → `batch_assigned`, received stock turned into batches, stock deducted (lines may split across batches). On a `batch_assigned` PI it **edits**: releases the current assignment and applies the new one in one transaction (`applyBatchAssignment`) |
| POST | `/api/orders/[id]/undo-batches` | `batch_assigned` → `confirmed`, stock restored |
| POST | `/api/orders/[id]/cancel` | Cancel PI (restores stock if `batch_assigned`) |
| POST | `/api/orders/[id]/finalize` | `batch_assigned` → `invoiced`, document_type → `commercial_invoice`; creates a draft CI and links the order's packing list (→ `packingList: { id, shipmentReference }`, audited `PackingListUpdated`) |
| POST | `/api/orders/[id]/complete` | `invoiced` → `completed` (CI must be issued) |
| GET | `/api/orders/[id]/pdf` | Proforma Invoice PDF |
| GET | `/api/orders/[id]/invoice-preview` | `batch_assigned` only: the CI as it will be (batches, parties via `invoicePartiesForOrder`, bank, signature), watermarked PREVIEW; creates nothing |
| GET | `/api/orders/next-number?customerId=` | Preview of the next PI number |
| GET | `/api/orders/last-sale-price` | Last price for customer+product |
| GET | `/api/orders/[id]/stock` | Per product: ordered on this PI vs stock on hand (unbatched + batches) — "Stock for this order" card on confirmed PIs |
| GET/POST | `/api/orders/[id]/advance-payments` | Phase 9a: list (+ `advanceTotalUsd`, `balancePayableUsd`) / add `{ amountUsd, receivedOn, reference?, note? }` — `manage_proforma_invoices` or `manage_orders`; any status but cancelled; no revision; Σ ≤ the PI total as printed (`piTotalCents`: C&F with freight on, goods with it off) — "Can't be more than the balance payable (US$x)." / "This PI is fully paid in advance."; detail carries `piTotalUsd`; audited `AdvancePaymentAdded`. `PUT /api/orders/[id]` refuses (409) a new total below Σ advances: "This PI has US$x in advance payments. Remove advances first or keep the total at least US$x." |
| DELETE | `/api/orders/[id]/advance-payments/[paymentId]` | Soft delete; audited `AdvancePaymentRemoved` |

### Revisions (COMPANY-SCOPED via the parent document)
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/revisions?documentType=quotation\|proforma_invoice&documentId=` | Revision list, newest first |
| GET | `/api/revisions/[id]` | One revision with its snapshot |

### Commercial Invoices (COMPANY-SCOPED)
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/invoices` | List (status, customer, date filters; `awaitingPayment=1` = issued, order not completed; rows carry `awaitingPayment`) |
| GET/PUT | `/api/invoices/[id]` | Detail (+ `missingEnforcedSections`) / save draft (parties, bank, signature, terms) |
| POST | `/api/invoices/[id]/issue` | Issue (draft→issued); blocked until enforced sections are filled |
| POST | `/api/invoices/[id]/cancel` | Cancel (order → batch_assigned + proforma_invoice, stock stays deducted) |
| GET | `/api/invoices/[id]/pdf` | Commercial Invoice PDF |

### Bank Details (COMPANY-SCOPED)
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/bank-details` | List for company |
| POST | `/api/bank-details` | Create |
| PUT/DELETE | `/api/bank-details/[id]` | Update / hard-delete |

### Packing Lists (COMPANY-SCOPED)
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/packing-lists?state=all\|to_pack\|packed\|invoiced\|completed&orderId=&search=` | One row per order from `confirmed` on, with its packing list and live CI (Packing page list); `stock=` was removed in 9b and is ignored (the `stockShort` row field and badge too) |
| POST | `/api/packing-lists` | Create for an order (`{ orderId, … }`): one per order, order `confirmed` / `batch_assigned` / `invoiced`; line products must be on the order |
| GET/PUT/DELETE | `/api/packing-lists/[id]` | Detail / update / hard delete — blocked once the order is completed or cancelled; every update audited |
| PATCH | `/api/packing-lists/[id]` | Phase 9a: `{ signatureId?, stampId? }` (`null` removes; own signature / live company stamp) — the list's own e-signature and stamp; same permission and status rule as update; audited `PackingListUpdated` |
| GET | `/api/packing-lists/[id]/pdf` | Packing List PDF (before the invoice: with the PI number) |

### Dashboard
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/dashboard` | KPIs + chart data. Phase 9b tiles: Sales this month (goods value — Σ invoice line totals, no air freight / handling & documentation; same as the reports) · Quotations today · PIs awaiting confirmation · Batches near expiry; charts: 12-month sales (goods), top products; lists: recent orders (goods value, Σ line totals — 9b follow-up), expiring soon. The six Phase 8 packing/stock tiles and the low-stock chart were removed (client review 2026-12-11) |

### Reports
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/reports/inventory` | Inventory report |
| GET | `/api/reports/expiry` | Expiry report |
| GET | `/api/reports/receiving` | Stock receiving report (`supplierId`, `productId`, dates) |
| GET | `/api/reports/suppliers` | Supplier report (Phase 9b; `supplierId`, dates) — shared |
| GET | `/api/reports/orders` | Orders/sales report — value = goods |
| GET | `/api/reports/customers` | Customer report (`customerId` = one customer's QT / PI / invoices + advances) |
| GET | `/api/reports/invoice-value` | Invoice value report — value = goods |

All take `format=json\|xlsx\|pdf`, `dateFrom`/`dateTo`, `refresh=1`, `scope=all` (admin); `view_reports`.
Removed in Phase 9b: `/api/reports/manufacturers` (→ 404), `/api/reports/invoice-profit/[id]` and the `usdLkrRate` param.

### Audit Log
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/audit-log` | Paginated log (company_id nullable — owner sees all; `entityId=` filters one record's history) |

### Permissions
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/permissions` | Get role permissions matrix |
| PUT | `/api/permissions` | Update role-module assignments (owner only) |
| GET | `/api/permissions/holders` | Roles holding each action permission (any signed-in user; for hand-off messages) |

### Signatures
| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/signatures/upload` | Upload e-signature image to Supabase |
| GET | `/api/signatures` | List available signatures |

### Company stamps (COMPANY-SCOPED) — Phase 9a
| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/stamps?companyId=` | A company's stamps (not deleted). `companyId` = the company being edited (Companies page; access checked), omitted = the selected company (document pickers) — any user with access to it |
| POST | `/api/stamps/upload?companyId=` | Upload PNG/JPG ≤ 1 MB to `stamps/{companyId}/…`. `companyId` **required** (the company being edited, never the top-bar company); owner only (any company), every other role 403 — denials audited `PermissionDenied`; audited `StampUploaded` |
| DELETE | `/api/stamps/[id]?companyId=` | Soft delete — same `companyId` rule (a stamp of another company → 404); audited `StampDeleted`; still prints where already used |

Stamps are managed only in the company form (Companies → edit company → "Company stamp", `CompanyStampsManager`) since
follow-up 2; Settings keeps only the user's own e-signatures. `StampPicker` (PI / CI / packing list) only picks — with
none it says "No company stamp yet — the owner can add one in Companies → edit company". Stamp management is owner-only,
matching the owner-only Companies page (`OWNER_ONLY_ROUTES`) — client decision 2026-12-13, don't open it to admins.

---

## 10. PDF GENERATION

### Four PDF Types

1. **Quotation** — A4 Landscape (QT; only the sections switched on)
2. **Proforma Invoice** — A4 Landscape (PI); the PI's e-signature image above the signature line when set (Phase 7d),
   the company stamp centred in the footer row (Phase 9a); advance payments under the total (Phase 9a, below)
3. **Invoice** (CI) — A4 Landscape, with parties + signature. Printed heading and UI name are just "INVOICE" / "Invoice"; internally it stays `commercial_invoice`
4. **Packing List** — A4 Portrait, the client's sample layout (audit/08 §6.10): "PACKING LIST", the shipment reference
   centred bold underlined, Carton No · Description of Item · Packing Details, the summary (Total Number of Cartons +
   container info, Gross/Net Weight, CBM, Marks), date bottom-left, stamp centred, signature bottom-right (the packing
   list's own `signature_id` / `stamp_id` only — Phase 9a; none → line only). A carton group prints one Carton No
   cell spanning its rows (`rowSpan`), one row per product. No batch, supplier, GRN or cost

### Approach: Puppeteer

1. Render React component to HTML string
2. Launch Puppeteer → `page.setContent(html)`
3. Generate PDF with format/margins
4. Return buffer

### Key PDF Rules
- One product can appear on MULTIPLE rows with different batches
- MNF column = Manufacturer name (not date)
- MFD/EXP in Mon-YY format (Sep-25, Aug-28)
- QTY includes unit text ("984 Packs")
- C&F destination varies per shipment (editable); shipping is always by air — no shipping-type field
- Totals block (QT, PI, invoice — pages and PDFs; `TOTAL_LABELS` / `cnfTotalLabel` in `src/lib/constants.ts`):
  `Sub Total` → `Air Freight, Handling & Documentation Charges` (the single `air_freight` amount) → `Total C&F {destination} By Air`.
  `total_cnf = goods + air_freight` (freight counts only when the section is on). On a QT/PI with the freight section OFF only `Total` is shown
- Print options (`show_generic_name` / `show_mfd` / `show_exp`) hide those columns on QT/PI PDFs. Once batches are assigned
  (PI after batch assignment, and the CI) Batch No., MFD and EXP come from the batch and always print; generic name still follows its toggle
- Page numbering for multi-page invoices
- E-signature image bottom-right on commercial invoices, PIs and packing lists (`SignatureBlock` in `PdfLayout`,
  loaded as a data URI by `loadPdfSignature` in `pdf-documents.ts`); quotations have none
- Company stamp (Phase 9a, repositioned 2026-12-13): printed **centred in the footer row**, separate from the
  signature — the footer is a 3-column grid `1fr auto 1fr`: date | stamp (`StampBlock`: image only, no line or label,
  max 250 × 100 px, aspect kept — the client's seal is a ~3:1 rectangle) | signature block (image above the line, line
  only without one). No stamp → empty centre cell. The PI shows the footer row when its signature section is on or a
  stamp is set (signature off → empty right cell); the QT never prints a stamp. Loaded by `loadPdfStamp` (deleted stamps still
  print). PI = `orders.stamp_id`, CI = `invoices.stamp_id` (from the PI at finalize), packing list = its own
- **Advance payments (Phase 9a) — PI PDF only.** Under the total: one red row per payment "Less: Advance received
  ({DD/MM/YYYY}, {reference})  -x" and a bold "Balance payable (US$)". The amount in words stays on the total. Never on
  the CI (or its preview), QT or packing list — `check:pdf-leaks` fails on "Advance received" / "Less: Advance" /
  "Balance payable" there (`src/lib/pdf-advance-check.ts`, with a self-test; the bare word "advance" in payment terms is fine)
- **Never cost or supplier data** (§7.1), and no stock-receipt data (GRN number, supplier, received date) — build PDF data in `src/lib/pdf-documents.ts` with explicit columns; run `npm run check:pdf-leaks`

---

## 11. REPORTS

7 types (`src/lib/reports.ts`, `/reports`, `view_reports`): Inventory, Expiry, Stock receiving, Suppliers, Orders,
Customers, Invoice Value. Features: 5-min cache, Excel/PDF export (always every row), owner cross-company view,
time-series bucketing, rows that open their document (`href`).

**Phase 9b (client review 2026-12-11)**
- **No profit, no USD → LKR rate.** Revenue/profit tracking is not needed (see §17). LKR **cost** stays only as stock
  valuation: inventory value at cost, expiry value at risk, receiving cost, supplier prices.
- **Goods value everywhere.** Every invoice / order / quotation value in the reports is Σ line totals (USD) — no air
  freight, handling & documentation — and carries the footnote "Values are goods only — excludes air freight,
  handling & documentation charges" (`GOODS_NOTE`, also in the exports). The dashboard's Sales this month and 12-month
  trend use the same figure.
- **Paging** on screen: 10 rows per page by default, Rows per page 10 / 25 / 50 / 100 (remembered per user in
  localStorage `reports.pageSize.{userId}`), Page x of y + Prev/Next, back to page 1 when the report or a filter
  changes. Exports are not paged.
- **Stock receiving**: one row per delivery (GRN, supplier, product, received / drawn / unbatched, Used for = PIs its
  batches were packed for, cost); same rows and date rule as the Stock Receiving page.
- **Suppliers** (shared): one row per supplier × product over the deliveries received in the period — Last price / unit
  (latest costed delivery) + price type, Lowest, Highest, Deliveries, Units received, Last received on. Supplier filter
  (one supplier → named in the subtitle, Supplier column hidden). Chart: units by supplier (top 10).
- **Customers**: all customers → Quotations, Orders (PI), Invoices, Invoiced (goods), Last order. One customer
  (`customerId`, must be in the scope) → Quotations / PIs / Invoices / Invoiced value / "Advance received (PIs, in
  period)" = Σ `order_advance_payments` received in the period on its orders that are not deleted or cancelled, and a
  table of its QT / PI / invoices (date, type, number, status, goods value, linked invoice / PI); chart by month.
- **Inventory**: stock = batch stock + unbatched; value at actual cost = batch stock × batch cost + unbatched × its
  delivery's cost; units without a cost are counted and left out of the value. Status Out of stock / OK, summary
  "Out of stock" count; no threshold column, "Low stock" status or threshold line (9b follow-up).

---

## 12. NEW FEATURES

| Feature | Notes |
|---------|-------|
| Packing Details | One per order (Packing page, before the invoice), typed carton no., several products per carton, item from the order, weights, CBM, packing formula, own signature + stamp |
| Company Stamp | Address seal per company (Phase 9a), centred in the footer of the PI / CI / packing list |
| Advance Payments | Recorded on the PI (Phase 9a); "Less: Advance received" + "Balance payable" on the PI PDF only |
| Invoice Parties | Consignee/Notify/Ordering — free-text per invoice |
| E-Signature | Image upload (PNG/JPG) to Supabase, placed on PDF |
| Quotation Rejection | Reject the quotation outright with a reason (PIs have no reject — edit or cancel instead) |
| Undo Batch Assignment | Restore stock, reassign batches |
| Password Change (self) | Users change own password |
| Password Reset (admin) | Admin resets user password |
| User Deactivation | Temporary disable + permanent delete |
| Last Login Tracking | Timestamp on user record |
| Monthly Sales KPI | Goods sales of the month on dashboard (Phase 9b: no freight / handling & documentation) |
| Top Products KPI | Top selling products on dashboard |
| C&F in Quotation | Available at quotation stage too |

---

## 13. CODING CONVENTIONS

- **TypeScript strict** — no `any`
- **Named exports** over defaults
- **Server Components** by default, `'use client'` only when needed
- **API Route Handlers** for all mutations and queries (with TanStack Query on the client)
- Tokens stored in **httpOnly cookies** (not localStorage)
- **snake_case** DB columns, **camelCase** TypeScript
- **Always filter `is_deleted = false`** except for number generation counts
- **Company-scoped queries** always include `company_id` (except products/batches/manufacturers/suppliers)
- **Transactions** for multi-step mutations
- **Tailwind CSS v4** only — no inline styles
- **Zod** validation on both client and server
- **Sonner** toasts for feedback
- **Session / permissions are client-only:** `useSession` (and so `usePermissions`) returns no data until hydration is
  done (`useHydrated`), so permission-gated UI renders the same HTML as the server (no hydration error) — Phase 8b
- Number inputs have no browser spinners (global CSS in `globals.css`); `EntityCombobox` lists are at least 360 px wide
- Custom components: `PascalCase.tsx` (e.g., `QuotationWizard.tsx`, `DataTable.tsx`). shadcn `ui/` files stay kebab-case as generated. Pages: kebab-case dirs. Utilities: camelCase.

---

## 14. ENVIRONMENT VARIABLES

```env
DATABASE_URL=postgresql://user:pass@host:5432/dbname
JWT_SECRET=<secret>
JWT_ACCESS_TOKEN_DAYS=7
JWT_REFRESH_TOKEN_DAYS=30
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_ANON_KEY=<key>
SUPABASE_SERVICE_ROLE_KEY=<key>
SUPABASE_STORAGE_BUCKET=medicine-agent
NEXT_PUBLIC_APP_URL=http://localhost:3000
NODE_ENV=development
```

---

## 15. PAGINATION PATTERN

```typescript
interface PaginatedResponse<T> {
  data: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
// Defaults: page=1, pageSize=20, max=200
```

---

## 16. SETUP NOTES

- **Pin Next.js 15:** Use `npx create-next-app@15 .` (not `@latest`, which installs v16+)
- **Scaffolding:** If `CLAUDE.md` / `MASTER_PROMPT.md` are already in the folder, scaffold into a temp dir and move files in, or temporarily move the .md files out
- **Tailwind v4:** No `tailwind.config.ts` needed — theme configuration goes in `src/styles/globals.css` via `@theme`
- **SweetAlert2 + Sonner:** Use SweetAlert2 for confirmations, success/error/warning popups; Sonner for quick auto-dismiss background toasts
- **Database:** The app uses the existing Supabase DB, but all its tables live in the **`app` Postgres schema** (`pgSchema("app")`, `schemaFilter: ["app"]`). The legacy .NET app is still live on `public.*` in the same DB — never write to `public`. `npm run db:import-legacy` (re-runnable, `--dry-run` supported) copies legacy data into `app.*` keeping the legacy UUIDs; legacy wins for legacy records. Legacy invoice numbers (`INV - 00000001`) are kept as-is.

---

## 17. DEFERRED

| Feature | Reason |
|---------|--------|
| Mobile app | Skip for now |
| Custom roles | Undecided |
| Quotation expiry | Not needed |
| Offline mode | Not needed for web |
| Email integration | Later phase |
| Revenue / profit tracking | Not needed (client review 2026-12-11): profit columns, USD → LKR rate and the profit drill-down removed in Phase 9b — don't add them again |
| Low-stock alerts | Not needed (client review 2026-12-11): tile, chart, filter, badge, threshold field, inventory-report threshold/status, packing warnings and the "Waiting for stock" badge removed in Phase 9b + follow-up (column kept) |
| Manufacturer report | Replaced by the Supplier report in Phase 9b |
