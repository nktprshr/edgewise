// Edgewise popup: fetches data for the current tab, analyzes it, and draws the three views.
const IS_EXTENSION = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id && chrome.tabs);
const $ = (id) => document.getElementById(id);

// ---------- small helpers
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtMs(v) { if (v == null) return '–'; return v >= 1000 ? (v / 1000).toFixed(2) + 's' : Math.round(v) + 'ms'; }
function fmtBytes(b) {
  if (!b) return '–';
  if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
  if (b >= 1024) return Math.round(b / 1024) + ' KB';
  return b + ' B';
}
function fileName(u) {
  try { const x = new URL(u); return decodeURIComponent(x.pathname.split('/').filter(Boolean).pop() || x.hostname); }
  catch (e) { return u; }
}

// Settings persist in extension storage (or localStorage in preview mode).
const settings = {
  async get() {
    if (IS_EXTENSION) return (await chrome.storage.local.get('settings')).settings || {};
    try { return JSON.parse(localStorage.getItem('edgewise-settings')) || {}; } catch (e) { return {}; }
  },
  async set(v) {
    if (IS_EXTENSION) return chrome.storage.local.set({ settings: v });
    try { localStorage.setItem('edgewise-settings', JSON.stringify(v)); } catch (e) {}
  },
};

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}

// ---------- data
async function fetchData() {
  if (!IS_EXTENSION) {
    // Opened as a plain web page: show sample data so the UI can be previewed.
    await loadScript('mock.js');
    return { page: window.EDGEWISE_MOCK.page, bg: window.EDGEWISE_MOCK.bg, title: window.EDGEWISE_MOCK.page.title };
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https?:/.test(tab.url || '')) return { unsupported: true };
  const bg = await chrome.runtime.sendMessage({ type: 'getTab', tabId: tab.id }).catch(() => null);
  const page = await chrome.tabs.sendMessage(tab.id, { type: 'collect' }).catch(() => null);
  return { page, bg, title: tab.title, tabId: tab.id };
}

let state = { report: null, data: null, settings: {}, filter: 'slowest', map: null };

async function run() {
  state.settings = await settings.get();
  state.data = await fetchData();
  if (state.data.unsupported) {
    $('host').textContent = 'Nothing to measure here';
    $('pageTitle').textContent = 'Open a normal http(s) web page and click Edgewise again.';
    return;
  }
  if (!state.data.page && !state.data.bg) {
    $('host').textContent = 'No data yet';
    $('pageTitle').textContent = 'Reload the page so Edgewise can watch it load.';
    return;
  }
  state.report = EdgewiseAnalyze.analyze(state.data.page, state.data.bg, state.settings.home);
  render();
}

// ---------- rendering
function render() {
  const r = state.report;
  $('host').textContent = EdgewiseAnalyze.hostOf(r.pageUrl) || 'Edgewise';
  $('pageTitle').textContent = state.data.title || r.pageUrl;

  // Score ring
  const score = r.score;
  $('scoreText').textContent = score == null ? '–' : score;
  const fg = $('ringFg');
  fg.style.stroke = score == null ? '' : EdgewiseScore.color(score);
  requestAnimationFrame(() => { fg.style.strokeDashoffset = 119.4 * (1 - (score || 0) / 100); });

  // Vitals
  const v = r.vitals;
  const vit = [
    ['LCP', 'lcp', fmtMs(v.lcp)], ['FCP', 'fcp', fmtMs(v.fcp)], ['TTFB', 'ttfb', fmtMs(v.ttfb)],
    ['CLS', 'cls', v.cls == null ? '–' : v.cls.toFixed(2)], ['INP', 'inp', fmtMs(v.inp)],
  ];
  $('vitals').innerHTML = vit.map(([label, key, val]) =>
    `<div class="vital ${EdgewiseScore.rating(key, v[key]) || ''}" title="${esc(label)}"><div class="k">${label}</div><div class="v">${esc(val)}</div></div>`).join('');

  renderTimeline(r);
  renderStats(r);
  $('insights').innerHTML = r.insights.map((i) =>
    `<li class="${i.level}"><span class="dot"></span><div><div class="t">${esc(i.title)}</div>${i.detail ? `<div class="d">${esc(i.detail)}</div>` : ''}</div></li>`).join('')
    || '<li class="info"><span class="dot"></span><div>Nothing notable yet.</div></li>';

  $('reqCount').textContent = r.rows.length;
  renderRequests();
  if (document.querySelector('#tab-map.active')) renderMap();
  if (document.querySelector('#tab-paths.active')) renderPaths();

  $('footNote').textContent = state.data.page
    ? 'Measured ' + new Date(state.data.page.collectedAt).toLocaleTimeString()
    : 'Timing details unavailable — reload the page';
}

