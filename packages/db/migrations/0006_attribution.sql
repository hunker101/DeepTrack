-- Traffic-source attribution.
--
-- Until now the only source signal was `events.referrer`, which the daily rollup
-- reduced to a bare hostname — so Google Ads, Shopping, Maps, Business Profile and
-- organic search all collapsed into one `google.com` bucket. These columns hold the
-- campaign parameters and ad-network click IDs parsed at ingest, plus the channel
-- resolved from them.

ALTER TABLE events ADD COLUMN IF NOT EXISTS utm_source    text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS utm_medium    text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS utm_campaign  text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS utm_term      text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS utm_content   text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS click_id      text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS click_source  text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS referrer_host text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS referrer_path text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS channel       text;

CREATE INDEX IF NOT EXISTS events_site_channel_time ON events (site_id, channel, "timestamp");

ALTER TABLE daily_stats ADD COLUMN IF NOT EXISTS top_channels  jsonb NOT NULL DEFAULT '{}';
ALTER TABLE daily_stats ADD COLUMN IF NOT EXISTS top_campaigns jsonb NOT NULL DEFAULT '{}';
ALTER TABLE daily_stats ADD COLUMN IF NOT EXISTS top_sources   jsonb NOT NULL DEFAULT '{}';
