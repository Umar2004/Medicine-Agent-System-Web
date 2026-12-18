CREATE TABLE "app"."company_stamps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"label" text NOT NULL,
	"image_url" text NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."order_advance_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"amount_usd" numeric(12, 2) NOT NULL,
	"received_on" date NOT NULL,
	"reference" text,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_deleted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "order_advance_payments_amount_positive" CHECK ("app"."order_advance_payments"."amount_usd" > 0)
);
--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN "stamp_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD COLUMN "stamp_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."packing_list_items" ADD COLUMN "carton_no" text;--> statement-breakpoint
ALTER TABLE "app"."packing_list_items" ADD COLUMN "shares_carton" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."packing_lists" ADD COLUMN "signature_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."packing_lists" ADD COLUMN "stamp_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."company_stamps" ADD CONSTRAINT "company_stamps_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "app"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."company_stamps" ADD CONSTRAINT "company_stamps_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_advance_payments" ADD CONSTRAINT "order_advance_payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "app"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_advance_payments" ADD CONSTRAINT "order_advance_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "app"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."order_advance_payments" ADD CONSTRAINT "order_advance_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_stamps_company_idx" ON "app"."company_stamps" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "order_advance_payments_order_idx" ON "app"."order_advance_payments" USING btree ("order_id");--> statement-breakpoint
ALTER TABLE "app"."orders" ADD CONSTRAINT "orders_stamp_id_company_stamps_id_fk" FOREIGN KEY ("stamp_id") REFERENCES "app"."company_stamps"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD CONSTRAINT "invoices_stamp_id_company_stamps_id_fk" FOREIGN KEY ("stamp_id") REFERENCES "app"."company_stamps"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."packing_lists" ADD CONSTRAINT "packing_lists_signature_id_signatures_id_fk" FOREIGN KEY ("signature_id") REFERENCES "app"."signatures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."packing_lists" ADD CONSTRAINT "packing_lists_stamp_id_company_stamps_id_fk" FOREIGN KEY ("stamp_id") REFERENCES "app"."company_stamps"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."packing_list_items" ADD CONSTRAINT "packing_list_items_sub_line_no_carton" CHECK (not "app"."packing_list_items"."shares_carton" or "app"."packing_list_items"."carton_no" is null);--> statement-breakpoint
-- Phase 9a §3.1: carton_start / carton_end (integers) → one typed carton_no ("1 - 2" / "3"). Backfill, then drop.
UPDATE "app"."packing_list_items"
   SET "carton_no" = CASE
     WHEN "carton_start" IS NULL AND "carton_end" IS NULL THEN NULL
     WHEN "carton_start" IS NULL THEN "carton_end"::text
     WHEN "carton_end" IS NULL OR "carton_end" = "carton_start" THEN "carton_start"::text
     ELSE "carton_start"::text || ' - ' || "carton_end"::text
   END
 WHERE "carton_no" IS NULL;--> statement-breakpoint
ALTER TABLE "app"."packing_list_items" DROP COLUMN "carton_start";--> statement-breakpoint
ALTER TABLE "app"."packing_list_items" DROP COLUMN "carton_end";--> statement-breakpoint
-- Phase 9a §2: existing packing lists keep the signature they printed with in 7d (the live invoice's, else the PI's).
UPDATE "app"."packing_lists" p
   SET "signature_id" = COALESCE(
     (SELECT i."signature_id" FROM "app"."invoices" i
       WHERE i."id" = p."invoice_id" AND i."is_deleted" = false AND i."status" <> 'cancelled'),
     (SELECT o."signature_id" FROM "app"."orders" o WHERE o."id" = p."order_id"))
 WHERE p."signature_id" IS NULL;
