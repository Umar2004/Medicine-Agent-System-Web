-- Idempotent: these columns and the FK were first applied to the DB outside the migrator (not recorded in
-- drizzle.__drizzle_migrations), so this migration must be a no-op when they already exist.
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "consignee_name" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "consignee_address" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "consignee_country" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "consignee_phone" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "consignee_email" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "notify_name" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "notify_address" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "notify_country" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "notify_phone" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "notify_contact_person" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "ordering_name" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "ordering_address" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "ordering_country" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "ordering_phone" text;--> statement-breakpoint
ALTER TABLE "app"."orders" ADD COLUMN IF NOT EXISTS "signature_id" uuid;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_signature_id_signatures_id_fk') THEN
		ALTER TABLE "app"."orders" ADD CONSTRAINT "orders_signature_id_signatures_id_fk" FOREIGN KEY ("signature_id") REFERENCES "app"."signatures"("id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;
