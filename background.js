// Edgewise background service worker.
// Watches every network request per tab (server IP, status, cache, CDN headers)
// and keeps the toolbar badge updated with the page's performance score.
importScripts('lib/score.js', 'lib/cdn.js', 'lib/pops.js', 'lib/analyze.js', 'lib/load.js');

const MAX_REQUESTS_PER_TAB = 600;

// Response headers worth keeping: CDN fingerprints, caching, compression.
const KEEP_HEADERS = new Set([
  'server', 'via', 'age', 'cache-control', 'cache-status', 'content-type', 'content-encoding',
  'content-length', 'x-cache', 'x-cache-hits', 'cf-ray', 'cf-cache-status', 'x-amz-cf-pop',
  'x-amz-cf-id', 'x-served-by', 'x-fastly-request-id', 'x-vercel-id', 'x-vercel-cache',
  'x-nf-request-id', 'x-azure-ref', 'cdn-cache', 'cdn-pullzone', 'x-akamai-request-id',
  'akamai-cache-status', 'akamai-grn','x-github-request-id', 'alt-svc', 'server-timing', 'timing-allow-origin',
]);

// Service workers get shut down when idle, so state is mirrored into session storage.
let tabs = {};
const ready = chrome.storage.session.get('tabs').then((r) => { tabs = r.tabs || {}; });

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.session.set({ tabs }).catch(() => {}), 400);
}

function newTab(url) {
  return { pageUrl: url, startedAt: Date.now(), requests: {}, count: 0, vitals: null };
}

// API keys live in storage.local: keep it out of reach of content scripts, which run inside web pages.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

// How quickly each recent site answered, so Diagnose can tell "this site is slow" from "everything is slow for you".
// Kept for this browser session only. The model gets just the count and the median, never the names.
const ownTabs = new Set(); // tabs opened by the agent or a watch, which say nothing about the user's own browsing
async function rememberSpeed(tab, vitals) {
  if (ownTabs.has(tab.id)) return;
  if (!vitals.ttfb || vitals.cached || tab.incognito) return;
  let host; try { host = new URL(tab.url).hostname; } catch (e) { return; }
  const { recent = {} } = await chrome.storage.session.get('recent');
  recent[host] = { ttfb: Math.round(vitals.ttfb), at: Date.now() };
  const newest = Object.entries(recent).sort((a, b) => b[1].at - a[1].at).slice(0, 20);
  await chrome.storage.session.set({ recent: Object.fromEntries(newest) });
}

const FILTER = { urls: ['http://*/*', 'https://*/*'] };

chrome.webRequest.onBeforeRequest.addListener((d) => {
  if (d.tabId < 0) return;
  ready.then(() => {
    if (d.type === 'main_frame') {
      tabs[d.tabId] = newTab(d.url);
      chrome.action.setBadgeText({ tabId: d.tabId, text: '' });
    }
    const t = tabs[d.tabId] || (tabs[d.tabId] = newTab(d.initiator || ''));
    if (t.count >= MAX_REQUESTS_PER_TAB) return;
    t.count++;
    t.requests[d.requestId] = { url: d.url, type: d.type, method: d.method, start: d.timeStamp };
    save();
  });
}, FILTER);

chrome.webRequest.onCompleted.addListener((d) => {
  if (d.tabId < 0) return;
  ready.then(() => {
    const r = tabs[d.tabId]?.requests[d.requestId];
    if (!r) return;
    const headers = {};
    for (const h of d.responseHeaders || []) {
      const k = h.name.toLowerCase();
      if (KEEP_HEADERS.has(k)) headers[k] = h.value;
    }
    Object.assign(r, {
      end: d.timeStamp,
      ip: d.ip || null,
      status: d.statusCode,
      fromCache: d.fromCache,
      headers,
      cdn: EdgewiseCDN.detect(headers),
    });
    save();
  });
}, FILTER, ['responseHeaders']);

chrome.webRequest.onErrorOccurred.addListener((d) => {
  if (d.tabId < 0) return;
  ready.then(() => {
    const r = tabs[d.tabId]?.requests[d.requestId];
    if (!r) return;
    Object.assign(r, { end: d.timeStamp, error: d.error });
    save();
  });
}, FILTER);

chrome.tabs.onRemoved.addListener((tabId) => {
  ready.then(() => { delete tabs[tabId]; save(); });
});

function setBadge(tabId, vitals) {
  const s = EdgewiseScore.overall(vitals);
  if (s === null) return;
  chrome.action.setBadgeText({ tabId, text: String(s) });
  chrome.action.setBadgeBackgroundColor({ tabId, color: EdgewiseScore.color(s) });
  chrome.action.setBadgeTextColor?.({ tabId, color: '#ffffff' });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'vitals' && sender.tab) {
    ready.then(() => {
      const t = tabs[sender.tab.id];
      if (t) { t.vitals = msg.vitals; save(); }
      setBadge(sender.tab.id, msg.vitals);
      rememberSpeed(sender.tab, msg.vitals);
    });
    return;
  }
  if (msg.type === 'getTab') {
    ready.then(() => reply(tabs[msg.tabId] || null));
    return true; // keep the channel open for the async reply
  }
});

// ---- Agent support

// If the agent's panel closes halfway through a run, close the background tabs it left behind.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'agent') return;
  const opened = new Set();
  port.onMessage.addListener((m) => { opened.add(m.tabId); ownTabs.add(m.tabId); });
  port.onDisconnect.addListener(() => opened.forEach((id) => {
    chrome.tabs.remove(id).catch(() => {});
    chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }).catch(() => {});
  }));
});

// Watches: pages the agent was asked to keep checking. Saved in storage.local, so they survive a restart.
const watchLoader = EdgewiseLoad.create({ getLog: (id) => ready.then(() => tabs[id] || null), onTab: (id) => ownTabs.add(id) });
const getWatches = async () => (await chrome.storage.local.get('watches')).watches || {};

async function checkWatch(id) {
  const w = (await getWatches())[id];
  if (!w) { chrome.alarms.clear('watch:' + id); return; }
  let ms = null, error = null;
  try {
    ms = await watchLoader.withPage(w.url, null, async (go) => {
      const first = (await go()).loadMs;
      // One slow load can be bad luck, so a slow reading has to happen twice before it counts.
      return first > w.limitMs ? Math.min(first, (await go()).loadMs) : first;
    });
  } catch (e) { error = e.message; }

  const watches = await getWatches();
  if (!watches[id]) return; // stopped while we were checking
  const over = ms == null ? w.over : ms > w.limitMs;
  const left = w.checksLeft - 1;
  if (left > 0) watches[id] = { ...w, over, lastMs: ms == null ? w.lastMs : ms, lastAt: Date.now(), error, checksLeft: left, alerts: (w.alerts || 0) + (over && !w.over ? 1 : 0) };
  else { delete watches[id]; chrome.alarms.clear('watch:' + id); }
  await chrome.storage.local.set({ watches });
  if (over && !w.over) {
    chrome.notifications.create('watch:' + id + ':' + Date.now(), { type: 'basic', iconUrl: 'icons/icon128.png', priority: 2,
      title: new URL(w.url).hostname + ' is slow', message: `It took ${(ms / 1000).toFixed(1)} s to load. Your limit is ${(w.limitMs / 1000).toFixed(1)} s.` });
  }
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name.startsWith('watch:')) checkWatch(a.name.slice(6)); });
