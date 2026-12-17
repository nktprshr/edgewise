// Sample data used only when popup.html is opened as a normal web page (for previewing the UI).
(function () {
  const now = Date.now();
  const res = (url, initiator, start, duration, transferSize, protocol, extra = {}) =>
    ({ url, initiator, start, duration, transferSize, encodedBodySize: transferSize, decodedBodySize: transferSize * 3, protocol, opaque: false, renderBlocking: false, wait: duration * 0.4, ...extra });
  const net = (url, type, ip, headers, extra = {}) =>
    ({ url, type, method: 'GET', start: 0, end: 1, ip, status: 200, fromCache: false, headers, cdn: EdgewiseCDN.detect(headers), ...extra });

  const resources = [
    res('https://www.example-news.in/static/app.4f2a.css', 'link', 180, 120, 48000, 'h3', { renderBlocking: true }),
    res('https://www.example-news.in/static/app.9c1e.js', 'script', 185, 340, 312000, 'h3', { renderBlocking: true }),
    res('https://www.example-news.in/static/vendor.js', 'script', 190, 410, 0, 'h3', { decodedBodySize: 520000 }),
    res('https://images.example-news.in/hero/monsoon-bengaluru.avif', 'img', 520, 880, 684000, 'h2'),
    res('https://images.example-news.in/thumbs/t1.webp', 'img', 610, 140, 22000, 'h2'),
    res('https://images.example-news.in/thumbs/t2.webp', 'img', 612, 155, 25000, 'h2'),
    res('https://fonts.gstatic.com/s/inter/v13/inter-var.woff2', 'css', 300, 95, 0, 'h3', { opaque: true, transferSize: 0 }),
    res('https://www.googletagmanager.com/gtm.js?id=GTM-XXXX', 'script', 700, 260, 0, 'h2', { opaque: true }),
    res('https://api.example-news.in/v1/headlines', 'fetch', 900, 640, 9000, 'h2'),
    res('https://cdn.adnetwork-example.com/tag.js', 'script', 950, 720, 141000, 'http/1.1'),
    res('https://cdn.adnetwork-example.com/px.gif', 'img', 1700, 380, 43, 'http/1.1'),
    res('https://cdn.adnetwork-example.com/creative.jpg', 'img', 1710, 520, 96000, 'http/1.1'),
    res('https://cdn.adnetwork-example.com/vast.xml', 'xmlhttprequest', 1720, 300, 6000, 'http/1.1'),
    res('https://widgets.example-weather.app/embed.js', 'script', 980, 330, 38000, 'h2'),
  ];

  const cf = (pop, cache) => ({ 'cf-ray': '8f1c2d3e4a5b6c7d-' + pop, 'cf-cache-status': cache, server: 'cloudflare', 'content-encoding': 'br', 'content-type': 'text/javascript' });
  const requests = {
    1: net('https://www.example-news.in/', 'main_frame', '104.21.32.10', { ...cf('BLR', 'MISS'), 'content-type': 'text/html' }),
    2: net(resources[0].url, 'stylesheet', '104.21.32.10', { ...cf('BLR', 'HIT'), 'content-type': 'text/css' }),
    3: net(resources[1].url, 'script', '104.21.32.10', cf('BLR', 'HIT')),
    4: net(resources[2].url, 'script', '104.21.32.10', cf('BLR', 'HIT'), { fromCache: true }),
    5: net(resources[3].url, 'image', '13.35.110.21', { 'x-amz-cf-pop': 'BOM78-P1', 'x-cache': 'Hit from cloudfront', 'content-type': 'image/avif' }),
    6: net(resources[4].url, 'image', '13.35.110.21', { 'x-amz-cf-pop': 'BOM78-P1', 'x-cache': 'Hit from cloudfront', 'content-type': 'image/webp' }),
    7: net(resources[5].url, 'image', '13.35.110.21', { 'x-amz-cf-pop': 'BOM78-P1', 'x-cache': 'Miss from cloudfront', 'content-type': 'image/webp' }),
    8: net(resources[6].url, 'font', '142.250.183.3', { server: 'sffe', age: '81234', 'content-type': 'font/woff2' }),
    9: net(resources[7].url, 'script', '142.250.183.8', { server: 'Google Tag Manager', 'content-encoding': 'br', 'content-type': 'application/javascript' }),
    10: net(resources[8].url, 'xmlhttprequest', '76.76.21.21', { 'x-vercel-id': 'bom1::iad1::abcd1-1733822400000-0f2e', 'x-vercel-cache': 'MISS', 'content-type': 'application/json' }),
    11: net(resources[9].url, 'script', '151.101.2.132', { 'x-served-by': 'cache-iad-kiad7000041-IAD, cache-fra-etou8220060-FRA', 'x-cache': 'MISS, HIT', 'content-type': 'application/javascript' }),
    12: net(resources[10].url, 'image', '151.101.2.132', { 'x-served-by': 'cache-fra-etou8220060-FRA', 'x-cache': 'HIT', 'content-type': 'image/gif' }),
    13: net(resources[11].url, 'image', '151.101.2.132', { 'x-served-by': 'cache-fra-etou8220060-FRA', 'x-cache': 'HIT', 'content-type': 'image/jpeg' }),
    14: net(resources[12].url, 'xmlhttprequest', '151.101.2.132', { 'x-served-by': 'cache-fra-etou8220060-FRA', 'x-cache': 'MISS', 'content-type': 'application/xml' }),
    15: net(resources[13].url, 'script', '203.0.113.40', { server: 'nginx', 'content-type': 'application/javascript' }),
  };

  window.EDGEWISE_MOCK = {
    visitor: { mbps: 10, rtt: 50, otherSites: 6, otherSitesTtfb: 240, freeMemoryPct: 38, cpuBusyPct: 22, openTabs: 14 },
    page: {
      url: 'https://www.example-news.in/', title: 'Example News — Bengaluru edition (sample data)',
      collectedAt: now, timeOrigin: now - 4000,
      vitals: { lcp: 2950, lcpUrl: resources[3].url, lcpElement: 'img.hero', cls: 0.06, inp: 140, fcp: 1100, ttfb: 620 },
      nav: { type: 'navigate', protocol: 'h3', transferSize: 38000, encodedBodySize: 37000, decodedBodySize: 160000,
        phases: { redirect: 0, dns: 28, tcp: 0, tls: 41, wait: 470, download: 60, dom: 690, load: 1230 },
        ttfb: 620, domContentLoaded: 1290, loadEvent: 2520, serverTiming: [] },
      resources,
    },
    bg: { pageUrl: 'https://www.example-news.in/', requests },
  };
})();
