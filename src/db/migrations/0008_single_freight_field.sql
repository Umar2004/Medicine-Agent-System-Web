-- Phase 1 (client change request 1, audit/08 §2): one combined freight amount.
-- The client enters a single "Air freight, handling & documentation charges" figure. Fold the old
-- handling_documentation amount into air_freight so totals stay identical:
--   total_cnf / total_amount_usd already = goods + air_freight + handling_documentation (when freight counts),
--   and air_freight + handling_documentation is unchanged by this move.
-- handling_documentation is kept (always 0, no longer read or written) and dropped in a later migration.
-- Only rows with a non-zero handling amount are touched; updated_at is left alone (no user edit happened).
-- Old document_revisions snapshots keep their two values as history (the revision view only reads total_cnf).

UPDATE "app"."quotations"
SET "air_freight" = "air_freight" + "handling_documentation", "handling_documentation" = 0
WHERE "handling_documentation" <> 0;
--> statement-breakpoint
UPDATE "app"."orders"
SET "air_freight" = "air_freight" + "handling_documentation", "handling_documentation" = 0
WHERE "handling_documentation" <> 0;
--> statement-breakpoint
UPDATE "app"."invoices"
SET "air_freight" = "air_freight" + "handling_documentation", "handling_documentation" = 0
WHERE "handling_documentation" <> 0;
