// Edgewise demo mode: an automatic, narrated walkthrough that can record itself to a video file.
//
// The flow:  title → for each site [open it in a real tab → report → map] → compare → outro
// Narration is generated from the real measurements, shown as captions and (optionally) spoken.
const IS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id && chrome.tabs);
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let opts = null;
let demoTab = null;
let recorder = null, recChunks = [], recStream = null;

// ---------------------------------------------------------------- formatting
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const fmtMs = (v) => (v == null ? '–' : v >= 1000 ? (v / 1000).toFixed(2) + 's' : Math.round(v) + 'ms');
const sayMs = (v) => (v == null ? 'an unknown time' : v >= 1000 ? (v / 1000).toFixed(1) + ' seconds' : Math.round(v) + ' milliseconds');
const fmtBytes = (b) => (!b ? '–' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B');
const km = (n) => Math.round(n).toLocaleString('en-IN');
const hostOf = (u) => EdgewiseAnalyze.hostOf(u).replace(/^www\./, '');

// ---------------------------------------------------------------- stage + captions
function fitStage() {
  const s = Math.min(innerWidth / 1280, innerHeight / 720);
  $('stage').style.transform = `translate(-50%, -50%) scale(${s})`;
}
addEventListener('resize', fitStage);

function show(sceneId) {
  document.querySelectorAll('.scene').forEach((s) => s.classList.toggle('on', s.id === sceneId));
}

function speak(text) {
  if (!opts.speak || !IS_EXT || !chrome.tts) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => resolve();
    chrome.tts.speak(text, {
      rate: 1.0, voiceName: opts.voice || undefined,
      onEvent: (e) => { if (['end', 'interrupted', 'cancelled', 'error'].includes(e.type)) done(); },
    });
    setTimeout(done, 25000); // safety net
  });
}

// Product style: a short punchy title instead of a sentence. *word* is highlighted.
// null = no title, just a beat of silence so the animation can breathe.
function showPunch(text) {
  const el = $('punch');
  el.classList.remove('in');
  void el.offsetWidth; // restart the slide-in animation
  if (!text) return;
  el.innerHTML = esc(text).replace(/\*([^*]+)\*/g, '<em>$1</em>');
  el.classList.add('in');
}
async function punch(text, tabId) {
  if (text == null) { await sleep(1400); return; }
  if (tabId) await chrome.tabs.sendMessage(tabId, { type: 'caption', text, style: 'product' }).catch(() => {});
  else showPunch(text);
  await sleep(Math.min(3200, Math.max(1900, 1300 + text.replace(/\*/g, '').length * 45)));
}

// Show a caption (on the stage, or on a website tab) and wait until it has been read or spoken.
// `short` is the product-style version of the same beat.
async function say(text, tabId = null, short = null) {
  if (opts.style === 'product') return punch(short, tabId);
  if (tabId) await chrome.tabs.sendMessage(tabId, { type: 'caption', text }).catch(() => {});
  else $('caption').textContent = text;
  const readingTime = Math.max(2200, text.split(/\s+/).length * 340);
  if (opts.speak && IS_EXT) await Promise.all([speak(text), sleep(1400)]).then(() => sleep(300));
  else await sleep(readingTime);
}
const clearCaption = () => { $('caption').textContent = ''; showPunch(''); };

// ---------------------------------------------------------------- measuring a real site
function waitForLoad(tabId, timeoutMs = 25000) {
  return new Promise((resolve) => {
    const t = setTimeout(finish, timeoutMs);
    function finish() { clearTimeout(t); chrome.tabs.onUpdated.removeListener(onUpd); resolve(); }
    function onUpd(id, info) { if (id === tabId && info.status === 'complete') finish(); }
    chrome.tabs.onUpdated.addListener(onUpd);
  });
}

