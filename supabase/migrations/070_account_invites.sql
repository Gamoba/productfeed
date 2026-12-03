-- Account invites for people who already have a login (3 Dec 2026).
--
-- Before this, inviting an email that already had a login added it to the
-- account at once, without asking, and the inviter could then ask for a
-- sign-in link for any member who had never signed in. Together that let any
-- account owner take over a login invited elsewhere and not yet used.
--
-- Now (lib/accountMembers.ts):
--   - a new login gets Supabase's invite email; the inviter never sees a link;
--   - an existing login gets a row here and an email with a one-time link
--     (/invite/accept?token=…). It joins the account only when that person,
--     signed in with the invited address, accepts. Only the token's hash is
--     stored, like mcc_signup_invites (migration 061).
--
-- One open invite per account and address: inviting again replaces it.
-- Rollback: supabase/rollback/rollback_070.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS account_invites (
  id          uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  account_id  uuid        NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email       text        NOT NULL,
  role        text        NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  token_hash  text        NOT NULL UNIQUE,
  invited_by  uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  used_by     uuid        REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_account_invites_open
  ON account_invites(account_id, lower(email))
  WHERE used_at IS NULL;

-- Service role only (migration 063): RLS on, no policies.
ALTER TABLE account_invites ENABLE ROW LEVEL SECURITY;

-- Created after 063, so the public roles still hold Supabase's default
-- function grant here. Not a leak (it is SECURITY INVOKER and products has
-- no policies), but 063 meant every app function to be service-role only.
REVOKE EXECUTE ON FUNCTION public.shop_sku_usage_count(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_sku_usage_count(jsonb) TO service_role;

COMMIT;
