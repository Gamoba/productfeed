-- Two more summary functions as one JSON value (11 Dec 2026). Same reason and
-- shape as 074: Supabase's API returns at most 1000 rows per request.
--
-- - google_ads_variant_summary: custom labels at variant level read every
--   variant of a feed at once (up to 7,121 rows), so variants past the first
--   1000 counted as having no ad data and could land in the wrong bucket.
-- - google_ads_product_campaigns: the Campaigns page reads every product in
--   every campaign (up to 7,121 rows), so most of that breakdown was missing.

BEGIN;

CREATE OR REPLACE FUNCTION google_ads_variant_summary_json(
  p_feed_id      uuid,
  p_from         date,
  p_to           date,
  p_product_ref  text   DEFAULT NULL,
  p_roas_actions text[] DEFAULT NULL,
  p_poas_actions text[] DEFAULT NULL
)
RETURNS json
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(json_agg(s), '[]'::json)
  FROM google_ads_variant_summary(p_feed_id, p_from, p_to, p_product_ref, p_roas_actions, p_poas_actions) s
$$;

CREATE OR REPLACE FUNCTION google_ads_product_campaigns_json(
  p_feed_id      uuid,
  p_from         date,
  p_to           date,
  p_product_ref  text   DEFAULT NULL,
  p_roas_actions text[] DEFAULT NULL,
  p_poas_actions text[] DEFAULT NULL
)
RETURNS json
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(json_agg(s), '[]'::json)
  FROM google_ads_product_campaigns(p_feed_id, p_from, p_to, p_product_ref, p_roas_actions, p_poas_actions) s
$$;

REVOKE ALL ON FUNCTION google_ads_variant_summary_json(uuid, date, date, text, text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION google_ads_product_campaigns_json(uuid, date, date, text, text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION google_ads_variant_summary_json(uuid, date, date, text, text[], text[]) TO service_role;
GRANT EXECUTE ON FUNCTION google_ads_product_campaigns_json(uuid, date, date, text, text[], text[]) TO service_role;

COMMIT;
