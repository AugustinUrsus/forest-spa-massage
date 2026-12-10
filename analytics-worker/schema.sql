-- Forest Spa first-party analytics schema (Cloudflare D1 / SQLite)
-- Apply locally:   npx wrangler d1 execute forest-spa-analytics --local --file=./schema.sql
-- Apply remotely:  npx wrangler d1 execute forest-spa-analytics --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  day_pt TEXT NOT NULL,
  event_type TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  section TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL DEFAULT '',
  href TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'Direct',
  referrer TEXT NOT NULL DEFAULT '',
  referrer_host TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  landing_path TEXT NOT NULL DEFAULT '/',
  device TEXT NOT NULL DEFAULT 'unknown',
  screen TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  sid TEXT NOT NULL DEFAULT '',
  vid TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_events_day_type ON events (day_pt, event_type);
CREATE INDEX IF NOT EXISTS idx_events_day_section ON events (day_pt, section);
CREATE INDEX IF NOT EXISTS idx_events_day_source ON events (day_pt, source);
CREATE INDEX IF NOT EXISTS idx_events_created ON events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_sid ON events (sid);

CREATE TABLE IF NOT EXISTS weekly_digests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_start TEXT NOT NULL UNIQUE,
  week_end TEXT NOT NULL,
  created_at TEXT NOT NULL,
  summary_md TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  emailed INTEGER NOT NULL DEFAULT 0
);