async function measureSite(url, index) {
  if (!IS_EXT) return mockSite(index);
  const host = hostOf(url);
  const tab = await chrome.tabs.create({ url, windowId: demoTab.windowId, active: true });
  await waitForLoad(tab.id);
  await sleep(1200); // let the page settle so LCP/CLS are final
  await say((index === 0 ? 'First up: ' : 'Next: ') + host + '.', tab.id, 'Site ' + (index + 1) + ' · *' + host + '*');
  await say('Edgewise is already scoring it. See the number on the toolbar icon.', tab.id, 'Scored live, right on the toolbar ↗');
  const page = await chrome.tabs.sendMessage(tab.id, { type: 'collect' }).catch(() => null);
  const bg = await chrome.runtime.sendMessage({ type: 'getTab', tabId: tab.id }).catch(() => null);
  const info = await chrome.tabs.get(tab.id).catch(() => ({}));
  // Do the slow part (server lookups) while the site is still on screen,
  // and blank the stage so the previous site's map never flashes up.
  const report = EdgewiseAnalyze.analyze(page, bg, opts.home);
  if (opts.geo) await EdgewiseGeo.locate(report.edges, report.home);
  resetStage();
  await chrome.tabs.sendMessage(tab.id, { type: 'caption', text: '' }).catch(() => {});
  await chrome.tabs.update(demoTab.id, { active: true });
  chrome.tabs.remove(tab.id).catch(() => {});
  return { url, host, title: info.title || (page && page.title) || host, report };
}

function resetStage() {
  show('');
  clearCaption();
  if (layer) layer.clearLayers();
}

// Which edge served the HTML document itself?
function docEdge(report) {
  const doc = report.rows.find((r) => r.initiator === 'document');
  if (!doc) return null;
  const key = doc.cdn && doc.cdn.pop ? doc.cdn.cdn + '@' + doc.cdn.pop : doc.ip ? 'ip:' + doc.ip : null;
  const e = report.edges.find((x) => x.key === key) || null;
  if (e) e.serverSoftware = doc.headers['server'] || (/caddy/i.test(doc.headers['via'] || '') ? 'Caddy' : null);
  return e;
}
function edgeCity(e) {
  if (!e) return null;
  if (e.pop && EdgewisePOPS.get(e.pop)) return EdgewisePOPS.get(e.pop)[2];
  return e.city || (e.place && e.place.city) || null; // never the anycast HQ address
}
const orgName = (e) => ((e && e.geo && e.geo.org) || '').replace(/^AS\d+\s+/, '').replace(/\s+(GmbH|Inc\.?|LLC|Ltd\.?|Limited)$/i, '');

// ---------------------------------------------------------------- scenes
async function sceneTitle() {
  if (opts.style === 'product') {
    // Cold open: two lines of text on black, then the logo reveal.
    $('hook1').textContent = 'Page feels slow?';
    $('hook2').textContent = 'Server, network, or the page itself?';
    show('s-hook');
    await sleep(700); $('hook1').classList.add('in');
    await sleep(1800); $('hook2').classList.add('in');
    await sleep(2200);
    show('s-title');
    await sleep(3000);
    return;
  }
  show('s-title');
  await sleep(1200);
  await say('This is Edgewise: one-click page diagnostics for troubleshooters. No DevTools needed.');
  clearCaption();
}

const PHASES = [['redirect', 'Redirect'], ['dns', 'DNS'], ['tcp', 'TCP'], ['tls', 'TLS'], ['wait', 'Server wait'], ['download', 'Download'], ['dom', 'DOM build'], ['load', 'Load event']];

