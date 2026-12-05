CREATE TABLE "app"."batch_intakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"order_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "batch_intakes_quantity_positive" CHECK ("app"."batch_intakes"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "app"."batch_intakes" ADD CONSTRAINT "batch_intakes_batch_id_product_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "app"."product_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."batch_intakes" ADD CONSTRAINT "batch_intakes_receipt_id_stock_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "app"."stock_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."batch_intakes" ADD CONSTRAINT "batch_intakes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."batch_intakes" ADD CONSTRAINT "batch_intakes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "batch_intakes_receipt_idx" ON "app"."batch_intakes" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "batch_intakes_batch_idx" ON "app"."batch_intakes" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "batch_intakes_order_idx" ON "app"."batch_intakes" USING btree ("order_id");