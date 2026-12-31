// PURPOSE: Highrisk.test module or file in chronos-console.
'use strict';
// The first group of the untested program (tooling/coverage-program.json): the names that can send, sign, size a
// trade or refuse. Nothing here touches a network: every chain answer comes from a two-line stand-in, so what is
// proven is the decision the code makes — which artifact is sent, how a payout is split into transactions, what gas
// is charged for a receipt, and which key names and signatures the KMS path accepts.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers: _ethers } = require('ethers');
const D = require('../lib/deploy.cjs');
const PO = require('../lib/payout.cjs');
const K = require('../lib/kms.cjs');
const G = require('../lib/gas.cjs');

const V3 = { contract: 'ChronosFlashArbV3', abi: [{ type: 'function', name: 'version', inputs: [], outputs: [{ type: 'string' }] }] };
const V2 = { contract: 'ChronosFlashArbV2', abi: [{ type: 'function', name: 'version', inputs: [], outputs: [{ type: 'string' }] }] };

test('deploy: the artifact must be the version the flag names, and the guard refuses each mismatch by name', () => {
  // the version is read from the contract name and answered by the ABI, not assumed
  assert.deepStrictEqual(D.versionOf(V3), { name: 'ChronosFlashArbV3', major: '3', answers: true });
  assert.deepStrictEqual(D.versionOf({}), { name: '', major: null, answers: false });
  assert.match(D.versionLabel(V3), /^3\.x · its ABI answers version\(\)$/);
  assert.match(D.versionLabel({ contract: 'ChronosFlashArb' }), /^1\.x · its ABI has no version\(\)/);
  assert.match(D.versionLabel({ contract: 'SomethingElse' }), /^an unknown build/);
  // a v2 artifact asked for as v3, an unknown artifact, and a v3 whose ABI cannot answer: three refusals
  assert.throws(() => D.assertVersion(V2, '3'), /is 2\.x, not 3\.x: the artifact and the flag disagree; reinstall \(nothing was sent\)/);
  assert.throws(() => D.assertVersion({ contract: 'Nope' }, '3'), /is not one of the shipped builds/);
  assert.throws(() => D.assertVersion({ contract: 'ChronosFlashArbV3', abi: [] }, '3'), /has no version\(\) returning a string, so it cannot answer the check/);
  assert.strictEqual(D.assertVersion(V3, '3').major, '3');
});

test('deploy: the price of a batch is every gas limit at 120%, at the node fee, and refuses a node with no fee', async () => {
  const provider = { getFeeData: async () => ({ maxFeePerGas: 10n ** 9n }), estimateGas: async () => 21000n };
  const txs = [{ to: '0x' + '1'.repeat(40), data: '0x' }, { to: '0x' + '1'.repeat(40), data: '0x' }, { to: '0x' + '1'.repeat(40), data: '0x' }];
  const p = await D.price(provider, '0x' + '2'.repeat(40), txs, 200000000000n);
  assert.deepStrictEqual(p.each, [25200n, 25200n, 25200n], 'the limit is the node estimate plus 20%');
  assert.strictEqual(p.gasTotal, 75600n);
  assert.strictEqual(p.maxFee, 10n ** 9n);
  assert.strictEqual(p.worstWei, 75600n * 10n ** 9n);
  assert.strictEqual(p.worstUsd, 0.1512, 'worst case is the full limit at the max fee, in dollars at the given ETH price');
  await assert.rejects(D.price({ getFeeData: async () => ({}), estimateGas: async () => 1n }, '0x' + '2'.repeat(40), txs, 1n), /no fee data; not sending/);
});

test('payout: the transactions are withdraw, then the T1 reserve, then the payout — each to its own address', () => {
  const contract = '0x' + 'a'.repeat(40), owner = '0x' + 'b'.repeat(40), vault = '0x' + 'c'.repeat(40), payout = '0x' + 'd'.repeat(40);
  const rows = [
    { symbol: 'USDC', address: '0x' + '1'.repeat(40), decimals: 6, amount: 100000000n, tax: 30000000n, payout: 70000000n, verified: true },
    { symbol: 'WETH', address: '0x' + '2'.repeat(40), decimals: 18, amount: 10n ** 17n, tax: 0n, payout: 10n ** 17n, verified: true },
  ];
  const list = PO.txs({ rows, contract, owner, vault, payout });
  assert.deepStrictEqual(list.map((t) => t.kind), ['withdraw', 'tax', 'payout', 'withdraw', 'payout'], 'a zero reserve writes no transaction');
  assert.deepStrictEqual(list.map((t) => t.to), [owner, vault, payout, owner, payout]);
  assert.strictEqual(list[0].tx.to, contract, 'the withdrawal is a call to the contract');
  assert.strictEqual(list[1].tx.to, rows[0].address, 'the reserve is a transfer of the token itself');
  // the same wallet as the payout target is paid once, by the withdrawal, and never twice
  const once = PO.txs({ rows: [rows[0]], contract, owner, vault, payout: owner });
  assert.deepStrictEqual(once.map((t) => t.kind), ['withdraw', 'tax']);
});