async function sceneReport(site) {
  const r = site.report, v = r.vitals;
  // Fill in
  $('repHost').textContent = site.host;
  $('repTitle').textContent = site.title;
  $('bigScore').textContent = '–';
  const fg = $('bigRingFg');
  fg.style.transition = 'none'; fg.style.strokeDashoffset = 326.7; fg.getBoundingClientRect(); fg.style.transition = '';
  $('repVitals').innerHTML = [['LCP', 'lcp', fmtMs(v.lcp)], ['FCP', 'fcp', fmtMs(v.fcp)], ['TTFB', 'ttfb', fmtMs(v.ttfb)],
    ['CLS', 'cls', v.cls == null ? '–' : v.cls.toFixed(2)], ['INP', 'inp', fmtMs(v.inp)], ['Requests', null, String(r.totals.requests)]]
    .map(([k, key, val]) => `<div class="vt ${key ? EdgewiseScore.rating(key, v[key]) || '' : ''}" data-k="${k}"><div class="k">${k}</div><div class="v">${esc(val)}</div></div>`).join('');

  const p = r.nav && r.nav.phases;
  const total = p ? PHASES.reduce((a, [k]) => a + (p[k] || 0), 0) || 1 : 1;
  $('repTimeline').innerHTML = p ? PHASES.filter(([k]) => p[k] > 0).map(([k]) => `<div data-w="${(100 * p[k] / total).toFixed(2)}" style="background:var(--p-${k})"></div>`).join('') : '';
  $('repLegend').innerHTML = p ? PHASES.filter(([k]) => p[k] > 0).map(([k, l]) => `<span><i style="background:var(--p-${k})"></i>${l} <b>${fmtMs(p[k])}</b></span>`).join('') : 'No navigation timing available.';

  const t = r.totals;
  const cdns = [...new Set(r.edges.map((e) => e.cdn).filter(Boolean))];
  const protos = Object.entries(t.protocols).sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 2).join(' · ') || '–';
  $('repStats').innerHTML = [[fmtBytes(t.bytes), 'transferred'], [t.thirdPartyHosts, '3rd-party domains'],
    [cdns.length ? cdns.slice(0, 2).join(', ') : 'None', 'CDN'], [protos, 'protocols']]
    .map(([val, k]) => `<div class="st"><div class="v">${esc(val)}</div><div class="k">${k}</div></div>`).join('');

  // Pick the insights worth talking about: problems first, then the notable good news.
  const picks = r.insights.filter((i) => i.level !== 'good').slice(0, 3);
  if (picks.length < 3) picks.push(...r.insights.filter((i) => i.level === 'good').slice(0, 3 - picks.length));
  $('repInsights').innerHTML = picks.map((i) => `<li class="${i.level}"><span class="dot"></span><div><div class="t">${esc(i.title)}</div>${i.detail ? `<div class="d">${esc(i.detail)}</div>` : ''}</div></li>`).join('');

  show('s-report');
  await sleep(700);

  // 1. Score
  const score = r.score;
  fg.style.stroke = score == null ? '' : EdgewiseScore.color(score);
  fg.style.strokeDashoffset = 326.7 * (1 - (score || 0) / 100);
  countUp($('bigScore'), score);
  await say(score == null ? site.host + ' did not give Edgewise enough timing data to score.' : site.host + ' scores ' + score + ' out of 100.', null, score == null ? 'Not enough data to score' : 'Score *' + score + '* / 100');

  // 2. Key vitals
  const hl = (names, on) => document.querySelectorAll('#repVitals .vt').forEach((el) => { if (names.includes(el.dataset.k)) el.classList.toggle('hl', on); });
  hl(['LCP', 'TTFB'], true);
  await say('The main content appears after ' + sayMs(v.lcp) + ', and the first byte from the server arrives after ' + sayMs(v.ttfb) + '.', null, 'Content in *' + fmtMs(v.lcp) + '* · first byte *' + fmtMs(v.ttfb) + '*');
  hl(['LCP', 'TTFB'], false);

  // 3. Timeline
  document.querySelectorAll('#repTimeline div').forEach((d) => { d.style.width = d.dataset.w + '%'; });
  if (p) {
    const [bk, bl] = PHASES.slice().sort((a, b) => (p[b[0]] || 0) - (p[a[0]] || 0))[0];
    $('repTimeline').style.boxShadow = '0 0 0 3px var(--accent)';
    await say('Here is where the time goes. The biggest slice is ' + bl.toLowerCase() + ': ' + sayMs(p[bk]) + '.', null, 'Biggest cost: *' + bl + '* · ' + fmtMs(p[bk]));
    $('repTimeline').style.boxShadow = '';
  }

  // 4. Insights, one by one
  const items = document.querySelectorAll('#repInsights li');
  for (let i = 0; i < picks.length; i++) {
    items[i].classList.add('on');
    items[i].style.boxShadow = '0 0 0 2px var(--accent)';
    await say(picks[i].title.replace(/\s*\([^)]*\)/g, '') + '.', null, null);
    items[i].style.boxShadow = '';
  }
  clearCaption();
}

