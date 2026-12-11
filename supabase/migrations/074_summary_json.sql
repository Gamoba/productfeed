-- Summary functions as one JSON value (11 Dec 2026).
--
-- Supabase's API returns at most 1000 rows per request (PostgREST max-rows).
-- The Google Ads page read these set-returning functions in one request, so a
-- feed with more products than that silently lost the rest: the product
-- table, its totals, the period comparison and the margins covered an
-- arbitrary 1000 products (one feed had 2,580 with ad data in 30 days, another
-- 7,121 over a year). Paging with OFFSET would run the whole aggregate again
-- for every page.
--
-- Each wrapper runs its function once and returns every row as a single JSON
-- array, which the row limit doesn't apply to. Same arguments, same columns.
-- Callable by the service role only, like the functions they wrap.

BEGIN;

CREATE OR REPLACE FUNCTION google_ads_product_summary_json(
  p_feed_id      uuid,
  p_from         date,
  p_to           date,
  p_roas_actions text[] DEFAULT NULL,
  p_poas_actions text[] DEFAULT NULL
)
RETURNS json
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(json_agg(s), '[]'::json)
  FROM google_ads_product_summary(p_feed_id, p_from, p_to, p_roas_actions, p_poas_actions) s
$$;

CREATE OR REPLACE FUNCTION product_cost_summary_json(p_feed_id uuid)
RETURNS json
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(json_agg(s), '[]'::json)
  FROM product_cost_summary(p_feed_id) s
$$;

CREATE OR REPLACE FUNCTION shopify_returns_variant_summary_json(
  p_project_id  uuid,
  p_country     text,
  p_cohort_from timestamptz,
  p_cohort_to   timestamptz,
  p_window_from timestamptz,
  p_window_to   timestamptz
)
RETURNS json
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(json_agg(s), '[]'::json)
  FROM shopify_returns_variant_summary(p_project_id, p_country, p_cohort_from, p_cohort_to, p_window_from, p_window_to) s
$$;

REVOKE ALL ON FUNCTION google_ads_product_summary_json(uuid, date, date, text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION product_cost_summary_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION shopify_returns_variant_summary_json(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION google_ads_product_summary_json(uuid, date, date, text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION product_cost_summary_json(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION shopify_returns_variant_summary_json(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz) TO service_role;

COMMIT;
