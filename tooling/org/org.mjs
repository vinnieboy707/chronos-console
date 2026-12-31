#!/usr/bin/env node
// PURPOSE: Org: the Chronos operating company. Owner -> VP -> specialist roles.
// org: the Chronos operating company. Owner -> VP -> specialist roles.
// usage:
//   node tooling/org/org.mjs chart
//   node tooling/org/org.mjs list
//   node tooling/org/org.mjs who <area>            (route an area to the owning role)
//   node tooling/org/org.mjs dispatch <role> "<task>" [--json]
//   node tooling/org/org.mjs audit                 (run every role's cheapest proof and print a table)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const ORG = JSON.parse(fs.readFileSync(path.join(HERE, 'org.json'), 'utf8'));
const CHRONOS = path.join(ROOT, 'ingest', 'chronos-console');
const QUEUE = path.join(HERE, 'queue');

const AREAS = [
  [/\b(scan|opportunit|spread|cycle|quote|pool|gap|venue)\b/i, 'scout'],
  [/\b(route|lender|size|gas|execut|fill|slippage)\b/i, 'router'],
  [/\b(limit|risk|drawdown|cap|stop|breach|guard|approv)\b/i, 'risk'],
  [/\b(competitor|winner|etherscan|contract study|why.*miss|leader|tx)\b/i, 'hunter'],
  [/\b(audit|mainnet|readiness|placeholder|mock|env|secret|gate|verify)\b/i, 'auditor'],
  [/\b(deploy|pm2|systemd|uptime|watchdog|alert|release|backup|node pool|rpc health)\b/i, 'ops'],
  [/\b(leak|opsec|privacy|public|dashboard|stealth|obfuscat)\b/i, 'stealth'],
];

const role = (id) => ORG.roles.find((r) => r.id === id);

function chart() {
  console.log(`\n${ORG.owner.title.toUpperCase()}  (you)`);
  console.log('│');
  console.log(`├─ ${ORG.vp.title}`);
  console.log('│  │');
  ORG.roles.forEach((r, i) => {
    const last = i === ORG.roles.length - 1;
    console.log(`│  ${last ? '└' : '├'}─ ${r.title.padEnd(22)} KPI: ${r.kpi}`);
  });
  console.log(`\n${ORG.roles.length} roles · delegation rules: ${ORG.delegation_rules.length}\n`);
}

function list() {
  for (const r of ORG.roles) console.log(`${r.id.padEnd(9)} ${r.title.padEnd(20)} ${r.mandate.slice(0, 78)}`);
}

function who(area) {
  for (const [re, id] of AREAS) if (re.test(area)) return id;
  return 'auditor'; // default: prove the thing before acting on it
}

const ELITE_BAR = [
  'proof: the exact command output that proves the claim (no output, no credit)',
  'numbers: measured-local counts name their source file; published claims name the study; nothing is estimated',
  'scope: the smallest change that closes the gap — mechanics, never cloned bytecode',
  'close: what is blocked and why, plus the single next action',
];

function elite() {
  console.log('\nElite acceptance bar — a role report is accepted only if every line holds:\n');
  ELITE_BAR.forEach((b, i) => console.log(`  ${i + 1}. ${b}`));
  console.log('\nAnything below this bar is returned to the role, not escalated.\n');
}

// Honeycomb mindstate: one owner direction, fanned out to every role whose area the goal touches,
// all briefs written in a single command so the cells work in parallel. Broad goals (readiness, mainnet,
// profit) fan out to every role; narrow goals fan out to the matching roles only.
function dispatchAll(goal, json) {
  const broad = /\b(readiness|mainnet|profit|honeycomb|everything|all roles|full)\b/i.test(goal || '');
  const ids = broad ? ORG.roles.map((r) => r.id) : [...new Set((goal || '').split(/[,;]+/).map((s) => who(s)).filter(Boolean))];
  const uniq = [...new Set(ids)];
  const out = uniq.map((id) => {
    const r = role(id);
    const brief = dispatch(id, `${goal} [cell ${id}: own your mandate slice only; stay inside your hard limits]`, true);
    return { role: id, title: r.title, brief };
  });
  if (json) console.log(JSON.stringify({ direction: goal, cells: out }, null, 2));
  else {
    console.log(`\n⬡ honeycomb wave — one direction, ${out.length} cells`);
    console.log(`  direction: ${goal}`);
    for (const c of out) console.log(`  ◆ ${c.role.padEnd(9)} ${c.title.padEnd(22)} ${path.relative(ROOT, c.brief)}`);
    console.log('  elite bar applies to every cell report.\n');
  }
  return out;
}

