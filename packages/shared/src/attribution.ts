/**
 * Traffic-source attribution.
 *
 * Every Google surface — organic search, Ads, Shopping, Maps, Business Profile —
 * arrives with a referrer of `google.com`, so the referrer host alone cannot tell
 * them apart. This module reads the campaign parameters we set on those surfaces
 * (see the UTM runbook) plus the ad-network click IDs Google/Bing/TikTok append
 * automatically, and resolves each pageview to a single channel.
 *
 * Runs in the Cloudflare worker at ingest time so the result is stored on the
 * event row; the aggregation job then rolls it up without re-parsing.
 */

export const CHANNELS = [
  'Paid Search',
  'Paid Shopping',
  'Paid Social',
  'Organic Search',
  'Organic Shopping',
  'Organic Social',
  'Business Profile',
  'Email',
  'Referral',
  'Direct',
] as const;

export type Channel = (typeof CHANNELS)[number];

/**
 * Query params that carry tracking rather than page state. Stripped from `path`
 * before storage so `/products/x` and `/products/x?utm_source=google` roll up as
 * one page, while genuine params (`?variant=`, `?page=`) survive.
 */
export const TRACKING_PARAMS: ReadonlySet<string> = new Set([
  // Campaign parameters
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'utm_network',
  'utm_device',
  'utm_source_platform',
  'utm_creative_format',
  'utm_marketing_tactic',
  // Google
  'gclid',
  'gclsrc',
  'gbraid',
  'wbraid',
  'dclid',
  'gad_source',
  'gad_campaignid',
  'srsltid',
  // Microsoft
  'msclkid',
  // Social
  'fbclid',
  'ttclid',
  'twclid',
  'li_fat_id',
  'igshid',
  'sccid',
  'rdt_cid',
  'epik',
  // Email / affiliate
  'mc_cid',
  'mc_eid',
  '_kx',
  'irclickid',
  'awc',
  'yclid',
]);

/**
 * Click IDs in priority order. The first one present wins. `source` names the
 * network; `paid` says whether the ID only ever appears on a *paid* click —
 * `fbclid` and `twclid` are appended to organic links too, so they identify the
 * network without proving the click was an ad.
 */
const CLICK_IDS: readonly { param: string; source: string; paid: boolean }[] = [
  { param: 'gclid', source: 'google', paid: true },
  { param: 'gbraid', source: 'google', paid: true },
  { param: 'wbraid', source: 'google', paid: true },
  { param: 'dclid', source: 'google_display', paid: true },
  { param: 'msclkid', source: 'bing', paid: true },
  { param: 'ttclid', source: 'tiktok', paid: true },
  { param: 'sccid', source: 'snapchat', paid: true },
  { param: 'li_fat_id', source: 'linkedin', paid: true },
  { param: 'rdt_cid', source: 'reddit', paid: true },
  { param: 'twclid', source: 'twitter', paid: false },
  { param: 'fbclid', source: 'facebook', paid: false },
  { param: 'irclickid', source: 'impact', paid: true },
  // Google appends srsltid to product-surface clicks, paid and free alike.
  { param: 'srsltid', source: 'google_shopping', paid: false },
];

const PAID_SHOPPING_MEDIA = new Set(['shopping', 'paid-shopping', 'paid_shopping', 'pmax', 'performance-max', 'performance_max']);
const ORGANIC_SHOPPING_MEDIA = new Set(['free_shopping', 'free-shopping', 'freeshopping', 'merchant_center', 'merchant-center', 'free_listing', 'free-listing']);
// Ambiguous paid media. None of these says search or social on its own, so the
// platformIsSocial check below resolves them from the source or the click ID.
// `paid` is the dominant medium across the live store network.
const PAID_SEARCH_MEDIA = new Set(['cpc', 'ppc', 'paidsearch', 'paid-search', 'paid_search', 'sem', 'cpv', 'cpa', 'paid', 'ads', 'ad', 'adwords', 'googleads', 'google-ads', 'google_ads']);
const PAID_SOCIAL_MEDIA = new Set(['paidsocial', 'paid-social', 'paid_social', 'social-paid', 'social_paid', 'cpm', 'display', 'banner']);
const ORGANIC_SOCIAL_MEDIA = new Set(['social', 'social-network', 'social_network', 'social-media', 'sm', 'organic-social', 'organic_social']);
const EMAIL_MEDIA = new Set(['email', 'e-mail', 'e_mail', 'mail', 'newsletter']);
const ORGANIC_SEARCH_MEDIA = new Set(['organic', 'organic-search', 'organic_search', 'seo']);
const REFERRAL_MEDIA = new Set(['referral', 'link', 'affiliate', 'partner']);

