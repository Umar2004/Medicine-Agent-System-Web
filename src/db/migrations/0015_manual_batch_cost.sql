ALTER TABLE "app"."product_batches" ADD COLUMN "manual_quantity" integer;--> statement-breakpoint
ALTER TABLE "app"."product_batches" ADD COLUMN "manual_cost_price" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "app"."product_batches" ADD COLUMN "manual_price_type" text;--> statement-breakpoint
ALTER TABLE "app"."product_batches" ADD CONSTRAINT "product_batches_manual_quantity_positive" CHECK ("app"."product_batches"."manual_quantity" is null or "app"."product_batches"."manual_quantity" > 0);