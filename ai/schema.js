// The contract for every model reply: a JSON Schema, plus rules a schema can't express.
//
//   1. parse     - is the reply JSON at all?
//   2. schema    - right fields, types, allowed values and sizes?
//   3. evidence  - does it only cite facts that are in the report, and only give advice those facts support?
//
// Every reply from every model goes through check(). Nothing reaches the screen as "final" without passing.
(function (root) {
  const VERDICTS = ['your_network', 'your_computer', 'server', 'distance', 'page', 'third_party', 'healthy'];
  const ACTIONS = ['close_tabs', 'switch_network', 'turn_off_vpn', 'retry_later', 'none_needed'];

  const str = (max, description) => ({ type: 'string', minLength: 1, maxLength: max, description });
  const evidence = (description) => ({ type: 'array', minItems: 1, maxItems: 4, items: { type: 'string' }, description });

  const SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['verdict', 'confidence', 'summary', 'evidence', 'for_you', 'for_owner'],
    properties: {
      verdict: { type: 'string', enum: VERDICTS, description: 'The single main cause.' },
      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      summary: str(280, 'One or two plain sentences: what is slow and why.'),
      evidence: evidence('Fact ids from the report that support the verdict.'),
      for_you: {
        type: 'object',
        additionalProperties: false,
        required: ['can_fix', 'message', 'actions'],
        properties: {
          can_fix: { type: 'boolean', description: 'True only if the visitor can make this page faster.' },
          message: str(280, 'What this means for the person visiting the page.'),
          actions: {
            type: 'array', minItems: 1, maxItems: 3,
            items: {
              type: 'object', additionalProperties: false, required: ['action', 'why'],
              properties: { action: { type: 'string', enum: ACTIONS }, why: str(200, 'Short reason.') },
            },
          },
        },
      },
      for_owner: {
        type: 'array', minItems: 0, maxItems: 3,
        items: {
          type: 'object', additionalProperties: false, required: ['fix', 'impact', 'evidence'],
          properties: {
            fix: str(240, 'A concrete change the site owner can make.'),
            impact: { type: 'string', enum: ['high', 'medium', 'low'] },
            evidence: evidence('Fact ids that justify this fix.'),
          },
        },
      },
    },
  };

  // The APIs accept only part of JSON Schema, so size limits are removed from the copy sent to them.
  // The full schema above is still what replies are validated against.
  const SIZE_LIMITS = ['minLength', 'maxLength', 'minItems', 'maxItems'];
  function forApi(node) {
    if (Array.isArray(node)) return node.map(forApi);
    if (!node || typeof node !== 'object') return node;
    return Object.fromEntries(Object.entries(node).filter(([k]) => !SIZE_LIMITS.includes(k)).map(([k, v]) => [k, forApi(v)]));
  }

  const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

  // A small JSON Schema validator covering the keywords used above. Returns readable errors with paths.
  function validateSchema(value, schema = SCHEMA, path = '$') {
    const t = typeOf(value);
    if (schema.type && t !== schema.type) return [`${path}: expected ${schema.type}, got ${t}`];
    const errors = [];
    if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`);
    if (t === 'string') {
      if (schema.minLength && value.trim().length < schema.minLength) errors.push(`${path}: must not be empty`);
      if (schema.maxLength && value.length > schema.maxLength) errors.push(`${path}: ${value.length} characters, the limit is ${schema.maxLength}`);
    }
    if (t === 'number') {
      if (schema.minimum != null && value < schema.minimum) errors.push(`${path}: ${value} is below the minimum of ${schema.minimum}`);
      if (schema.maximum != null && value > schema.maximum) errors.push(`${path}: ${value} is above the maximum of ${schema.maximum}`);
    }
    if (t === 'array') {
      if (schema.minItems && value.length < schema.minItems) errors.push(`${path}: needs at least ${schema.minItems} item(s)`);
      if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${path}: ${value.length} items, the limit is ${schema.maxItems}`);
      if (schema.items) value.forEach((v, i) => errors.push(...validateSchema(v, schema.items, `${path}[${i}]`)));
    }
    if (t === 'object') {
      for (const k of schema.required || []) if (!Object.hasOwn(value, k)) errors.push(`${path}.${k}: missing`);
      for (const [k, v] of Object.entries(value)) {
        if (schema.properties && Object.hasOwn(schema.properties, k)) errors.push(...validateSchema(v, schema.properties[k], `${path}.${k}`));
        else if (schema.additionalProperties === false) errors.push(`${path}.${k}: unexpected field`);
      }
    }
    return errors;
  }

  // What the report must show before the visitor's own setup can be blamed, or advice given about it.
  function supports(facts) {
    const computer = facts['visitor.free_memory_pct'] < 10 || facts['visitor.cpu_busy_pct'] > 85;
    // Only slowness on several other sites counts. Chrome's own speed and latency estimates (navigator.connection)
    // are partly based on the page just loaded, so a slow, far-away site would make the visitor look slow too.
    const network = facts['visitor.other_sites_measured'] >= 3 && facts['visitor.other_sites_median_first_byte_ms'] > 1000;
    return { computer, network };
  }

  function validateEvidence(d, facts) {
    const errors = [];
    const cite = (ids, path) => ids.forEach((id, i) => {
      if (!Object.hasOwn(facts, id)) errors.push(`${path}[${i}]: "${id}" is not a fact id in the report`);
    });
    cite(d.evidence, '$.evidence');
    d.for_owner.forEach((f, i) => cite(f.evidence, `$.for_owner[${i}].evidence`));

    const ok = supports(facts);
    if (d.verdict === 'your_network' && !ok.network) errors.push('$.verdict: "your_network" is not supported: fewer than 3 other sites were measured, or they were not slow');
    if (d.verdict === 'your_computer' && !ok.computer) errors.push('$.verdict: "your_computer" is not supported, the visitor.* facts show enough free memory and CPU');
    d.for_you.actions.forEach((a, i) => {
      const path = `$.for_you.actions[${i}].action`;
      if (a.action === 'close_tabs' && !ok.computer) errors.push(`${path}: "close_tabs" needs low free memory or a busy CPU in the report`);
      if ((a.action === 'switch_network' || a.action === 'turn_off_vpn') && !ok.network) errors.push(`${path}: "${a.action}" needs at least 3 other sites with a median first byte over 1000 ms`);
    });
    const fixes = d.for_you.actions.filter((a) => ['close_tabs', 'switch_network', 'turn_off_vpn'].includes(a.action));
    if (d.for_you.can_fix && !fixes.length) errors.push('$.for_you: can_fix is true but no action would fix anything');
    if (!d.for_you.can_fix && fixes.length) errors.push('$.for_you: can_fix is false but an action claims to fix it');
    return errors;
  }

  // Returns { ok, stage, errors, value }. stage names the first check that failed.
  function check(text, facts) {
    let value;
    try { value = JSON.parse(text); } catch (e) {
      return { ok: false, stage: 'parse', errors: ['Not valid JSON: ' + e.message], value: null };
    }
    const schemaErrors = validateSchema(value);
    if (schemaErrors.length) return { ok: false, stage: 'schema', errors: schemaErrors, value };
    const evidenceErrors = validateEvidence(value, facts);
    if (evidenceErrors.length) return { ok: false, stage: 'evidence', errors: evidenceErrors, value };
    return { ok: true, stage: null, errors: [], value };
  }

  root.EdgewiseSchema = { SCHEMA, VERDICTS, ACTIONS, forApi, validateSchema, validateEvidence, supports, check };
})(typeof self !== 'undefined' ? self : globalThis);
