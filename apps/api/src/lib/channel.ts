// UTM-aware channel classification for first-touch attribution.
// This is what Acquisition Channels (domain-only) can't do: it reads the
// utm_medium/source the ad platforms stamp on the URL, so paid traffic is
// correctly split from organic instead of hiding under "Referral".

const SEARCH = /google|bing|yahoo|duckduckgo|baidu|yandex|ecosia|ask\.com/;
const SOCIAL = /facebook|fb\b|instagram|\big\b|tiktok|pangle|pinterest|twitter|x\.com|snapchat|linkedin|reddit|youtube|threads/;
const EMAILISH = /klaviyo|mailchimp|omnisend|sendgrid|newsletter/;
const PAID = /cpc|ppc|paid|display|cpm|retargeting|paidsearch|paid_search|paidsocial|paid_social/;

export type Channel =
  | 'Paid Social'
  | 'Paid Search'
  | 'Organic Social'
  | 'Organic Search'
  | 'Email'
  | 'Referral'
  | 'Direct';

export function classifyChannel(source: string, medium: string): Channel {
  const s = (source || '').toLowerCase();
  const m = (medium || '').toLowerCase();

  if (m === 'email' || EMAILISH.test(s) || EMAILISH.test(m)) return 'Email';
  if (s === 'direct' || (!s && !m) || (m === 'none' && !s)) return 'Direct';

  const isPaid = PAID.test(m);
  const isSearch = SEARCH.test(s);
  const isSocial = SOCIAL.test(s);

  if (isPaid && isSocial) return 'Paid Social';
  if (isPaid && isSearch) return 'Paid Search';
  if (isPaid) return isSearch ? 'Paid Search' : 'Paid Social';
  if (isSearch) return 'Organic Search';
  if (isSocial) return 'Organic Social';
  return 'Referral';
}
