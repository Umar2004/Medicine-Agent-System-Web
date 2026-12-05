ALTER TABLE "app"."supplier_price_history" ALTER COLUMN "company_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."supplier_price_history" ADD COLUMN "receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."stock_receipts" ADD COLUMN "cost_price_lkr" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "app"."stock_receipts" ADD COLUMN "cost_price_type" text;--> statement-breakpoint
ALTER TABLE "app"."supplier_price_history" ADD CONSTRAINT "supplier_price_history_receipt_id_stock_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "app"."stock_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_price_history_receipt_uq" ON "app"."supplier_price_history" USING btree ("receipt_id") WHERE "app"."supplier_price_history"."receipt_id" is not null;--> statement-breakpoint
-- ── Hand-written data steps (Phase 6) ──
-- receive_stock is now also an office_staff default (audit/08 §13.6): permission + Stock Receiving sidebar module.
-- Re-runnable; owner-customised grants are untouched.
INSERT INTO "app"."role_function_permissions" ("role", "permission_key")
VALUES ('office_staff', 'receive_stock')
ON CONFLICT ("role", "permission_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "app"."role_permissions" ("role", "module_id")
SELECT 'office_staff', m."id"
FROM "app"."dashboard_modules" m
WHERE m."route" = '/stock-receipts'
ON CONFLICT ("role", "module_id") DO NOTHING;
