import { describe, expect, it } from 'vitest';
import { parseAttribution, classifyChannel, sourceLabel } from './attribution.js';

const SITE = 'scarboroughpeptides.ca';

function channelOf(path: string, referrer = '', host = SITE): string {
  return parseAttribution(path, referrer, host).channel;
}

describe('the Google surfaces that all look like google.com', () => {
  it('separates paid search from organic search', () => {
    expect(channelOf('/?gclid=EAIaIQ', 'https://www.google.com/')).toBe('Paid Search');
    expect(channelOf('/', 'https://www.google.com/')).toBe('Organic Search');
  });

  it('reads the tagged Shopping medium as paid shopping', () => {
    expect(
      channelOf('/products/x?utm_source=google&utm_medium=shopping&utm_campaign=123', 'https://www.google.com/'),
    ).toBe('Paid Shopping');
  });

  it('reads the tagged free-listing medium as organic shopping', () => {
    expect(
      channelOf('/products/x?utm_source=google&utm_medium=free_shopping&utm_campaign=merchant_center', 'https://www.google.com/'),
    ).toBe('Organic Shopping');
  });

  it('reads the tagged Business Profile medium', () => {
    expect(channelOf('/?utm_source=google&utm_medium=gbp&utm_campaign=business_profile', 'https://www.google.com/')).toBe(
      'Business Profile',
    );
  });

  it('treats every gbp_* variant as Business Profile', () => {
    for (const medium of ['gbp', 'gbp_post', 'gbp_product', 'gbp_booking']) {
      expect(channelOf(`/?utm_source=google&utm_medium=${medium}`)).toBe('Business Profile');
    }
  });

  it('falls back to the referrer path for an untagged Maps click', () => {
    expect(channelOf('/', 'https://www.google.com/maps/place/Some+Store')).toBe('Business Profile');
  });

  it('reads srsltid alone as a free product listing', () => {
    expect(channelOf('/products/x?srsltid=AfmBOo', 'https://www.google.com/')).toBe('Organic Shopping');
  });

  it('prefers the paid click ID over the srsltid on a Shopping ad', () => {
    expect(channelOf('/products/x?srsltid=AfmBOo&gclid=EAIaIQ')).toBe('Paid Search');
  });
});

describe('paid vs organic elsewhere', () => {
  it('treats ttclid as paid — TikTok only appends it to ads', () => {
    expect(channelOf('/?ttclid=abc123')).toBe('Paid Social');
  });

  it('does not treat fbclid as paid — Facebook appends it to organic links too', () => {
    expect(channelOf('/?fbclid=abc123', 'https://l.facebook.com/')).toBe('Organic Social');
  });

  it('still identifies the network when an in-app browser strips the referrer', () => {
    expect(channelOf('/?fbclid=abc123', '')).toBe('Organic Social');
  });

  it('reads cpc on a social source as paid social, not paid search', () => {
    expect(channelOf('/?utm_source=tiktok&utm_medium=cpc&utm_campaign=summer')).toBe('Paid Social');
  });

  it('reads cpc on a search source as paid search', () => {
    expect(channelOf('/?utm_source=google&utm_medium=cpc&utm_campaign=123')).toBe('Paid Search');
  });

  it('reads msclkid as paid search', () => {
    expect(channelOf('/?msclkid=abc', 'https://www.bing.com/')).toBe('Paid Search');
  });
});

describe('medium values seen in live traffic', () => {
  // utm_medium=paid is the dominant medium across the store network. It carries no
  // search-vs-social hint of its own, so the source has to decide.
  it('reads bare paid on a search source as paid search', () => {
    expect(channelOf('/?utm_source=google&utm_medium=paid&utm_campaign=x')).toBe('Paid Search');
  });

  it('reads bare paid on a social source as paid social', () => {
    expect(channelOf('/?utm_source=tiktok&utm_medium=paid&utm_campaign=x')).toBe('Paid Social');
  });

  it('reads bare paid with no source but a paid click ID via the click ID', () => {
    expect(channelOf('/?utm_medium=paid&ttclid=abc')).toBe('Paid Social');
  });

  it('reads the other ad-platform medium spellings', () => {
    for (const medium of ['ads', 'ad', 'adwords', 'googleads', 'google-ads', 'google_ads']) {
      expect(channelOf(`/?utm_source=google&utm_medium=${medium}`)).toBe('Paid Search');
    }
  });

  it('still resolves an ad-group name in the medium slot via the click ID', () => {
    // Some campaigns put the ad group name in utm_medium, which says nothing on
    // its own — the network's own click ID is what saves the classification.
    expect(channelOf('/?utm_source=tiktok&utm_medium=Ad+group+20260712084731&ttclid=abc')).toBe('Paid Social');
    expect(channelOf('/?utm_medium=Ad+group+20260712084731&gclid=abc')).toBe('Paid Search');
  });

  it('does not mistake an arbitrary hostname in the medium slot for a channel', () => {
    expect(channelOf('/?utm_medium=Scamadviser.com', 'https://scamadviser.com/')).toBe('Referral');
  });
});

