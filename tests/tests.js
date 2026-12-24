// Runs in the browser with no API keys: model replies are simulated at the network layer (fetch).
const S = EdgewiseSchema, D = EdgewiseDiagnose, F = EdgewiseFacts;
const results = [];
const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); };
const has = (list, text) => { if (!list.some((x) => x.includes(text))) throw new Error(`no error mentions "${text}": ${JSON.stringify(list)}`); };
async function test(name, fn) { try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name + ': ' + e.message]); } }

const facts = { 'timeline.server_wait_ms': 2800, 'server.cdn_cache': 'MISS', 'visitor.free_memory_pct': 40, 'visitor.cpu_busy_pct': 20, 'visitor.network_rtt_ms': 50, 'visitor.network_speed_mbps': 10 };
const good = () => ({ verdict: 'server', confidence: 'high', summary: 'The server took 2.8 s "to answer".', evidence: ['timeline.server_wait_ms'],
  for_you: { can_fix: false, message: 'It is not you.', actions: [{ action: 'retry_later', why: 'It may be busy.' }] },
  for_owner: [{ fix: 'Cache the HTML.', impact: 'high', evidence: ['server.cdn_cache'] }] });
const check = (change, f = facts) => { const d = good(); change(d); return S.check(JSON.stringify(d), f); };

// A fetch that streams the given text in small, badly placed chunks (including inside a UTF-8 character).
function streaming(body, size = 7) {
  const bytes = new TextEncoder().encode(body); let i = 0;
  return new Response(new ReadableStream({ pull(c) { if (i >= bytes.length) c.close(); else { c.enqueue(bytes.slice(i, i + size)); i += size; } } }));
}
const split = (t) => t.match(/[\s\S]{1,23}/g);
const wire = {
  anthropic: (t) => [{ type: 'message_start', message: { usage: { input_tokens: 100 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
    ...split(t).map((x) => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: x } })), { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 50 } }, { type: 'message_stop' }]
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
  gemini: (t) => split(t).map((x, i, a) => 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: x }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: i === a.length - 1 ? 40 : 1, thoughtsTokenCount: 10 } }) + '\r\n\r\n').join(''),
  ollama: (t) => split(t).map((x) => JSON.stringify({ message: { content: x }, done: false }) + '\n').join('') + JSON.stringify({ message: { content: '' }, done: true, prompt_eval_count: 100, eval_count: 50 }) + '\n',
};
const realFetch = window.fetch;
async function withReplies(provider, replies, fn) {
  const sent = []; let n = 0;
  window.fetch = async (url, o) => { sent.push({ url, headers: o.headers, body: JSON.parse(o.body) }); const r = replies[n++]; return r instanceof Response ? r : streaming(wire[provider](r)); };
  try { return await fn(sent); } finally { window.fetch = realFetch; }
}

