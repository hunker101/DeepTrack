# Deep2K — Documentation

## What is Deep2K?

Deep2K is a private analytics and leads tracking system built for a network of Shopify stores. It tracks visitor traffic, captures orders and form submissions (leads), and reports daily summaries to Discord — all without relying on Shopify's built-in analytics.

---

## Stack

| Layer | Technology |
|---|---|
| Dashboard | Next.js (React) |
| API | Express (Node.js) |
| Database | PostgreSQL (Drizzle ORM) |
| Tracker | Cloudflare Worker |
| Hosting | Render (API + Dashboard) |
| KV Store | Cloudflare KV |

---

## How It Works

1. A tracker script is injected into each Shopify store
2. When a visitor lands on the store, the script sends a beacon to the Cloudflare Worker
3. The Worker forwards the beacon to the API
4. The API stores the event in PostgreSQL
5. Every hour, events are aggregated into daily stats per site
6. The dashboard reads those stats and displays them

---

## Features

### Analytics (Dashboard → Analytics tab)

- **Traffic overview** — total visitors, pageviews, active sites across all stores
- **Traffic chart** — daily visitor trend over selected period (Today / 7 Days / 30 Days / This Month)
- **Sites table** — per-store breakdown with visitors, pageviews, bounce rate, last event, status badge
- **Sort & filter** — search by domain, filter by category, sort by any column
- **Pagination** — 10 rows per page, resets on filter/sort change
- **Status badge** — Active (event in last 24h) / Stale (no recent event) / Never (no events ever)
- **Site detail page** — click a store to see its full stats, script, and settings

### Leads (Dashboard → Leads tab)

- **Leads table** — all orders and form submissions captured across all stores
- **Stat cards** — Total Leads, Orders, Form Submissions, Repeat Buyers, Sites with Leads
- **Repeat Buyers** — shows count + percentage of customers who submitted more than once
- **+Nx badge** — shown next to a customer's name when they appear more than once
- **Repeat filter** — toggle to show only repeat buyers
- **Customer history drawer** — click any row to open a slide-out panel showing the customer's full cross-store history (all stores visited, all orders/forms, total spent, first seen date)
- **Inline expand** — click the chevron (▼) on a row to expand it and see order details inline
- **CSV export** — download all visible leads as a CSV file
- **Period filter** — filter leads by time period

### Site Management

- **Add site** — add a new Shopify store to the network
- **Bulk upload** — add multiple stores at once via CSV
- **Categories** — organize stores into categories, bulk assign, filter by category
- **Get script** — generate the obfuscated tracker script to inject into a store
- **Mark as injected** — track which stores have the script installed
- **First-party subdomain** — set up a store-specific subdomain (e.g. `t.storename.com`) for better stealth tracking
- **Rotate scripts** — regenerate obfuscation parameters for all store scripts (do every 180 days)

### Shopify Webhook

- Stores can register a Shopify `orders/create` webhook pointing to the API
- Captures orders without needing the tracker script injected
- Useful for stores where script injection is not possible

### Discord Daily Report

Sent automatically every day at 8:00 AM UTC. Includes:

- Total visitors, pageviews, active sites
- Top 5 performing stores
- Bottom 3 performing stores
- Top 5 countries
- Device breakdown (mobile/desktop/tablet)
- Leads summary (orders, forms, repeat buyers, top stores by leads)
- Silent sites warning (stores with 0 events in 24h)
- Script rotation reminder (warns at 150 days, urgent at 180 days)

---

## Cron Jobs (run automatically on the API server)

| Job | Schedule | What it does |
|---|---|---|
| Aggregation | Every hour at :05 | Rolls up raw events into daily stats |
| Resync KV | Every hour | Pushes all site configs to Cloudflare KV |
| Prune events | Daily | Deletes old raw events to keep DB size down |
| Discord report | Daily at 8 AM UTC | Sends the daily summary to Discord |
| Create partitions | Weekly | Creates future DB table partitions |

---

## Admin Endpoints

All require `Authorization: Bearer <ADMIN_TOKEN>` header.

| Endpoint | Method | Description |
|---|---|---|
| `/admin/aggregate` | POST | Manually trigger aggregation |
| `/admin/resync-kv` | POST | Re-push all sites to Cloudflare KV |
| `/admin/discord-report` | POST | Manually trigger Discord report |
| `/admin/rotate-scripts` | POST | Rotate obfuscation for all scripts |
| `/admin/fix-collisions` | POST | Fix duplicate endpoint path conflicts |
| `/admin/rotation-status` | GET | Check days since last script rotation |
| `/admin/flush` | POST | Flush in-memory event buffer to DB |
| `/admin/migrate-attribution` | POST | Add attribution columns (one-time) |
| `/admin/backfill-attribution` | POST | Re-parse pre-attribution events. `?limit=` (default 50k). Call until `done: true` |
| `/admin/attribution-status` | GET | Count of events still lacking attribution |
| `/admin/reclassify-attribution` | POST | Clear `channel` so the backfill re-parses already-classified rows. `?days=` to scope. Use after a classifier change |