describe('untagged referrers', () => {
  it('classifies search engines', () => {
    expect(channelOf('/', 'https://duckduckgo.com/')).toBe('Organic Search');
    expect(channelOf('/', 'https://www.google.ca/')).toBe('Organic Search');
    expect(channelOf('/', 'https://search.yahoo.com/')).toBe('Organic Search');
  });

  it('classifies social platforms', () => {
    expect(channelOf('/', 'https://www.instagram.com/')).toBe('Organic Social');
    expect(channelOf('/', 'https://t.co/abc')).toBe('Organic Social');
  });

  it('classifies webmail', () => {
    expect(channelOf('/', 'https://mail.google.com/')).toBe('Email');
  });

  it('classifies anything else as referral', () => {
    expect(channelOf('/', 'https://somebodysblog.com/post/1')).toBe('Referral');
  });

  it('classifies an absent referrer as direct', () => {
    expect(channelOf('/')).toBe('Direct');
  });

  it('ignores a malformed referrer instead of throwing', () => {
    expect(channelOf('/', 'not a url')).toBe('Direct');
    expect(channelOf('/', 'javascript:alert(1)')).toBe('Direct');
  });
});

describe('self-referrals', () => {
  it('drops the site itself so internal navigation is not a referral', () => {
    const a = parseAttribution('/cart', 'https://scarboroughpeptides.ca/products/x', SITE);
    expect(a.referrerHost).toBeNull();
    expect(a.channel).toBe('Direct');
  });

  it('drops www and subdomain variants of the site', () => {
    expect(parseAttribution('/', 'https://www.scarboroughpeptides.ca/', SITE).referrerHost).toBeNull();
    expect(parseAttribution('/', 'https://shop.scarboroughpeptides.ca/', SITE).referrerHost).toBeNull();
  });

  it('keeps a genuinely different host', () => {
    expect(parseAttribution('/', 'https://georginapeptides.ca/', SITE).referrerHost).toBe('georginapeptides.ca');
  });
});

describe('path cleaning', () => {
  it('strips tracking params so one page rolls up as one page', () => {
    expect(parseAttribution('/products/x?utm_source=google&utm_medium=cpc&gclid=abc', '').path).toBe('/products/x');
  });

  it('keeps genuine query params', () => {
    expect(parseAttribution('/products/x?variant=42&utm_source=google', '').path).toBe('/products/x?variant=42');
  });

  it('leaves an untagged path byte-identical', () => {
    expect(parseAttribution('/collections/all', '').path).toBe('/collections/all');
    expect(parseAttribution('/search?q=peptide%20blend', '').path).toBe('/search?q=peptide+blend');
  });

  it('handles a path with no query at all', () => {
    expect(parseAttribution('/', '').path).toBe('/');
  });

  it('does not fold a fragment into the last param value', () => {
    expect(parseAttribution('/p?variant=1#reviews', '').path).toBe('/p?variant=1');
  });
});

describe('extracted fields', () => {
  it('pulls every campaign parameter', () => {
    const a = parseAttribution(
      '/?utm_source=google&utm_medium=cpc&utm_campaign=123&utm_term=peptides&utm_content=456',
      'https://www.google.com/',
      SITE,
    );
    expect(a).toMatchObject({
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: '123',
      utmTerm: 'peptides',
      utmContent: '456',
      referrerHost: 'google.com',
      channel: 'Paid Search',
    });
  });

  it('records the click ID and its network', () => {
    const a = parseAttribution('/?gclid=EAIaIQobChMI', '');
    expect(a.clickId).toBe('EAIaIQobChMI');
    expect(a.clickSource).toBe('google');
  });

  it('keeps the referrer path, which is what distinguishes Maps', () => {
    const a = parseAttribution('/', 'https://www.google.com/maps/place/Store', SITE);
    expect(a.referrerHost).toBe('google.com');
    expect(a.referrerPath).toBe('/maps/place/Store');
  });

  it('leaves referrerPath null for a bare host', () => {
    expect(parseAttribution('/', 'https://www.google.com/', SITE).referrerPath).toBeNull();
  });

  it('truncates absurdly long values', () => {
    const a = parseAttribution(`/?utm_campaign=${'x'.repeat(600)}`, '');
    expect(a.utmCampaign).toHaveLength(255);
  });

  it('treats a blank parameter as absent', () => {
    const a = parseAttribution('/?utm_source=&utm_medium=', '');
    expect(a.utmSource).toBeNull();
    expect(a.utmMedium).toBeNull();
  });
});

describe('classifyChannel fallthrough', () => {
  it('ignores an unrecognised medium and uses the referrer instead', () => {
    expect(
      classifyChannel({
        utmSource: null,
        utmMedium: 'something-invented',
        clickSource: null,
        clickPaid: false,
        referrerHost: 'instagram.com',
        referrerPath: null,
      }),
    ).toBe('Organic Social');
  });

  it('uses a tagged source when the medium says nothing useful', () => {
    expect(
      classifyChannel({
        utmSource: 'klaviyo',
        utmMedium: null,
        clickSource: null,
        clickPaid: false,
        referrerHost: null,
        referrerPath: null,
      }),
    ).toBe('Email');
  });
});

describe('sourceLabel', () => {
  it('prefers the tagged source and medium', () => {
    expect(sourceLabel({ utmSource: 'google', utmMedium: 'cpc', referrerHost: 'google.com', clickSource: 'google' })).toBe(
      'google / cpc',
    );
  });

  it('falls back to the referrer host', () => {
    expect(sourceLabel({ utmSource: null, utmMedium: null, referrerHost: 'instagram.com', clickSource: null })).toBe(
      'instagram.com',
    );
  });

  it('falls back to direct', () => {
    expect(sourceLabel({ utmSource: null, utmMedium: null, referrerHost: null, clickSource: null })).toBe('direct');
  });
});
