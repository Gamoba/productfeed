-- The shop's case word list (10 Dec 2026).
--
-- Words and phrases the "Change case" transform writes exactly as given
-- (DIN, SI-TECH, Aqua Lung), when it rewrites titles written in capitals
-- (lib/mappingCase). One list per shop, shared by all its feeds. Edited on the
-- mapping page (in the transform) and with the MCP tool set_case_words.
--
-- Additive only: an app without this feature keeps working. Nothing touches
-- Shopify.
--
-- Idempotent: safe to replay via scripts/migrate.ts.
-- Rollback: supabase/rollback/rollback_072.sql

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS case_words text[] NOT NULL DEFAULT '{}';
