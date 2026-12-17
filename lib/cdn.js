// CDN fingerprinting from response headers.
// Many CDNs leak which edge location (PoP) served you, usually as an airport code:
//   Cloudflare   cf-ray: 8f1c2d3e4a5b6c7d-BLR
//   CloudFront   x-amz-cf-pop: BOM78-P1
//   Fastly       x-served-by: cache-iad-kiad7000041-IAD, cache-maa10230-MAA
//   Vercel       x-vercel-id: bom1::iad1::abcde-123
(function (root) {
  function cacheWord(v) {
    if (!v) return null;
    const s = String(v).toUpperCase();
    if (/REFRESH_?HIT|REVALIDATED/.test(s)) return 'REVALIDATED';
    if (/STALE/.test(s)) return 'STALE';
    if (/HIT/.test(s)) return 'HIT';
    if (/MISS|EXPIRED/.test(s)) return 'MISS';
    if (/BYPASS|DYNAMIC|PASS|PRIVATE/.test(s)) return 'BYPASS';
    return null;
  }

  // For multi-hop headers ("MISS, HIT") the last value is the edge closest to the user.
  function lastPart(v) {
    return String(v).split(',').map((s) => s.trim()).filter(Boolean).pop() || '';
  }

  function detect(h) {
    h = h || {};
    const server = (h['server'] || '').toLowerCase();
    let r = null;

    if (h['cf-ray']) {
      const m = /-([A-Z]{3})$/i.exec(h['cf-ray'].trim());
      r = { cdn: 'Cloudflare', pop: m ? m[1].toUpperCase() : null, cache: cacheWord(h['cf-cache-status']) };
    } else if (h['x-amz-cf-pop'] || /cloudfront/i.test(h['via'] || '') || /cloudfront/i.test(h['x-cache'] || '')) {
      const m = /^([A-Z]{3})/i.exec(h['x-amz-cf-pop'] || '');
      r = { cdn: 'CloudFront', pop: m ? m[1].toUpperCase() : null, cache: cacheWord(h['x-cache']) };
    } else if (h['x-vercel-id']) {
      const m = /^([a-z]{3})\d/i.exec(h['x-vercel-id']);
      const fn = /::([a-z]{3})\d::/i.exec(h['x-vercel-id']);
      r = { cdn: 'Vercel', pop: m ? m[1].toUpperCase() : null, cache: cacheWord(h['x-vercel-cache']),
            origin: fn ? fn[1].toUpperCase() : null };
    } else if (/^cache-/i.test(h['x-served-by'] || '') || h['x-fastly-request-id']) {
      // Fastly lists every cache the request passed through, origin side first:
      //   x-served-by: cache-iad-kiad7000041-IAD, cache-maa10230-MAA   x-cache: MISS, HIT
      // Reversed, that is the path from you: edge (MAA) → shield (IAD) → origin.
      const served = String(h['x-served-by'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      const caches = String(h['x-cache'] || '').split(',').map((s) => s.trim());
      const hops = served.map((s, i) => {
        const m = /-([A-Z]{3})$/i.exec(s);
        return { pop: m ? m[1].toUpperCase() : null, cache: cacheWord(caches[i] || ''), kind: 'cache' };
      }).reverse();
      if (hops[0]) hops[0].kind = 'edge';
      if (hops.length > 1) hops.slice(1).forEach((x) => { x.kind = 'shield'; });
      r = { cdn: 'Fastly', pop: hops[0] ? hops[0].pop : null, cache: hops[0] ? hops[0].cache : cacheWord(lastPart(h['x-cache'] || '')), hops,
            shield: hops[1] ? hops[1].pop : null };
    } else if (/akamai/.test(server) || h['x-akamai-request-id'] || h['akamai-cache-status'] || h['akamai-grn']) {
      r = { cdn: 'Akamai', pop: null, cache: cacheWord(h['akamai-cache-status'] || h['x-cache']) };
    } else if (/bunnycdn/.test(server)) {
      r = { cdn: 'Bunny', pop: null, cache: cacheWord(h['cdn-cache']) };
    } else if (h['x-nf-request-id'] || server === 'netlify') {
      r = { cdn: 'Netlify', pop: null, cache: cacheWord(h['cache-status']) };
    } else if (h['x-azure-ref']) {
      r = { cdn: 'Azure Front Door', pop: null, cache: cacheWord(h['x-cache']) };
    } else if (/^(gws|esf|sffe|google|gse|ghs)/.test(server) || /google/i.test(h['via'] || '')) {
      r = { cdn: 'Google', pop: null, cache: h['age'] ? 'HIT' : null };
    } else if (/varnish/i.test(h['via'] || '') || h['x-cache']) {
      r = { cdn: 'Varnish/Proxy', pop: null, cache: cacheWord(lastPart(h['x-cache'] || '')) };
    }

    if (!r) return null;
    // RFC 9211 Cache-Status and Age as fallbacks
    if (!r.cache && h['cache-status']) r.cache = cacheWord(h['cache-status']);
    if (!r.cache && h['age'] && Number(h['age']) > 0) r.cache = 'HIT';

    // The path through the CDN, starting at the edge nearest you.
    if (!r.hops) r.hops = [{ pop: r.pop, cache: r.cache, kind: 'edge' }];
    if (r.origin) r.hops.push({ pop: r.origin, cache: null, kind: 'function' });
    return r;
  }

  root.EdgewiseCDN = { detect, cacheWord };
})(typeof self !== 'undefined' ? self : globalThis);