function countUp(el, target) {
  if (target == null) { el.textContent = '–'; return; }
  const t0 = performance.now();
  (function tick(now) {
    const k = Math.min(1, (now - t0) / 1500);
    el.textContent = Math.round(target * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(tick);
  })(t0);
}

// ---------------------------------------------------------------- map scene
const CDN_COLORS = { Cloudflare: '#f38020', CloudFront: '#a77bff', Fastly: '#ff4d61', Vercel: '#cccccc', Akamai: '#29b6f6', Google: '#34a853' };
let map = null, layer = null;

function curve(a, b) {
  const [x1, y1] = [a[1], a[0]], [x2, y2] = [b[1], b[0]];
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
  const cx = mx - dy * 0.2, cy = my + dx * 0.2;
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60, u = 1 - t;
    pts.push([u * u * y1 + 2 * u * t * cy + t * t * y2, u * u * x1 + 2 * u * t * cx + t * t * x2]);
  }
  return pts;
}

function drawArc(points, style, ms = 1400) {
  const line = L.polyline([], style).addTo(layer);
  return new Promise((resolve) => {
    const t0 = performance.now();
    (function step(now) {
      const k = Math.min(1, (now - t0) / ms);
      line.setLatLngs(points.slice(0, Math.max(2, Math.ceil(points.length * k))));
      if (k < 1) requestAnimationFrame(step); else resolve(line);
    })(t0);
  });
}

function dot(loc, color, size, label) {
  const m = L.marker(loc, { icon: L.divIcon({ className: 'edge-dot', iconSize: [size, size], html: `<div style="width:100%;height:100%;border-radius:50%;background:${color}"></div>` }) }).addTo(layer);
  if (label) m.bindTooltip(label, { permanent: true, direction: 'top', offset: [0, -size / 2 - 4], className: 'map-label' }).openTooltip();
  return m;
}