const SEARCH_HOST_RE = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.[a-z.]+|yahoo\.[a-z.]+|baidu\.com|yandex\.[a-z.]+|ecosia\.org|brave\.com|startpage\.com|qwant\.com|search\.marginalia\.nu|lycos\.com|ask\.com|aol\.com|naver\.com|daum\.net|seznam\.cz|search\.brave\.com)$/;
const SOCIAL_HOST_RE = /(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com|instagram\.com|tiktok\.com|pinterest\.[a-z.]+|twitter\.com|x\.com|t\.co|snapchat\.com|linkedin\.com|lnkd\.in|reddit\.com|youtube\.com|youtu\.be|whatsapp\.com|wa\.me|telegram\.org|t\.me|threads\.net|tumblr\.com|vk\.com|discord\.com|quora\.com|nextdoor\.com)$/;
const EMAIL_HOST_RE = /(^|\.)(mail\.google\.com|gmail\.com|outlook\.[a-z.]+|outlook\.live\.com|mail\.yahoo\.[a-z.]+|hotmail\.com|mail\.[a-z.]+|superhuman\.com|hey\.com|proton\.me|protonmail\.com|zoho\.com|klaviyomail\.com|mailchimp\.com|list-manage\.com|sendgrid\.net)$/;

/** Click-ID networks whose paid traffic is social rather than search. */
const SOCIAL_CLICK_SOURCES: ReadonlySet<string> = new Set([
  'tiktok', 'snapchat', 'linkedin', 'reddit', 'facebook', 'twitter', 'google_display',
]);

const SEARCH_SOURCE_RE = /^(google|bing|duckduckgo|yahoo|baidu|yandex|ecosia|brave|startpage|qwant|naver|daum|seznam|ask)$/;
const SOCIAL_SOURCE_RE = /^(facebook|fb|meta|instagram|ig|tiktok|pinterest|twitter|x|snapchat|linkedin|reddit|youtube|yt|whatsapp|telegram|threads|tumblr|vk|discord|quora|nextdoor)$/;
const EMAIL_SOURCE_RE = /^(email|newsletter|klaviyo|mailchimp|sendgrid|postmark|braze|omnisend|attentive|drip)$/;

/** Business Profile media, matching the `gbp*` convention in the UTM runbook. */
const GBP_MEDIA_PREFIX = 'gbp';
const GBP_MEDIA = new Set(['gbp', 'google-business-profile', 'google_business_profile', 'business-profile', 'business_profile', 'gmb', 'maps']);

export interface Attribution {
  /** `path` with tracking params removed; genuine query params preserved. */
  path: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  /** Value of the highest-priority click ID present. */
  clickId: string | null;
  /** Network the click ID belongs to (`google`, `tiktok`, …). */
  clickSource: string | null;
  /** Referrer hostname, `www.` stripped. Null for direct and self-referrals. */
  referrerHost: string | null;
  /** Referrer pathname — this is what separates `google.com/maps` from `google.com`. */
  referrerPath: string | null;
  channel: Channel;
}

const MAX_FIELD = 255;

function trim(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v) return null;
  return v.length > MAX_FIELD ? v.slice(0, MAX_FIELD) : v;
}

function norm(value: string | null): string {
  return value ? value.trim().toLowerCase() : '';
}

/** Lowercases, drops any port, and strips a leading `www.`. */
function normalizeHost(host: string): string {
  // The tracker sends `location.host`, which carries a port in local dev; the
  // referrer's hostname never does, so both sides need normalising to compare.
  return (host.toLowerCase().split(':')[0] ?? '').replace(/^www\./, '');
}

/**
 * True when the referrer is the site itself — internal navigation, not a source.
 * Also matches subdomains in either direction so first-party tracking subdomains
 * (`metrics.store.com`) and `shop.store.com` count as internal.
 */
