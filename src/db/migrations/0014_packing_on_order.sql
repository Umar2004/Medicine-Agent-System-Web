ALTER TABLE "app"."packing_lists" ALTER COLUMN "invoice_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."packing_list_items" ADD COLUMN "product_id" uuid;--> statement-breakpoint
-- Phase 7: the packing list belongs to the order. Added nullable, backfilled from the invoice, then NOT NULL
-- (fails loudly if any packing list has no invoice with an order — none at generation time: 1 of 1 has one).
ALTER TABLE "app"."packing_lists" ADD COLUMN "order_id" uuid;--> statement-breakpoint
UPDATE "app"."packing_lists" p SET "order_id" = i."order_id"
  FROM "app"."invoices" i
 WHERE i."id" = p."invoice_id" AND p."order_id" IS NULL;--> statement-breakpoint
ALTER TABLE "app"."packing_lists" ALTER COLUMN "order_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."packing_list_items" ADD CONSTRAINT "packing_list_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "app"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."packing_lists" ADD CONSTRAINT "packing_lists_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "packing_lists_order_uq" ON "app"."packing_lists" USING btree ("order_id");