async function sceneMap(site) {
  const r = site.report, home = r.home;
  const main = docEdge(r);
  show('s-map');
  if (!map) {
    map = L.map('demoMap', { zoomControl: false, attributionControl: true, zoomSnap: 0.25, fadeAnimation: true }).setView([25, 60], 2.5);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap', maxZoom: 10,
    }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }
  map.invalidateSize();
  layer.clearLayers();
  map.setView(home ? home.loc : [25, 60], 2.5, { animate: false });

  // Card
  const city = edgeCity(main);
  const via = main ? (main.cdn ? `<b>${esc(main.cdn)}</b> edge` + (main.pop ? ' · ' + esc(main.pop) : '')
    : `<b>No CDN</b>${main.serverSoftware ? ' · ' + esc(main.serverSoftware) : ''}${orgName(main) ? ' · ' + esc(orgName(main)) : ''}`) : 'unknown';
  $('mapCard').innerHTML = `<div class="lab">Where the page came from</div><div class="host">${esc(site.host)}</div>
    ${main && main.km != null ? `<div class="km">${km(main.km)} <small>km</small></div><div class="rtt">${main.km < 50 ? 'Right in your city' : '≥ ' + main.minRtt.toFixed(1) + ' ms round trip, by physics alone'}</div>` :'<div class="rtt">Location not revealed</div>'}
    <div class="via">${city ? 'Served from <b>' + esc(city) + '</b><br>' : ''}${via}</div>`;

  await sleep(600);
  if (home) L.marker(home.loc, { icon: L.divIcon({ className: 'home-dot', iconSize: [20, 20] }), zIndexOffset: 1000 })
    .bindTooltip('You · ' + home.city, { permanent: true, direction: 'left', offset: [-14, 0], className: 'map-label' }).addTo(layer).openTooltip();

  // Fly to show you and the main server, draw the main journey
  if (home && main && main.loc) {
    const color = CDN_COLORS[main.cdn] || '#ffcc4d';
    map.flyToBounds(L.latLngBounds([home.loc, main.loc]).pad(0.15), { paddingTopLeft: [80, 80], paddingBottomRight: [460, 150], duration: 1.6, maxZoom: 6 });
    await sleep(1700);
    if (main.km > 30) await drawArc(curve(home.loc, main.loc), { color, weight: 5, opacity: 0.95, className: 'arc-line' });
    dot(main.loc, color, 20, city || main.label);
    if (main.cdn) {
      await say(site.host + ' is served by ' + main.cdn + ' from ' + (city || 'a nearby edge') + ', ' + km(main.km) + ' kilometres from you.', null, 'Served by ' + main.cdn + ' · *' + (city || main.pop || 'edge') + '*');
      await say(main.km < 50 ? 'That is right here in your city. The speed of light is barely a factor.'
        : 'Light in fibre needs at least ' + main.minRtt.toFixed(1) + ' milliseconds for that round trip.', null,
        main.km < 50 ? '*Right in your city.*' : '*' + km(main.km) + ' km* · ≥ ' + main.minRtt.toFixed(1) + ' ms round trip');
    } else {
      await say('There is no CDN here. Every visitor connects to a single server in ' + (city || 'one place') + ', ' + km(main.km) + ' kilometres away.', null, '*Diagnosis:* no CDN. One server in ' + (city || 'one place') + '.');
      await say('Physics alone adds ' + Math.round(main.minRtt) + ' milliseconds to every round trip. No code can fix the speed of light.', null, '*' + km(main.km) + ' km* · ≥ ' + Math.round(main.minRtt) + ' ms on every round trip');
    }
  } else if (main && main.loc) {
    dot(main.loc, CDN_COLORS[main.cdn] || '#ffcc4d', 20, city || main.label);
    map.flyTo(main.loc, 4, { duration: 1.5 });
    await say(site.host + ' is served from ' + (city || 'this location') + '.', null, 'Served from *' + (city || 'here') + '*');
  } else {
    await say(site.host + ' does not reveal where its server is. Turn on server lookup to place it on the map.', null, 'Server location: *hidden*');
  }

  // Everything else the page pulled in
  const others = r.edges.filter((e) => e !== main && e.loc);
  if (others.length && home) {
    const pts = [home.loc, ...(main && main.loc ? [main.loc] : []), ...others.map((e) => e.loc)];
    map.flyToBounds(L.latLngBounds(pts).pad(0.1), { paddingTopLeft: [80, 80], paddingBottomRight: [460, 150], duration: 1.6, maxZoom: 5 });
    await sleep(1600);
    const maxB = Math.max(1, ...others.map((e) => e.bytes));
    await Promise.all(others.slice(0, 8).map((e) => {
      const color = CDN_COLORS[e.cdn] || '#6d9cff';
      dot(e.loc, color, 12 + 8 * Math.sqrt(e.bytes / maxB));
      return e.km > 30 ? drawArc(curve(home.loc, e.loc), { color, weight: 2 + 2 * Math.sqrt(e.bytes / maxB), opacity: 0.75, dashArray: '6 8' }, 1100) : null;
    }));
    const far = others.filter((e) => e.km > 3000);
    await say('The page also pulls files from ' + others.length + ' other location' + (others.length > 1 ? 's' : '') +
      (far.length ? ', including ' + (edgeCity(far[0]) || 'one') + ', ' + km(far[0].km) + ' kilometres away.' : '.'), null,
      '+' + others.length + ' more location' + (others.length > 1 ? 's' : '') + (far.length ? ' · *' + (edgeCity(far[0]) || '') + '* ' + km(far[0].km) + ' km' : ''));
  }
  clearCaption();
  site.main = main;
}