const PHASES = [
  ['redirect', 'Redirect'], ['dns', 'DNS'], ['tcp', 'TCP'], ['tls', 'TLS'],
  ['wait', 'Server wait'], ['download', 'Download'], ['dom', 'DOM build'], ['load', 'Load event'],
];
function renderTimeline(r) {
  const p = r.nav && r.nav.phases;
  if (!p) { $('timeline').innerHTML = ''; $('timelineLegend').textContent = 'No navigation timing for this page.'; return; }
  const total = PHASES.reduce((a, [k]) => a + (p[k] || 0), 0) || 1;
  $('timeline').innerHTML = PHASES.filter(([k]) => p[k] > 0)
    .map(([k, label]) => `<div style="width:${(100 * p[k] / total).toFixed(2)}%;background:var(--p-${k})" title="${label}: ${fmtMs(p[k])}"></div>`).join('');
  $('timelineLegend').innerHTML = PHASES.filter(([k]) => p[k] > 0)
    .map(([k, label]) => `<span><i style="background:var(--p-${k})"></i>${label} <b>${fmtMs(p[k])}</b></span>`).join('');
}

function renderStats(r) {
  const t = r.totals;
  const protos = Object.entries(t.protocols).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).slice(0, 2).join(' · ') || '–';
  const cdns = [...new Set(r.edges.map((e) => e.cdn).filter(Boolean))];
  const items = [
    [t.requests, 'requests'],
    [fmtBytes(t.bytes), 'transferred'],
    [t.requests ? Math.round(100 * t.cached / t.requests) + '%' : '–', 'from browser cache'],
    [t.thirdPartyHosts, '3rd-party domains'],
    [cdns.length ? cdns.slice(0, 2).join(', ') : 'none seen', 'CDN'],
    [protos, 'protocols'],
    [t.edgeHits + t.edgeMisses ? Math.round(100 * t.edgeHits / (t.edgeHits + t.edgeMisses)) + '%' : '–', 'edge cache hits'],
    [r.nav ? fmtMs(r.nav.loadEvent) : '–', 'fully loaded'],
  ];
  $('stats').innerHTML = items.map(([v, k]) => `<div class="stat"><div class="v">${esc(v)}</div><div class="k">${k}</div></div>`).join('');
}

