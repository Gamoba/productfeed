-- Product alerts in the menu (decided 3 Dec 2026): the red number beside
-- Feed › Product alerts. It counts the items that need a look first, Gone
-- (Lost visibility) plus Running out within 7 days, as lib/productAlerts.ts
-- works them out.
--
-- Working the lists out takes 1 to 4 seconds per feed, too slow for every
-- page load (the menu is read through /api/shell on each one). So the count is
-- stored here, one row per feed, and refreshed by the scheduled Google Ads job
-- when the Ads data or the products have changed since, or at least once a day
-- (lib/productAlertCounts.ts). Opening Product alerts stores it too, so the
-- menu matches the page just seen.
--
--   flagged       the number in the menu: gone + running_soon
--   gone          items on Lost visibility with under 5% of their impressions left
--   running_soon  items on Running out within 7 days
--   computed_at   when the lists were worked out
--
-- Additive: a new table, nothing existing changes. Idempotent.
-- Rollback: supabase/rollback/rollback_070.sql

BEGIN;

CREATE TABLE IF NOT EXISTS feed_alert_counts (
  feed_id      uuid        PRIMARY KEY REFERENCES feeds(id) ON DELETE CASCADE,
  flagged      integer     NOT NULL DEFAULT 0,
  gone         integer     NOT NULL DEFAULT 0,
  running_soon integer     NOT NULL DEFAULT 0,
  computed_at  timestamptz NOT NULL DEFAULT now()
);

-- Read and written by the server only (service role), like every table since
-- migration 063.
ALTER TABLE feed_alert_counts ENABLE ROW LEVEL SECURITY;

COMMIT;
