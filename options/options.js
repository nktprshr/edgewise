const $ = (id) => document.getElementById(id);
const { PROVIDERS, stream, explain } = EdgewiseProviders;
let ai;

function read() {
  for (const id of Object.keys(PROVIDERS)) {
    ai.models[id] = $('model-' + id).value.trim() || PROVIDERS[id].model;
    if (PROVIDERS[id].needsKey) ai.keys[id] = $('key-' + id).value.trim();
  }
}
function say(id, text, ok) { const o = $(id); o.textContent = text; o.className = ok == null ? '' : ok ? 'ok' : 'bad'; }

(async () => {
  ai = await EdgewiseAIConfig.load();
  for (const id of Object.keys(PROVIDERS)) {
    $('model-' + id).value = ai.models[id];
    if (PROVIDERS[id].needsKey) $('key-' + id).value = ai.keys[id] || '';
  }
  // Allow only this extension, not every extension in the browser.
  const origin = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id ? 'chrome-extension://' + chrome.runtime.id : 'chrome-extension://<this extension\'s id>';
  $('ollamaCmd').textContent = `launchctl setenv OLLAMA_ORIGINS "${origin}"\nbrew services restart ollama`;

  $('form').addEventListener('submit', async (e) => { e.preventDefault(); read(); await EdgewiseAIConfig.save(ai); say('saved', 'Saved', true); });
  $('forget').addEventListener('click', async () => {
    ai.keys = {};
    for (const id of Object.keys(PROVIDERS)) if (PROVIDERS[id].needsKey) $('key-' + id).value = '';
    await EdgewiseAIConfig.save(ai); say('saved', 'Keys removed from this browser', true);
  });
  document.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.test, out = 'test-' + id;
    read();
    if (PROVIDERS[id].needsKey && !ai.keys[id]) return say(out, 'Enter an API key first.', false);
    b.disabled = true; say(out, 'Asking the model…');
    try {
      const t = performance.now();
      const r = await stream(id, { model: ai.models[id], key: ai.keys[id], system: 'Reply with JSON.', messages: [{ role: 'user', content: 'Say hello in the "greeting" field.' }],
        schema: { type: 'object', additionalProperties: false, required: ['greeting'], properties: { greeting: { type: 'string' } } } });
      say(out, r.text.trim() ? `Works (${((performance.now() - t) / 1000).toFixed(1)} s)` : 'The model sent an empty reply.', !!r.text.trim());
    } catch (e) {
      say(out, explain(id, e), false);
      if (id === 'ollama' && e.status === 403) $('ollamaHelp').open = true;
    }
    b.disabled = false;
  }));
})();
