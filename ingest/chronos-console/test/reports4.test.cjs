'use strict';
// Group "reports", fourth batch: the three questions the genie offers, the unknowns it admits, the executor's own
// trade hashes, and the owner's marks. Each is a fixed input with an exact answer; nothing here touches a network.
const os = require('os');
const fs = require('fs');
const path = require('path');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-reports4-'));
process.env.CHRONOS_DATA_DIR = DATA; // before any module reads it at load time

const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/geniechat.cjs');
const F = require('../lib/foresight.cjs');
const RZ = require('../lib/realized.cjs');
const A = require('../lib/actions.cjs');

const HASH = '0x' + 'ab'.repeat(32);

test('geniechat.followups: three questions, the same three for the same state, and the engine fault is asked about', () => {
  const bad = { sections: [{ id: 'engine', state: 'bad' }], settings: {} };
  assert.deepStrictEqual(G.followups(null, [], 0), [
    'How do I start the engine?', 'How is the cadence, and were there long gaps?', 'What needs me right now?',
  ], 'with no board and no search cursor, it starts at the engine');
  assert.deepStrictEqual(G.followups(null, [], 0), G.followups(null, [], 0), 'the same state gives the same three');
  assert.deepStrictEqual(G.followups(bad, [], 1), ['What is blocking the closest route?', 'What did the company decide today?', 'What needs me right now?']);
  assert.deepStrictEqual(G.followups(bad, [{ id: 'x' }], 5), ['How do I connect my portal?', 'What would the payout look like?', 'Where does the money actually come from?']);
  for (const seq of [0, 1, 2, 3, 7, -4]) {
    const q = G.followups(bad, [], seq);
    assert.strictEqual(q.length, 3); assert.strictEqual(new Set(q).size, 3, 'three different questions');
  }
});

test('foresight.unknowns: what is missing is named as missing, not filled with a guess', () => {
  // unknowns() reads the shell first, then the env file. The input must be fixed for the answer to be exact: this
  // test used to read whatever the shell running it exported, so it passed only where ETHERSCAN_API_KEY happened to
  // be set and RPC and Supabase did not, and failed everywhere else (the third line, the Etherscan key, is real).
  const KEYS = ['ARB_RPC_URL', 'ALCHEMY_RPC_URL', 'SUPABASE_URL', 'ETHERSCAN_API_KEY'];
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  try {
    const u = F.unknowns({});
    assert.deepStrictEqual(u, [
      'no RPC url set: nothing authenticated can run',
      'SUPABASE_URL missing: handoff filing is blocked',
      'no Etherscan key: competitor research falls back to public endpoints',
    ]);
    assert.ok(u.every((x) => /no |missing/.test(x)), 'every line says what is absent');
    // the same three, present in an env file, leave nothing unknown: each line is driven by an absence, not a guess
    const envFile = path.join(DATA, '.env.unknowns');
    fs.writeFileSync(envFile, 'ARB_RPC_URL=http://127.0.0.1:9\nSUPABASE_URL=http://127.0.0.1:9\nETHERSCAN_API_KEY=test-only\n');
    assert.deepStrictEqual(F.unknowns({ envFile }), [], 'nothing missing, nothing named');
    fs.writeFileSync(envFile, 'ARB_RPC_URL=http://127.0.0.1:9\n');
    assert.deepStrictEqual(F.unknowns({ envFile }), ['SUPABASE_URL missing: handoff filing is blocked', 'no Etherscan key: competitor research falls back to public endpoints']);
  } finally { for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

test('realized.tradeHashes: the executor log gives its hashes lowercased, and a broken line adds nothing', () => {
  const file = path.join(DATA, 'executions.jsonl');
  fs.writeFileSync(file, [
    JSON.stringify({ txHash: HASH }),
    JSON.stringify({ txHash: '0x' + 'CD'.repeat(32) }),
    '{not json',
    JSON.stringify({ txHash: '0xnotahash' }),
    JSON.stringify({ txHash: HASH }), // the same trade twice is one hash
  ].join('\n'));
  const s = RZ.tradeHashes(DATA);
  assert.strictEqual(s.size, 2);
  assert.ok(s.has(HASH)); assert.ok(s.has('0x' + 'cd'.repeat(32)));
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-nolog-'));
  assert.strictEqual(RZ.tradeHashes(empty).size, 0, 'no log yet is an empty set, not an error');
  fs.rmSync(empty, { recursive: true, force: true });
});

test('actions.mark: marking a step writes the date, and unmarking removes it, in the data folder', () => {
  A.mark('env-perms', true);
  const file = path.join(DATA, 'actions.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(saved['env-perms'], /^\d{4}-\d{2}-\d{2}T/, 'the date is recorded as an ISO timestamp');
  A.mark('env-perms', false);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {}, 'unmarking leaves no trace of the step');
  A.mark('second', true); A.mark('third', true);
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort(), ['second', 'third']);
});