// ---------------------------------------------------------------- compare + outro
async function sceneCompare(sites) {
  const card = (s) => {
    const m = s.main, v = s.report.vitals;
    return `<div class="cc"><div class="h">${esc(s.host)}</div>
      <div class="r"><span>Score</span><b>${s.report.score ?? '–'}</b></div>
      <div class="r"><span>Server first byte</span><b>${fmtMs(v.ttfb)}</b></div>
      <div class="r"><span>Served from</span><b>${esc(edgeCity(m) || '?')}</b></div>
      <div class="r"><span>Distance</span><b>${m && m.km != null ? km(m.km) + ' km' : '?'}</b></div>
      <div class="r"><span>Physics floor</span><b>${m && m.minRtt != null ? m.minRtt.toFixed(1) + ' ms' : '?'}</b></div>
      <div class="r"><span>CDN</span><b>${esc((m && m.cdn) || 'None')}</b></div></div>`;
  };
  $('cmp').style.gridTemplateColumns = `repeat(${sites.length}, 1fr)`;
  $('cmp').classList.toggle('three', sites.length > 2);
  $('cmp').innerHTML = sites.map(card).join('');
  show('s-compare');
  const cards = document.querySelectorAll('.cc');
  for (const c of cards) { await sleep(450); c.classList.add('on'); }
  await sleep(800);

  const known = sites.map((s, i) => ({ s, i, km: s.main && s.main.km })).filter((x) => x.km != null);
  if (known.length >= 2) {
    known.sort((x, y) => x.km - y.km);
    const near = known[0], far = known[known.length - 1];
    cards[near.i].classList.add('win');
    await say(far.s.host + ' makes a ' + km(far.km) + ' kilometre journey. ' + near.s.host + ' only ' + km(near.km) + '.', null,
      far.s.host + ' *' + km(far.km) + ' km* → ' + near.s.host + ' *' + km(near.km) + ' km*');
    const ratio = far.km / Math.max(near.km, 1);
    if (near.s.main.cdn && near.km < 50) await say('Its CDN edge is right here in your city, so the long journey disappears.', null, '*Edge in your city.* Journey: gone.');
    else if (near.s.main.cdn && ratio >= 2) await say('That is ' + Math.round(ratio) + ' times closer, because a CDN edge sits near you.', null, '*' + Math.round(ratio) + '× closer.* That is what a CDN buys you.');
  } else {
    await say('Different sites, very different journeys across the internet.', null, sites.length + ' sites. *' + sites.length + ' journeys.*');
  }
  clearCaption();
}

async function sceneOutro() {
  show('s-outro');
  await sleep(800);
  await say('Score, timeline, paths and edge map, for any page, in one click.', null, 'Score · timeline · paths · *edge map*');
  await say('That is Edgewise: find out why a page is slow, without opening DevTools.', null, 'Find the *why* behind slow pages.');
  clearCaption();
  await sleep(1500);
}

// ---------------------------------------------------------------- recording
async function startRecording() {
  recStream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'window', frameRate: 30, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: true, systemAudio: 'include', selfBrowserSurface: 'include', surfaceSwitching: 'exclude',
  });
  const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(recStream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  recChunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
  recorder.start(1000);
  recStream.getVideoTracks()[0].addEventListener('ended', () => { if (recorder && recorder.state !== 'inactive') recorder.stop(); });
}