test('payout: gas is read from the receipts after a block, and the last confirmed payout block is the high-water mark', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-payout-'));
  fs.writeFileSync(path.join(dir, 'payouts.jsonl'), [
    JSON.stringify({ state: 'confirmed', block: 5 }),
    JSON.stringify({ state: 'pending', block: 9 }),
    'not json at all',
    JSON.stringify({ state: 'confirmed', block: 7 }),
  ].join('\n'));
  assert.strictEqual(PO.lastPayoutBlock(dir), 7, 'only a confirmed payout moves the mark');
  assert.strictEqual(PO.lastPayoutBlock(path.join(dir, 'missing')), 0, 'no history means block zero, not a throw');
  const h1 = '0x' + '1'.repeat(64), h2 = '0x' + '2'.repeat(64), bad = 'nope';
  const provider = { getTransactionReceipt: async (h) => ({ blockNumber: h === h1 ? 6 : 4, gasUsed: 21000n, gasPrice: 10n }) };
  const g = await PO.gasSince(provider, [h1, h2, bad], 5);
  assert.deepStrictEqual(g, { wei: 210000n, n: 1 }, 'a receipt at or below the mark is not charged again, and a non-hash is never asked for');
});

test('kms: a DER signature parses to r and s, and a bad container is refused rather than read as a signature', () => {
  const der = (r, s) => {
    const int = (v) => { const hex = v.toString(16); const body = Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex'); const pad = body[0] & 0x80 ? Buffer.concat([Buffer.from([0]), body]) : body; return Buffer.concat([Buffer.from([0x02, pad.length]), pad]); };
    const body = Buffer.concat([int(r), int(s)]);
    return Buffer.concat([Buffer.from([0x30, body.length]), body]);
  };
  const r = 0x1234n, s = 0x5678n;
  assert.deepStrictEqual(K.parseDer(der(r, s)), { r, s });
  assert.throws(() => K.parseDer(Buffer.from([0x31, 0x00])), /malformed DER signature/);
  assert.throws(() => K.parseDer(Buffer.from([0x30, 0x05, 0x02, 0x01, 0x01])), /malformed DER signature/);
});

test('kms: only a full key version name is accepted, and only an https or localhost endpoint', () => {
  const name = 'projects/p/locations/l/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1';
  assert.ok(K.KEY_RE.test(name)); assert.ok(!K.KEY_RE.test('projects/p/locations/l/keyRings/r/cryptoKeys/k'));
  assert.throws(() => new K.KmsSigner('short-name'), /must be a full key version name/);
  assert.throws(() => new K.KmsSigner(name, null, { endpoint: 'http://kms.example/v1/' }), /must be https \(or localhost for tests\)/);
  const s = new K.KmsSigner(name, null, { endpoint: 'http://127.0.0.1:9/v1/', token: async () => 'test', fetchImpl: async () => { throw new Error('no network in a test'); } });
  assert.strictEqual(typeof s.signDigest, 'function', 'the localhost endpoint is accepted and construction succeeds');
});

test('gas desk: a route type is priced only after enough measurements, with the margin and the max applied', () => {
  const g = new G.GasDesk();
  assert.strictEqual(g.unitsFor(['v3', 'v2'], 'aave_v3'), null, 'nothing measured yet: the caller keeps its own assumption');
  for (const u of [100000, 120000, 140000]) g.learn(['v3', 'v2'], 'aave_v3', u);
  const got = g.unitsFor(['v3', 'v2'], 'aave_v3');
  assert.ok(got >= 140000 && got <= 140000 * 1.15 + 1, 'the worst of the size and its max, times the margin');
  assert.strictEqual(g.unitsFor(['v3', 'v2'], 'balancer_v2'), g.unitsFor(['v2', 'v2'], 'balancer_v2'), 'an unmeasured route type falls back to the leg count');
  g.observePrice(1); g.observePrice(1); g.observePrice(1); g.observePrice(1); g.observePrice(1);
  assert.strictEqual(g.spike(), null, 'too few prices to call a spike');
  for (let i = 0; i < 20; i += 1) g.observePrice(1);
  g.observePrice(10);
  assert.deepStrictEqual(g.spike(), { now: 10, median: 1 }, 'ten times the median is a spike and says so');
  assert.ok(Object.keys(g.unitsMap()).length >= 1);
});
