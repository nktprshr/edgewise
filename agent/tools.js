// The agent's four tools. Each has a name, a description, a JSON Schema for its arguments, and a run() function.
// A failure is returned to the model as { error, try_next }, so it can recover instead of guessing.
(function (root) {
  const T = root.EdgewiseTrackers;
  const LOADS = 3;

  class ToolError extends Error { constructor(message, tryNext) { super(message); this.name = 'ToolError'; this.tryNext = tryNext; } }

  const REASON = { type: 'string', minLength: 1, maxLength: 300, description: 'One short sentence for the user: why this step is needed now, based on what you know so far.' };
  const URL_ARG = { type: 'string', minLength: 4, maxLength: 2000, description: 'The page address, such as https://example.com/news' };
  const schema = (properties) => ({ type: 'object', additionalProperties: false, required: ['reason', ...Object.keys(properties)], properties: { reason: REASON, ...properties } });

  const DEFINITIONS = [
    { name: 'measure_page',
      description: `Loads a page ${LOADS} times in a background tab, skipping the browser cache, and returns the median load time, the fastest and slowest load, the first-byte time and the number of requests. Use it to find out how fast a page really is.`,
      parameters: schema({ url: URL_ARG }) },
    { name: 'find_trackers',
      description: 'Lists the known trackers a page loads: company, purpose, number of requests and size. It does not say how much each one slows the page. Use measure_without to find that out.',
      parameters: schema({ url: URL_ARG }) },
    { name: 'measure_without',
      description: `An experiment. Blocks the chosen tracker companies in a background tab and loads the page ${LOADS} times with them and ${LOADS} times without them, taking turns. Returns both load times and whether the difference is clear or too small to trust. Call find_trackers on the same page first.`,
      parameters: schema({ url: URL_ARG, companies: { type: 'array', minItems: 1, maxItems: 60, items: { type: 'string' }, description: 'Company names exactly as find_trackers returned them.' } }) },
    { name: 'watch_page',
      description: 'Keeps checking a page in the background, even after this conversation ends, and shows a Chrome notification when its load time goes over a limit. Use it only when the user asks to be told or alerted.',
      parameters: schema({ url: URL_ARG,
        limit_ms: { type: 'number', minimum: 100, maximum: 60000, description: 'Alert when the load time goes over this many milliseconds.' },
        every_minutes: { type: 'number', minimum: 1, maximum: 1440, description: 'Minutes between checks. Use 5 if the user does not say.' } }) },
  ];

  const kb = (bytes) => Math.round(bytes / 1024);
  function spread(values) {
    const s = [...values].sort((a, b) => a - b);
    return { median: s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2), fastest: s[0], slowest: s[s.length - 1] };
  }

  // The verdict on an experiment is made here, by a fixed rule, and not by the model.
  // Clear means every load on one side beat every load on the other, and the medians differ by at least 5%.
  function compare(withThem, without) {
    const a = spread(withThem), b = spread(without), saved = a.median - b.median;
    const apart = a.fastest > b.slowest || b.fastest > a.slowest;
    return { with_trackers_ms: a, without_trackers_ms: b, saved_ms: saved, saved_pct: Math.round(100 * saved / a.median),
      clear_difference: apart && Math.abs(saved) >= 0.05 * a.median };
  }

  function cleanUrl(text) {
    let u;
    try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text); } catch (e) { u = null; }
    if (!u || !/^https?:$/.test(u.protocol) || !(u.hostname.includes('.') || u.hostname === 'localhost')) {
      throw new ToolError(`"${text}" is not a web address`, 'Pass a full http or https address, such as https://example.com.');
    }
    u.hash = '';
    return u.href;
  }

  // load: from EdgewiseLoad.create(). startWatch(watch): saves the watch and schedules its checks.
  function create({ load, startWatch }) {
    const seen = new Map(); // address -> requests from the latest normal load, so find_trackers needn't load again

    const run = {
      async measure_page({ url }, signal) {
        url = cleanUrl(url);
        const loads = await load.withPage(url, signal, async (go) => { const out = []; for (let i = 0; i < LOADS; i++) out.push(await go()); return out; });
        const { rows } = loads[loads.length - 1];
        seen.set(url, rows);
        const third = rows.filter((r) => r.thirdParty);
        return { url, loads: LOADS, load_ms: spread(loads.map((l) => l.loadMs)), first_byte_ms: spread(loads.map((l) => l.firstByteMs)).median,
          requests: rows.length, third_party_requests: third.length };
      },

      async find_trackers({ url }, signal) {
        url = cleanUrl(url);
        if (!seen.has(url)) seen.set(url, (await load.withPage(url, signal, (go) => go())).rows);
        const g = T.group(seen.get(url));
        return { url, trackers: g.trackers.map((t) => ({ company: t.company, purpose: t.purpose, requests: t.requests, kb_at_least: kb(t.bytes) })),
          tracker_requests: g.trackers.reduce((a, t) => a + t.requests, 0),
          unrecognised_third_parties: g.other.slice(0, 10), unrecognised_count: g.other.length };
      },

      async measure_without({ url, companies }, signal) {
        url = cleanUrl(url);
        if (!seen.has(url)) throw new ToolError('This page has not been scanned for trackers yet', 'Call find_trackers with the same url, then use the company names it returns.');
        const found = T.group(seen.get(url)).trackers, names = found.map((t) => t.company);
        if (!names.length) throw new ToolError('No known trackers were found on this page, so there is nothing to block', 'Tell the user no known trackers were found.');
        const unknown = companies.filter((c) => !names.includes(c));
        if (unknown.length) throw new ToolError(`Not found on this page: ${unknown.join(', ')}`, `Use only these names: ${names.join(', ')}.`);
        const domains = found.filter((t) => companies.includes(t.company)).flatMap((t) => t.domains);
        const reached = (rows) => rows.filter((r) => r.thirdParty && r.status && domains.some((d) => T.onDomain(r.host, d))).length;

        const on = [], off = [];
        await load.withPage(url, signal, async (go) => {
          for (let i = 0; i < LOADS; i++) {
            // Swap who goes first each round, so a network that is slowing down can't favour one side.
            for (const block of i % 2 ? [true, false] : [false, true]) (block ? off : on).push(await go(block ? domains : []));
          }
        });
        const before = spread(on.map((l) => reached(l.rows))).median, after = Math.max(...off.map((l) => reached(l.rows)));
        if (!before) throw new ToolError('These trackers did not load this time, so the experiment proves nothing', 'Call find_trackers again, or test a different company.');
        if (after) throw new ToolError(`${after} request(s) got past the block, so the result can't be trusted`, 'Try once more, or tell the user this could not be tested.');
        const r = compare(on.map((l) => l.loadMs), off.map((l) => l.loadMs));
        return { url, blocked: companies, tracker_requests_blocked: before, loads_each: LOADS, ...r,
          meaning: r.clear_difference ? 'The difference is larger than the normal variation between loads.' : 'The difference is too small or too uneven to trust. Do not claim that blocking these helps or hurts.' };
      },

      async watch_page({ url, limit_ms: limitMs, every_minutes: every }, signal) {
        url = cleanUrl(url);
        const now = (await load.withPage(url, signal, (go) => go())).loadMs;
        const w = await startWatch({ url, limitMs, every, lastMs: now, over: now > limitMs });
        return { watching: url, limit_ms: limitMs, every_minutes: every, load_ms_now: now, already_over_limit: now > limitMs, checks_before_it_stops: w.checksLeft,
          note: now > limitMs ? 'It is over the limit now. The next alert comes after it drops below the limit and goes over it again.' : 'The user gets a Chrome notification when a check goes over the limit. Chrome must be open.' };
      },
    };

    // Checks the arguments, runs the tool, and turns every failure into something the model can act on.
    async function call(name, args, signal) {
      const def = DEFINITIONS.find((d) => d.name === name);
      if (!def) return { error: `There is no tool called "${name}"`, try_next: `Use one of: ${DEFINITIONS.map((d) => d.name).join(', ')}.` };
      const wrong = root.EdgewiseSchema.validateSchema(args || {}, def.parameters, name);
      if (wrong.length) return { error: 'Wrong arguments. ' + wrong.join('; '), try_next: 'Correct the arguments and call the tool again.' };
      try { return await run[name](args, signal); } catch (e) {
        if (e.name === 'AbortError') throw e;
        if (e.name === 'ToolError') return { error: e.message, try_next: e.tryNext };
        if (e.name === 'LoadError') return { error: e.message, try_next: 'Check the address. If it is right, tell the user this page could not be measured.' };
        return { error: 'The tool stopped unexpectedly: ' + e.message, try_next: 'Try once more. If it fails again, tell the user.' };
      }
    }
    return { call };
  }

  root.EdgewiseTools = { DEFINITIONS, create, compare, cleanUrl };
})(typeof self !== 'undefined' ? self : globalThis);
