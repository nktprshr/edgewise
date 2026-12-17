// AI settings: chosen provider, model names and API keys. Stored only in this browser (chrome.storage.local).
(function (root) {
  const P = root.EdgewiseProviders.PROVIDERS;
  const inExtension = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);
  const defaults = () => ({ provider: 'ollama', keys: {}, models: Object.fromEntries(Object.entries(P).map(([k, v]) => [k, v.model])) });

  async function load() {
    let saved = {};
    if (inExtension) saved = (await chrome.storage.local.get('ai')).ai || {};
    else try { saved = JSON.parse(localStorage.getItem('edgewise-ai')) || {}; } catch (e) { /* preview mode */ }
    const d = defaults();
    return { ...d, ...saved, keys: { ...saved.keys }, models: { ...d.models, ...saved.models } };
  }
  async function save(ai) {
    if (inExtension) return chrome.storage.local.set({ ai });
    localStorage.setItem('edgewise-ai', JSON.stringify(ai));
  }
  const ready = (ai, provider) => !P[provider].needsKey || !!ai.keys[provider];

  root.EdgewiseAIConfig = { load, save, ready };
})(typeof self !== 'undefined' ? self : globalThis);
