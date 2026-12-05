CREATE TABLE "app"."stock_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_number" text NOT NULL,
	"product_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"order_id" uuid,
	"quantity_received" integer NOT NULL,
	"quantity_remaining" integer NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_deleted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "stock_receipts_receipt_number_uq" UNIQUE("receipt_number"),
	CONSTRAINT "stock_receipts_received_positive" CHECK ("app"."stock_receipts"."quantity_received" > 0),
	CONSTRAINT "stock_receipts_remaining_range" CHECK ("app"."stock_receipts"."quantity_remaining" >= 0 and "app"."stock_receipts"."quantity_remaining" <= "app"."stock_receipts"."quantity_received")
);
--> statement-breakpoint
ALTER TABLE "app"."stock_receipts" ADD CONSTRAINT "stock_receipts_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "app"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."stock_receipts" ADD CONSTRAINT "stock_receipts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "app"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."stock_receipts" ADD CONSTRAINT "stock_receipts_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."stock_receipts" ADD CONSTRAINT "stock_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_receipts_product_idx" ON "app"."stock_receipts" USING btree ("product_id") WHERE "app"."stock_receipts"."is_deleted" = false;--> statement-breakpoint
CREATE INDEX "stock_receipts_open_idx" ON "app"."stock_receipts" USING btree ("product_id","received_at") WHERE "app"."stock_receipts"."quantity_remaining" > 0 and "app"."stock_receipts"."is_deleted" = false;--> statement-breakpoint
CREATE INDEX "stock_receipts_order_idx" ON "app"."stock_receipts" USING btree ("order_id") WHERE "app"."stock_receipts"."order_id" is not null;--> statement-breakpoint
CREATE INDEX "stock_receipts_supplier_idx" ON "app"."stock_receipts" USING btree ("supplier_id");--> statement-breakpoint
-- ── Hand-written data steps (Phase 4) ──
-- "Stock Receiving" sidebar module (/stock-receipts), between Products and Batches.
INSERT INTO "app"."dashboard_modules" ("title", "icon", "route", "sort_order", "is_active", "is_default")
VALUES ('Stock Receiving', 'PackageOpen', '/stock-receipts', 2, true, false)
ON CONFLICT ("route") DO UPDATE SET "title" = EXCLUDED."title", "icon" = EXCLUDED."icon";
--> statement-breakpoint
-- Re-number sort_order to match NAV_ITEMS in src/lib/navigation.ts.
UPDATE "app"."dashboard_modules" AS m
SET "sort_order" = v.sort_order
FROM (VALUES
	('/dashboard', 0), ('/products', 1), ('/stock-receipts', 2), ('/batches', 3), ('/manufacturers', 4),
	('/quotations', 5), ('/orders', 6), ('/invoices', 7), ('/packing', 8), ('/customers', 9), ('/suppliers', 10),
	('/bank-accounts', 11), ('/supplier-prices', 12), ('/reports', 13), ('/users', 14), ('/roles', 15),
	('/audit-log', 16), ('/companies', 17), ('/settings', 18)
) AS v(route, sort_order)
WHERE m."route" = v.route;
--> statement-breakpoint
-- Default visibility (DEFAULT_ROLE_MODULES). Existing owner-customised links are untouched.
INSERT INTO "app"."role_permissions" ("role", "module_id")
SELECT r.role, m."id"
FROM "app"."dashboard_modules" m
CROSS JOIN (VALUES ('admin'), ('manager'), ('warehouse_staff')) AS r(role)
WHERE m."route" = '/stock-receipts'
ON CONFLICT ("role", "module_id") DO NOTHING;
--> statement-breakpoint
-- New permission receive_stock: default grants (CLAUDE.md §6; owner bypasses checks). Re-runnable.
INSERT INTO "app"."role_function_permissions" ("role", "permission_key")
VALUES ('admin', 'receive_stock'), ('manager', 'receive_stock'), ('warehouse_staff', 'receive_stock')
ON CONFLICT ("role", "permission_key") DO NOTHING;
