#!/usr/bin/env node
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
//
// It reads. It writes nothing. It needs no dependencies.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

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
function lines(text) {
  return text.split('\n');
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
    continue;
  }
  const local = join(folder, 'AGENTS.md');
  if (!existsSync(join(ROOT, local))) {
    fail(local, 1, `missing: ${folder}/ holds a money path, a vote path, a doc ingest or a scanner`);
  }
}

// ---- 3. a pointer must land on a file --------------------------------------
const POINTER = /(?:^|[\s(`'"])((?:[\w.-]+\/)*[\w.-]*AGENTS\.md|docs\/skills\/[\w.-]+\.md)/gm;
const files = [TRIGGERS, ...agentFiles()].filter((file) => existsSync(join(ROOT, file)));

if (!existsSync(join(ROOT, TRIGGERS))) {
  fail(TRIGGERS, 1, 'missing: every repo carries a trigger table');
}

for (const file of files) {
  const text = read(file);
  for (const match of text.matchAll(POINTER)) {
    const target = match[1];
    if (target.startsWith('docs/skills/') || target === 'AGENTS.md' || target.includes('/AGENTS.md')) {
      const resolved = target.startsWith('docs/skills/') || target === 'AGENTS.md'
        ? target
        : target;
      if (!existsSync(join(ROOT, resolved))) {
        fail(file, lineOf(text, match.index), `points at ${resolved}, which does not exist`);
      }
    }
  }
}

// ---- 4. every rule id in the trigger table has a rule file ----------------
if (existsSync(join(ROOT, TRIGGERS))) {
  if (!existsSync(join(ROOT, SKILLS))) {
    fail(SKILLS, 1, 'missing: the long-form rule files');
  } else {
    const text = read(TRIGGERS);
    const ids = new Set([...text.matchAll(/\bR([1-7])\b/g)].map((m) => m[1]));
    for (const id of ids) {
      const prefix = `R${id}-`;
      const hit = readdirSync(join(ROOT, SKILLS)).find((name) => name.startsWith(prefix) && name.endsWith('.md'));
      if (hit === undefined) {
        const line = lines(text).findIndex((l) => l.includes(`R${id}`)) + 1;
        fail(TRIGGERS, line, `names R${id} but ${SKILLS}/R${id}-${RULE_NAMES[id]}.md is missing`);
      }
    }
  }
}

// ---- 5. the facts in a doc are the facts in the repo ----------------------
const authority = { addresses: new Set(), chains: new Set() };
for (const file of CONFIG.authority) {
  if (!existsSync(join(ROOT, file))) {
    fail(file, 1, 'authority file does not exist — update CONFIG.authority');
    continue;
  }
  const text = read(file).toLowerCase();
  for (const match of text.matchAll(/0x[0-9a-f]{40}/g)) authority.addresses.add(match[0]);
  for (const [name, id] of CHAIN_NAMES) {
    if (text.includes(name)) authority.chains.add(id);
  }
  for (const match of text.matchAll(/"chain_?id"\s*:\s*"?(\d+)"?/g)) {
    authority.chains.add(match[1]);
  }
}

for (const file of files) {
  const text = read(file);
  for (const match of text.matchAll(/0x[0-9a-fA-F]{40}/g)) {
    if (!authority.addresses.has(match[0].toLowerCase())) {
      fail(file, lineOf(text, match.index), `address ${match[0]} is not in ${CONFIG.authority.join(', ')}`);
    }
  }
  for (const match of text.matchAll(/\b(8453|42161|11155111|43114|137|56|324)\b/g)) {
    if (!authority.chains.has(match[1])) {
      fail(file, lineOf(text, match.index), `chain id ${match[1]} is not in ${CONFIG.authority.join(', ')}`);
    }
  }
  const named = text.matchAll(/chain id\s+`?(\d+)`?/gi);
  for (const match of named) {
    if (!authority.chains.has(match[1]) && CHAIN_IDS.includes(match[1])) {
      fail(file, lineOf(text, match.index), `chain id ${match[1]} is not in ${CONFIG.authority.join(', ')}`);
    }
  }
}

// ---- report ---------------------------------------------------------------
if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  console.error(`check-agent-rules: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`check-agent-rules: ok — ${files.length} rule file(s), ${CONFIG.moneyFolders.length} money folder(s)`);
