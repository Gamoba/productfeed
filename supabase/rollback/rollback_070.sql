-- Rollback of 070_feed_alert_counts.sql. The menu then shows Product alerts
-- without a number; the page itself works out its lists as before.

BEGIN;

DROP TABLE IF EXISTS feed_alert_counts;
DELETE FROM schema_migrations WHERE filename = '070_feed_alert_counts.sql';

COMMIT;
