// One small streaming client per provider, behind the same function:
//   stream(provider, { model, key, system, messages, schema, baseUrl, signal, onText })
//     -> { text, usage: { input, output } }
// Plain fetch is used because this extension has no build step and Chrome forbids loading SDKs from a CDN.
(function (root) {
  class ProviderError extends Error {
    constructor(message, status, retryAfter) { super(message); this.name = 'ProviderError'; this.status = status; this.retryAfter = retryAfter; }
  }

  // Prices in USD per million tokens, from each provider's pricing page on 2026-12-17.
  const PROVIDERS = {
    ollama: { label: 'Local (Ollama)', model: 'qwen3.5:4b-q4_K_M', baseUrl: 'http://localhost:11434', needsKey: false },
    gemini: { label: 'Gemini Flash', model: 'gemini-3.8-flash', baseUrl: 'https://generativelanguage.googleapis.com', needsKey: true },
    anthropic: { label: 'Claude Haiku', model: 'claude-haiku-5-5', baseUrl: 'https://api.anthropic.com', needsKey: true },
  };
  const PRICES = {
    // Google's price doubles on 2027-01-01.
    'gemini-3.8-flash': Date.now() < Date.UTC(2027, 0, 1) ? { input: 0.75, output: 3.75 } : { input: 1.50, output: 7.50 },
    'gemini-3.5-flash-lite': { input: 0.30, output: 2.50 },
    'claude-haiku-5-5': { input: 0.10, output: 0.50 }, // prompts up to 100K tokens
    'claude-haiku-4-5': { input: 1.00, output: 5.00 },
  };
  function cost(provider, model, usage) {
    if (provider === 'ollama') return 0;
    const p = PRICES[model];
    return p ? (usage.input * p.input + usage.output * p.output) / 1e6 : null;
  }

  // Yields one line at a time from a streaming response, even when a line is split across network chunks.
  async function* lines(res) {
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      const parts = buf.split(/\r?\n/);
      buf = parts.pop();
      yield* parts;
      if (done) { if (buf) yield buf; return; }
    }
  }
  async function* sse(res) {
    for await (const line of lines(res)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
  }

  async function post(url, headers, body, signal) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new ProviderError('Could not reach ' + new URL(url).host + '. Check that it is running and that you are online.', 0);
    }
    if (res.ok) return res;
    let detail = '';
    try { const j = await res.json(); detail = (j.error && (j.error.message || j.error)) || ''; } catch (e) { /* no JSON body */ }
    throw new ProviderError(String(detail || res.statusText || 'Request failed').slice(0, 300), res.status, Number(res.headers.get('retry-after')) || null);
  }

  const clients = {
    async anthropic(o) {
      const res = await post(o.baseUrl + '/v1/messages', {
        'x-api-key': o.key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true',
      }, {
        model: o.model, max_tokens: 8000, stream: true, system: o.system, messages: o.messages,
        ...(/haiku-4-5/.test(o.model) ? (o.schema ? { output_config: { format: { type: 'json_schema', schema: o.schema } } } : {})
          : { output_config: { effort: 'low', ...(o.schema ? { format: { type: 'json_schema', schema: o.schema } } : {}) } }),
      }, o.signal);
      const usage = { input: 0, output: 0 };
      let stop = null;
      for await (const ev of sse(res)) {
        if (ev.type === 'message_start') {
          const u = ev.message.usage || {};
          usage.input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        }
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') o.emit(ev.delta.text);
        if (ev.type === 'message_delta') { stop = ev.delta.stop_reason; if (ev.usage) usage.output = ev.usage.output_tokens || usage.output; }
        if (ev.type === 'error') throw new ProviderError(ev.error.message, 500);
      }
      if (stop === 'refusal') throw new ProviderError('The model declined this request.', 200);
      return usage;
    },

    async gemini(o) {
      const res = await post(`${o.baseUrl}/v1beta/models/${encodeURIComponent(o.model)}:streamGenerateContent?alt=sse`, { 'x-goog-api-key': o.key }, {
        systemInstruction: { parts: [{ text: o.system }] },
        contents: o.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: {
          maxOutputTokens: 8000,
          thinkingConfig: { thinkingLevel: 'LOW' },
          ...(o.schema ? { responseMimeType: 'application/json', responseJsonSchema: o.schema } : {}),
        },
      }, o.signal);
      const usage = { input: 0, output: 0 };
      for await (const ev of sse(res)) {
        if (ev.error) throw new ProviderError(ev.error.message, ev.error.code);
        if (ev.promptFeedback && ev.promptFeedback.blockReason) throw new ProviderError('Gemini blocked this request: ' + ev.promptFeedback.blockReason, 200);
        const parts = (ev.candidates && ev.candidates[0] && ev.candidates[0].content && ev.candidates[0].content.parts) || [];
        for (const p of parts) if (p.text && !p.thought) o.emit(p.text);
        const u = ev.usageMetadata; // running totals, and thinking is billed as output
        if (u) { usage.input = u.promptTokenCount || usage.input; usage.output = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0); }
      }
      return usage;
    },

    async ollama(o) {
      const res = await post(o.baseUrl + '/api/chat', {}, {
        model: o.model, stream: true, think: false, keep_alive: '10m',
        messages: [{ role: 'system', content: o.system }, ...o.messages],
        ...(o.schema ? { format: o.schema } : {}),
        options: { temperature: 0, num_ctx: 8192, num_predict: 2000 },
      }, o.signal);
      const usage = { input: 0, output: 0 };
      for await (const line of lines(res)) {
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.error) throw new ProviderError(ev.error, 500);
        if (ev.message && ev.message.content) o.emit(ev.message.content);
        if (ev.done) { usage.input = ev.prompt_eval_count || 0; usage.output = ev.eval_count || 0; }
      }
      return usage;
    },
  };

  async function stream(provider, opts) {
    let text = '';
    const emit = (t) => { text += t; if (opts.onText) opts.onText(text); };
    const usage = await clients[provider]({ baseUrl: PROVIDERS[provider].baseUrl, model: PROVIDERS[provider].model, ...opts, emit });
    return { text, usage };
  }

  // Turns an API error into something a person can act on.
  function explain(provider, e) {
    const name = PROVIDERS[provider].label;
    if (provider === 'ollama') {
      if (e.status === 403) return 'Ollama is running but refuses requests from Chrome extensions. Settings shows the one-time fix.';
      if (e.status === 404) return 'That model is not installed. Run "ollama pull" with the model name from Settings.';
      if (e.status === 501) return 'This build of Ollama can\'t enforce a JSON schema for this model. Use a version whose name ends in "q4_K_M".';
      if (e.status === 0) return 'Ollama is not running on this computer. Start it, then try again.';
    }
    if (e.status === 401 || e.status === 403 || /api key/i.test(e.message)) return name + ' rejected the API key. Check it in Settings.';
    if (e.status === 429) return name + ' is rate limiting this key. Wait a minute and try again.';
    if (e.status === 0) return e.message;
    return name + ' returned an error: ' + e.message;
  }

  root.EdgewiseProviders = { PROVIDERS, PRICES, ProviderError, post, stream, cost, explain };
})(typeof self !== 'undefined' ? self : globalThis);
