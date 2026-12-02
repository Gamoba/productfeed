-- Shopify connections through an app's client ID and secret (2 Dec 2026).
--
-- Shopify no longer lets anyone create custom apps in the Shopify admin, so a
-- pasted, never-expiring `shpat_` token is no longer available for new
-- connections. A project now connects through an app made in Shopify's Dev
-- Dashboard: the user enters its client ID and secret, and we get access
-- tokens from them (lib/shopifyAuth.ts):
--
--   access_token        the old way: a pasted token that never expires. Every
--                       project connected before this migration. They keep
--                       working; Shopify still honours admin-created apps.
--   client_credentials  the app lives in the shop's own Shopify organization.
--                       We swap ID + secret for a 24-hour token whenever the
--                       cached one runs out. No browser round trip.
--   oauth               the app lives in another organization (e.g. the
--                       agency's), so client credentials is refused. The user
--                       approves the app once in Shopify; we get a 1-hour
--                       token plus a refresh token (90 days, rotated on use).
--
-- access_token_* now holds the CURRENT token for every method: the pasted one,
-- or the cached short-lived one. access_token_expires_at is null for a token
-- that never expires.
--
-- token_refresh_locked_until: Shopify asks that one store is refreshed by one
-- worker at a time, and a sync, the order job and a page load can all find the
-- token expired at once. Whoever sets this column (only when it is null or in
-- the past) refreshes; the others wait for the new token.
--
-- Additive; existing rows default to 'access_token' and behave as before.
-- Idempotent. Rollback: supabase/rollback/rollback_069.sql

BEGIN;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS shopify_auth_method text NOT NULL DEFAULT 'access_token';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'projects_shopify_auth_method_check'
  ) THEN
    ALTER TABLE projects ADD CONSTRAINT projects_shopify_auth_method_check
      CHECK (shopify_auth_method IN ('access_token', 'client_credentials', 'oauth'));
  END IF;
END $$;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS shopify_client_id text;
-- The client secret, AES-256-GCM like the access token. Never sent to the browser.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS shopify_client_secret_ciphertext text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS shopify_client_secret_iv text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS shopify_client_secret_tag text;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS access_token_expires_at timestamptz;

-- OAuth only.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS refresh_token_ciphertext text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS refresh_token_iv text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS refresh_token_tag text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS refresh_token_expires_at timestamptz;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS token_refresh_locked_until timestamptz;

COMMIT;