function stopRecording() {
  return new Promise((resolve) => {
    if (!recorder) return resolve(null);
    const finish = () => {
      recStream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(recChunks, { type: 'video/webm' });
      const name = 'edgewise-demo-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.webm';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.click();
      resolve({ name, size: blob.size });
    };
    if (recorder.state === 'inactive') finish(); else { recorder.onstop = finish; recorder.stop(); }
  });
}

// ---------------------------------------------------------------- main
async function start() {
  opts = {
    sites: $('sites').value.split(/\s+/).map((s) => s.trim()).filter(Boolean).map((s) => (/^https?:\/\//.test(s) ? s : 'https://' + s)).slice(0, 3),
    home: $('home').value, voice: $('voice').value, style: $('style').value,
    record: $('record').checked, speak: $('speak').checked, geo: $('geo').checked,
  };
  if (opts.style === 'product') opts.speak = false;
  document.body.classList.toggle('product', opts.style === 'product');
  if (!opts.sites.length) return;
  if (IS_EXT) {
    const s = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({ settings: { ...s, home: opts.home, geo: opts.geo }, demo: opts });
    demoTab = await chrome.tabs.getCurrent();
  }
  if (opts.record) {
    try { await startRecording(); }
    catch (e) { opts.record = false; if (!confirm('Recording was not started (' + e.name + '). Run the demo without recording?')) return; }
  }

  $('setup').hidden = true;
  $('stage').hidden = false;
  fitStage();
  await sleep(800);

  await sceneTitle();
  const sites = [];
  for (let i = 0; i < opts.sites.length; i++) {
    resetStage();
    const site = await measureSite(opts.sites[i], i);
    sites.push(site);
    await sceneReport(site);
    await sceneMap(site);
  }
  if (sites.length >= 2) await sceneCompare(sites);
  await sceneOutro();

  const file = opts.record ? await stopRecording() : null;
  $('stage').hidden = true;
  $('done').hidden = false;
  $('doneMsg').textContent = file
    ? `Saved ${file.name} (${fmtBytes(file.size)}) to your Downloads folder. Upload it straight to YouTube Studio — it accepts .webm files.`
    : 'The demo finished. Turn on "Record to a video file" to save it next time.';
}

// ---------------------------------------------------------------- setup screen
(async function init() {
  const saved = IS_EXT ? (await chrome.storage.local.get(['settings', 'demo'])) : {};
  const settings = saved.settings || {}, last = saved.demo || {};

  const cities = new Map();
  for (const [code, p] of Object.entries(EdgewisePOPS.POPS)) if (!cities.has(p[2])) cities.set(p[2], code);
  [...cities.entries()].sort((a, b) => a[0].localeCompare(b[0])).forEach(([city, code]) => {
    const o = document.createElement('option'); o.value = code; o.textContent = city; $('home').appendChild(o);
  });
  $('home').value = settings.home || 'BLR';
  // Restore the user's own site list, but not the old two-site default from earlier versions.
  const oldDefault = 'https://theschoolof.ai/\nhttps://stackoverflow.com/';
  if (last.sites && last.sites.join('\n') !== oldDefault) $('sites').value = last.sites.join('\n');
  if (settings.geo === false) $('geo').checked = false;
  if (last.style) $('style').value = last.style;
  if (typeof last.record === 'boolean') $('record').checked = last.record;
  const syncStyle = () => {
    const product = $('style').value === 'product';
    $('speak').disabled = product; $('voice').disabled = product;
    $('speak').closest('label').style.opacity = product ? 0.45 : 1;
  };
  $('style').addEventListener('change', syncStyle);
  syncStyle();

  if (IS_EXT && chrome.tts) {
    chrome.tts.getVoices((voices) => {
      voices.filter((v) => /^en/i.test(v.lang || '')).forEach((v) => {
        const o = document.createElement('option'); o.value = v.voiceName; o.textContent = v.voiceName + (v.lang ? ' (' + v.lang + ')' : ''); $('voice').appendChild(o);
      });
      const preferred = last.voice || (voices.find((v) => /Google UK English (Male|Female)|Google US English|Samantha|Daniel/.test(v.voiceName)) || {}).voiceName;
      if (preferred) $('voice').value = preferred;
    });
  }

  $('start').addEventListener('click', start);
  $('again').addEventListener('click', () => location.reload());
})();

// ---------------------------------------------------------------- preview-only sample data
async function mockSite(index) {
  if (!window.EDGEWISE_MOCK) await new Promise((r) => { const s = document.createElement('script'); s.src = '../popup/mock.js'; s.onload = r; document.head.appendChild(s); });
  if (index === 2) {
    const H2 = (h) => ({ type: 'main_frame', method: 'GET', start: 0, end: 1, status: 200, fromCache: false, headers: h, cdn: EdgewiseCDN.detect(h) });
    const doc2 = { ...H2({ server: 'Vercel', 'x-vercel-id': 'bom1::q2q8p-1796971941128-8e84c1b5643c', 'x-vercel-cache': 'HIT', age: '504118', 'content-type': 'text/html', 'content-encoding': 'br' }),
      url: 'https://www.madebycartoonify.com/', ip: '64.29.17.65' };
    const page2 = { url: doc2.url, title: 'Made by Cartoonify (sample data)', collectedAt: Date.now(), timeOrigin: Date.now() - 3000,
      vitals: { lcp: 1400, fcp: 700, ttfb: 180, cls: 0.01, inp: null },
      nav: { protocol: 'h2', transferSize: 22000, decodedBodySize: 90000, phases: { redirect: 0, dns: 18, tcp: 22, tls: 30, wait: 95, download: 40, dom: 260, load: 310 }, ttfb: 180, domContentLoaded: 700, loadEvent: 1100 },
      resources: [] };
    const report2 = EdgewiseAnalyze.analyze(page2, { pageUrl: page2.url, requests: { 1: doc2 } }, opts.home);
    return { url: page2.url, host: 'madebycartoonify.com', title: page2.title, report: report2 };
  }
  if (index === 1) {
    const m = window.EDGEWISE_MOCK;
    const report = EdgewiseAnalyze.analyze(m.page, m.bg, opts.home);
    return { url: m.page.url, host: 'example-news.in', title: m.page.title, report };
  }
  const H = (h) => ({ type: 'script', method: 'GET', start: 0, end: 1, status: 200, fromCache: false, headers: h, cdn: EdgewiseCDN.detect(h) });
  const doc = { ...H({ via: '1.1 Caddy', 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'br' }), url: 'https://theschoolof.ai/', type: 'main_frame', ip: '62.238.25.91' };
  const page = { url: 'https://theschoolof.ai/', title: 'The School of AI (sample data)', collectedAt: Date.now(), timeOrigin: Date.now() - 3000,
    vitals: { lcp: 1850, fcp: 950, ttfb: 690, cls: 0.02, inp: null },
    nav: { protocol: 'h3', transferSize: 30000, decodedBodySize: 111600, phases: { redirect: 0, dns: 24, tcp: 0, tls: 0, wait: 520, download: 140, dom: 310, load: 380 }, ttfb: 690, domContentLoaded: 990, loadEvent: 1420 },
    resources: [] };
  const report = EdgewiseAnalyze.analyze(page, { pageUrl: page.url, requests: { 1: doc } }, opts.home);
  const e = report.edges[0];
  Object.assign(e, { loc: [60.17, 24.94], city: 'Helsinki', geo: { city: 'Helsinki', org: 'AS24940 Hetzner Online GmbH' } });
  e.km = Math.round(EdgewisePOPS.distanceKm(report.home.loc, e.loc)); e.minRtt = EdgewisePOPS.minRttMs(e.km);
  return { url: page.url, host: 'theschoolof.ai', title: page.title, report };
}
