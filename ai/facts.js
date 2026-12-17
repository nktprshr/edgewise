// Turns an Edgewise report into a short, flat list of named facts. This is everything the model sees.
// No page text, page titles, full URLs or query strings are included: only numbers, host and file names.
(function (root) {
  const round = (v) => (v == null || !isFinite(v) ? null : Math.round(v));
  const pct = (a, b) => (b ? Math.round(100 * a / b) : null);
  const fileName = (u) => { try { return decodeURIComponent(new URL(u).pathname.split('/').filter(Boolean).pop() || '(page)').slice(0, 60); } catch (e) { return null; } };

  function docEdge(report, doc) {
    if (!doc) return null;
    return report.edges.find((e) => (doc.cdn && doc.cdn.pop ? e.key === doc.cdn.cdn + '@' + doc.cdn.pop : doc.ip && e.ips.has(doc.ip))) || null;
  }

  // "What if" estimates are arithmetic, so code does them, not the model.
  // They cover only what can be derived from the measurements, so they are rough and on the low side.
  function whatIf(nav, totals, visitor) {
    const out = {};
    const p = nav && nav.phases;
    // One round trip: the TCP handshake, or on HTTP/3 the combined connection and TLS handshake.
    const roundTrip = p && (p.tcp > 5 ? p.tcp : nav.protocol === 'h3' ? p.tls : 0);
    if (roundTrip > 5) {
      // First byte needs the handshakes plus one round trip for the request itself.
      out['whatif.half_the_latency_saves_ms'] = round(0.5 * (p.tcp + p.tls + Math.min(p.wait, roundTrip)));
    }
    const mbps = visitor && visitor.mbps;
    if (mbps && mbps < 10 && totals.bytes && nav && nav.loadEvent) {
      const transfer = totals.bytes * 8 / (mbps * 1000); // ms
      out['whatif.double_the_speed_saves_ms'] = round(Math.min(transfer, nav.loadEvent - nav.ttfb) / 2);
    }
    return out;
  }

  function build(report, visitor = {}) {
    const { vitals: v, totals: t, nav, rows } = report;
    const p = (nav && nav.phases) || {};
    const doc = rows.find((r) => r.initiator === 'document');
    const edge = docEdge(report, doc);
    const largest = rows.filter((r) => r.bytes > 0).sort((a, b) => b.bytes - a.bytes)[0];
    const failed = rows.filter((r) => r.net && (r.net.error || r.status >= 400));

    const facts = {
      'page.host': doc ? doc.host : null,
      'page.score': report.score,
      'page.first_byte_ms': round(v.ttfb),
      'page.first_paint_ms': round(v.fcp),
      'page.main_content_ms': round(v.lcp),
      'page.layout_shift': v.cls == null ? null : Math.round(v.cls * 100) / 100,
      'page.input_delay_ms': round(v.inp),
      'page.fully_loaded_ms': nav && nav.loadEvent ? round(nav.loadEvent) : null,

      'timeline.redirect_ms': round(p.redirect),
      'timeline.dns_ms': round(p.dns),
      'timeline.tcp_ms': round(p.tcp),
      'timeline.tls_ms': round(p.tls),
      'timeline.server_wait_ms': round(p.wait),
      'timeline.download_ms': round(p.download),
      'timeline.page_build_ms': round(p.dom),

      'server.cdn': doc && doc.net ? (doc.cdn ? doc.cdn.cdn : 'none') : null,
      'server.cdn_cache': doc && doc.cdn ? doc.cdn.cache : null,
      'server.distance_km': edge ? edge.km : null,
      'server.minimum_round_trip_ms': edge && edge.minRtt != null ? Math.round(edge.minRtt * 10) / 10 : null,

      'requests.total': t.requests,
      'requests.total_kb': round(t.bytes / 1024),
      'requests.largest_file': largest ? fileName(largest.url) : null,
      'requests.largest_file_kb': largest ? round(largest.bytes / 1024) : null,
      'requests.render_blocking': t.renderBlocking,
      'requests.old_http1': t.protocols['http/1.1'] || 0,
      'requests.failed': failed.length,
      'third_party.share_of_bytes_pct': pct(t.thirdPartyBytes, t.bytes),
      'third_party.domains': t.thirdPartyHosts,

      'visitor.network_speed_mbps': visitor.mbps,
      'visitor.network_rtt_ms': visitor.rtt,
      'visitor.other_sites_measured': visitor.otherSites,
      'visitor.other_sites_median_first_byte_ms': visitor.otherSitesTtfb,
      'visitor.free_memory_pct': visitor.freeMemoryPct,
      'visitor.cpu_busy_pct': visitor.cpuBusyPct,
      'visitor.open_tabs': visitor.openTabs,
      ...whatIf(nav, t, visitor),
    };
    // Unknown values are left out, so a model that cites one fails the evidence check.
    return Object.fromEntries(Object.entries(facts).filter(([, x]) => x !== null && x !== undefined));
  }

  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

  // The visitor's side: connection, memory, CPU, and how fast *other* sites were in this browser session.
  async function visitor(pageHost) {
    const out = {};
    const c = navigator.connection;
    if (c) {
      if (c.downlink > 0) out.mbps = c.downlink; // Chrome caps this at 10
      if (c.rtt > 0) out.rtt = c.rtt;
    }
    if (typeof chrome === 'undefined' || !chrome.system) return out;
    const cpu = async () => (await chrome.system.cpu.getInfo()).processors.reduce((a, x) => ({ idle: a.idle + x.usage.idle, total: a.total + x.usage.total }), { idle: 0, total: 0 });
    try {
      const m = await chrome.system.memory.getInfo();
      out.freeMemoryPct = pct(m.availableCapacity, m.capacity);
      const a = await cpu();
      await new Promise((r) => setTimeout(r, 500));
      const b = await cpu();
      if (b.total > a.total) out.cpuBusyPct = Math.round(100 * (1 - (b.idle - a.idle) / (b.total - a.total)));
      out.openTabs = (await chrome.tabs.query({})).length;
      const { recent = {} } = await chrome.storage.session.get('recent');
      const others = Object.entries(recent).filter(([h, x]) => h !== pageHost && Date.now() - x.at < 3600e3).map(([, x]) => x.ttfb);
      if (others.length >= 2) { out.otherSites = others.length; out.otherSitesTtfb = round(median(others)); }
    } catch (e) { /* these facts are optional */ }
    return out;
  }

  root.EdgewiseFacts = { build, visitor, median, whatIf };
})(typeof self !== 'undefined' ? self : globalThis);