function renderRequests() {
  const r = state.report;
  let rows = r.rows.slice();
  if (state.filter === 'slowest') rows.sort((a, b) => b.duration - a.duration);
  if (state.filter === 'heaviest') rows.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
  if (state.filter === 'third') rows = rows.filter((x) => x.thirdParty).sort((a, b) => b.duration - a.duration);
  if (state.filter === 'all') rows.sort((a, b) => a.start - b.start);
  rows = rows.slice(0, 80);
  const end = Math.max(1, ...r.rows.map((x) => x.start + x.duration));

  $('reqList').innerHTML = rows.map((x) => {
    const cdn = x.cdn ? `<span class="pill ${x.cdn.cache === 'HIT' ? 'hit' : x.cdn.cache === 'MISS' ? 'miss' : ''}">${esc(x.cdn.cdn)}${x.cdn.pop ? ' ' + esc(x.cdn.pop) : ''}${x.cdn.cache ? ' · ' + esc(x.cdn.cache) : ''}</span>` : '';
    const size = x.opaque && !x.bytes ? 'hidden' : x.cached && !x.bytes ? 'cache' : fmtBytes(x.bytes);
    return `<div class="req" title="${esc(x.url)}">
      <div class="name">${esc(fileName(x.url))}</div><div class="num">${esc(size)}</div><div class="num">${fmtMs(x.duration)}</div>
      <div class="sub"><span class="pill">${esc(x.initiator || '?')}</span>${x.thirdParty ? '<span class="pill tp">3rd party</span>' : ''}${cdn}${x.protocol ? `<span>${esc(x.protocol)}</span>` : ''}<span class="h">${esc(x.host)}</span></div>
      <div class="bar"><span style="left:${(100 * x.start / end).toFixed(2)}%;width:${Math.max(0.5, 100 * x.duration / end).toFixed(2)}%"></span></div>
    </div>`;
  }).join('') || '<div class="empty">No requests captured. Reload the page with Edgewise installed.</div>';
}

// ---------- map
const CDN_COLORS = { Cloudflare: '#f38020', CloudFront: '#8c4fff', Fastly: '#e1283c', Vercel: '#888888', Akamai: '#0099cc', Google: '#34a853' };

function curve(a, b) {
  // A gentle arc between two points, bent sideways by 20% of their distance.
  const [x1, y1] = [a[1], a[0]], [x2, y2] = [b[1], b[0]];
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
  const cx = mx - dy * 0.2, cy = my + dx * 0.2;
  const pts = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40, u = 1 - t;
    pts.push([u * u * y1 + 2 * u * t * cy + t * t * y2, u * u * x1 + 2 * u * t * cx + t * t * x2]);
  }
  return pts;
}

function locateIps(edges) {
  return EdgewiseGeo.locate(edges, state.report.home);
}

