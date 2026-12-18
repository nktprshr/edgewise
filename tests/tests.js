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

  const failed = results.filter(([ok]) => !ok).length;
  document.getElementById('total').textContent = failed ? `${failed} of ${results.length} failed` : `All ${results.length} passed`;
  results.forEach(([ok, name]) => { const li = document.createElement('li'); li.textContent = (ok ? '✓ ' : '✗ ') + name; document.getElementById('out').append(li); });
})();