(async () => {
  await test('a good reply passes every check', () => eq(check(() => {}).ok, true));
  await test('broken JSON fails the parse check', () => eq(S.check('{"verdict": "ser', facts).stage, 'parse'));
  await test('JSON wrapped in a code fence fails the parse check', () => eq(S.check('```json\n{}\n```', facts).stage, 'parse'));
  await test('an unknown verdict fails the schema check', () => { const r = check((d) => { d.verdict = 'slow website'; }); eq(r.stage, 'schema'); has(r.errors, '$.verdict'); });
  await test('a missing field is named', () => has(check((d) => { delete d.for_you.message; }).errors, '$.for_you.message: missing'));
  await test('an extra field is rejected', () => has(check((d) => { d.mood = 'ok'; }).errors, '$.mood: unexpected field'));
  await test('a wrong type is rejected', () => has(check((d) => { d.for_you.can_fix = 'no'; }).errors, 'expected boolean, got string'));
  await test('null, arrays and text are rejected as the whole reply', () => ['null', '[]', '"hi"'].forEach((t) => eq(S.check(t, facts).stage, 'schema')));
  await test('too much text and too many items are rejected', () => { const r = check((d) => { d.summary = 'x'.repeat(281); d.for_owner = Array(4).fill(d.for_owner[0]); }); has(r.errors, 'the limit is 280'); has(r.errors, 'the limit is 3'); });
  await test('built-in object names are not accepted as facts', () => eq(check((d) => { d.evidence = ['constructor']; }).stage, 'evidence'));
  await test('evidence that is not in the report is rejected', () => { const r = check((d) => { d.evidence = ['page.vibes']; }); eq(r.stage, 'evidence'); has(r.errors, 'page.vibes'); });
  await test('"close tabs" is rejected when memory and CPU are fine', () => has(check((d) => { d.for_you = { can_fix: true, message: 'Close tabs.', actions: [{ action: 'close_tabs', why: 'x' }] }; }).errors, 'close_tabs'));
  await test('"close tabs" is accepted when memory is low', () => eq(check((d) => { d.verdict = 'your_computer'; d.for_you = { can_fix: true, message: 'Close tabs.', actions: [{ action: 'close_tabs', why: 'x' }] }; }, { ...facts, 'visitor.free_memory_pct': 4 }).ok, true));
  await test("Chrome's connection estimate alone doesn't support network advice", () => {
    eq(S.supports({ 'visitor.network_speed_mbps': 1.5, 'visitor.network_rtt_ms': 400 }).network, false);
    eq(S.supports({ 'visitor.network_speed_mbps': 1.5, 'visitor.other_sites_measured': 2, 'visitor.other_sites_median_first_byte_ms': 1500 }).network, false);
    eq(S.supports({ 'visitor.other_sites_measured': 3, 'visitor.other_sites_median_first_byte_ms': 1500 }).network, true);
  });
  await test('blaming the network needs a slow connection', () => has(check((d) => { d.verdict = 'your_network'; }).errors, 'your_network'));
  await test('can_fix must agree with the actions', () => has(check((d) => { d.for_you.can_fix = true; }).errors, 'can_fix is true'));
  await test('the API copy of the schema has no size limits', () => eq(/minLength|maxLength|minItems|maxItems/.test(JSON.stringify(S.forApi(S.SCHEMA))), false));

  await test('partial JSON never throws and ends up complete', () => { const t = JSON.stringify(good()); for (let i = 0; i <= t.length; i++) D.parsePartial(t.slice(0, i)); eq(D.parsePartial(t), good()); });
  await test('partial JSON shows text that is still being written', () => eq(D.parsePartial('{"verdict":"server","summary":"The ser'), { verdict: 'server', summary: 'The ser' }));

  for (const p of ['anthropic', 'gemini', 'ollama']) {
    const bad = JSON.stringify({ ...good(), verdict: 'slow' }), ok = JSON.stringify({ ...good(), summary: 'Café – the server took 2.8 s.' });
    await test(p + ': streams a reply in several updates', () => withReplies(p, [ok], async () => {
      let updates = 0; const r = await D.run({ provider: p, key: 'k', facts, onUpdate: (u) => { if (u.type === 'text') updates++; } });
      eq(r.ok, true); eq(r.value.summary, 'Café – the server took 2.8 s.'); eq(updates > 5, true); eq(r.usage, { input: 100, output: 50 });
    }));
    await test(p + ': retries once and sends the error back', () => withReplies(p, [bad, ok], async (sent) => {
      const r = await D.run({ provider: p, key: 'k', facts });
      eq(r.ok, true); eq(r.attempts.length, 2); eq(sent.length, 2); eq(r.usage, { input: 200, output: 100 });
      eq(JSON.stringify(sent[1].body).includes('is not one of'), true); eq(JSON.stringify(sent[0].body).includes('is not one of'), false);
    }));
    await test(p + ': gives up after the second bad reply', () => withReplies(p, [bad, bad, ok], async (sent) => { const r = await D.run({ provider: p, key: 'k', facts }); eq(r.ok, false); eq(r.value, null); eq(sent.length, 2); }));
  }
  await test('an API error is not treated as a bad reply', () => withReplies('anthropic', [new Response('{"error":{"message":"invalid x-api-key"}}', { status: 401 })], async (sent) => {
    let err; try { await D.run({ provider: 'anthropic', key: 'k', facts }); } catch (e) { err = e; }
    eq(err.status, 401); eq(sent.length, 1);
  }));

  await test('facts contain no full URLs, query strings or page title', () => {
    const m = EDGEWISE_MOCK, f = F.build(EdgewiseAnalyze.analyze(m.page, m.bg, 'BLR'), m.visitor), t = JSON.stringify(f);
    eq(/https?:|\?|sample data/.test(t), false); eq(f['server.cdn'], 'Cloudflare'); eq(f['server.distance_km'], 0); eq(f['timeline.server_wait_ms'], 470);
  });
  await test('the latency estimate halves the round trips before the first byte', () => eq(F.whatIf({ phases: { tcp: 200, tls: 400, wait: 250 } }, { bytes: 0 }, {}), { 'whatif.half_the_latency_saves_ms': 400 }));
  await test('the latency estimate also works over HTTP/3', () => eq(F.whatIf({ protocol: 'h3', phases: { tcp: 0, tls: 192, wait: 184 } }, { bytes: 0 }, {}), { 'whatif.half_the_latency_saves_ms': 188 }));
  await test('the speed estimate is skipped when Chrome only says "10 or more"', () => eq(F.whatIf({ phases: {}, ttfb: 100, loadEvent: 5000 }, { bytes: 1e6 }, { mbps: 10 }), {}));
  await test('every saved report has a known cause that its own facts allow', async () => {
    const cases = await (await fetch('../eval/cases.json')).json();
    cases.forEach((c) => { eq(S.VERDICTS.includes(c.expected), true); const s = S.supports(c.facts); eq([c.id, s.network, s.computer], [c.id, c.expected === 'your_network', c.expected === 'your_computer']); });
  });

  // ---- The agent: tools and loop. Page loads and Gemini's replies are simulated.
  const T = EdgewiseTools, A = EdgewiseAgent, U = 'https://news.example/';
  const row = (host, status = 200) => ({ host, status, thirdParty: host !== 'news.example', bytes: 1024 });
  // A fake browser: `time(blocked, n)` gives the load time of the nth counted load.
  function fakeLoad(time, { leaky = false } = {}) {
    const order = [];
    return { order, withPage: (url, signal, fn) => { let n = 0; return fn(async (blocked = []) => { order.push(blocked.length ? 'without' : 'with');
      return { loadMs: time(blocked, n++), firstByteMs: 100, rows: [row('news.example'), row('static.criteo.net', blocked.includes('criteo.net') && !leaky ? null : 200), row('cdn.taboola.com', blocked.includes('taboola.com') && !leaky ? null : 200), row('widgets.example.org')] }; }); } };
  }
  const why = { reason: 'Testing.' };
  const saysGemini = (parts) => new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 5 } }));
  const callPart = (name, args, id) => ({ functionCall: { id, name, args }, thoughtSignature: 'sig-' + id });
  const runAgent = (tools, more = {}) => A.run({ question: 'Why is it slow?', pageUrl: U, model: 'gemini-3.8-flash', key: 'SECRET-KEY', tools, ...more });

  await test('every tool has a name, a description and a schema that asks for a reason', () => { eq(T.DEFINITIONS.length, 4); T.DEFINITIONS.forEach((d) => { eq([/^[a-z_]+$/.test(d.name), d.description.length > 40, d.parameters.required.includes('reason')], [true, true, true]); }); });
  await test('a difference counts only when the loads do not overlap', () => {
    eq(T.compare([3000, 3100, 3200], [2000, 2100, 2200]).clear_difference, true);
    eq(T.compare([3000, 2100, 3200], [2000, 2150, 2200]).clear_difference, false);
    eq(T.compare([1030, 1031, 1032], [1000, 1001, 1002]).clear_difference, false);
    const slower = T.compare([1000, 1000, 1000], [2000, 2000, 2000]); eq([slower.saved_ms, slower.clear_difference], [-1000, true]);
  });
  await test('web addresses are completed, and other kinds are refused', async () => {
    eq(T.cleanUrl('example.com/a#b'), 'https://example.com/a');
    for (const bad of ['not a url', 'file:///etc/hosts', 'chrome://settings', 'javascript:alert(1)']) eq(!!(await T.create({ load: fakeLoad(() => 1) }).call('measure_page', { ...why, url: bad })).try_next, true);
  });
  await test('trackers are named only from the list', async () => { const r = await T.create({ load: fakeLoad(() => 1000) }).call('find_trackers', { ...why, url: U }); eq(r.trackers.map((t) => t.company), ['Criteo', 'Taboola']); eq(r.unrecognised_third_parties, ['widgets.example.org']); });
  await test('a look-alike domain is not mistaken for a tracker', () => eq([EdgewiseTrackers.find('notcriteo.com'), EdgewiseTrackers.find('x.criteo.com').company], [null, 'Criteo']));
  await test('an experiment needs find_trackers first, then exact company names', async () => {
    const t = T.create({ load: fakeLoad(() => 1000) });
    has([(await t.call('measure_without', { ...why, url: U, companies: ['Criteo'] })).try_next], 'find_trackers');
    await t.call('find_trackers', { ...why, url: U });
    has([(await t.call('measure_without', { ...why, url: U, companies: ['Nope'] })).try_next], 'Criteo, Taboola');
  });
  await test('an experiment takes turns, and blocks only the chosen company', async () => {
    const load = fakeLoad((b) => (b.includes('criteo.net') ? 1000 : 3000)), t = T.create({ load });
    await t.call('find_trackers', { ...why, url: U }); load.order.length = 0;
    const r = await t.call('measure_without', { ...why, url: U, companies: ['Criteo'] });
    eq(load.order, ['with', 'without', 'without', 'with', 'with', 'without']); eq([r.saved_ms, r.saved_pct, r.clear_difference, r.tracker_requests_blocked], [2000, 67, true, 1]);
  });
  await test('an experiment whose block leaked is thrown away', async () => { const t = T.create({ load: fakeLoad(() => 1000, { leaky: true }) }); await t.call('find_trackers', { ...why, url: U }); has([(await t.call('measure_without', { ...why, url: U, companies: ['Criteo'] })).error], 'got past the block'); });
  await test('unknown tools and wrong arguments return an error the model can act on', async () => {
    const t = T.create({ load: fakeLoad(() => 1) });
    has([(await t.call('fly', {})).try_next], 'measure_page'); has([(await t.call('measure_page', { url: U })).error], 'reason: missing');
    has([(await t.call('watch_page', { ...why, url: U, limit_ms: 5, every_minutes: 5 })).error], 'below the minimum');
  });
  await test('watch_page says when the page is already over the limit', async () => { const r = await T.create({ load: fakeLoad(() => 4000), startWatch: async (w) => ({ ...w, checksLeft: 9 }) }).call('watch_page', { ...why, url: U, limit_ms: 3000, every_minutes: 5 }); eq([r.already_over_limit, r.load_ms_now], [true, 4000]); });

  await test('each query carries everything that came before it', () => withReplies('gemini', [
    saysGemini([callPart('find_trackers', { ...why, url: U }, 'a')]), saysGemini([callPart('measure_without', { ...why, url: U, companies: ['Criteo'] }, 'b')]), saysGemini([{ text: 'Criteo costs 2 s.' }]),
  ], async (sent) => {
    const r = await runAgent(T.create({ load: fakeLoad((b) => (b.length ? 1000 : 3000)) }));
    eq(sent.map((s) => s.body.contents.length), [1, 3, 5]); eq([r.answer, r.queries, r.calls], ['Criteo costs 2 s.', 3, 2]);
    const c = sent[2].body.contents; eq(c.slice(0, 3), sent[1].body.contents);
    eq(c[1].parts[0].thoughtSignature, 'sig-a'); eq([c[2].parts[0].functionResponse.id, c[4].parts[0].functionResponse.response.saved_ms], ['a', 2000]);
    eq(r.usage, { input: 300, output: 45 });
  }));
  await test('a failed tool call goes back to the model instead of ending the run', () => withReplies('gemini', [saysGemini([callPart('measure_without', { ...why, url: U, companies: ['Criteo'] }, 'a')]), saysGemini([{ text: 'ok' }])], async (sent) => { await runAgent(T.create({ load: fakeLoad(() => 1) })); has([sent[1].body.contents[2].parts[0].functionResponse.response.try_next], 'find_trackers'); }));
  await test('two tool calls in one reply both get a result', () => withReplies('gemini', [saysGemini([callPart('find_trackers', { ...why, url: U }, 'a'), callPart('measure_page', { ...why, url: U }, 'b')]), saysGemini([{ text: 'ok' }])], async (sent) => { await runAgent(T.create({ load: fakeLoad(() => 1) })); eq(sent[1].body.contents[2].parts.map((p) => p.functionResponse.id), ['a', 'b']); }));
  await test('many tool calls in one reply are cut off at the limit, and each still gets a result', () => withReplies('gemini', [saysGemini([...Array(9)].map((_, i) => callPart('find_trackers', { ...why, url: U }, 'p' + i))), saysGemini([{ text: 'Done.' }])], async (sent) => {
    let ran = 0; const r = await runAgent({ call: async () => { ran++; return { ok: true }; } });
    const back = sent[1].body.contents[2].parts.map((p) => p.functionResponse);
    eq([ran, r.calls, back.length, r.answer], [A.MAX_CALLS, A.MAX_CALLS, 9, 'Done.']); has([back[8].response.error], 'Not run'); eq(sent[1].body.toolConfig.functionCallingConfig.mode, 'NONE');
    has([A.toMarkdown(r)], '`find_trackers` ×' + A.MAX_CALLS);
  }));
  await test('a model that never answers is stopped', () => withReplies('gemini', [...Array(20)].map((_, i) => saysGemini([callPart('find_trackers', { ...why, url: U }, 'n' + i)])), async (sent) => { let m = ''; await runAgent(T.create({ load: fakeLoad(() => 1) })).catch((e) => { m = e.message; }); has([m], 'without answering'); eq(sent.length, A.MAX_QUERIES); }));
  await test('a stopped run can still be exported', () => withReplies('gemini', [saysGemini([callPart('find_trackers', { ...why, url: U }, 'a')])], async () => {
    const c = new AbortController(); let run; await runAgent({ call: async () => { c.abort(); return { seen: 42 }; } }, { signal: c.signal }).catch((e) => { run = e.run; });
    const log = A.toMarkdown(run); has([log], 'stopped before a final answer'); has([log], '"seen": 42');
  }));
  await test('the loop always ends: after the last tool call it must answer', () => withReplies('gemini', [...Array(A.MAX_CALLS)].map((_, i) => saysGemini([callPart('find_trackers', { ...why, url: U }, 'c' + i)])).concat(saysGemini([{ text: 'Out of steps.' }])), async (sent) => {
    const r = await runAgent(T.create({ load: fakeLoad(() => 1) })); eq([sent.length, r.answer], [A.MAX_CALLS + 1, 'Out of steps.']); eq(sent.map((s) => s.body.toolConfig.functionCallingConfig.mode).slice(-2), ['AUTO', 'NONE']);
  }));
  await test('an empty reply is asked for once more, then reported', async () => {
    await withReplies('gemini', [saysGemini([]), saysGemini([{ text: 'Here.' }])], async () => eq((await runAgent(T.create({ load: fakeLoad(() => 1) }))).answer, 'Here.'));
    let m = ''; await withReplies('gemini', [saysGemini([]), saysGemini([])], () => runAgent(T.create({ load: fakeLoad(() => 1) })).catch((e) => { m = e.message; })); has([m], 'stopped without an answer');
  });
  await test('Stop ends the run before the next query', () => withReplies('gemini', [saysGemini([callPart('find_trackers', { ...why, url: U }, 'a')])], async (sent) => { const c = new AbortController(); let n = ''; await runAgent({ call: async () => { c.abort(); return {}; } }, { signal: c.signal }).catch((e) => { n = e.name; }); eq([n, sent.length], ['AbortError', 1]); }));
  await test('the log shows every step and never the API key', () => withReplies('gemini', [saysGemini([callPart('find_trackers', { ...why, url: U }, 'a')]), saysGemini([{ text: 'Two trackers.' }])], async (sent) => {
    const log = A.toMarkdown(await runAgent(T.create({ load: fakeLoad(() => 1) }))); ['## Query 2', '`find_trackers` ×1', 'Testing.', '"company": "Criteo"', '> Two trackers.'].forEach((x) => has([log], x));
    eq([sent[0].headers['x-goog-api-key'], log.includes('SECRET-KEY'), JSON.stringify(sent[0].body).includes('SECRET-KEY')], ['SECRET-KEY', false, false]);
  }));

  const failed = results.filter(([ok]) => !ok).length;
  document.getElementById('total').textContent = failed ? `${failed} of ${results.length} failed` : `All ${results.length} passed`;
  results.forEach(([ok, name]) => { const li = document.createElement('li'); li.textContent = (ok ? '✓ ' : '✗ ') + name; document.getElementById('out').append(li); });
})();
