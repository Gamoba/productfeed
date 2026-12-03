-- Rollback of 070_account_invites.sql. Open invites to existing logins are
-- lost; invite those people again after rolling the app back. The function
-- grant is left as 070 set it (service role only), which is what 063 meant.

BEGIN;

DROP TABLE IF EXISTS account_invites;
DELETE FROM schema_migrations WHERE filename = '070_account_invites.sql';

COMMIT;
