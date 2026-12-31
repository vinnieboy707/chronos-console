#!/usr/bin/env node
// PURPOSE: Operator script that runs check agent rules for chronos-console.
// check-agent-rules.mjs — fails when the agent rules and the tree disagree.
//
// Run with no arguments from the repository root:
//
//     node scripts/check-agent-rules.mjs
//
// Exit 0 means the tree is consistent. Exit 1 means it is not, and every
// failure prints as `path:line: message`.
//
// It fails when:
//   1. the root AGENTS.md is missing;
//   2. a folder that holds a money path has no AGENTS.md;
//   3. an AGENTS.md or TRIGGERS.md points at a file that does not exist;
//   4. a rule id in docs/skills/TRIGGERS.md has no file under docs/skills/;
//   5. an AGENTS.md states a chain id or a contract address that the repo's
//      own config, catalog or code does not contain.
//   6. the shared skill blocks (STRICT-MODE.md, CLOUD-RESOURCES.md) are not
//      byte-identical across the six repos;
//   7. a skill file named in a link in TRIGGERS.md does not exist.
//
// It reads. It writes nothing. It needs no dependencies.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

const CONFIG = {
  "moneyFolders": [
    "ingest/chronos-console",
    "tooling"
  ],
  "authority": [
    "ingest/chronos-console/lib/catalog.cjs",
    "MAINNET-STATE.md",
    "ingest/chronos-console/contracts/v2/ChronosFlashArbV2.json"
  ]
};

const ROOT = process.cwd();
const SKILLS = 'docs/skills';
const TRIGGERS = 'docs/skills/TRIGGERS.md';
const RULE_NAMES = ['', 'money-safe-coding', 'honeycomb-ops', 'keeper-health-and-repair',
  'measured-edge', 'doc-to-policy', 'chain-onboarding', 'profit-and-positions'];

// A chain name in the code is evidence of its numeric id. Keep this list short
// and real: a chain that is not named in the repo cannot be claimed by a doc.
const CHAIN_NAMES = [
  ['base mainnet', '8453'], ['arbitrum one', '42161'], ['arbitrum', '42161'],
  ['base', '8453'], ['optimism', '10'], ['polygon', '137'], ['avalanche', '43114'], ['bnb', '56'],
];
const CHAIN_IDS = ['8453', '42161', '11155111', '43114', '137', '56', '324'];

const failures = [];
function fail(file, line, message) {
  failures.push(`${file}:${line}: ${message}`);
}
function read(file) {
  return readFileSync(join(ROOT, file), 'utf8');
}
function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

/** Every AGENTS.md in the tree, root first. */
function agentFiles() {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      if (name === '.git' || name === 'node_modules' || name === 'lib' || name === 'out' || name === 'dist') continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === 'AGENTS.md') found.push(posix.relative(ROOT, full));
    }
  };
  walk(ROOT);
  return found;
}

// ---- 1. the root file ------------------------------------------------------
if (!existsSync(join(ROOT, 'AGENTS.md'))) {
  fail('AGENTS.md', 1, 'missing: the repository root has no AGENTS.md');
}

// ---- 2. every money folder has a local contract ---------------------------
for (const folder of CONFIG.moneyFolders) {
  if (!existsSync(join(ROOT, folder))) {
    fail(folder, 1, 'money folder does not exist — update CONFIG.moneyFolders');
  } else if (!existsSync(join(ROOT, folder, 'AGENTS.md'))) {
    fail(join(folder, 'AGENTS.md'), 1,
      `missing: ${folder}/ holds a money path, a vote path, a doc ingest or a scanner`);
  }
}

