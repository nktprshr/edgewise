// A hand-written list of common trackers: company, purpose, and the domains it uses.
// A third party that isn't listed is reported as "unrecognised", never guessed.
(function (root) {
  const LIST = [
    ['Google Ads', 'advertising', 'doubleclick.net googlesyndication.com googleadservices.com googletagservices.com adtrafficquality.google 2mdn.net'],
    ['Google Analytics', 'visitor analytics', 'google-analytics.com analytics.google.com'],
    ['Google Tag Manager', 'loads other tags', 'googletagmanager.com'],
    ['Meta (Facebook)', 'advertising and social', 'facebook.net facebook.com'],
    ['Amazon Ads', 'advertising', 'amazon-adsystem.com'],
    ['Microsoft Ads', 'advertising', 'bat.bing.com bat.bing.net adnxs.com adnxs-simple.com'],
    ['Microsoft Clarity', 'session recording', 'clarity.ms'],
    ['TikTok', 'advertising', 'analytics.tiktok.com'],
    ['X (Twitter)', 'advertising and social', 'ads-twitter.com analytics.twitter.com platform.twitter.com t.co'],
    ['LinkedIn', 'advertising', 'ads.linkedin.com snap.licdn.com'],
    ['Reddit', 'advertising', 'redditstatic.com alb.reddit.com'],
    ['Pinterest', 'advertising', 'ct.pinterest.com pinimg.com'],
    ['Snapchat', 'advertising', 'sc-static.net tr.snapchat.com'],
    ['Criteo', 'advertising', 'criteo.com criteo.net'],
    ['Taboola', 'sponsored links', 'taboola.com taboolasyndication.com'],
    ['Outbrain', 'sponsored links', 'outbrain.com outbrainimg.com'],
    ['Magnite (Rubicon)', 'ad auctions', 'rubiconproject.com'],
    ['PubMatic', 'ad auctions', 'pubmatic.com'],
    ['OpenX', 'ad auctions', 'openx.net'],
    ['Index Exchange', 'ad auctions', 'casalemedia.com indexww.com'],
    ['The Trade Desk', 'advertising', 'adsrvr.org'],
    ['Teads', 'video advertising', 'teads.tv'],
    ['InMobi', 'advertising', 'inmobi.com'],
    ['Media.net', 'advertising', 'media.net'],
    ['Sharethrough', 'ad auctions', 'sharethrough.com'],
    ['Smart AdServer (Equativ)', 'ad auctions', 'smartadserver.com'],
    ['TripleLift', 'ad auctions', '3lift.com'],
    ['Yahoo Ads', 'advertising', 'ads.yahoo.com analytics.yahoo.com'],
    ['Adobe', 'advertising and analytics', 'demdex.net omtrdc.net everesttech.net 2o7.net adobedtm.com'],
    ['LiveRamp', 'links identities across sites', 'rlcdn.com ats-wrapper.privacymanager.io'],
    ['ID5', 'links identities across sites', 'id5-sync.com'],
    ['Lotame', 'audience data', 'crwdcntrl.net'],
    ['Comscore', 'audience measurement', 'scorecardresearch.com'],
    ['Nielsen', 'audience measurement', 'imrworldwide.com'],
    ['Quantcast', 'audience measurement', 'quantserve.com quantcount.com'],
    ['Chartbeat', 'visitor analytics', 'chartbeat.com chartbeat.net'],
    ['Parse.ly', 'visitor analytics', 'parsely.com'],
    ['Integral Ad Science', 'checks ads', 'adsafeprotected.com'],
    ['DoubleVerify', 'checks ads', 'doubleverify.com'],
    ['Moat', 'checks ads', 'moatads.com'],
    ['Hotjar', 'session recording', 'hotjar.com hotjar.io'],
    ['FullStory', 'session recording', 'fullstory.com'],
    ['Mixpanel', 'visitor analytics', 'mixpanel.com mxpnl.com'],
    ['Amplitude', 'visitor analytics', 'amplitude.com'],
    ['Segment', 'visitor analytics', 'segment.com segment.io'],
    ['HubSpot', 'marketing', 'hs-analytics.net hs-scripts.com hsadspixel.net hs-banner.com hubspot.com'],
    ['New Relic', 'performance monitoring', 'nr-data.net newrelic.com'],
    ['Yandex Metrica', 'visitor analytics', 'mc.yandex.ru'],
    ['CleverTap', 'marketing', 'clevertap-prod.com clevertap.com wzrkt.com'],
    ['MoEngage', 'marketing', 'moengage.com'],
    ['iZooto', 'push notifications', 'izooto.com'],
    ['OneSignal', 'push notifications', 'onesignal.com'],
    ['Vdo.ai', 'video advertising', 'vdo.ai'],
    ['Optimizely', 'page experiments', 'optimizely.com'],
  ].map(([company, purpose, domains]) => ({ company, purpose, domains: domains.split(' ') }));

  const onDomain = (host, domain) => host === domain || host.endsWith('.' + domain);
  const find = (host) => LIST.find((t) => t.domains.some((d) => onDomain(host, d))) || null;

  // rows: requests from EdgewiseAnalyze. Groups the third-party ones by company.
  function group(rows) {
    const by = new Map(), other = new Set();
    for (const r of rows) {
      if (!r.thirdParty || !r.host) continue;
      const t = find(r.host);
      if (!t) { other.add(r.host); continue; }
      if (!by.has(t.company)) by.set(t.company, { ...t, requests: 0, bytes: 0 });
      const g = by.get(t.company);
      g.requests++; g.bytes += r.bytes || 0;
    }
    return { trackers: [...by.values()].sort((a, b) => b.requests - a.requests || b.bytes - a.bytes), other: [...other] };
  }

  root.EdgewiseTrackers = { LIST, find, group, onDomain };
})(typeof self !== 'undefined' ? self : globalThis);
