// Loads pages in a muted background tab and reads how long they took. Used by the agent's tools and by watches.
// Background tabs never draw, so there is no "first paint" here. "Load time" is the browser's own load event:
// the moment the page and everything it asked for at the start had arrived.
(function (root) {
  const TIMEOUT_MS = 45000, SETTLE_MS = 1500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  class LoadError extends Error { constructor(m) { super(m); this.name = 'LoadError'; } }

  // getLog(tabId) returns the network log background.js keeps for a tab. onTab(tabId) reports each tab opened.
  function create({ getLog, onTab }) {
    // Runs go() (navigate or reload), then waits until a *new* page in that tab has finished loading.
    async function finish(tabId, before, go, signal) {
      await go();
      const giveUpAt = Date.now() + TIMEOUT_MS;
      const collect = () => chrome.tabs.sendMessage(tabId, { type: 'collect' }).catch(() => null);
      while (Date.now() < giveUpAt) {
        await sleep(300);
        if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError');
        const log = await getLog(tabId);
        const doc = log && Object.values(log.requests).filter((r) => r.type === 'main_frame').pop();
        if (doc && doc.error && doc.error !== 'net::ERR_ABORTED') throw new LoadError('The page did not load: ' + doc.error.replace('net::', ''));
        const page = await collect();
        if (!page || page.timeOrigin === before || !page.nav || !page.nav.loadEvent) continue;
        await sleep(SETTLE_MS); // let late requests show up in the log
        const last = (await collect()) || page;
        if (doc && doc.status >= 400) throw new LoadError('The site answered with HTTP ' + doc.status);
        const report = EdgewiseAnalyze.analyze(last, await getLog(tabId), null);
        return { origin: last.timeOrigin, loadMs: Math.round(last.nav.loadEvent), firstByteMs: Math.round(last.nav.ttfb), rows: report.rows };
      }
      throw new LoadError('The page had not finished loading after ' + TIMEOUT_MS / 1000 + ' seconds');
    }

    // Opens the tab, does one uncounted warm-up load, then hands over load(blockedDomains).
    // Each counted load is a reload that skips the browser cache, so every load does the same work.
    async function withPage(url, signal, fn) {
      const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
      if (onTab) onTab(tab.id);
      const setBlocked = (domains) => chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [tab.id],
        addRules: domains.length ? [{ id: tab.id, priority: 1, action: { type: 'block' }, condition: { tabIds: [tab.id], requestDomains: domains } }] : [],
      });
      try {
        await chrome.tabs.update(tab.id, { muted: true });
        let last = await finish(tab.id, null, () => chrome.tabs.update(tab.id, { url }), signal);
        return await fn(async (blocked = []) => {
          await setBlocked(blocked);
          last = await finish(tab.id, last.origin, () => chrome.tabs.reload(tab.id, { bypassCache: true }), signal);
          return last;
        });
      } finally {
        await setBlocked([]).catch(() => {});
        await chrome.tabs.remove(tab.id).catch(() => {});
      }
    }
    return { withPage };
  }

  root.EdgewiseLoad = { create, LoadError };
})(typeof self !== 'undefined' ? self : globalThis);
