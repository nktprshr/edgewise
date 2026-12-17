// The Diagnose tab: sends the facts to the chosen model and fills in the answer while it streams.
const EdgewiseDiagnoseView = (() => {
  const P = EdgewiseProviders, D = EdgewiseDiagnose, S = EdgewiseSchema;
  const VERDICT = {
    your_network: ['It\'s your connection', 'warn'], your_computer: ['It\'s your computer', 'warn'],
    server: ['It\'s the site\'s server', 'bad'], distance: ['It\'s the distance', 'bad'], page: ['It\'s the page itself', 'bad'],
    third_party: ['It\'s third parties', 'bad'], healthy: ['Nothing is slow', 'good'],
  };
  const ACTION = { close_tabs: 'Close some tabs or apps', switch_network: 'Try another network', turn_off_vpn: 'Turn off your VPN', retry_later: 'Try again later', none_needed: 'Nothing for you to do' };
  let ai = null, controller = null, facts = null, lastPage = null;

  const factValue = (id) => {
    const v = facts[id];
    if (/_ms$/.test(id)) return fmtMs(v);
    if (/_kb$/.test(id)) return fmtBytes(v * 1024);
    if (/_pct$/.test(id)) return v + '%';
    if (/_km$/.test(id)) return v.toLocaleString() + ' km';
    if (/_mbps$/.test(id)) return (v >= 10 ? '10+' : v) + ' Mbps';
    return String(v);
  };
  const chips = (ids) => (Array.isArray(ids) ? ids : []).map((id) => facts && Object.hasOwn(facts, id)
    ? `<span class="fact" title="${esc(id)}">${esc(id.split('.')[1].replace(/_(ms|kb|pct|km|mbps)$/, '').replace(/_/g, ' '))} <b>${esc(factValue(id))}</b></span>` : '').join('');

  // Draws a complete or half-arrived diagnosis. Everything from the model is escaped.
  function draw(d, done) {
    if (!d || typeof d !== 'object') return '';
    const v = Object.hasOwn(VERDICT, d.verdict) ? VERDICT[d.verdict] : null;
    const you = d.for_you || {}, owner = Array.isArray(d.for_owner) ? d.for_owner : [];
    let h = '';
    if (v) h += `<div class="dx-verdict ${v[1]}">${v[0]}${done ? `<span class="pill">${esc(d.confidence)} confidence</span>` : ''}</div>`;
    if (d.summary) h += `<p class="dx-summary">${esc(d.summary)}</p>`;
    if (done) h += `<div class="facts">${chips(d.evidence)}</div>`;
    if (you.message) {
      h += `<h3>For you</h3><p>${esc(you.message)}</p>`;
      const acts = (Array.isArray(you.actions) ? you.actions : []).filter((a) => a && Object.hasOwn(ACTION, a.action));
      if (acts.length) h += `<ul class="dx-list">${acts.map((a) => `<li><b>${ACTION[a.action]}</b>${a.why ? ' ' + esc(a.why) : ''}</li>`).join('')}</ul>`;
    }
    if (done) {
      const est = [['whatif.half_the_latency_saves_ms', 'On a connection with half the delay, the first byte would arrive'], ['whatif.double_the_speed_saves_ms', 'On a connection twice as fast, the page would load']]
        .filter(([id]) => facts[id] >= 20).map(([id, t]) => `<li>${t} about <b>${fmtMs(facts[id])}</b> sooner.</li>`);
      if (est.length) h += `<ul class="dx-list est">${est.join('')}</ul><p class="dx-note">Estimates calculated by Edgewise, not the model.</p>`;
    }
    const fixes = owner.filter((f) => f && f.fix);
    if (fixes.length) h += `<h3>For the site owner</h3><ul class="dx-list">${fixes.map((f) => `<li>${esc(f.fix)}${done ? ` <span class="pill">${esc(f.impact)} impact</span><div class="facts">${chips(f.evidence)}</div>` : ''}</li>`).join('')}</ul>`;
    return h;
  }

  function log(html, cls = '') { $('dxLog').insertAdjacentHTML('beforeend', `<li class="${cls}">${html}</li>`); }

  function refreshReady() {
    const ok = EdgewiseAIConfig.ready(ai, ai.provider);
    $('dxRun').disabled = !ok;
    $('dxHint').textContent = !ok ? 'Add an API key in Settings to use this model.'
      : ai.provider === 'ollama' ? 'The model runs on this computer, so the report stays here.'
        : `Sends measurements and file names to ${ai.provider === 'gemini' ? 'Google' : 'Anthropic'}. No page content or full URLs.`;
  }

  async function diagnose() {
    if (controller) { controller.abort(); return; }
    if (!state.report) return;
    const { provider } = ai, button = $('dxRun');
    controller = new AbortController();
    button.textContent = 'Stop';
    $('dxLog').innerHTML = ''; $('dxResult').innerHTML = ''; $('dxRaw').textContent = ''; $('dxStats').textContent = '';
    $('dxDetails').hidden = false;
    $('dxStatus').textContent = 'Reading your connection and computer…';
    try {
      if (state.settings.geo) await locateIps(state.report.edges);
      const visitor = IS_EXTENSION ? await EdgewiseFacts.visitor(EdgewiseAnalyze.hostOf(state.report.pageUrl)) : window.EDGEWISE_MOCK.visitor || {};
      facts = EdgewiseFacts.build(state.report, visitor);
      $('dxFacts').textContent = JSON.stringify(facts, null, 2);
      const r = await D.run({
        provider, model: ai.models[provider], key: ai.keys[provider], facts,
        signal: controller.signal,
        onUpdate(u) {
          if (u.type === 'start') { $('dxStatus').textContent = u.attempt === 1 ? `Asking ${P.PROVIDERS[provider].label}…` : 'Retrying with the errors included…'; }
          if (u.type === 'text') { $('dxStatus').textContent = 'Receiving the answer…'; $('dxRaw').textContent = u.text; $('dxResult').innerHTML = draw(D.parsePartial(u.text), false); }
          if (u.type === 'invalid') {
            $('dxRaw').textContent = u.text;
            log(`<b>Reply ${u.attempt} failed the ${u.stage === 'parse' ? 'JSON' : u.stage} check</b><ul>${u.errors.slice(0, 4).map((e) => `<li><code>${esc(e)}</code></li>`).join('')}</ul>`, 'bad');
          }
          if (u.type === 'valid') log(`<b>Reply ${u.attempt} is valid</b>: JSON, schema and evidence checks passed`, 'good');
        },
      });
      $('dxStatus').textContent = '';
      $('dxResult').innerHTML = r.ok ? draw(r.value, true)
        : '<p class="dx-fail">The model sent two replies that failed validation, so Edgewise isn\'t showing its answer. Try again or choose another model.</p>';
      $('dxStats').textContent = [ai.models[provider], (r.ms / 1000).toFixed(1) + ' s', 'first words ' + ((r.firstTextMs || 0) / 1000).toFixed(1) + ' s',
        `${r.usage.input + r.usage.output} tokens`, provider === 'ollama' ? 'no API cost' : r.cost == null ? 'price unknown' : '$' + r.cost.toFixed(5)].join(' · ');
    } catch (e) {
      $('dxStatus').textContent = '';
      $('dxResult').innerHTML = e.name === 'AbortError' ? '<p class="dx-note">Stopped.</p>' : `<p class="dx-fail">${esc(e.name === 'ProviderError' ? P.explain(provider, e) : e.message)}</p>`;
    }
    controller = null;
    button.textContent = 'Diagnose again';
  }

  function saveReport() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ id: facts['page.host'], expected: 'FILL_IN', note: 'Saved from a real page', facts }, null, 2)], { type: 'application/json' }));
    a.download = 'edgewise-report.json';
    a.click();
  }

  async function init() {
    ai = await EdgewiseAIConfig.load();
    $('dxModel').innerHTML = Object.entries(P.PROVIDERS).map(([id, p]) => `<option value="${id}">${esc(p.label)}</option>`).join('');
    $('dxModel').value = ai.provider;
    refreshReady();
    $('dxModel').addEventListener('change', async () => { ai.provider = $('dxModel').value; refreshReady(); await EdgewiseAIConfig.save(ai); });
    $('dxRun').addEventListener('click', diagnose);
    $('dxSave').addEventListener('click', saveReport);
    const open = (path) => (IS_EXTENSION ? chrome.tabs.create({ url: chrome.runtime.getURL(path) }) : window.open('../' + path));
    $('dxSettings').addEventListener('click', () => open('options/options.html'));
    $('dxEval').addEventListener('click', () => open('eval/eval.html'));
  }

  return { init, draw };
})();
