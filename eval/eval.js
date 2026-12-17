// Runs the saved reports through each model, one at a time, and builds the results table.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const { PROVIDERS, explain } = EdgewiseProviders;
const inExtension = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);
const store = {
  async get() { return inExtension ? (await chrome.storage.local.get('evalRuns')).evalRuns || {} : JSON.parse(localStorage.getItem('edgewise-eval') || '{}'); },
  async set(v) { return inExtension ? chrome.storage.local.set({ evalRuns: v }) : localStorage.setItem('edgewise-eval', JSON.stringify(v)); },
};
let cases = [], runs = {}, ai, controller = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One report through one model. Rate limits wait and try again; that wait isn't counted as model latency.
async function runCase(provider, model, c, enforceSchema, signal) {
  for (let tries = 0; ; tries++) {
    try {
      const r = await EdgewiseDiagnose.run({ provider, model, key: ai.keys[provider], facts: c.facts, enforceSchema, signal });
      const verdict = r.value ? r.value.verdict : null;
      return { id: c.id, expected: c.expected, verdict, success: r.ok && verdict === c.expected, finalValid: r.ok,
        schemaFirst: !['parse', 'schema'].includes(r.attempts[0].stage), validFirst: r.attempts[0].ok, ms: Math.round(r.ms), firstTextMs: Math.round(r.firstTextMs || 0),
        usage: r.usage, cost: r.cost, attempts: r.attempts.map((a) => ({ stage: a.stage, errors: a.errors, reply: a.text })) };
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if ([429, 500, 503, 529].includes(e.status) && tries < 3) { await sleep((e.retryAfter || 15 * (tries + 1)) * 1000); continue; }
      if (e.name !== 'ProviderError') throw e;
      const stop = new Error(explain(provider, e)); stop.setup = true; throw stop;
    }
  }
}

function summarise(run) {
  const rs = run.results, n = rs.length, share = (f) => rs.filter(f).length;
  const costs = rs.map((r) => r.cost);
  return { n, success: share((r) => r.success), schemaFirst: share((r) => r.schemaFirst), validFirst: share((r) => r.validFirst), validFinal: share((r) => r.finalValid),
    latency: EdgewiseFacts.median(rs.map((r) => r.ms)), firstText: EdgewiseFacts.median(rs.map((r) => r.firstTextMs)),
    per1000: costs.some((c) => c == null) ? null : 1000 * costs.reduce((a, b) => a + b, 0) / n };
}
const frac = (a, n) => `${a}/${n} (${Math.round(100 * a / n)}%)`;
const money = (s, run) => (run.provider === 'ollama' ? 'No API cost' : s.per1000 == null ? 'Unknown' : '$' + s.per1000.toFixed(2));
const HEAD = ['Model', 'Success', 'Matches schema, first try', 'All checks, first try', 'All checks, after retry', 'Median latency', 'Cost per 1,000'];
const row = (run) => { const s = summarise(run); return [run.model + (run.enforceSchema ? '' : ' (schema not enforced)'), frac(s.success, s.n), frac(s.schemaFirst, s.n), frac(s.validFirst, s.n), frac(s.validFinal, s.n), (s.latency / 1000).toFixed(1) + ' s', money(s, run)]; };
const finished = () => Object.values(runs).filter((r) => r.results.length);

function markdown() {
  const line = (cells) => '| ' + cells.join(' | ') + ' |';
  const partial = finished().filter((r) => r.results.length < cases.length);
  return [line(HEAD), line(HEAD.map(() => '---')), ...finished().map((r) => line(row(r)))].join('\n')
    + (partial.length ? '\n\nIncomplete: ' + partial.map((r) => `${r.model} ran ${r.results.length} of ${cases.length} reports`).join('; ') : '') + '\n';
}

function draw() {
  const done = finished();
  $('summary').innerHTML = done.length ? `<thead><tr>${HEAD.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${done.map((r) => `<tr>${row(r).map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody>` : '';
  for (const id of ['copy', 'download', 'clear']) $(id).hidden = !done.length;
  $('grid').innerHTML = `<thead><tr><th>Report</th><th>Expected</th>${done.map((r) => `<th>${esc(r.model)}${r.enforceSchema ? '' : ' (not enforced)'}</th>`).join('')}</tr></thead><tbody>`
    + cases.map((c) => `<tr><td>${esc(c.id)}<small>${esc(c.note)}</small></td><td>${c.expected}</td>${done.map((run) => {
      const r = run.results.find((x) => x.id === c.id);
      if (!r) return '<td>–</td>';
      const retry = r.attempts.length > 1 ? `<small title="${esc(r.attempts[0].errors.join('\n'))}">retried: ${r.attempts[0].stage} check${r.finalValid ? '' : ', failed again'}</small>` : '';
      return `<td class="${r.success ? 'yes' : 'no'}">${r.success ? '✓' : '✗'} ${esc(r.verdict || 'no valid reply')}${retry}</td>`;
    }).join('')}</tr>`).join('') + '</tbody>';
}

async function runAll() {
  if (controller) { controller.abort(); return; }
  const chosen = [...document.querySelectorAll('#models input:checked')].map((x) => x.value);
  if (!chosen.length) { $('status').textContent = 'Choose at least one model.'; return; }
  controller = new AbortController();
  $('run').textContent = 'Stop';
  const enforceSchema = $('enforce').checked, problems = [];
  for (const provider of chosen) {
    const model = ai.models[provider], key = model + (enforceSchema ? '' : '#free');
    try {
      if (provider === 'ollama') {
        $('status').textContent = `Loading ${model} into memory…`; // so load time doesn't count against the first report
        await runCase(provider, model, cases[0], enforceSchema, controller.signal);
      }
      const run = { provider, model, enforceSchema, date: new Date().toISOString(), results: [] };
      for (const [i, c] of cases.entries()) {
        $('status').textContent = `${model}: report ${i + 1} of ${cases.length}`;
        run.results.push(await runCase(provider, model, c, enforceSchema, controller.signal));
        runs[key] = run; draw(); await store.set(runs);
      }
    } catch (e) {
      if (e.name === 'AbortError') { problems.push('Stopped.'); break; }
      problems.push(e.message);
    }
  }
  controller = null;
  $('run').textContent = 'Run comparison';
  $('status').textContent = problems.join(' ') || 'Done.';
}

(async () => {
  [cases, runs, ai] = await Promise.all([fetch('cases.json').then((r) => r.json()), store.get(), EdgewiseAIConfig.load()]);
  $('caseCount').textContent = cases.length;
  $('models').innerHTML = Object.entries(PROVIDERS).map(([id]) => { const ok = EdgewiseAIConfig.ready(ai, id);
    return `<label class="check"><input type="checkbox" value="${id}" ${ok ? 'checked' : 'disabled'}> ${esc(ai.models[id])}${ok ? '' : ' (add a key in Settings)'}</label>`; }).join('');
  draw();
  $('run').addEventListener('click', runAll);
  $('copy').addEventListener('click', async () => { await navigator.clipboard.writeText(markdown()); $('status').textContent = 'Table copied.'; });
  $('download').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(runs, null, 1)], { type: 'application/json' }));
    a.download = 'results.json'; a.click();
  });
  $('clear').addEventListener('click', async () => { runs = {}; await store.set(runs); draw(); $('status').textContent = 'Results cleared.'; });
})();
