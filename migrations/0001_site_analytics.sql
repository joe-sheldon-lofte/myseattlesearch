-- Site analytics tables in myseattlesearch-operations (binding ANALYTICS_DB).
-- Added to the D1 Schemas sheet first (2027-01-01), then applied to live D1.
-- utm_landings_daily: aggregate-on-write UTM landing counts from the site Worker.
-- traffic_daily: one row per day of zone and RUM aggregates, written by the
-- Infra Dashboard morning refresh.
CREATE TABLE IF NOT EXISTS utm_landings_daily (
  date TEXT NOT NULL,
  path TEXT NOT NULL,
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  referrer_host TEXT NOT NULL DEFAULT '',
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, path, utm_source, utm_medium, utm_campaign, referrer_host)
);
CREATE TABLE IF NOT EXISTS traffic_daily (
  date TEXT NOT NULL,
  zone_requests INTEGER,
  zone_uniques INTEGER,
  zone_page_views INTEGER,
  zone_cached_requests INTEGER,
  rum_visits INTEGER,
  rum_page_views INTEGER,
  rum_top_pages_json TEXT,
  rum_top_referrers_json TEXT,
  source TEXT,
  captured_at TEXT,
  PRIMARY KEY (date)
);