// ---- 3. every pointer lands on a file -------------------------------------
const POINTER = /(?:^|[\s(`'"])((?:[\w.-]+\/)*[\w.-]*AGENTS\.md|docs\/skills\/[\w.-]+\.md)/gm;
const files = [TRIGGERS, ...agentFiles()].filter((file) => existsSync(join(ROOT, file)));

if (!existsSync(join(ROOT, TRIGGERS))) {
  fail(TRIGGERS, 1, 'missing: every repo carries a trigger table');
}

for (const file of files) {
  const text = read(file);
  for (const match of text.matchAll(POINTER)) {
    const target = match[1];
    if (!existsSync(join(ROOT, target))) {
      fail(file, lineOf(text, match.index), `points at ${target}, which does not exist`);
    }
  }
}

// ---- 4. every rule id in the trigger table has a rule file ----------------
if (!existsSync(join(ROOT, SKILLS))) {
  fail(SKILLS, 1, 'missing: the long-form rule files');
} else if (existsSync(join(ROOT, TRIGGERS))) {
  const text = read(TRIGGERS);
  const names = readdirSync(join(ROOT, SKILLS));
  for (const match of text.matchAll(/\bR([1-7])\b/g)) {
    const id = match[1];
    if (!names.some((name) => name.startsWith(`R${id}-`) && name.endsWith('.md'))) {
      fail(TRIGGERS, lineOf(text, match.index), `names R${id} but ${SKILLS}/R${id}-${RULE_NAMES[id]}.md is missing`);
    }
  }
}

// ---- 5. the facts in a doc are the facts in the repo ----------------------
// An address or a chain id a page states must appear in an authority file:
// the catalog, the mainnet state, the deployed artifact or the config here.
const authority = { addresses: new Set(), chains: new Set() };
for (const file of CONFIG.authority) {
  if (!existsSync(join(ROOT, file))) {
    fail(file, 1, 'authority file does not exist — update CONFIG.authority');
    continue;
  }
  const text = read(file).toLowerCase();
  for (const match of text.matchAll(/0x[0-9a-f]{40}/g)) authority.addresses.add(match[0]);
  for (const [name, id] of CHAIN_NAMES) if (text.includes(name)) authority.chains.add(id);
  for (const match of text.matchAll(/"chain_?id"\s*:\s*"?(\d+)"?/g)) authority.chains.add(match[1]);
}

const ADDRESS = /0x[0-9a-fA-F]{40}/g;
const CHAIN = new RegExp(`chain id\\s+\`?(${CHAIN_IDS.join('|')})\`?|\\b(${CHAIN_IDS.join('|')})\\b`, 'gi');

for (const file of files) {
  const text = read(file);
  for (const match of text.matchAll(ADDRESS)) {
    if (!authority.addresses.has(match[0].toLowerCase())) {
      fail(file, lineOf(text, match.index), `address ${match[0]} is not in ${CONFIG.authority.join(', ')}`);
    }
  }
  for (const match of text.matchAll(CHAIN)) {
    const id = match[1] ?? match[2];
    if (!authority.chains.has(id)) {
      fail(file, lineOf(text, match.index), `chain id ${id} is not in ${CONFIG.authority.join(', ')}`);
    }
  }
}

// ---- 6. the shared skill blocks are identical in all six repos ------------
// STRICT-MODE.md and CLOUD-RESOURCES.md are one block copied to every repo, so
// an edit that lands in one copy is drift. When the sibling repos sit beside
// this one, compare the bytes; when they do not, print the digest so a reader
// can compare two machines.
const SHARED = ['docs/skills/STRICT-MODE.md', 'docs/skills/CLOUD-RESOURCES.md'];
const SIBLINGS = ['honeycomb', 'honeycomb-cells', 'honeycomb-mcp-server',
  'chronos-console', 'chronos-arb-contracts', 'aave-keeper-base'];
const digestOf = (file) => createHash('sha256').update(readFileSync(join(ROOT, file))).digest('hex');
const shared = new Map();
for (const file of SHARED) {
  if (!existsSync(join(ROOT, file))) {
    fail(file, 1, 'missing: the shared block every repo carries');
  } else {
    shared.set(file, digestOf(file));
  }
}
let compared = 0;
for (const sibling of SIBLINGS) {
  if (posix.basename(ROOT) === sibling) continue;
  const dir = join(ROOT, '..', sibling);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
  for (const [file, sha] of shared) {
    if (!existsSync(join(dir, file))) {
      fail(file, 1, `missing in the sibling repo ${sibling}`);
      continue;
    }
    const otherSha = createHash('sha256').update(readFileSync(join(dir, file))).digest('hex');
    if (otherSha !== sha) {
      fail(file, 1, `differs from ${sibling}/${file}: ${sha.slice(0, 12)} here, ${otherSha.slice(0, 12)} there`);
    }
  }
  compared += 1;
}

// ---- 7. every skill file named in the trigger table exists ----------------
if (existsSync(join(ROOT, TRIGGERS))) {
  const text = read(TRIGGERS);
  for (const match of text.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
    const target = posix.join(SKILLS, match[1]);
    if (!existsSync(join(ROOT, target))) {
      fail(TRIGGERS, lineOf(text, match.index), `points at ${target}, which does not exist`);
    }
  }
}

if (shared.size > 0) {
  const line = [...shared].map(([file, sha]) => `${posix.basename(file)} ${sha.slice(0, 12)}`).join(' · ');
  console.log(`shared: ${line} (${compared} sibling repo(s) compared)`);
}

// ---- 6. every rule this repo carries has a test ---------------------------
// Chenzo's standing rule: a rule with no test is a defect, reported like any other. The map and its canary live in
// scripts/check-rule-tests.mjs, so there is one implementation and this guard names it.
const ruleTests = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-rule-tests.mjs')], { cwd: ROOT, encoding: 'utf8' });
if (ruleTests.status !== 0) {
  const out = `${ruleTests.stdout || ''}${ruleTests.stderr || ''}`.trim();
  for (const line of out.split('\n')) if (line.trim()) fail('docs/skills/rule-tests.json', 1, line.trim());
}

// ---- report ---------------------------------------------------------------
if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  console.error(`check-agent-rules: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`check-agent-rules: ok — ${files.length} rule file(s), ${CONFIG.moneyFolders.length} money folder(s), every rule has a test`);