async function renderMap() {
  const r = state.report;
  if (state.settings.geo) await locateIps(r.edges);

  if (!state.map) {
    state.map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true }).setView([20, 40], 2);
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const base = dark ? 'World_Dark_Gray_Base' : 'World_Light_Gray_Base';
    L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${base}/MapServer/tile/{z}/{y}/{x}`, {
      attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap', maxZoom: 10,
    }).addTo(state.map);
    state.layer = L.layerGroup().addTo(state.map);
  }
  state.map.invalidateSize();
  state.layer.clearLayers();

  const pts = [];
  const home = r.home;
  if (home) {
    L.marker(home.loc, { icon: L.divIcon({ className: 'home-dot', iconSize: [14, 14] }), zIndexOffset: 1000 })
      .bindTooltip('You' + (home.guessed ? ' (approx.)' : '') + ' · ' + home.city).addTo(state.layer);
    pts.push(home.loc);
  }
  const maxBytes = Math.max(1, ...r.edges.map((e) => e.bytes));
  for (const e of r.edges) {
    if (!e.loc) continue;
    const color = CDN_COLORS[e.cdn] || '#3b6fd8';
    const size = 10 + 10 * Math.sqrt(e.bytes / maxBytes);
    L.marker(e.loc, { icon: L.divIcon({ className: 'edge-dot', iconSize: [size, size], html: `<div style="width:100%;height:100%;border-radius:50%;background:${color}"></div>` }) })
      .bindTooltip(`${esc(e.label)}<br>${e.requests} requests · ${fmtBytes(e.bytes)}`).addTo(state.layer);
    pts.push(e.loc);
    if (home && e.km > 30) {
      L.polyline(curve(home.loc, e.loc), { color, weight: 1.5 + 3 * Math.sqrt(e.bytes / maxBytes), opacity: 0.85, className: 'arc' }).addTo(state.layer);
    }
    // Vercel tells us where the serverless function ran: draw edge → origin.
    const o = e.origin && EdgewisePOPS.get(e.origin);
    if (o && (o[0] !== e.loc[0] || o[1] !== e.loc[1])) {
      L.circleMarker([o[0], o[1]], { radius: 5, color, fillOpacity: 0.3 }).bindTooltip('Origin · ' + o[2]).addTo(state.layer);
      L.polyline(curve(e.loc, [o[0], o[1]]), { color, weight: 1.5, opacity: 0.6, dashArray: '2 6' }).addTo(state.layer);
      pts.push([o[0], o[1]]);
    }
    // Fastly shields: the second cache layer between the edge and the origin.
    const sh = e.shield && EdgewisePOPS.get(e.shield);
    if (sh && (sh[0] !== e.loc[0] || sh[1] !== e.loc[1])) {
      L.circleMarker([sh[0], sh[1]], { radius: 5, color, fillOpacity: 0.3 }).bindTooltip(e.cdn + ' shield · ' + sh[2]).addTo(state.layer);
      L.polyline(curve(e.loc, [sh[0], sh[1]]), { color, weight: 1.5, opacity: 0.6, dashArray: '2 6' }).addTo(state.layer);
      pts.push([sh[0], sh[1]]);
    }
  }
  if (pts.length > 1) state.map.fitBounds(pts, { padding: [24, 24], maxZoom: 5 });
  else if (pts.length === 1) state.map.setView(pts[0], 4);

  // Explain an empty or partial map instead of leaving it blank.
  const notes = [];
  const unplaced = r.edges.filter((e) => !e.loc);
  if (!home) notes.push('Pick your city in "You are in" to draw routes from you.');
  if (unplaced.length && !state.settings.geo) {
    notes.push(`${unplaced.length} server(s) don't say where they are in their headers (e.g. ${unplaced[0].label}). Usually that means no CDN. Turn on "Locate other servers" to place them by IP.`);
  }
  const anycast = r.edges.filter((e) => e.place && e.place.source === 'anycast');
  if (anycast.length) notes.push(`${anycast.length} server(s) are on anycast networks (Google, Cloudflare, Amazon…). Their IPs are registered at a head office (e.g. ${anycast[0].place.registered || 'Mountain View'}), but the same IPs answer from many cities, so you were served from somewhere much closer. They are left off the map rather than drawn in the wrong place.`);
  if (r.edges.some((e) => e.place && e.place.source === 'reverse DNS')) notes.push('Some servers were placed from their DNS names (e.g. bom07s30…1e100.net = Mumbai), which is more accurate than IP geolocation.');
  $('mapNote').hidden = !notes.length;
  $('mapNote').innerHTML = notes.map((n) => `<p>${esc(n)}</p>`).join('');

  $('edges').innerHTML = r.edges.slice(0, 25).map((e) => {
    const where = e.km != null ? `${e.km.toLocaleString()} km away · physics floor ≈ ${e.minRtt.toFixed(1)} ms RTT` : (e.loc ? '' : e.place && e.place.source === 'anycast' ? 'not drawn: anycast location unknown' : 'location unknown');
    const cache = e.hits + e.misses ? ` · cache ${e.hits} hit / ${e.misses} miss` : '';
    const geo = e.place ? ' · ' + esc(EdgewiseGeo.describe(e)) : '';
    const origin = e.origin && EdgewisePOPS.get(e.origin) ? ` · origin ${esc(EdgewisePOPS.get(e.origin)[2])}` : '';
    return `<li><div class="l">${esc(e.label)}</div><div class="d">${e.requests} requests · ${fmtBytes(e.bytes)}${cache}${origin}</div><div class="d">${esc(where)}${geo}</div><div class="d">${esc([...e.hosts].slice(0, 3).join(', '))}</div></li>`;
  }).join('') || '<li class="empty">No server addresses captured yet. Reload the page.</li>';
}

