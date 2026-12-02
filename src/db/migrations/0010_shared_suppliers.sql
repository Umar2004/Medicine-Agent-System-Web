ALTER TABLE "app"."suppliers" DROP CONSTRAINT "suppliers_company_number_uq";--> statement-breakpoint
ALTER TABLE "app"."suppliers" ALTER COLUMN "company_id" DROP NOT NULL;--> statement-breakpoint
-- ── Hand-written data step (Phase 3) ──
-- Suppliers are shared now: renumber ALL suppliers (deleted included) SUPP-0000001… by created_at so the number is
-- unique system-wide. Internal numbers only (never printed). company_id stays (legacy, unused; drop later).
UPDATE "app"."suppliers" s
   SET "supplier_number" = 'SUPP-' || lpad(n.rn::text, 7, '0')
  FROM (SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS rn FROM "app"."suppliers") n
 WHERE n."id" = s."id";
--> statement-breakpoint
ALTER TABLE "app"."suppliers" ADD CONSTRAINT "suppliers_number_uq" UNIQUE("supplier_number");
