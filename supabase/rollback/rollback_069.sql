-- Rollback of 069_shopify_app_credentials.sql. Projects connected through a
-- client ID and secret lose their connection: their cached token expires
-- within a day and nothing can renew it. Reconnect them with a pasted token
-- first, or accept that they show as disconnected.

BEGIN;

ALTER TABLE projects DROP COLUMN IF EXISTS token_refresh_locked_until;
ALTER TABLE projects DROP COLUMN IF EXISTS refresh_token_expires_at;
ALTER TABLE projects DROP COLUMN IF EXISTS refresh_token_tag;
ALTER TABLE projects DROP COLUMN IF EXISTS refresh_token_iv;
ALTER TABLE projects DROP COLUMN IF EXISTS refresh_token_ciphertext;
ALTER TABLE projects DROP COLUMN IF EXISTS access_token_expires_at;
ALTER TABLE projects DROP COLUMN IF EXISTS shopify_client_secret_tag;
ALTER TABLE projects DROP COLUMN IF EXISTS shopify_client_secret_iv;
ALTER TABLE projects DROP COLUMN IF EXISTS shopify_client_secret_ciphertext;
ALTER TABLE projects DROP COLUMN IF EXISTS shopify_client_id;
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_shopify_auth_method_check;
ALTER TABLE projects DROP COLUMN IF EXISTS shopify_auth_method;
DELETE FROM schema_migrations WHERE filename = '069_shopify_app_credentials.sql';

COMMIT;