function isSelfReferral(referrerHost: string, siteHost: string): boolean {
  const a = normalizeHost(referrerHost);
  const b = normalizeHost(siteHost);
  if (!a || !b) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

function splitPath(rawPath: string): { pathname: string; params: URLSearchParams } {
  const qIdx = rawPath.indexOf('?');
  if (qIdx === -1) return { pathname: rawPath, params: new URLSearchParams() };
  const pathname = rawPath.slice(0, qIdx);
  // A stray '#' would otherwise be swallowed into the last param's value.
  const rawQuery = rawPath.slice(qIdx + 1).split('#')[0] ?? '';
  return { pathname, params: new URLSearchParams(rawQuery) };
}

/** Rebuilds the path with tracking params dropped, preserving the rest in order. */
function stripTrackingParams(pathname: string, params: URLSearchParams): string {
  const kept = new URLSearchParams();
  let dropped = false;
  for (const [key, value] of params) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) {
      dropped = true;
      continue;
    }
    kept.append(key, value);
  }
  if (!dropped) {
    // Nothing to strip — return the original string rather than a re-encoded one.
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  }
  const query = kept.toString();
  return query ? `${pathname}?${query}` : pathname;
}

function parseReferrer(
  rawReferrer: string,
  siteHost: string,
): { host: string | null; path: string | null } {
  if (!rawReferrer) return { host: null, path: null };
  let parsed: URL;
  try {
    parsed = new URL(rawReferrer);
  } catch {
    return { host: null, path: null };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { host: null, path: null };
  }
  const host = normalizeHost(parsed.hostname);
  if (!host) return { host: null, path: null };
  if (siteHost && isSelfReferral(host, siteHost)) return { host: null, path: null };
  const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : null;
  return { host, path: trim(path) };
}

export interface ClassifyInput {
  utmSource: string | null;
  utmMedium: string | null;
  clickSource: string | null;
  /** Whether the click ID present only ever appears on paid clicks. */
  clickPaid: boolean;
  referrerHost: string | null;
  referrerPath: string | null;
}

/**
 * Resolves a channel from the strongest signal available.
 *
 * Order matters: our own `utm_medium` is the most trustworthy signal because we
 * set it deliberately per surface, so it is read first. Click IDs come next —
 * they are appended by the ad network and cannot be faked by a referrer. Only
 * when nothing is tagged do we fall back to the referrer host, which is where
 * every Google surface becomes indistinguishable.
 */
