// Locating servers that don't name their location in headers. Only runs when the user turns on
// "Locate other servers". Two sources, best first:
//
//  1. Reverse DNS. Many big networks put an airport code in their server names:
//       142.250.183.3  → bom07s30-in-f3.1e100.net             (Google, Mumbai)
//       142.251.221.206 → pnmaaa-ba-in-f14.1e100.net          (Google, Chennai)
//       18.161.216.70  → server-18-161-216-70.blr50.r.cloudfront.net (CloudFront, Bengaluru)
//     Looked up with DNS-over-HTTPS at cloudflare-dns.com.
//
//  2. GeoIP (ipinfo.io). Fine for ordinary servers, but anycast networks (Google, Cloudflare, Amazon…)
//     announce the same IPs from hundreds of cities, so GeoIP returns where the IPs are *registered*
//     (e.g. Mountain View). Those are labelled, not drawn, and never counted as a distance.
(function (root) {
  const IS_EXT = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);
  const ANYCAST = /cloudflare|google|amazon|akamai|fastly|microsoft|meta|facebook|apple|edgecast|limelight|cdn77|bunny|vercel|netlify/i;
  const POPS = () => root.EdgewisePOPS;

  // ---- reverse DNS
  function ptrName(ip) {
    if (ip.includes(':')) {
      // IPv6: expand to 32 hex digits, reverse them, dot-separate
      let [head, tail] = ip.split('::');
      const h = head ? head.split(':') : [], t = tail !== undefined && tail ? tail.split(':') : [];
      const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
      const hex = groups.map((g) => g.padStart(4, '0')).join('');
      return hex.split('').reverse().join('.') + '.ip6.arpa';
    }
    return ip.split('.').reverse().join('.') + '.in-addr.arpa';
  }

  async function reverseDns(ip) {
    try {
      const res = await fetch('https://cloudflare-dns.com/dns-query?type=PTR&name=' + encodeURIComponent(ptrName(ip)),
        { headers: { accept: 'application/dns-json' } });
      if (!res.ok) return [];
      const j = await res.json();
      return (j.Answer || []).filter((a) => a.type === 12).map((a) => String(a.data).toLowerCase().replace(/\.$/, ''));
    } catch (e) { return []; }
  }

  // Find an airport code inside a server name, for naming schemes we know.
  function popFromName(name) {
    const known = (c) => (c && POPS().get(c.toUpperCase()) ? c.toUpperCase() : null);
    let m;
    if (/\.1e100\.net$/.test(name)) {
      const first = name.split('.')[0];
      if ((m = /^([a-z]{3})\d+s\d+-in-/.exec(first))) return known(m[1]);          // bom07s30-in-f3
      if ((m = /^[a-z]{2}([a-z]{3})[a-z]?-[a-z]{2}-in-/.exec(first))) return known(m[1]); // pnmaaa-ba-in-f14, tzdela-ba-in-f3
    }
    if ((m = /\.([a-z]{3})\d+(?:-[a-z0-9]+)?\.r\.cloudfront\.net$/.exec(name))) return known(m[1]); // ….blr50.r.cloudfront.net
    if ((m = /(?:^|[.-])([a-z]{3})\d{1,3}[.-].*\.(?:fastly\.net|llnw\.net|edgecastcdn\.net)$/.exec(name))) return known(m[1]);
    return null;
  }

  function placeFromPtr(names) {
    const codes = [...new Set(names.map(popFromName).filter(Boolean))];
    if (!codes.length) return null;
    const p = POPS().get(codes[0]);
    return { code: codes[0], loc: [p[0], p[1]], city: p[2], approx: codes.length > 1, alternatives: codes.slice(1), names };
  }

  // ---- GeoIP
  async function geoIp(ip) {
    try {
      const res = await fetch('https://ipinfo.io/' + encodeURIComponent(ip) + '/json');
      if (!res.ok) return null;
      const j = await res.json();
      return { loc: j.loc, city: j.city, country: j.country, org: j.org };
    } catch (e) { return null; }
  }

  async function locate(edges, home) {
    const cache = IS_EXT ? ((await chrome.storage.local.get('geo')).geo || {}) : {};
    for (const e of edges) {
      if (e.place || !e.ips || !e.ips.size) continue;
      if (e.loc && e.pop) continue; // already placed from CDN headers
      const ip = [...e.ips][0];
      let c = cache[ip];
      if (!c || c.v !== 2) {
        const [geo, ptr] = await Promise.all([geoIp(ip), reverseDns(ip)]);
        c = cache[ip] = { v: 2, geo, ptr };
      }
      const org = (c.geo && c.geo.org) || '';
      const anycast = ANYCAST.test(org) || (c.ptr || []).some((n) => /1e100\.net$|cloudfront\.net$/.test(n));
      const fromPtr = placeFromPtr(c.ptr || []);
      const registered = c.geo && c.geo.city ? [c.geo.city, c.geo.country].filter(Boolean).join(', ') : null;
      e.geo = c.geo; // kept for org name
      e.anycast = anycast;

      if (fromPtr) {
        e.place = { source: 'reverse DNS', city: fromPtr.city, code: fromPtr.code, approx: fromPtr.approx, registered: anycast ? registered : null };
        e.loc = fromPtr.loc;
      } else if (c.geo && c.geo.loc && !anycast) {
        const [lat, lon] = c.geo.loc.split(',').map(Number);
        e.place = { source: 'GeoIP', city: registered, approx: false };
        e.loc = [lat, lon];
      } else if (anycast) {
        // Don't pretend: the registered address is not where you were served from.
        e.place = { source: 'anycast', city: null, registered, approx: true };
        e.loc = null;
      }
      e.city = e.place && e.place.city;
      if (home && e.loc) {
        e.km = Math.round(POPS().distanceKm(home.loc, e.loc));
        e.minRtt = POPS().minRttMs(e.km);
      } else { e.km = null; e.minRtt = null; }
    }
    if (IS_EXT) chrome.storage.local.set({ geo: cache });
  }

  // Human-readable "where" for an edge located by this module.
  function describe(e) {
    const p = e && e.place;
    if (!p) return null;
    const org = ((e.geo && e.geo.org) || '').replace(/^AS\d+\s+/, '');
    if (p.source === 'anycast') return `Anycast network${org ? ' (' + org + ')' : ''}: IPs registered in ${p.registered || 'its HQ'}, but you're served from somewhere much closer`;
    if (p.source === 'reverse DNS') return `${p.city} (${p.code}) from the server's DNS name${p.approx ? ', approx.' : ''}${p.registered ? ' · IP registered in ' + p.registered : ''}`;
    return `${p.city}${org ? ' · ' + org : ''} (GeoIP)`;
  }

  root.EdgewiseGeo = { locate, describe, popFromName, ptrName };
})(typeof self !== 'undefined' ? self : globalThis);