function dispatch(id, task, json) {
  const r = role(id);
  if (!r) throw new Error(`unknown role ${id}. known: ${ORG.roles.map((x) => x.id).join(', ')}`);
  const skillPath = path.join(HERE, r.skill);
  const skill = fs.readFileSync(skillPath, 'utf8');
  const brief = [
    `# Delegation: ${r.title}`,
    '',
    `**Mandate.** ${r.mandate}`,
    '',
    `**KPI.** ${r.kpi}`,
    '',
    `**Hard limits.** ${r.hard_limits.join('; ')}`,
    '',
    `**Task from the owner (via VP).** ${task}`,
    '',
    '---',
    '',
    skill,
    '',
    '---',
    '',
    '**Report format (elite bar — all four required).** What you did · the command output that proves it · measured-local counts name their source file, published claims name the study, nothing estimated · the smallest change (mechanics, never cloned bytecode) · what is blocked and why · the single next action.',
  ].join('\n');
  fs.mkdirSync(QUEUE, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.join(QUEUE, `${stamp}-${id}.md`);
  fs.writeFileSync(out, brief);
  if (json) console.log(JSON.stringify({ role: id, title: r.title, task, brief: out }, null, 2));
  else {
    console.log(`\n→ ${r.title} (${id})`);
    console.log(`  brief: ${path.relative(ROOT, out)}`);
    console.log(`  mandate: ${r.mandate}`);
    console.log(`  limits: ${r.hard_limits.join(' | ')}\n`);
  }
  return out;
}

function run(cmd, argv, cwd) {
  const r = spawnSync(cmd, argv, { cwd, encoding: 'utf8', timeout: 240000 });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}

function audit() {
  const rows = [];
  // auditor: syntax over every code file
  const files = fs.readdirSync(path.join(CHRONOS, 'lib')).filter((f) => f.endsWith('.cjs'));
  let bad = 0;
  for (const f of files) if (!run(process.execPath, ['--check', path.join('lib', f)], CHRONOS).ok) bad++;
  rows.push(['auditor', 'lib syntax', bad === 0 ? `ok (${files.length} files)` : `${bad} broken`]);

  // auditor: no placeholder on the live path
  const hits = files.filter((f) => {
    const t = fs.readFileSync(path.join(CHRONOS, 'lib', f), 'utf8');
    return /\b(PLACEHOLDER|DUMMY_DATA|MOCK_DATA|FAKE_PRICE)\b/.test(t);
  });
  rows.push(['auditor', 'no live-path mocks', hits.length ? hits.join(',') : 'ok (0)']);

  // venues: every venue has a verifiable address
  const venues = JSON.parse(fs.readFileSync(path.join(CHRONOS, 'venues.json'), 'utf8')).venues;
  const badV = venues.filter((v) => !(v.factory || (v.pools || []).length));
  rows.push(['scout', 'venues addressable', badV.length ? badV.map((v) => v.id).join(',') : `ok (${venues.length})`]);

  // risk: no literal key material, and a raw key may only be touched by the key-handling modules.
  // catalog.cjs legitimately lists the key NAMES it detects and refuses, so match actual key use.
  const ALLOWED = new Set(['keystore.cjs', 'keyagent.cjs', 'kms.cjs', 'walletbridge.cjs']);
  const raw = files.filter((f) => {
    if (ALLOWED.has(f)) return false;
    const t = fs.readFileSync(path.join(CHRONOS, 'lib', f), 'utf8');
    return /0x[0-9a-fA-F]{64}\b/.test(t) || /new\s+(ethers\.)?Wallet\s*\(\s*process\.env\.\w*PRIVATE_KEY/.test(t);
  });
  rows.push(['risk', 'no raw key material', raw.length ? raw.join(',') : 'ok (KMS only)']);

  // stealth: no strategy constants in shipped docs
  const readme = path.join(CHRONOS, 'README.md');
  const leaks = fs.existsSync(readme) && /MIN_NET_PROFIT_USD\s*=\s*\d|SIZE_LADDER_USD\s*=\s*\[/.test(fs.readFileSync(readme, 'utf8'));
  rows.push(['stealth', 'no limits in public README', leaks ? 'review' : 'ok']);

  // ops: env readiness counted by name only
  const env = run(process.execPath, [path.join(ROOT, 'tooling', 'lib', 'check-env.mjs'), '--json'], ROOT);
  let envState = 'blocked';
  try {
    const j = JSON.parse(env.out);
    envState = j.missing.length ? `${j.missing.length} missing` : 'ok';
  } catch { envState = 'blocked'; }
  rows.push(['ops', 'env names present', envState]);

  const w = Math.max(...rows.map((r) => r[1].length));
  console.log('\nrole      check'.padEnd(w + 12) + 'result');
  for (const [r, c, v] of rows) console.log(`${r.padEnd(9)} ${c.padEnd(w)}  ${v}`);
  console.log('');
}

const [cmd, a, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'chart') chart();
  else if (cmd === 'list') list();
  else if (cmd === 'who') console.log(who(a || ''));
  else if (cmd === 'dispatch') dispatch(a, rest.filter((x) => x !== '--json').join(' '), rest.includes('--json'));
  else if (cmd === 'dispatch-all') dispatchAll([a, ...rest].filter((x) => x !== '--json').join(' '), rest.includes('--json'));
  else if (cmd === 'elite') elite();
  else if (cmd === 'audit') audit();
  else {
    console.log('usage: org.mjs chart | list | who <area> | dispatch <role> "<task>" | dispatch-all "<goal>" | elite | audit');
    process.exitCode = 1;
  }
} catch (e) {
  console.error('org: ' + e.message);
  process.exitCode = 1;
}
