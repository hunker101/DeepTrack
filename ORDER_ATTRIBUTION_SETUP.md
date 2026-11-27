# Order Attribution — Setup & Rollout Guide

How to install the Deep2K attribution snippet on a Shopify store so its traffic
shows up in the **Attribution Channels** panel (paid vs organic, by campaign) on
the Deep2K dashboard.

- **Snippet file:** [`order-attribution-capture.deep2k.liquid`](order-attribution-capture.deep2k.liquid)
- **What it does:** on a visitor's first touch, it reads the UTM tags + referrer,
  saves them, pushes them into the Shopify cart, and sends them to Deep2K.
- **What you get:** each store's traffic classified into channels (Paid Social,
  Paid Search, Organic Search, Direct, etc.) with campaign names.

---

## Before you start

- The API endpoint is already live in production (`/api/sites/:id/attribution`).
- Each store needs **its own Deep2K site ID** baked into the snippet.
- Test on **one** store first (Step 1–5), confirm it works, then roll out (Step 6).

---

## Step 1 — Get the store's Deep2K site ID

1. Open the Deep2K dashboard.
2. In the **Sites table**, click the store you're installing on.
3. Look at the browser URL — it ends with the site's UUID:
   ```
   deep2k-dashboard.onrender.com/sites/1b808c47-8a6a-4cbf-993c-ad8e0ae70f5f
                                       └──────────── this is the site ID ────────────┘
   ```
4. Copy the ID (the long part after `/sites/`).

---

## Step 2 — Prepare the snippet with that site ID

1. Open [`order-attribution-capture.deep2k.liquid`](order-attribution-capture.deep2k.liquid).
2. Find this line near the top of the `<script>`:
   ```js
   var DEEP2K_SITE_ID = "__DEEP2K_SITE_ID__";
   ```
3. Replace the placeholder with the store's real site ID:
   ```js
   var DEEP2K_SITE_ID = "1b808c47-8a6a-4cbf-993c-ad8e0ae70f5f";
   ```
4. Copy the **entire file** (from `{%- comment -%}` down to `</script>`).

> If you forget this step, the snippet safely does nothing — it skips sending to
> Deep2K when the placeholder is still there.

---

## Step 3 — Install it in the store's theme

1. Shopify Admin → **Online Store → Themes**.
2. On the live theme: **⋯ (three dots) → Edit code**.
3. Open **`theme.liquid`** (under "Layout").
4. Find the closing **`</head>`** tag.
5. Paste the snippet **right before** `</head>`.
6. Click **Save**.

---

## Step 4 — Fire a test visit

1. Open a **fresh incognito window** (Ctrl+Shift+N) — this guarantees a clean
   first-touch.
2. Visit the store with a test UTM in the URL:
   ```
   https://STORE-DOMAIN/?utm_source=test&utm_medium=test&utm_campaign=test123
   ```
   (replace `STORE-DOMAIN` with the real domain, e.g. `vancouverpeptides.ca`)
3. Let the page fully load.

---

## Step 5 — Confirm it worked

**Quick browser check (optional):** DevTools (F12) → **Network** tab → type
`attribution` in the filter → refresh → the request should show status **204**.

**Definitive check:** open the Deep2K dashboard → **Attribution Channels** panel.
The test visit should appear as a channel row (e.g. under a test source). Or ask
whoever maintains Deep2K to confirm the row landed in the `attributions` table.

Once confirmed:
- The snippet can **stay installed** — it's now capturing real visitors.
- Delete the test row from the database so it doesn't count as real data.

---

## Step 6 — Roll out to all stores

For each remaining store, repeat **Step 1 → Step 3** (get that store's own site
ID, paste it into the snippet, install in its `theme.liquid`).

Spot-check with **Step 4–5** on at least one store per batch.

> **Note for the Deep2K maintainer:** hand-editing the site ID into hundreds of
> stores is slow and error-prone. Consider having Deep2K **auto-generate this
> snippet per store** (with the site ID pre-filled), the same way it already
> generates the tracker script — then rollout is a plain copy-paste with no editing.

---

## Notes & gotchas

- **First-touch only:** the snippet sends to Deep2K once per visitor (it sets a
  30-day cookie). To re-test, use a fresh incognito window.
- **No API key needed:** the store is identified by its site UUID in the URL.
  Nothing secret is exposed in the browser.
- **Order-level attribution is not covered here.** This captures *traffic* source
  (which the team confirmed is what's needed). Tying a channel to an actual *sale*
  would require the custom-payment system to send orders to Deep2K — a separate
  effort, currently not required.
- **Won't conflict with the existing Deep2K tracker** — different cookie, different
  endpoint. Both run side by side.
