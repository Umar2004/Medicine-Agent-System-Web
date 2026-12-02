ALTER TABLE "app"."supplier_price_history" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "app"."supplier_price_history" ADD COLUMN "order_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."order_items" ADD COLUMN "cost_price_lkr" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "app"."order_items" ADD COLUMN "cost_price_type" text;--> statement-breakpoint
ALTER TABLE "app"."quotation_items" ADD COLUMN "cost_price_lkr" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "app"."quotation_items" ADD COLUMN "cost_price_type" text;--> statement-breakpoint
ALTER TABLE "app"."invoice_items" ADD COLUMN "cost_price_type" text;--> statement-breakpoint
ALTER TABLE "app"."supplier_price_history" ADD CONSTRAINT "supplier_price_history_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- ── Hand-written data steps (Phase 2) ──
-- Every existing history row was written by the old batch form (cost lived on the batch until Phase 2).
UPDATE "app"."supplier_price_history" SET "source" = 'legacy_batch' WHERE "source" IS NULL;
--> statement-breakpoint
-- New permission manage_cost_prices: default grants (CLAUDE.md §6; owner bypasses checks). Re-runnable.
INSERT INTO "app"."role_function_permissions" ("role", "permission_key")
VALUES ('admin', 'manage_cost_prices'), ('manager', 'manage_cost_prices'), ('office_staff', 'manage_cost_prices')
ON CONFLICT ("role", "permission_key") DO NOTHING;
