import {
  BrowserEventPayloadSchema,
  MAX_PAYLOAD_BYTES,
  parseAttribution,
  type IngestEvent,
} from '@deep2k/shared';
import { hashVisitor } from './hash.js';
import { detectDevice } from './device.js';

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  list(options?: { prefix?: string }): Promise<{ keys: { name: string }[] }>;
  delete(key: string): Promise<void>;
}

interface Env {
  BACKEND_URL: string;
  DAILY_SALT: string;
  SITES_JSON: string;
  SALT_KV?: KVNamespace;
  SITES_KV?: KVNamespace;
  PENDING_KV?: KVNamespace;
}

interface WorkerSite {
  id: string;
  secret: string;
  endpoint_path: string;
  backend_url?: string;
}

function isBot(ua: string): boolean {
  if (!ua) return true;
  const u = ua.toLowerCase();
  return /bot|crawl|spider|slurp|wget|curl|python|java\/|go-http|okhttp|node-fetch|axios|scrapy|httpclient|libwww|lwp-|mechanize|nikto|nmap|masscan|zgrab|nuclei|headlesschrome|phantom|puppeteer|playwright|selenium|webdriver|chrome-lighthouse|googlebot|bingbot|yandexbot|baiduspider|duckduckbot|sogou|exabot|facebookexternalhit|ia_archiver|mj12bot|ahrefsbot|semrushbot|dotbot|rogerbot|uptimerobot|pingdom|gtmetrix|newrelic|datadog|site24x7|statuscake/.test(u);
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

// Transparent 1x1 GIF.
const GIF_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0xff, 0xff, 0xff,
  0x00, 0x00, 0x00, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
]);

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Handle CORS preflight from browser-side beacons on cross-origin Shopify stores.
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(req.url);
    const hostHeader = req.headers.get('host') ?? '';
    const host = hostHeader.toLowerCase().split(':')[0] ?? '';

    // Look up site config: KV first (live), fall back to SITES_JSON (static).
    // KV key format: "hostname:pathname" — allows multiple stores on same workers.dev host.
    let site: WorkerSite | null = null;
    if (env.SITES_KV) {
      const kvVal = await env.SITES_KV.get(`${host}:${url.pathname}`);
      if (kvVal) {
        try { site = JSON.parse(kvVal) as WorkerSite; } catch { /* ignore */ }
      }
    }
    if (!site) {
      try {
        const sites = JSON.parse(env.SITES_JSON) as Record<string, WorkerSite>;
        const s = sites[host];
        if (s && url.pathname === s.endpoint_path) site = s;
      } catch {
        return new Response('config error', { status: 500, headers: CORS_HEADERS });
      }
    }
    if (!site) {
      return new Response('not found', { status: 404, headers: CORS_HEADERS });
    }

    // Path already matched during KV lookup (hostname:pathname key).
    // For SITES_JSON fallback, path was also validated above.

    if (req.method !== 'POST' && req.method !== 'GET') {
      return new Response('method not allowed', { status: 405, headers: CORS_HEADERS });
    }

    let payload: unknown;
    try {
      if (req.method === 'POST') {
        const len = req.headers.get('content-length');
        if (len && Number(len) > MAX_PAYLOAD_BYTES) {
          return new Response('payload too large', { status: 413, headers: CORS_HEADERS });
        }
        payload = await req.json();
      } else {
        const d = url.searchParams.get('d');
        if (!d) return new Response('bad request', { status: 400, headers: CORS_HEADERS });
        payload = JSON.parse(decodeURIComponent(d));
      }
    } catch {
      return new Response('bad request', { status: 400, headers: CORS_HEADERS });
    }

    const parsed = BrowserEventPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      return new Response('invalid payload', { status: 400, headers: CORS_HEADERS });
    }
    const data = parsed.data;

    const ip = req.headers.get('cf-connecting-ip') ?? '';
    const ua = req.headers.get('user-agent') ?? '';

    // Layer 1 bot filter — silently drop known bots before they reach the API
    if (isBot(ua)) {
      if (req.method === 'GET') {
        return new Response(GIF_BYTES, {
          headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store', ...CORS_HEADERS },
        });
      }
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const country =
      (req as Request & { cf?: { country?: string } }).cf?.country ?? '';

    const dailySalt = (env.SALT_KV ? await env.SALT_KV.get('current_salt') : null) ?? env.DAILY_SALT;
    const visitor_id = await hashVisitor(ip, ua, dailySalt, site.id);

    // Resolve the traffic source here rather than at rollup time: the campaign
    // params live in the query string, which is stripped from `path` on the way
    // through, and `data.h` (the site's own host) is only available at this point
    // to recognise self-referrals.
    const attribution = parseAttribution(data.p, data.r, data.h);

    const event: IngestEvent = {
      site_id: site.id,
      visitor_id,
      path: attribution.path,
      referrer: data.r,
      country,
      device: detectDevice(ua),
      timestamp: data.t,
      utm_source: attribution.utmSource,
      utm_medium: attribution.utmMedium,
      utm_campaign: attribution.utmCampaign,
      utm_term: attribution.utmTerm,
      utm_content: attribution.utmContent,
      click_id: attribution.clickId,
      click_source: attribution.clickSource,
      referrer_host: attribution.referrerHost,
      referrer_path: attribution.referrerPath,
      channel: attribution.channel,
    };

    const resolvedSite = site;
    const backendUrl = resolvedSite.backend_url ?? env.BACKEND_URL;
    const jitterMs = Math.random() * 500;

    async function forwardEvent(): Promise<void> {
      await new Promise<void>(resolve => setTimeout(resolve, jitterMs));
      try {
        await fetch(backendUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Site-Auth': resolvedSite.secret },
          body: JSON.stringify(event),
        });
      } catch {
        await new Promise<void>(resolve => setTimeout(resolve, 10000));
        try {
          await fetch(backendUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Site-Auth': resolvedSite.secret },
            body: JSON.stringify(event),
          });
        } catch {
          if (env.PENDING_KV) {
            const key = `evt:${Date.now()}:${Math.random().toString(36).slice(2)}`;
            await env.PENDING_KV.put(key, JSON.stringify({ event, secret: resolvedSite.secret, backendUrl }), { expirationTtl: 86400 });
          }
        }
      }
    }

    ctx.waitUntil(forwardEvent());

    if (req.method === 'GET') {
      return new Response(GIF_BYTES, {
        headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store', ...CORS_HEADERS },
      });
    }
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.PENDING_KV) return;
    const list = await env.PENDING_KV.list({ prefix: 'evt:' });
    ctx.waitUntil(
      Promise.all(
        list.keys.map(async ({ name }) => {
          const raw = await env.PENDING_KV!.get(name);
          if (!raw) return;
          try {
            const { event, secret, backendUrl } = JSON.parse(raw) as { event: unknown; secret: string; backendUrl: string };
            const res = await fetch(backendUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Site-Auth': secret },
              body: JSON.stringify(event),
            });
            if (res.ok) await env.PENDING_KV!.delete(name);
          } catch { /* leave in KV, retry next minute */ }
        }),
      ),
    );
  },
};