// ---------- paths: how your browser reached each part of the page
async function renderPaths() {
  const r = state.report;
  if (state.settings.geo) await locateIps(r.edges); // place servers that don't name their location
  const placeByIp = new Map();
  r.edges.forEach((e) => { if (e.place) e.ips.forEach((ip) => placeByIp.set(ip, e)); });
  const placeText = (e) => {
    const p = e.place;
    if (p.source === 'anycast') return 'anycast: registered in ' + (p.registered || 'HQ') + ', served nearby';
    return p.city + (p.code ? ' (' + p.code + ')' : '') + (p.approx ? ', approx.' : '') + (p.source === 'reverse DNS' ? ' · via DNS name' : '');
  };

  const you = r.home ? 'You · ' + r.home.city + (r.home.guessed ? ' (approx.)' : '') : 'You';
  const arrow = '<span class="arr">→</span>';
  const cachePill = (c) => (c ? ` <span class="pill ${c === 'HIT' ? 'hit' : c === 'MISS' ? 'miss' : ''}">${esc(c)}</span>` : '');

  const card = (p) => {
    const chain = [`<span class="hop you">${esc(you)}</span>`];
    let firstKm = null;
    if (p.fromBrowserCache) {
      chain.push('<span class="hop cache"><b>Browser cache</b> · no network trip</span>');
    } else if (p.cdn) {
      const color = CDN_COLORS[p.cdn] || 'var(--accent)';
      p.route.forEach((h, i) => {
        const name = h.kind === 'function' ? 'Function' : h.kind === 'shield' ? p.cdn + ' shield' : p.cdn + ' edge';
        let where = h.city ? h.city + ' (' + h.code + ')' : 'location not reported';
        if (i === 0) firstKm = h.km;
        if (i === 0 && !h.city) {
          const e = placeByIp.get([...p.ips][0]);
          if (e) { where = placeText(e); firstKm = e.km; }
        }
        chain.push(`<span class="hop cdn" style="--c:${color}"><b>${esc(name)}</b> · ${esc(where)}${cachePill(h.cache)}</span>`);
      });
      const last = p.route[p.route.length - 1];
      if (!last || last.kind !== 'function') chain.push('<span class="hop origin">origin</span>');
    } else {
      const e = placeByIp.get([...p.ips][0]);
      const where = e ? placeText(e) : 'location unknown';
      if (e) firstKm = e.km;
      chain.push(`<span class="hop direct"><b>Direct server</b>${p.server ? ' · ' + esc(p.server.split(/[\/ ]/)[0]) : ''} · ${esc(where)}</span>`);
    }
    const meta = [
      p.requests + ' request' + (p.requests > 1 ? 's' : ''),
      fmtBytes(p.bytes),
      p.kindList.slice(0, 3).join(', '),
      [...p.protocols].join('/'),
      [...p.ips].slice(0, 2).join(', '),
      firstKm != null ? (firstKm < 50 ? 'in your city' : firstKm.toLocaleString() + ' km') : '',
    ].filter((x) => x && x !== '–');
    return `<div class="path"><div class="ph"><span class="ph-host">${esc(p.host)}</span>${p.isPage ? '<span class="pill">this page</span>' : p.thirdParty ? '<span class="pill tp">3rd party</span>' : ''}</div>
      <div class="chain">${chain.join(arrow)}</div><div class="meta">${esc(meta.join(' · '))}</div></div>`;
  };

  const own = r.paths.filter((p) => !p.thirdParty), third = r.paths.filter((p) => p.thirdParty);
  const cdnSummary = [...new Set(r.paths.filter((p) => p.cdn).map((p) => p.cdn))];
  $('pathsIntro').textContent = r.paths.length
    ? `${r.paths.length} host${r.paths.length > 1 ? 's' : ''} reached · ` + (cdnSummary.length ? 'CDNs: ' + cdnSummary.join(', ') : 'no CDN detected')
      + (state.settings.geo ? '' : ' · turn on "Locate other servers" in Edge map to place direct servers')
    : '';
  $('paths').innerHTML = (own.length ? '<h3>Your site</h3>' + own.map(card).join('') : '')
    + (third.length ? '<h3>Third parties</h3>' + third.slice(0, 30).map(card).join('') : '')
    || '<div class="empty">No requests captured yet. Reload the page.</div>';
}

