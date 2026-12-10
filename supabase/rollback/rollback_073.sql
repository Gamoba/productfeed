-- Rollback of 073_title_rejected_status.sql.
--
-- Rejected rows have no title; they are removed first (those products then
-- get the title mapping, as with no row at all, and may be proposed again on
-- a re-run). Then the constraints from 021 are restored.

BEGIN;

DELETE FROM product_title_optimizations WHERE status = 'rejected';

ALTER TABLE product_title_optimizations
  DROP CONSTRAINT IF EXISTS product_title_optimizations_status_check;
ALTER TABLE product_title_optimizations
  ADD CONSTRAINT product_title_optimizations_status_check
  CHECK (status IN ('ai_generated', 'human_edited', 'needs_review'));

ALTER TABLE product_title_optimizations
  DROP CONSTRAINT IF EXISTS pto_status_optimized_title_chk;
ALTER TABLE product_title_optimizations
  ADD CONSTRAINT pto_status_optimized_title_chk
  CHECK (
    (status = 'needs_review' AND optimized_title IS NULL)
    OR (status IN ('ai_generated', 'human_edited') AND optimized_title IS NOT NULL)
  );

DELETE FROM schema_migrations WHERE filename = '073_title_rejected_status.sql';

COMMIT;
