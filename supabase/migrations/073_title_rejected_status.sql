-- "Keep original" on an AI title proposal no longer locks the title (10 Dec 2026).
--
-- Rejecting a proposal used to save the product's Shopify title as a
-- human_edited title. A saved title replaces the feed's title mapping, so a
-- rejected product showed its raw Shopify title and ignored the mapping, with
-- no way back. A rejection is now stored as status 'rejected' with no title of
-- its own: the feed uses the title mapping, and re-runs leave the product alone
-- (protected like human_edited).
--
-- Existing rows are not changed: a human_edited row can't be told apart from a
-- title typed in by hand, so old rejections stay until someone resets them
-- (AI Titles → "Use the mapping again", or the MCP tool reset_ai_titles).
--
-- Idempotent: safe to replay via scripts/migrate.ts.
-- Rollback: supabase/rollback/rollback_073.sql

BEGIN;

ALTER TABLE product_title_optimizations
  DROP CONSTRAINT IF EXISTS product_title_optimizations_status_check;
ALTER TABLE product_title_optimizations
  ADD CONSTRAINT product_title_optimizations_status_check
  CHECK (status IN ('ai_generated', 'human_edited', 'needs_review', 'rejected'));

-- needs_review and rejected have no accepted title; the others have one.
ALTER TABLE product_title_optimizations
  DROP CONSTRAINT IF EXISTS pto_status_optimized_title_chk;
ALTER TABLE product_title_optimizations
  ADD CONSTRAINT pto_status_optimized_title_chk
  CHECK (
    (status IN ('needs_review', 'rejected') AND optimized_title IS NULL)
    OR (status IN ('ai_generated', 'human_edited') AND optimized_title IS NOT NULL)
  );

COMMIT;
