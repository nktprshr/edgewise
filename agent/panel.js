// The side panel: takes a question, runs the agent, and draws every query, tool call and result as it happens.
const $ = (id) => document.getElementById(id);
const IN_EXTENSION = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id && chrome.tabs);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const secs = (ms) => (Math.abs(ms) >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms');
const EXAMPLES = [
  'Which trackers slow this page down the most, and how much faster is it without them?',
  'Is this page really slow, or did I just get one bad load?',
  'Tell me when this page takes longer than 5 seconds to load.',
];
const MAX_CHECKS = 200;
let ai = null, controller = null, last = null, page = null;

// ---------- what each result looks like
const DRAW = {
  measure_page: (r) => `<p><b>${secs(r.load_ms.median)}</b> to load (${secs(r.load_ms.fastest)} to ${secs(r.load_ms.slowest)} over ${r.loads} loads)</p><p class="ag-args">${r.requests} requests, ${r.third_party_requests} to other companies</p>`,
  find_trackers: (r) => (r.trackers.length ? `<p><b>${r.trackers.length} trackers</b>, ${r.tracker_requests} requests</p><ul class="ag-list">${r.trackers.slice(0, 6).map((t) => `<li>${esc(t.company)}<span>${esc(t.purpose)} · ${t.requests} request${t.requests === 1 ? '' : 's'}</span></li>`).join('')}</ul>${r.trackers.length > 6 ? `<p class="ag-args">and ${r.trackers.length - 6} more</p>` : ''}` : '<p>No known trackers found</p>'),
  measure_without(r) {
    const a = r.with_trackers_ms.median, b = r.without_trackers_ms.median, w = (v) => Math.round(100 * v / Math.max(a, b));
    return `<div class="ag-compare"><span>With</span><i style="width:${w(a)}%"></i><b>${secs(a)}</b><span>Without</span><i class="without" style="width:${w(b)}%"></i><b>${secs(b)}</b></div>`
      + `<p>${r.clear_difference ? `<b>${secs(Math.abs(r.saved_ms))} ${r.saved_ms > 0 ? 'faster' : 'slower'} without ${r.blocked.length === 1 ? esc(r.blocked[0]) : `these ${r.blocked.length} companies`}</b>` : '<b>Too close to call</b>: normal variation could explain this'}</p>`;
  },
  watch_page: (r) => `<p><b>Watching</b> every ${r.every_minutes} min. Alert over ${secs(r.limit_ms)}, now ${secs(r.load_ms_now)}</p>`,
};
const drawArgs = (args) => Object.entries(args).map(([k, v]) => `${esc(k)}: ${esc(Array.isArray(v) ? v.join(', ') : v)}`).join('<br>');

function onEvent(e) {
  if (e.type === 'query') {
    $('agStatus').textContent = 'Thinking…';
    $('agSteps').insertAdjacentHTML('beforeend', `<li class="ag-query">Query ${e.number} to Gemini: your question${e.results ? ` + ${e.results} earlier tool call${e.results > 1 ? 's' : ''} and result${e.results > 1 ? 's' : ''}` : ''}</li>`);
  }
  if (e.type === 'call') {
    $('agStatus').textContent = `Step ${e.step} of at most ${e.of}: running ${e.name}… Pages load in a background tab, so this can take a minute.`;
    $('agSteps').insertAdjacentHTML('beforeend', `<li class="ag-step" id="step${e.step}"><p>${esc(e.reason)}</p><div class="ag-tool">${esc(e.name)}</div><div class="ag-args">${drawArgs(e.args)}</div></li>`);
  }
  if (e.type === 'result') {
    const bad = !!e.result.error;
    $('step' + e.step).insertAdjacentHTML('beforeend', `<div class="ag-result${bad ? ' bad' : ''}">${bad ? `<p><b>Error:</b> ${esc(e.result.error)}</p><p>${esc(e.result.try_next)}</p>` : DRAW[e.name](e.result)}</div>`
      + `<details><summary>Full result (${(e.ms / 1000).toFixed(1)} s)</summary><pre>${esc(JSON.stringify(e.result, null, 2))}</pre></details>`);
  }
  if (e.type === 'answer') {
    $('agStatus').textContent = '';
    $('agAnswer').hidden = false; $('agText').textContent = e.answer;
    $('agStats').textContent = [e.model, `${e.queries} queries`, `${e.calls} tool calls`, Math.round(e.ms / 1000) + ' s', `${e.usage.input + e.usage.output} tokens`, e.cost == null ? 'price unknown' : '$' + e.cost.toFixed(4)].join(' · ');
  }
  const bottom = $('agAnswer').hidden ? $('agStatus') : $('agStats');
  bottom.scrollIntoView({ block: 'end' });
}

// ---------- the tools' link to Chrome
function makeTools() {
  if (!IN_EXTENSION) return window.EDGEWISE_FAKE_TOOLS; // preview and tests
  const port = chrome.runtime.connect({ name: 'agent' }); // lets background.js tidy up if this panel closes
  const load = EdgewiseLoad.create({ getLog: (tabId) => chrome.runtime.sendMessage({ type: 'getTab', tabId }), onTab: (tabId) => port.postMessage({ tabId }) });
  async function startWatch(w) {
    if (await chrome.notifications.getPermissionLevel() !== 'granted') throw new Error('Chrome notifications are turned off for Edgewise');
    const { watches = {} } = await chrome.storage.local.get('watches');
    const id = Object.keys(watches).find((k) => watches[k].url === w.url) || String(Date.now());
    watches[id] = { ...w, checksLeft: MAX_CHECKS, lastAt: Date.now(), alerts: 0 };
    await chrome.storage.local.set({ watches });
    await chrome.alarms.create('watch:' + id, { periodInMinutes: w.every });
    return watches[id];
  }
  return EdgewiseTools.create({ load, startWatch });
}

async function runAgent() {
  if (controller) { controller.abort(); return; }
  const question = $('agQuestion').value.trim();
  if (!question) { $('agQuestion').focus(); return; }
  controller = new AbortController(); last = null;
  $('agRun').textContent = 'Stop'; $('agExport').hidden = true;
  $('agSteps').innerHTML = ''; $('agAnswer').hidden = true; $('agStats').textContent = '';
  try {
    last = await EdgewiseAgent.run({ question, pageUrl: page, model: ai.models.gemini, key: ai.keys.gemini, tools: makeTools(), signal: controller.signal, onEvent });
  } catch (e) {
    last = e.run || null;
    $('agStatus').innerHTML = e.name === 'AbortError' ? 'Stopped. You can still export the steps so far.' : `<span class="dx-fail">${esc(e.name === 'ProviderError' ? EdgewiseProviders.explain('gemini', e) : e.message)}</span>`;
  }
  controller = null;
  $('agExport').hidden = !(last && last.calls);
  $('agRun').textContent = 'Run agent';
}

function exportLog() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([EdgewiseAgent.toMarkdown(last)], { type: 'text/markdown' }));
  a.download = 'edgewise-agent-' + last.question.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/-$/, '') + '.md';
  a.click();
}

