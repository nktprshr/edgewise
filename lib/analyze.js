// Turns raw data (page timings + network log) into a report: score, totals, edges and insights.
// Plain rules, no AI. ai/facts.js turns this report into the facts a model gets to see.
(function (root) {
  const S = root.EdgewiseScore, POPS = root.EdgewisePOPS;

  function hostOf(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }

  // Rough "registrable domain": example.co.in → example.co.in, cdn.example.com → example.com
  function siteOf(host) {
    const p = host.split('.');
    if (p.length <= 2) return host;
    const sld = p[p.length - 2];
    const twoLevel = ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu'].includes(sld) && p[p.length - 1].length === 2;
    return p.slice(twoLevel ? -3 : -2).join('.');
  }

  const TEXT_TYPES = /text\/|javascript|json|xml|svg|css/i;

  function analyze(page, bg, homeCode) {
    const pageUrl = (page && page.url) || (bg && bg.pageUrl) || '';
    const pageSite = siteOf(hostOf(pageUrl));
    const vitals = (page && page.vitals) || (bg && bg.vitals) || {};

    // Index network-log entries by URL so we can join them with browser timing entries.
    const net = new Map();
    let docReq = null;
    for (const r of Object.values((bg && bg.requests) || {})) {
      if (r.type === 'main_frame') { docReq = r; continue; }
      if (!net.has(r.url)) net.set(r.url, []);
      net.get(r.url).push(r);
    }

    const rows = [];
    // The HTML document itself
    if (page && page.nav) {
      rows.push({
        url: pageUrl, initiator: 'document', start: 0,
        duration: page.nav.phases ? Object.values(page.nav.phases).slice(0, 6).reduce((a, b) => a + b, 0) : 0,
        transferSize: page.nav.transferSize, decodedBodySize: page.nav.decodedBodySize,
        protocol: page.nav.protocol, opaque: false, renderBlocking: false, wait: page.nav.phases.wait,
        net: docReq,
      });
    } else if (docReq) {
      rows.push({ url: docReq.url, initiator: 'document', start: 0, duration: (docReq.end || docReq.start) - docReq.start, net: docReq });
    }

    if (page && page.resources) {
      for (const res of page.resources) {
        const list = net.get(res.url);
        rows.push({ ...res, net: list && list.length ? list.shift() : null });
      }
    } else if (bg) {
      const t0 = docReq ? docReq.start : 0;
      for (const list of net.values()) for (const r of list) {
        rows.push({ url: r.url, initiator: r.type, start: r.start - t0, duration: (r.end || r.start) - r.start, net: r });
      }
    }

    for (const row of rows) {
      const h = hostOf(row.url);
      row.host = h;
      row.thirdParty = siteOf(h) !== pageSite;
      row.cached = !!(row.net && row.net.fromCache) || (row.transferSize === 0 && !row.opaque && row.decodedBodySize > 0);
      row.cdn = row.net && row.net.cdn;
      row.ip = row.net && row.net.ip;
      row.status = row.net && row.net.status;
      row.headers = (row.net && row.net.headers) || {};
      row.bytes = row.transferSize || Number(row.headers['content-length']) || 0;
    }

    // ---- Totals
    const totals = {
      requests: rows.length,
      bytes: rows.reduce((a, r) => a + (r.bytes || 0), 0),
      thirdPartyBytes: rows.filter((r) => r.thirdParty).reduce((a, r) => a + (r.bytes || 0), 0),
      thirdPartyHosts: new Set(rows.filter((r) => r.thirdParty).map((r) => r.host)).size,
      cached: rows.filter((r) => r.cached).length,
      opaque: rows.filter((r) => r.opaque).length,
      renderBlocking: rows.filter((r) => r.renderBlocking).length,
      protocols: {},
      edgeHits: 0, edgeMisses: 0,
    };
    for (const r of rows) {
      if (r.protocol) totals.protocols[r.protocol] = (totals.protocols[r.protocol] || 0) + 1;
      if (r.cdn && r.cdn.cache === 'HIT') totals.edgeHits++;
      if (r.cdn && r.cdn.cache === 'MISS') totals.edgeMisses++;
    }

    // ---- Edges: group requests by where they were served from
    const edges = new Map();
    for (const r of rows) {
      let key = null, loc = null, label = null;
      if (r.cdn && r.cdn.pop) {
        key = r.cdn.cdn + '@' + r.cdn.pop;
        const p = POPS.get(r.cdn.pop);
        loc = p ? [p[0], p[1]] : null;
        label = r.cdn.cdn + ' · ' + (p ? p[2] : r.cdn.pop) + ' (' + r.cdn.pop + ')';
      } else if (r.ip) {
        key = 'ip:' + r.ip;
        const sw = (r.headers['server'] || '').split(/[\/ ]/)[0] || (/caddy/i.test(r.headers['via'] || '') ? 'Caddy' : '');
        label = (r.cdn ? r.cdn.cdn : 'Direct' + (sw ? ' · ' + sw : '')) + ' · ' + r.ip;
      }
      if (!key) continue;
      if (!edges.has(key)) edges.set(key, { key, label, loc, pop: r.cdn && r.cdn.pop, cdn: r.cdn && r.cdn.cdn,
        ips: new Set(), hosts: new Set(), requests: 0, bytes: 0, hits: 0, misses: 0, origin: null });
      const e = edges.get(key);
      if (r.ip) e.ips.add(r.ip);
      e.hosts.add(r.host);
      e.requests++;
      e.bytes += r.bytes || 0;
      if (r.cdn && r.cdn.cache === 'HIT') e.hits++;
      if (r.cdn && r.cdn.cache === 'MISS') e.misses++;
      if (r.cdn && r.cdn.origin) e.origin = r.cdn.origin;
      if (r.cdn && r.cdn.shield) e.shield = r.cdn.shield;
    }
    const edgeList = [...edges.values()].sort((a, b) => b.bytes - a.bytes || b.requests - a.requests);

    // ---- Where are you? Your chosen city, else guess: the busiest CDN edge is usually nearest.
    let home = null;
    if (homeCode && POPS.get(homeCode)) {
      const p = POPS.get(homeCode);
      home = { code: homeCode, loc: [p[0], p[1]], city: p[2], guessed: false };
    } else {
      const g = edgeList.filter((e) => e.loc).sort((a, b) => b.requests - a.requests)[0];
      if (g) home = { code: g.pop, loc: g.loc, city: POPS.get(g.pop)[2], guessed: true };
    }
    for (const e of edgeList) {
      if (home && e.loc) {
        e.km = Math.round(POPS.distanceKm(home.loc, e.loc));
        e.minRtt = POPS.minRttMs(e.km);
      }
    }

    const paths = buildPaths(rows, pageUrl, home);

    // ---- Insights
    const insights = [];
    const add = (level, title, detail) => insights.push({ level, title, detail });
    const fmtMs = (v) => (v >= 1000 ? (v / 1000).toFixed(2) + ' s' : Math.round(v) + ' ms');
    const fmtKB = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');

    const doc = rows.find((r) => r.initiator === 'document');
    if (vitals.ttfb != null) {
      const docCdn = doc && doc.cdn;
      if (vitals.ttfb > 800) {
        add(vitals.ttfb > 1800 ? 'bad' : 'warn', 'Slow server response: ' + fmtMs(vitals.ttfb) + ' to first byte',
          docCdn && docCdn.cache === 'MISS'
            ? 'The HTML was a ' + docCdn.cdn + ' cache MISS, so the edge had to go back to the origin.'
            : 'Time spent waiting on the server before any HTML arrived.');
      } else {
        add('good', 'Fast first byte: ' + fmtMs(vitals.ttfb), docCdn && docCdn.cache === 'HIT' ? 'HTML served straight from the ' + docCdn.cdn + ' edge cache.' : 'Server responded quickly.');
      }
    }
    if (vitals.lcp != null && S.rating('lcp', vitals.lcp) !== 'good') {
      add(S.rating('lcp', vitals.lcp) === 'poor' ? 'bad' : 'warn', 'Main content appeared late (LCP ' + fmtMs(vitals.lcp) + ')',
        (vitals.lcpElement ? 'Largest element: ' + vitals.lcpElement + '. ' : '') + (vitals.lcpUrl ? 'It loads ' + vitals.lcpUrl.split('/').pop().slice(0, 60) : ''));
    }
    if (vitals.cls > 0.1) add(vitals.cls > 0.25 ? 'bad' : 'warn', 'Page jumps around (CLS ' + vitals.cls.toFixed(2) + ')', 'Elements moved after appearing — often images or ads without reserved space.');

    if (doc && doc.net && !doc.cdn) {
      const sw = doc.headers['server'] || (/caddy/i.test(doc.headers['via'] || '') ? 'Caddy' : 'a web server');
      add('info', 'No CDN in front of this site',
        'The HTML comes straight from ' + sw + (doc.ip ? ' at ' + doc.ip : '') + ', so every visitor connects to that one server wherever it is. Turn on "Locate other servers" in Edge map to see where.');
    } else if (doc && !doc.ip && doc.net) {
      add('info', 'Page came from the browser cache', 'No network connection was made, so there is no server IP. Hard-reload (Shift+Cmd+R) to measure the server.');
    }

    const p = page && page.nav && page.nav.phases;
    if (p) {
      if (p.redirect > 50) add('warn', 'Redirect cost ' + fmtMs(p.redirect), 'Link straight to the final URL to skip a round trip.');
      if (p.dns > 100) add('warn', 'Slow DNS lookup: ' + fmtMs(p.dns), 'Resolver or authoritative DNS is far away or slow.');
      if (p.tls > 150) add('warn', 'Slow TLS handshake: ' + fmtMs(p.tls), 'Consider TLS 1.3 / HTTP/3, or an edge closer to users.');
    }

    const uncompressed = rows.filter((r) => r.net && r.headers['content-type'] && TEXT_TYPES.test(r.headers['content-type'])
      && !r.headers['content-encoding'] && (r.decodedBodySize || r.bytes) > 2048);
    if (uncompressed.length) add('warn', uncompressed.length + ' text file(s) sent without compression',
      uncompressed.slice(0, 3).map((r) => r.url.split('/').pop().slice(0, 40) || r.host).join(', '));

    // Reachability: requests that never completed or came back with an error.
    const failed = rows.filter((r) => r.net && (r.net.error || r.status >= 400));
    if (failed.length) {
      const why = (r) => r.net.error ? r.net.error.replace(/^net::ERR_/, '').replace(/_/g, ' ').toLowerCase() : 'HTTP ' + r.status;
      add(failed.some((r) => r.initiator === 'document' || r.net.error) ? 'bad' : 'warn',
        failed.length + ' request' + (failed.length > 1 ? 's' : '') + ' failed',
        failed.slice(0, 3).map((r) => r.host + ' (' + why(r) + ')').join(', '));
    }

    const h1 = totals.protocols['http/1.1'] || 0;
    if (h1 > 3) add('warn', h1 + ' requests over old HTTP/1.1', 'HTTP/2 and HTTP/3 send many files over one connection.');
    const h3 = totals.protocols['h3'] || 0;
    if (h3 > 0) add('good', h3 + ' requests over HTTP/3 (QUIC)', 'The newest, fastest protocol.');

    const heavy = rows.filter((r) => r.bytes > 500 * 1024).sort((a, b) => b.bytes - a.bytes);
    if (heavy.length) add('warn', heavy.length + ' heavy file(s) over 500 KB',
      heavy.slice(0, 3).map((r) => (r.url.split('/').pop().split('?')[0].slice(0, 30) || r.host) + ' (' + fmtKB(r.bytes) + ')').join(', '));

    if (totals.renderBlocking > 2) add('warn', totals.renderBlocking + ' render-blocking files', 'CSS/JS the browser had to finish before drawing anything.');

    if (totals.bytes > 0 && totals.thirdPartyBytes / totals.bytes > 0.5) {
      add('warn', Math.round(100 * totals.thirdPartyBytes / totals.bytes) + '% of bytes come from third parties',
        totals.thirdPartyHosts + ' other domains: ads, analytics, fonts, widgets.');
    }

    const nearest = edgeList.filter((e) => e.km != null).sort((a, b) => a.km - b.km)[0];
    if (nearest && home) {
      const share = Math.round(100 * nearest.requests / Math.max(1, rows.length));
      add(nearest.km < 500 ? 'good' : 'info', share + '% of requests served from ' + nearest.label,
        nearest.km < 50 ? 'Right in your city.' : nearest.km + ' km from ' + home.city + ' — physics floor ≈ ' + nearest.minRtt.toFixed(1) + ' ms round trip.');
    }
    const far = edgeList.filter((e) => e.km > 5000);
    if (far.length) add('info', far.reduce((a, e) => a + e.requests, 0) + ' requests crossed continents',
      far.map((e) => e.label + ' · ' + e.km.toLocaleString() + ' km').slice(0, 3).join('; '));

    if (totals.edgeHits + totals.edgeMisses > 0) {
      const ratio = totals.edgeHits / (totals.edgeHits + totals.edgeMisses);
      add(ratio >= 0.8 ? 'good' : 'warn', 'CDN cache hit ratio ' + Math.round(ratio * 100) + '%',
        totals.edgeHits + ' hits, ' + totals.edgeMisses + ' misses.');
    }
    if (totals.opaque > 0) add('info', totals.opaque + ' cross-origin requests hide their timing',
      'Those servers don\'t send Timing-Allow-Origin, so sizes and phases show as unknown.');

    const order = { bad: 0, warn: 1, info: 2, good: 3 };
    insights.sort((a, b) => order[a.level] - order[b.level]);

    return { pageUrl, vitals, score: S.overall(vitals), rows, totals, edges: edgeList, paths, home, insights, nav: page && page.nav };
  }

  // ---- Paths: for each host the page used, the route your requests took to reach it.
  const KIND_LABEL = { document: 'page', script: 'scripts', link: 'styles', css: 'from CSS', stylesheet: 'styles', img: 'images', image: 'images',
    font: 'fonts', fetch: 'API calls', xmlhttprequest: 'API calls', beacon: 'beacons', video: 'media', audio: 'media', iframe: 'frames', sub_frame: 'frames' };

  function hopInfo(code, home) {
    const p = code && POPS.get(code);
    const loc = p ? [p[0], p[1]] : null;
    const km = loc && home ? Math.round(POPS.distanceKm(home.loc, loc)) : null;
    return { code, city: p ? p[2] : null, loc, km };
  }

  function buildPaths(rows, pageUrl, home) {
    const pageHost = hostOf(pageUrl);
    const by = new Map();
    for (const r of rows) {
      if (!r.host) continue;
      if (!by.has(r.host)) by.set(r.host, { host: r.host, isPage: r.host === pageHost, thirdParty: r.thirdParty, requests: 0, bytes: 0,
        kinds: {}, ips: new Set(), protocols: new Set(), cdn: null, hops: null, hits: 0, misses: 0, browserCache: 0, server: null });
      const p = by.get(r.host);
      p.requests++;
      p.bytes += r.bytes || 0;
      const k = KIND_LABEL[r.initiator] || r.initiator || 'other';
      p.kinds[k] = (p.kinds[k] || 0) + 1;
      if (r.ip) p.ips.add(r.ip);
      if (r.protocol) p.protocols.add(r.protocol);
      if (r.cached) p.browserCache++;
      if (!p.server && r.headers['server']) p.server = r.headers['server'];
      if (!p.server && /caddy/i.test(r.headers['via'] || '')) p.server = 'Caddy';
      if (r.cdn) {
        p.cdn = r.cdn.cdn;
        // Keep the longest (most detailed) path seen for this host.
        if (!p.hops || (r.cdn.hops || []).length > p.hops.length) p.hops = r.cdn.hops || [];
        if (r.cdn.cache === 'HIT') p.hits++;
        if (r.cdn.cache === 'MISS') p.misses++;
      }
    }
    const list = [...by.values()].map((p) => {
      p.route = (p.hops || []).map((h) => ({ ...h, ...hopInfo(h.pop, home) }));
      p.kindList = Object.entries(p.kinds).sort((a, b) => b[1] - a[1]).map(([k]) => k);
      p.fromBrowserCache = p.requests > 0 && p.browserCache === p.requests;
      return p;
    });
    return list.sort((a, b) => (b.isPage - a.isPage) || (a.thirdParty - b.thirdParty) || (b.bytes - a.bytes) || (b.requests - a.requests));
  }

  root.EdgewiseAnalyze = { analyze, siteOf, hostOf };
})(typeof self !== 'undefined' ? self : globalThis);