// ---------- HAR export (HAR 1.2, built from what the extension can see)
function exportHar() {
  const r = state.report;
  const t0 = (state.data.page && state.data.page.timeOrigin) || Date.now();
  const entries = r.rows.map((x) => ({
    startedDateTime: new Date(t0 + (x.start || 0)).toISOString(),
    time: x.duration,
    request: { method: (x.net && x.net.method) || 'GET', url: x.url, httpVersion: x.protocol || '', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1 },
    response: {
      status: x.status || 0, statusText: '', httpVersion: x.protocol || '', cookies: [], redirectURL: '', headersSize: -1,
      headers: Object.entries(x.headers || {}).map(([name, value]) => ({ name, value })),
      content: { size: x.decodedBodySize || 0, mimeType: (x.headers || {})['content-type'] || '' },
      bodySize: x.transferSize == null ? -1 : x.transferSize,
    },
    cache: {}, serverIPAddress: x.ip || undefined,
    timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 0, wait: x.wait == null ? -1 : x.wait, receive: -1 },
    _edgewise: { initiator: x.initiator, thirdParty: x.thirdParty, cdn: x.cdn || null, opaque: !!x.opaque },
  }));
  const har = { log: { version: '1.2', creator: { name: 'Edgewise', version: '0.1.0' },
    pages: [{ startedDateTime: new Date(t0).toISOString(), id: 'page_1', title: r.pageUrl,
      pageTimings: { onContentLoad: r.nav ? r.nav.domContentLoaded : -1, onLoad: r.nav ? r.nav.loadEvent : -1 } }],
    entries: entries.map((e) => ({ pageref: 'page_1', ...e })) } };
  const blob = new Blob([JSON.stringify(har, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (EdgewiseAnalyze.hostOf(r.pageUrl) || 'page') + '.har';
  a.click();
}

// ---------- wiring
document.querySelectorAll('.tabs button[data-tab]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'map' && state.report) renderMap();
  if (b.dataset.tab === 'paths' && state.report) renderPaths();
}));
document.querySelectorAll('#filters button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#filters button').forEach((x) => x.classList.toggle('active', x === b));
  state.filter = b.dataset.f;
  if (state.report) renderRequests();
}));
// The agent lives in Chrome's side panel, because this popup closes (and would stop it) at the first click elsewhere.
let windowId = null;
if (IS_EXTENSION) chrome.windows.getCurrent().then((w) => { windowId = w.id; });
$('openAgent').addEventListener('click', () => {
  if (!IS_EXTENSION) { window.open('../agent/panel.html'); return; }
  chrome.sidePanel.open({ windowId }).then(() => window.close());
});
$('refresh').addEventListener('click', run);
$('exportHar').addEventListener('click', () => state.report && exportHar());
$('demoMode').addEventListener('click', () => {
  if (IS_EXTENSION) { chrome.tabs.create({ url: chrome.runtime.getURL('demo/demo.html') }); window.close(); }
  else location.href = '../demo/demo.html';
});

(async function init() {
  const s = await settings.get();
  const sel = $('homeSelect');
  const cities = new Map();
  for (const [code, p] of Object.entries(EdgewisePOPS.POPS)) if (!cities.has(p[2])) cities.set(p[2], code);
  [...cities.entries()].sort((a, b) => a[0].localeCompare(b[0])).forEach(([city, code]) => {
    const o = document.createElement('option'); o.value = code; o.textContent = city; sel.appendChild(o);
  });
  sel.value = s.home || '';
  $('geoToggle').checked = !!s.geo;
  sel.addEventListener('change', async () => {
    state.settings.home = sel.value || undefined; await settings.set(state.settings);
    if (!state.data || !state.report) return;
    state.report = EdgewiseAnalyze.analyze(state.data.page, state.data.bg, state.settings.home); render(); renderMap();
  });
  $('geoToggle').addEventListener('change', async (ev) => {
    state.settings.geo = ev.target.checked; await settings.set(state.settings);
    if (state.report) renderMap();
  });
  run();
})();