---

## Traffic Source Attribution

Every Google surface — organic search, Ads, Shopping, Maps, Business Profile — sends
the same `google.com` referrer, so the referrer alone cannot tell them apart. The
tracker already sends `location.pathname + location.search`, so the campaign
parameters were arriving all along; they are now extracted at ingest.

**How a pageview is resolved**, strongest signal first:

1. **Our own `utm_medium`** — set deliberately per surface, so it is trusted first
2. **Ad-network click IDs** — `gclid`, `msclkid`, `ttclid` are appended by the network and cannot be faked by a referrer
3. **A tagged `utm_source`** with no medium we recognise
4. **The referrer host** — the only signal for untagged traffic

`fbclid` and `twclid` are deliberately *not* treated as paid: Facebook and Twitter
append them to organic links too. They identify the network, not the ad spend.

**Channels:** Paid Search · Paid Shopping · Paid Social · Organic Search ·
Organic Shopping · Organic Social · Business Profile · Email · Referral · Direct

**Where the tagging is set** (once per store):

| Surface | `utm_medium` | Set in |
|---|---|---|
| Business Profile link | `gbp` | Business Profile → website field |
| Business Profile posts | `gbp_post` | Per post button URL |
| Paid search | `cpc` | Google Ads → account final URL suffix |
| Shopping & PMax | `shopping` | Google Ads → campaign final URL suffix |
| Free product listings | `free_shopping` | Merchant Center → attribute rule on `link` |
| Organic search | — | Untaggable; inferred once everything else is labelled |

Google Search and Google Maps clicks share one Website field on the Business
Profile, so they cannot be separated. `Business Profile` means "the profile", not
"Maps".

**Storage.** Parsed fields live on `events` (`utm_*`, `click_id`, `click_source`,
`referrer_host`, `referrer_path`, `channel`). Tracking params are stripped from
`path`, so `/products/x` no longer fragments across its utm variants; genuine
params like `?variant=` are preserved. Self-referrals are dropped, so a store
never appears as its own top referrer.

The daily rollup writes `top_channels`, `top_campaigns` and `top_sources` to
`daily_stats`. All three credit a visitor to their **first event of the day**, so
each visitor counts once rather than once per pageview.

**Rollout order:**

1. `POST /admin/migrate-attribution`
2. Deploy the worker (new events classify from this point)
3. `POST /admin/backfill-attribution` repeatedly until `done: true`
4. `POST /admin/aggregate?hours=2160` to rebuild the 90-day rollups

Days aggregated before this shipped have empty `top_channels`; the dashboard falls
back to referrer-host classification for those so history still renders.

**After changing the classifier.** The backfill only touches rows where
`channel IS NULL`, so a rule change never reaches rows already classified under the
old logic. To re-apply:

1. `POST /admin/reclassify-attribution` (optionally `?days=90`)
2. `POST /admin/backfill-attribution` until `done: true`
3. `POST /admin/aggregate?hours=2160`

Between steps 1 and 2 the affected days roll up with empty `top_channels`, so run
them back to back.

**Adding a `utm_medium` value.** Check what is actually arriving before assuming a
medium is handled:

```sql
SELECT COALESCE(utm_medium, '(none)') AS medium, COUNT(*) AS pageviews
FROM events
WHERE received_at > now() - interval '30 days'
GROUP BY 1 ORDER BY 2 DESC;
```

Anything in that list not covered by the sets in `attribution.ts` falls through to
the source or referrer, which usually means it lands in Organic Search or Referral.

---

## First-Party Subdomains

Instead of beacons going to `deep2k-worker.vantatech.workers.dev`, they go to a subdomain of the store itself (e.g. `t.oshawapeptides.ca`). This makes the tracker harder to detect and block.

**Setup per store:**
1. In the store's DNS, add a CNAME record: `t` → `deep2k-worker.vantatech.workers.dev`
2. In the dashboard, click the store → Enable First-Party Subdomain → enter `t.storename.com`
3. Re-inject the tracker script (it will now use the subdomain as the beacon URL)

---

## Script Rotation

The tracker scripts use obfuscated variable names and randomized timing to avoid detection. These should be rotated every 180 days.

1. Go to the dashboard → click **Rotate Scripts**
2. After rotation, re-inject the new script on every store
3. The Discord report will warn you when rotation is due

---

## Deployment

- **API + Dashboard** → hosted on Render, auto-deploys from `nard` branch
- **Cloudflare Worker** → deployed via `wrangler` from `apps/worker/`
- **Database** → PostgreSQL on Render

---

## Common Issues

| Issue | Cause | Fix |
|---|---|---|
| resync-kv ECONNRESET errors | Cloudflare API drops connections under parallel load | Normal — hourly cron retries automatically |
| Discord report 400 error | Embed field exceeded 1024 char limit | Fixed — silent sites capped at 20 |
| Store showing Stale | No events in last 24h — script may be blocked | Check if script is still injected on the store |
| DNS Error 1000 | Store's A record points to Cloudflare IP instead of Shopify | Fix A record → `23.227.38.65` |
