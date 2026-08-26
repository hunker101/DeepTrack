import type { Db } from '@deep2k/db';
import { sql } from 'drizzle-orm';

/**
 * Rolls raw events up into daily_stats.
 *
 * Attribution rollups (channels, campaigns, sources) count each visitor once, by
 * the channel on their FIRST event of the day. Counting every pageview instead
 * would credit a visitor's channel again on each page they viewed, and counting
 * distinct visitors per channel would put one visitor in several channels at once.
 *
 * Rows written before the attribution migration have `channel IS NULL`. They are
 * excluded from the new rollups rather than defaulted to 'Direct', so an
 * un-backfilled day reports `{}` and the dashboard falls back to referrer-host
 * classification instead of showing a fabricated Direct spike.
 */
export async function runAggregation(db: Db, lookbackHours = 2): Promise<number> {
  const result = await db.execute(sql`
    WITH affected AS (
      SELECT DISTINCT site_id, date_trunc('day', received_at)::date AS day
      FROM events
      WHERE received_at > now() - (${lookbackHours} || ' hours')::interval
        AND site_id IN (SELECT id FROM sites)
    ),
    rollup AS (
      SELECT
        a.site_id,
        a.day,
        COUNT(*)::int                       AS pageviews,
        COUNT(DISTINCT e.visitor_id)::int   AS unique_visitors,

        -- Top 10 paths by hit count. Tracking params are stripped from the path
        -- at ingest, so /products/x no longer fragments across its utm variants.
        (
          SELECT jsonb_object_agg(path, cnt)
          FROM (
            SELECT COALESCE(e2.path, '/') AS path, COUNT(*)::int AS cnt
            FROM events e2
            WHERE e2.site_id = a.site_id
              AND date_trunc('day', e2.received_at)::date = a.day
              AND e2.path IS NOT NULL
            GROUP BY e2.path
            ORDER BY cnt DESC
            LIMIT 10
          ) t
        ) AS top_paths,

        -- Country visitor counts
        (
          SELECT jsonb_object_agg(country, cnt)
          FROM (
            SELECT COALESCE(e2.country, 'unknown') AS country, COUNT(DISTINCT e2.visitor_id)::int AS cnt
            FROM events e2
            WHERE e2.site_id = a.site_id
              AND date_trunc('day', e2.received_at)::date = a.day
              AND e2.country IS NOT NULL AND e2.country <> ''
            GROUP BY e2.country
            ORDER BY cnt DESC
            LIMIT 10
          ) t
        ) AS countries,

        -- Device visitor counts
        (
          SELECT jsonb_object_agg(device, cnt)
          FROM (
            SELECT COALESCE(e2.device, 'unknown') AS device, COUNT(DISTINCT e2.visitor_id)::int AS cnt
            FROM events e2
            WHERE e2.site_id = a.site_id
              AND date_trunc('day', e2.received_at)::date = a.day
            GROUP BY e2.device
            ORDER BY cnt DESC
          ) t
        ) AS devices,

        -- Visitors who viewed only 1 page (bounced)
        (
          SELECT COUNT(*)::int
          FROM (
            SELECT e2.visitor_id
            FROM events e2
            WHERE e2.site_id = a.site_id
              AND date_trunc('day', e2.received_at)::date = a.day
            GROUP BY e2.visitor_id
            HAVING COUNT(*) = 1
          ) b
        ) AS bounced_visitors,

        -- Top 10 referrer hosts by unique visitor count.
        -- Classified rows use referrer_host, which already has self-referrals
        -- removed; older rows fall back to parsing the raw referrer, and have
        -- self-referrals filtered against the site's own domain here so a store
        -- never shows up as its own top referrer.
        (
          SELECT jsonb_object_agg(ref_host, cnt)
          FROM (
            SELECT ref_host, COUNT(DISTINCT visitor_id)::int AS cnt
            FROM (
              SELECT
                e2.visitor_id,
                CASE
                  WHEN e2.channel IS NOT NULL THEN e2.referrer_host
                  ELSE NULLIF(
                    regexp_replace(
                      regexp_replace(lower(COALESCE(e2.referrer, '')), '^https?://(www\\.)?', ''),
                      '[/?#].*$', ''
                    ), ''
                  )
                END AS ref_host
              FROM events e2
              WHERE e2.site_id = a.site_id
                AND date_trunc('day', e2.received_at)::date = a.day
            ) r
            WHERE r.ref_host IS NOT NULL
              AND r.ref_host <> ''
              AND NOT EXISTS (
                SELECT 1 FROM sites s
                WHERE s.id = a.site_id
                  AND (
                    r.ref_host = lower(regexp_replace(s.domain, '^www\\.', ''))
                    OR r.ref_host LIKE '%.' || lower(regexp_replace(s.domain, '^www\\.', ''))
                  )
              )
            GROUP BY ref_host
            ORDER BY cnt DESC
            LIMIT 10
          ) t
        ) AS top_referrers,

        -- Visitors by acquisition channel, credited to their first event of the day.
        (
          SELECT jsonb_object_agg(channel, cnt)
          FROM (
            SELECT channel, COUNT(*)::int AS cnt
            FROM (
              SELECT DISTINCT ON (e2.visitor_id)
                     e2.visitor_id,
                     e2.channel
              FROM events e2
              WHERE e2.site_id = a.site_id
                AND date_trunc('day', e2.received_at)::date = a.day
                AND e2.channel IS NOT NULL
              ORDER BY e2.visitor_id, e2.received_at ASC
            ) ft
            GROUP BY channel
            ORDER BY cnt DESC
          ) t
        ) AS top_channels,

        -- Visitors by campaign — tagged traffic only.
        (
          SELECT jsonb_object_agg(campaign, cnt)
          FROM (
            SELECT campaign, COUNT(*)::int AS cnt
            FROM (
              SELECT DISTINCT ON (e2.visitor_id)
                     e2.visitor_id,
                     e2.utm_campaign AS campaign
              FROM events e2
              WHERE e2.site_id = a.site_id
                AND date_trunc('day', e2.received_at)::date = a.day
                AND e2.utm_campaign IS NOT NULL
                AND e2.utm_campaign <> ''
              ORDER BY e2.visitor_id, e2.received_at ASC
            ) ft
            GROUP BY campaign
            ORDER BY cnt DESC
            LIMIT 20
          ) t
        ) AS top_campaigns,

        -- Visitors by source/medium, nested under their channel so the dashboard
        -- can show what fed each one. Source label mirrors sourceLabel() in
        -- @deep2k/shared. Top 8 sources per channel.
        (
          SELECT jsonb_object_agg(channel, srcs)
          FROM (
            SELECT channel, jsonb_object_agg(source, cnt) AS srcs
            FROM (
              SELECT channel, source, cnt,
                     ROW_NUMBER() OVER (PARTITION BY channel ORDER BY cnt DESC) AS rn
              FROM (
                SELECT channel, source, COUNT(*)::int AS cnt
                FROM (
                  SELECT DISTINCT ON (e2.visitor_id)
                         e2.visitor_id,
                         e2.channel,
                         CASE
                           WHEN e2.utm_source IS NOT NULL AND e2.utm_source <> ''
                            AND e2.utm_medium IS NOT NULL AND e2.utm_medium <> ''
                             THEN lower(e2.utm_source) || ' / ' || lower(e2.utm_medium)
                           WHEN e2.utm_source IS NOT NULL AND e2.utm_source <> ''
                             THEN lower(e2.utm_source)
                           WHEN e2.referrer_host IS NOT NULL AND e2.referrer_host <> ''
                             THEN e2.referrer_host
                           WHEN e2.click_source IS NOT NULL AND e2.click_source <> ''
                             THEN e2.click_source
                           ELSE 'direct'
                         END AS source
                  FROM events e2
                  WHERE e2.site_id = a.site_id
                    AND date_trunc('day', e2.received_at)::date = a.day
                    AND e2.channel IS NOT NULL
                  ORDER BY e2.visitor_id, e2.received_at ASC
                ) ft
                GROUP BY channel, source
              ) c
            ) r
            WHERE rn <= 8
            GROUP BY channel
          ) x
        ) AS top_sources

      FROM affected a
      JOIN events e
        ON e.site_id = a.site_id
        AND date_trunc('day', e.received_at)::date = a.day
        AND e.path NOT IN ('/robots.txt', '/sitemap.xml', '/sitemap_index.xml', '/favicon.ico', '/xmlrpc.php')
        AND e.path NOT LIKE '/.well-known/%'
        AND e.path NOT LIKE '/wp-%'
      GROUP BY a.site_id, a.day
    )
    INSERT INTO daily_stats (
      site_id, date, pageviews, unique_visitors, top_paths, countries, devices,
      top_referrers, top_channels, top_campaigns, top_sources, bounced_visitors
    )
    SELECT site_id, day, pageviews, unique_visitors,
      COALESCE(top_paths, '{}'),
      COALESCE(countries, '{}'),
      COALESCE(devices, '{}'),
      COALESCE(top_referrers, '{}'),
      COALESCE(top_channels, '{}'),
      COALESCE(top_campaigns, '{}'),
      COALESCE(top_sources, '{}'),
      COALESCE(bounced_visitors, 0)
    FROM rollup
    ON CONFLICT (site_id, date) DO UPDATE SET
      pageviews         = EXCLUDED.pageviews,
      unique_visitors   = EXCLUDED.unique_visitors,
      top_paths         = EXCLUDED.top_paths,
      countries         = EXCLUDED.countries,
      devices           = EXCLUDED.devices,
      top_referrers     = EXCLUDED.top_referrers,
      top_channels      = EXCLUDED.top_channels,
      top_campaigns     = EXCLUDED.top_campaigns,
      top_sources       = EXCLUDED.top_sources,
      bounced_visitors  = EXCLUDED.bounced_visitors
    RETURNING site_id;
  `);
  return result.rowCount ?? 0;
}