// ---------- the current page, the key and the watches
async function refreshPage() {
  if (!IN_EXTENSION) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let u = null; try { u = new URL(tab.url); } catch (e) { /* no page */ }
  page = u && /^https?:$/.test(u.protocol) ? u.origin + u.pathname : null; // query strings can hold private details
  $('agPage').textContent = page || 'none (open a website, or name one in your question)';
}
async function refreshKey() {
  ai = await EdgewiseAIConfig.load();
  $('agRun').disabled = !ai.keys.gemini;
  $('agHint').textContent = ai.keys.gemini ? 'Sends your question, the page address and the tool results to Google. No page content.' : 'Add a Gemini API key in Settings to use the agent.';
}
async function drawWatches() {
  if (!IN_EXTENSION) return;
  const { watches = {} } = await chrome.storage.local.get('watches'), list = Object.entries(watches);
  $('agWatches').hidden = !list.length;
  $('agWatchList').innerHTML = list.map(([id, w]) => `<li><div>${esc(w.url)}<small class="${w.over ? 'over' : ''}">${w.error ? esc(w.error) : `Last check ${secs(w.lastMs)}, limit ${secs(w.limitMs)}`}</small><small>${new Date(w.lastAt).toLocaleTimeString()} · every ${w.every} min · ${w.alerts || 0} alerts</small></div><button data-id="${esc(id)}">Stop</button></li>`).join('');
}

(async function init() {
  $('agQuestion').value = EXAMPLES[0];
  EXAMPLES.forEach((x) => { const b = document.createElement('button'); b.textContent = x; b.addEventListener('click', () => { $('agQuestion').value = x; }); $('agExamples').appendChild(b); });
  $('agRun').addEventListener('click', runAgent);
  $('agExport').addEventListener('click', exportLog);
  $('agSettings').addEventListener('click', () => (IN_EXTENSION ? chrome.runtime.openOptionsPage() : window.open('../options/options.html')));
  $('agWatchList').addEventListener('click', async (e) => {
    const { id } = e.target.dataset; if (!id) return;
    const { watches = {} } = await chrome.storage.local.get('watches');
    delete watches[id]; await chrome.storage.local.set({ watches }); await chrome.alarms.clear('watch:' + id);
  });
  if (IN_EXTENSION) {
    chrome.tabs.onActivated.addListener(refreshPage);
    chrome.tabs.onUpdated.addListener((_id, change) => { if (change.url || change.status === 'complete') refreshPage(); });
    chrome.storage.local.onChanged.addListener((c) => { if (c.ai) refreshKey(); if (c.watches) drawWatches(); });
  }
  await refreshKey(); await refreshPage(); await drawWatches();
})();
