-- Rollback of 072_project_case_words.sql.
--
-- Drops the shop's case word list. Change case transforms keep working
-- without it (no word is then kept as listed).

ALTER TABLE projects DROP COLUMN IF EXISTS case_words;
