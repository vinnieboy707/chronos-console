// PURPOSE: Envprofile module or file in chronos-console.
'use strict';
// ENV PROFILE — every name `chronos set` accepts, sorted into what it buys for a mainnet run, in the order the money
// path needs it. Nothing is listed here by hand: the groups are rules over the registries (catalog.cjs, config.cjs,
// envkeys.cjs), so a renamed or new key lands in a group automatically and a key cannot be left unstructured.
//
// Three levels, and only three:
//   required    a mainnet send cannot start without it (a node, the database the cloud reads, the executor)
//   reliability it does not block a send, but its absence silently narrows what the console can prove
//   edge        it buys a routing, research or model capability; absence costs expected value, not safety
// There is no "optional" fourth level: anything not required or reliability is edge, so the list is total.
const C = require('./catalog.cjs');

const LEVELS = ['required', 'reliability', 'edge'];

// Rules are ordered and the first match wins. Each rule says what the group is FOR on a mainnet run, never what it is.
const RULES = [
  {
    id: 'chain', title: 'Chain access', order: 1,
    what: 'the node every scan, simulation and send goes through',
    test: (k) => /^(ARB_RPC_URL(_\d+)?|ARB_PRIVATE_RPC|RPC_URL|ARBITRUM_RPC_URL|ALCHEMY_RPC_URL|BASE_RPC_URL|OP_RPC_URL|OPTIMISM_RPC_URL)$/.test(k),
    level: (k) => (/^(ARB_RPC_URL|ARB_PRIVATE_RPC)$/.test(k) ? 'required' : 'reliability'),
  },
  {
    id: 'state', title: 'State and delivery', order: 2,
    what: 'the Supabase project the cloud engine, portal and reports read and write',
    test: (k) => /^SUPABASE_/.test(k),
    level: () => 'required',
  },
  {
    id: 'witness', title: 'Independent witness', order: 3,
    what: 'a second source that proves what the chain said, so a wrong node cannot pass unnoticed',
    test: (k) => /^(ETHERSCAN_|CHRONOS_BLOCKSCOUT|BLOCKSCOUT_)/.test(k),
    level: () => 'reliability',
  },
  {
    id: 'alerts', title: 'Alerts and handoff', order: 4,
    what: 'the channel a failure reaches you on, and the endpoint the phone reports to',
    test: (k) => /(WEBHOOK|NOTIFY|TELEGRAM|ALERT)/.test(k),
    level: () => 'reliability',
  },
  {
    id: 'ai', title: 'Models and research', order: 5,
    what: 'the analyst, the action agent and allowlisted source reads',
    test: (k) => /^(OPENROUTER_|ANTHROPIC_|OPENAI_|GEMINI_|GOOGLE_API_KEY|FIRECRAWL_)/.test(k),
    level: () => 'edge',
  },
  {
    id: 'routing', title: 'Routing and market data', order: 6,
    what: 'aggregator quotes and venue readings that decide whether a route is worth taking',
    test: (k) => /^(ONEINCH_|BYKARANTELI_|DATA_GOV_|RAPIDAPI_|CARSXE_|VERYFI_|IDSCAN_|HERITAGEDEED_)/.test(k),
    level: () => 'edge',
  },
  {
    id: 'signing', title: 'Signing and custody', order: 7,
    what: 'the key that signs a trade, and the address it signs for',
    test: (k) => /(KMS|EXECUTOR|KEYSTORE|SIGNER|PRIVATE_KEY)/.test(k),
    level: () => 'required',
  },
  {
    id: 'tuning', title: 'Tuning and operations', order: 8,
    what: 'the numbers that trade off gas, latency and risk; the console runs on their defaults',
    test: () => true,
    level: () => 'edge',
  },
];

/** every name a setup screen can set, with the group and level it lands in */
function entries() {
  const names = [...new Set([
    ...C.SECRETS.map((s) => s.key),
    ...C.SETTINGS.map((s) => s.key),
  ])].sort();
  const out = [];
  for (const key of names) {
    const rule = RULES.find((r) => r.test(key));
    out.push({ key, group: rule.id, groupTitle: rule.title, order: rule.order, level: rule.level(key), what: rule.what });
  }
  return out;
}

/** the setup order: chain, state, witness, alerts, models, routing, signing, tuning */
function order() {
  return entries().sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
}

const EF = require('./envfile.cjs');

/** what is set, what is missing at each level, and what is set to something the registry rejects */
function check(read) {
  const value = (k) => String(read(k) || '').trim();
  const all = order();
  const missing = all.filter((e) => !value(e.key) && e.level !== 'edge');
  const absentEdge = all.filter((e) => !value(e.key) && e.level === 'edge');
  const malformed = [];
  for (const sec of C.SECRETS) {
    const v = value(sec.key);
    if (!v) continue;
    const why = EF.checkValue(v);
    if (why) malformed.push({ key: sec.key, why });
  }
  const set = all.filter((e) => value(e.key)).length;
  return { all, missing, absentEdge, malformed, set, total: all.length };
}

/** per-group completeness, the same number the status report prints: set / total, with the basis named */
function score(read) {
  return RULES.map((r) => {
    const rows = order().filter((e) => e.group === r.id);
    const set = rows.filter((e) => String(read(e.key) || '').trim()).length;
    return { id: r.id, title: r.title, set, total: rows.length, pct: rows.length ? Math.round((set / rows.length) * 100) : 0 };
  });
}

/**
 * The loud gate. A mainnet run refuses to start when a required name is unset or a name is set to a value the registry
 * rejects: the caller gets every name at once and the exact command that sets it, never a generic "not configured".
 */
function assertMainnet(read) {
  const r = check(read);
  const problems = [
    ...r.missing.map((e) => `${e.key} (${e.groupTitle}) — set it: chronos set ${e.key}`),
    ...r.malformed.map((e) => `${e.key} — ${e.why}`),
  ];
  if (problems.length) {
    const err = new Error(`mainnet cannot start: ${problems.length} name(s) unresolved at a level that matters (a required name, or one whose absence narrows what can be proven)\n  ${problems.join('\n  ')}`);
    err.envProblems = problems;
    throw err;
  }
  return r;
}

module.exports = { LEVELS, RULES, entries, order, check, score, assertMainnet };
