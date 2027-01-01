#!/usr/bin/env node
// PURPOSE: TIERS — every tracked file has a blast radius, and the map is checked, not remembered (POLICIES.md §22).
// TIERS — every tracked file has a blast radius, and the map is checked, not remembered (POLICIES.md §22).
// Ordered rules: the first match wins. The checker fails when a tracked file matches no rule, when a rule matches
// nothing on disk (a dead rule), or when a tier holds no files. Usage: node tooling/lib/tiers.mjs [--list|--tier T0|--json]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = 'ingest/chronos-console/';

// What belongs where is decided by what a defect can do (POLICIES.md §22), never by how often the file changes.
const RULES = [
  // T0 — money and chain: a defect here can move money, sign something, or change what the chain does
  ['T0', /^deploy\//, 'the offline deploy kit'],
  ['T0', new RegExp(`^${C}(contract|contracts|cloud)/`), 'the contract, its artifacts and the cloud signer'],
  ['T0', new RegExp(`^${C}server/schema\\.sql$`), 'the grants that decide what a signed-out visitor can read'],
  ['T0', new RegExp(`^${C}contract_abi\\.json$`), 'the ABI every call is encoded with'],
  ['T0', new RegExp(`^${C}lib/(executor|kms|keystore|deploy|realized|policies|spend|payout|safety|balances|record|execpolicy|mode)\\.cjs$`), 'the money path'],
  ['T0', new RegExp(`^${C}tui/keys\\.cjs$`), 'the hidden key entry that writes the .env'],
  ['T0', new RegExp(`^${C}bin/chronos\\.cjs$`), 'every command, including the raw-signing-key refusal'],
  // T1 — truth and gates: a defect here makes the console state a false fact
  ['T1', new RegExp(`^${C}test/`), 'the proof itself'],
  ['T1', new RegExp(`^${C}lib/(milestones|realcheck|grants|capabilities|integrity|releasegate|shipready|docs|strict|syntax|audit|envkeys|config|catalog|rpc|venuegate)\\.cjs$`), 'the checks and the settings that carry claims'],
  ['T1', new RegExp(`^${C}SEAL\\.json$`), 'the seal the installs trust'],
  ['T1', new RegExp(`^${C}server/DEPLOYED\\.json$`), 'which server code is actually deployed'],
  ['T1', /^tooling\/(triggers|openwork|plan|audit|run-all|verify-providers|verify|integrity|coverage-program)\.mjs$|^tooling\/autorelease\.sh$/, 'the gates, the ledger and the release they automate'],
  ['T1', /^tooling\/lib\//, 'the checkers the gates run'],
  ['T1', /^tooling\/test\//, 'the tooling tests'],
  ['T1', /^tooling\/integrity-fixtures\//, 'the fixture trees the integrity checker is proved against'],
  ['T1', /^tooling\/(integrity-budget|coverage-program)\.json$/, 'the budgets and the plan the checks read'],
  ['T1', /^MAP\.json$/, 'the generated input/output map the integrity check reads'],
  ['T1', /^docs\/skills\//, 'the rule maps a commit claims to have tested'],
  ['T1', /^(\.agents\/(handoff\.mjs|config\.json|test\/)|\.githooks\/|\.claude\/settings\.json$|handoff\/(baseline\.json$|log\/|releases\/))/, 'the shared handoff gate: claims, entries, hooks and the release check every agent runs'],
  ['T1', /^scripts\/(check-rule-tests|conformance-check|check-all)\.mjs$|^scripts\/(file_purposes|agents_rules)\.py$/, 'the rule-test, AGENTS.md conformance, file-purpose and check-all gates; a false pass claims a rule is tested'],
  ['T1', /^docs\/(file-purposes|agents-rules)\.json$/, 'the rule maps the file-purpose and agent-rule gates read'],
  ['T1', /^(POLICIES|VOCABULARY|ENTERPRISE|AGENTS)\.md$/, 'the rules and the claims about them'],
  ['T1', /^(OPEN-WORK|MAINNET-STATE|LAUNCH-PROMPT|ENV-LEDGER)\.md?$|^OPEN-WORK\.json$/, 'the road, the state and the environment ledger'],
  // T2 — data, integrations and serving: a defect loses data or a feature, not the truth
  ['T2', new RegExp(`^${C}config/`), 'the shared host rate budget table'],
  ['T2', new RegExp(`^${C}lib/`), 'engine and integration code'],
  ['T2', new RegExp(`^${C}server/`), 'the Supabase functions and their data'],
  ['T2', new RegExp(`^${C}(web|vendor|tools|sync)/`), 'the command center, vendor notes in use and the sync tools'],
  ['T2', new RegExp(`^${C}tui/`), 'the terminal UI'],
  ['T2', new RegExp(`^${C}(scan|measure|registry_audit|registry_fix|calibrate_gas)\\.cjs$`), 'the entry scripts'],
  ['T2', new RegExp(`^${C}(venues\\.json|package\\.json|package-lock\\.json|\\.env\\.scanner\\.example|install\\.sh|go\\.sh)$`), 'the venue registry, the lockfile and the installer'],
  ['T2', /^(site\/|supabase\/|sites\.json$|worker\.js$)/, 'the published page and its worker'],
  ['T2', /^\.github\//, 'CI'],
  ['T2', /^ci\//, 'the self-hosted CI runner (Oracle VM) that stands in while Actions is blocked'],
  ['T2', /^(\.gitignore|package\.json$|tooling\/(\.eslintrc\.strict\.cjs|jsconfig\.strict\.json|package(-lock)?\.json))$/, 'toolchain configuration'],
  ['T2', /^tooling\/(schema|env|api|types)\//, 'reference tables the checkers read'],
  ['T2', new RegExp(`^${C}foundry\\.toml$`), 'the fork suite\'s toolchain configuration'],
  // T3 — presentation: a defect makes the truth harder to read
  ['T3', new RegExp(`^${C}docs/`), 'documentation'],
  ['T3', new RegExp(`^${C}(README|CHANGELOG)\\.md$`), 'documentation'],
  ['T3', /^scripts\/check-agent-rules\.mjs$/, 'the agent rule guard'],
  ['T3', /^tooling\/(org|chain-history|deadpool-backtest)\//, 'records, waves and research logs'],
  ['T3', /^(org\/reports|archive\/org-history)\//, 'status reports and archived records'],
  ['T3', /^history\//, 'read-only copies of retired repositories; nothing here runs'],
  ['T3', /\.md$/, 'documentation'],
  ['T3', /^handoff\/[^/]+\/[^/]+\.patch$/, 'handoff patches: partial work for an open-work item, ported by hand; nothing here runs'],
];

const TIERS = {
  T0: 'money and chain — never waived; needs a test that fails without it and a live or local-chain proof',
  T1: 'truth and gates — never waived while a claim depends on it',
  T2: 'data and integrations — the console keeps running truthfully without it',
  T3: 'presentation — the truth gets harder to read',
};

function tracked() {
  try {
    return execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch (e) {
    const out = [];
    const walk = (d) => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        if (['.git', 'node_modules', 'data'].includes(ent.name)) continue;
        const p = path.join(d, ent.name);
        if (ent.isDirectory()) walk(p); else out.push(path.relative(REPO, p).split(path.sep).join('/'));
      }
    };
    walk(REPO);
    return out.sort();
  }
}

function classify(file) {
  for (const [tier, re, why] of RULES) if (re.test(file)) return { tier, why };
  return null;
}

function map() {
  const rows = []; const unclassified = []; const counts = { T0: 0, T1: 0, T2: 0, T3: 0 };
  for (const f of tracked()) {
    const c = classify(f);
    if (!c) { unclassified.push(f); continue; }
    counts[c.tier]++; rows.push({ file: f, tier: c.tier, why: c.why });
  }
  const used = new Set(rows.map((r) => r.tier));
  const dead = RULES.filter(([, re]) => !rows.some((r) => re.test(r.file))).map(([, re]) => re.source);
  return { rows, unclassified, counts, dead, emptyTiers: Object.keys(TIERS).filter((t) => !used.has(t)) };
}

const m = map();
const arg = process.argv[2] || '';
if (arg === '--list') { for (const r of m.rows) console.log(`${r.tier}  ${r.file}  · ${r.why}`); process.exit(0); }
if (arg === '--json') { console.log(JSON.stringify(m, null, 2)); process.exit(m.unclassified.length ? 1 : 0); }
if (/^--tier$/.test(arg)) {
  const t = process.argv[3];
  if (!TIERS[t]) { console.error(`no such tier: ${t} (known: ${Object.keys(TIERS).join(', ')})`); process.exit(2); }
  for (const r of m.rows.filter((x) => x.tier === t)) console.log(r.file);
  process.exit(0);
}

const problems = [];
for (const f of m.unclassified) problems.push(`unclassified: ${f} — a file that fits no tier is a gap, not a default`);
for (const d of m.dead) problems.push(`dead rule: /${d}/ matches no tracked file`);
for (const t of m.emptyTiers) problems.push(`empty tier: ${t} holds no file`);
for (const t of Object.keys(TIERS)) if (!m.counts[t]) problems.push(`tier ${t} has no file (the map would be lying)`);

if (problems.length) {
  console.log(`tiers: ${problems.length} problem(s)`);
  for (const p of problems.slice(0, 40)) console.log(`  ✗ ${p}`);
  if (problems.length > 40) console.log(`  … ${problems.length - 40} more`);
  process.exit(1);
}
console.log(`✓ every tracked file has a tier: ${m.counts.T0} T0 · ${m.counts.T1} T1 · ${m.counts.T2} T2 · ${m.counts.T3} T3 (${m.rows.length} files)`);