export function classifyChannel(input: ClassifyInput): Channel {
  const medium = norm(input.utmMedium);
  const source = norm(input.utmSource);
  const sourceIsSocial = SOCIAL_SOURCE_RE.test(source);
  // An ambiguous medium like `paid` or `cpc` needs a platform to resolve to
  // search or social. A tagged source settles it; failing that, a paid click ID
  // names the network the click came from.
  const clickIsSocial = input.clickPaid && SOCIAL_CLICK_SOURCES.has(input.clickSource ?? '');
  const platformIsSocial = sourceIsSocial || (!source && clickIsSocial);

  // 1. Our own tagging.
  if (medium) {
    if (PAID_SHOPPING_MEDIA.has(medium)) return 'Paid Shopping';
    if (ORGANIC_SHOPPING_MEDIA.has(medium)) return 'Organic Shopping';
    if (GBP_MEDIA.has(medium) || medium.startsWith(GBP_MEDIA_PREFIX)) return 'Business Profile';
    if (PAID_SOCIAL_MEDIA.has(medium)) return 'Paid Social';
    // `cpc` on a social source is paid social, not paid search — ad platforms
    // outside Google routinely use cpc as the medium.
    if (PAID_SEARCH_MEDIA.has(medium)) return platformIsSocial ? 'Paid Social' : 'Paid Search';
    if (EMAIL_MEDIA.has(medium)) return 'Email';
    if (ORGANIC_SOCIAL_MEDIA.has(medium)) return 'Organic Social';
    if (ORGANIC_SEARCH_MEDIA.has(medium)) return platformIsSocial ? 'Organic Social' : 'Organic Search';
    if (REFERRAL_MEDIA.has(medium)) return 'Referral';
    // Unrecognised medium — fall through rather than guess.
  }

  // 2. Ad-network click IDs.
  if (input.clickSource && input.clickPaid) {
    switch (input.clickSource) {
      case 'google':
      case 'bing':
        return 'Paid Search';
      case 'google_display':
      case 'tiktok':
      case 'snapchat':
      case 'linkedin':
      case 'reddit':
        return 'Paid Social';
      case 'impact':
        return 'Referral';
      default:
        break;
    }
  }
  // srsltid marks a Google product surface. A paid Shopping click would have been
  // caught above by utm_medium or gclid, so what reaches here is a free listing.
  if (input.clickSource === 'google_shopping') return 'Organic Shopping';

  // 3. A tagged source with no medium we recognise.
  if (source) {
    if (SEARCH_SOURCE_RE.test(source)) return 'Organic Search';
    if (sourceIsSocial) return 'Organic Social';
    if (EMAIL_SOURCE_RE.test(source)) return 'Email';
    return 'Referral';
  }

  // 4. Untagged: the referrer is all we have.
  const host = input.referrerHost;
  if (!host) {
    // No referrer at all. A non-paid click ID still names the network — this is
    // the in-app-browser case, where the referrer is stripped but fbclid survives.
    if (input.clickSource === 'facebook' || input.clickSource === 'twitter') return 'Organic Social';
    return 'Direct';
  }

  // Webmail is checked before search: mail.google.com is a Gmail click, not a
  // Google search, and it matches both patterns.
  if (EMAIL_HOST_RE.test(host)) return 'Email';
  if (SEARCH_HOST_RE.test(host)) {
    // Maps links out through the Business Profile, and the path is the only thing
    // that distinguishes it once the click ID and campaign params are absent.
    const path = input.referrerPath ?? '';
    if (/^\/maps(\/|$)/.test(path) || /^\/local(\/|$)/.test(path)) return 'Business Profile';
    if (/^\/shopping(\/|$)/.test(path)) return 'Organic Shopping';
    return 'Organic Search';
  }
  if (SOCIAL_HOST_RE.test(host)) return 'Organic Social';
  return 'Referral';
}

/**
 * Parses a raw pageview into its attribution fields.
 *
 * @param rawPath     `location.pathname + location.search` as sent by the tracker.
 * @param rawReferrer `document.referrer`, possibly empty.
 * @param siteHost    The site's own host, used to discard self-referrals.
 */
export function parseAttribution(
  rawPath: string,
  rawReferrer: string,
  siteHost = '',
): Attribution {
  const { pathname, params } = splitPath(rawPath ?? '');
  const path = stripTrackingParams(pathname, params);

  const utmSource = trim(params.get('utm_source'));
  const utmMedium = trim(params.get('utm_medium'));
  const utmCampaign = trim(params.get('utm_campaign'));
  const utmTerm = trim(params.get('utm_term'));
  const utmContent = trim(params.get('utm_content'));

  let clickId: string | null = null;
  let clickSource: string | null = null;
  let clickPaid = false;
  for (const candidate of CLICK_IDS) {
    const value = trim(params.get(candidate.param));
    if (value) {
      clickId = value;
      clickSource = candidate.source;
      clickPaid = candidate.paid;
      break;
    }
  }

  const { host: referrerHost, path: referrerPath } = parseReferrer(rawReferrer ?? '', siteHost);

  const channel = classifyChannel({
    utmSource,
    utmMedium,
    clickSource,
    clickPaid,
    referrerHost,
    referrerPath,
  });

  return {
    path,
    utmSource,
    utmMedium,
    utmCampaign,
    utmTerm,
    utmContent,
    clickId,
    clickSource,
    referrerHost,
    referrerPath,
    channel,
  };
}

/**
 * Human-readable source label for a pageview, for the "top sources" rollup.
 * Prefers what we tagged, falls back to the referrer host, then the click network.
 */
export function sourceLabel(a: {
  utmSource: string | null;
  utmMedium: string | null;
  referrerHost: string | null;
  clickSource: string | null;
}): string {
  const source = norm(a.utmSource);
  const medium = norm(a.utmMedium);
  if (source && medium) return `${source} / ${medium}`;
  if (source) return source;
  if (a.referrerHost) return a.referrerHost;
  if (a.clickSource) return a.clickSource;
  return 'direct';
}
