import type { Db } from '@deep2k/db';
import { parseAttribution } from '@deep2k/shared';
import { sql } from 'drizzle-orm';

interface PendingRow {
  id: string;
  timestamp: string;
  path: string | null;
  referrer: string | null;
  domain: string;
}

export interface BackfillResult {
  /** Rows read and re-parsed. */
  scanned: number;
  /** Rows actually written. */
  updated: number;
  /** True when no unclassified rows remain — no need to call again. */
  done: boolean;
}

const CHUNK = 500;

/**
 * Fills in attribution for events written before the parser existed.
 *
 * The campaign parameters have been arriving in `events.path` all along — the
 * tracker sends `location.pathname + location.search` — they were just never
 * extracted. This re-parses those rows through the same classifier the worker
 * now uses at ingest, so history lines up with new traffic.
 *
 * Newest rows first: recent data is what the dashboard shows, and raw events are
 * pruned at 90 days, so the oldest rows may age out before they are ever reached.
 *
 * Safe to run repeatedly and safe to interrupt — each chunk commits on its own and
 * only rows with `channel IS NULL` are considered, so a re-run resumes where it
 * stopped. Call until `done` is true.
 */
export async function backfillAttribution(db: Db, limit = 50_000): Promise<BackfillResult> {
  let scanned = 0;
  let updated = 0;

  while (scanned < limit) {
    const take = Math.min(CHUNK, limit - scanned);

    const selected = await db.execute(sql`
      SELECT e.id::text        AS id,
             -- As text, not as a Date: timestamptz keeps microseconds and the JS
             -- Date round-trip truncates to milliseconds, which would make the
             -- equality check in the UPDATE below match nothing.
             e."timestamp"::text AS timestamp,
             e.path            AS path,
             e.referrer        AS referrer,
             s.domain          AS domain
      FROM events e
      JOIN sites s ON s.id = e.site_id
      WHERE e.channel IS NULL
      ORDER BY e."timestamp" DESC
      LIMIT ${take}
    `);

    const rows = selected.rows as unknown as PendingRow[];
    if (rows.length === 0) {
      return { scanned, updated, done: true };
    }
    scanned += rows.length;

    const parsed = rows.map((row) => {
      const a = parseAttribution(row.path ?? '', row.referrer ?? '', row.domain ?? '');
      return {
        id: row.id,
        // Carried through verbatim so the UPDATE can prune partitions — `events`
        // is partitioned by RANGE(timestamp) and `id` is not the partition key.
        ts: row.timestamp,
        path: a.path,
        utm_source: a.utmSource,
        utm_medium: a.utmMedium,
        utm_campaign: a.utmCampaign,
        utm_term: a.utmTerm,
        utm_content: a.utmContent,
        click_id: a.clickId,
        click_source: a.clickSource,
        referrer_host: a.referrerHost,
        referrer_path: a.referrerPath,
        channel: a.channel,
      };
    });

    const result = await db.execute(sql`
      UPDATE events e SET
        path          = v.path,
        utm_source    = v.utm_source,
        utm_medium    = v.utm_medium,
        utm_campaign  = v.utm_campaign,
        utm_term      = v.utm_term,
        utm_content   = v.utm_content,
        click_id      = v.click_id,
        click_source  = v.click_source,
        referrer_host = v.referrer_host,
        referrer_path = v.referrer_path,
        channel       = v.channel
      FROM jsonb_to_recordset(${JSON.stringify(parsed)}::jsonb) AS v(
        id            bigint,
        ts            timestamptz,
        path          text,
        utm_source    text,
        utm_medium    text,
        utm_campaign  text,
        utm_term      text,
        utm_content   text,
        click_id      text,
        click_source  text,
        referrer_host text,
        referrer_path text,
        channel       text
      )
      WHERE e.id = v.id AND e."timestamp" = v.ts
    `);

    updated += result.rowCount ?? 0;

    // A short chunk means the table is exhausted.
    if (rows.length < take) {
      return { scanned, updated, done: true };
    }
  }

  return { scanned, updated, done: false };
}

/**
 * Clears `channel` so the backfill re-parses rows it has already classified.
 *
 * The backfill deliberately only touches `channel IS NULL`, which makes it
 * resumable but also means a classifier fix never reaches rows classified under
 * the old rules. Run this first, then the backfill, whenever the channel logic
 * changes — for example when a `utm_medium` value we had not seen before turns
 * out to be misfiled.
 *
 * Between the two, `top_channels` for affected days will roll up empty, so
 * re-run the aggregation once the backfill reports done.
 *
 * @param days Limit to events received in the last N days. Omit for all history.
 */
export async function clearAttribution(db: Db, days?: number): Promise<number> {
  const result = days
    ? await db.execute(sql`
        UPDATE events SET channel = NULL
        WHERE channel IS NOT NULL
          AND received_at > now() - (${days} || ' days')::interval
      `)
    : await db.execute(sql`UPDATE events SET channel = NULL WHERE channel IS NOT NULL`);
  return result.rowCount ?? 0;
}

/** Count of events still lacking attribution. Used to report backfill progress. */
export async function countUnattributed(db: Db): Promise<number> {
  const result = await db.execute(sql`SELECT COUNT(*)::int AS n FROM events WHERE channel IS NULL`);
  const row = result.rows[0] as { n: number } | undefined;
  return row?.n ?? 0;
}
