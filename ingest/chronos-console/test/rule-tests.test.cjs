// PURPOSE: Rule tests.test module or file in chronos-console.
'use strict';
// Chenzo's standing rule: every policy and rule needs a test. One test per rule this repo carries, each written so it
// fails when the rule is broken. The map lives in docs/skills/rule-tests.json and `node scripts/check-rule-tests.mjs`
// refuses a rule that has no entry. These tests use the console's own functions: no network, no key, no send.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ethers } = require('ethers');

const KA = require('../lib/keyagent.cjs');
const RZ = require('../lib/realized.cjs');
const E = require('../lib/engine.cjs');
const M = require('../lib/mode.cjs');
const J = require('../lib/journal.cjs');
const S = require('../lib/safety.cjs');
const { readExecPolicy } = require('../lib/execpolicy.cjs');

const ROOT = path.join(__dirname, '..');
const CONTRACT = '0x31837899Aa8e17a5EF802A17e86149216545D076';

// ── R1 money gate ───────────────────────────────────────────────────────────────────────────────────────────────

test('R1: the key agent refuses a wrong chain, a wrong destination, a gas limit out of range and worst-case gas over the cap', () => {
  const selectors = KA.executeSelectors();
  const selector = [...selectors][0];
  const base = { chainId: 42161n, to: CONTRACT, value: 0n, type: 2, data: selector, gasLimit: 1000000n, maxFeePerGas: 10n ** 9n };
  const why = (patch) => KA.refuse({ ...base, ...patch }, { contract: CONTRACT, selectors });

  assert.strictEqual(why({}), null, 'the honest transaction is signable: the gate must not refuse everything');
  assert.match(why({ chainId: 1n }), /chain 1 is not Arbitrum One/, 'CHAIN_ID: a wrong chain never signs');
  assert.match(why({ to: '0x' + '11'.repeat(20) }), /only your contract/, 'DEST: another address never signs');
  assert.match(why({ value: 1n }), /a trade never carries ETH/);
  assert.match(why({ data: '0xa9059cbb' }), /only the contract's execute\(\) is signed/, 'an ERC-20 transfer is not a trade');
  assert.match(why({ gasLimit: 0n }), /outside 1…/, 'GAS: a zero gas limit is refused');
  assert.match(why({ gasLimit: 32_000_000n, maxFeePerGas: 10n ** 10n }), /over the 0\.05 ETH cap per trade/, 'AMOUNT_CAP: worst-case gas over the cap is refused');
});

test('R1: a contract address that is not 20 hex bytes is refused, and a wrong checksum is pinned as normalised', () => {
  const bad = '0x31837899Aa8e17a5EF802A17e86149216545d076'; // one letter's case changed: the checksum no longer holds
  assert.throws(() => ethers.getAddress(bad), 'the library refuses a wrong checksum');
  assert.strictEqual(RZ.contractFrom(() => 'nope'), null, 'CHECKSUM: a word is not an address');
  assert.strictEqual(RZ.contractFrom(() => '0x' + '11'.repeat(19)), null, 'CHECKSUM: 19 bytes is not an address');
  assert.strictEqual(RZ.contractFrom(() => '0x' + 'zz'.repeat(20)), null, 'CHECKSUM: not hex');
  const ok = RZ.contractFrom((k) => ({ CHRONOS_FLASH_ARB_ADDRESS: CONTRACT })[k]);
  assert.strictEqual(ok.key, 'CHRONOS_FLASH_ARB_ADDRESS');
  // Pinned, not praised: the console lowercases before it checksums, so a wrong mixed-case checksum is normalised
  // rather than refused. This test fails if that behaviour changes, and the report names it as a gap in the rule.
  assert.strictEqual(RZ.contractFrom((k) => ({ CHRONOS_FLASH_ARB_ADDRESS: bad })[k]).address, CONTRACT);
});

test('R1: an execution policy value outside its bounds is refused and the default stands', () => {
  const r = readExecPolicy((k) => ({ EXEC_MAX_GAS_UNITS: '9999999', CHRONOS_MODE: 'live' })[k]);
  assert.ok(r.problems.some((p) => /EXEC_MAX_GAS_UNITS=9999999 outside 200000–5000000/.test(p)), 'the cap is reported: ' + r.problems.join('; '));
  assert.strictEqual(r.policy.EXEC_MAX_GAS_UNITS, 1500000, 'the out-of-range cap is refused, not widened');
  assert.strictEqual(r.policy.CHRONOS_MODE, 'auto', 'an unknown mode is not a live mode');
});

test('R1: a key-shaped string is redacted from a log line and a public address stays readable', () => {
  const key = '0x' + 'ab'.repeat(32);
  const line = S.redact(`signer ${key} via https://arb1.example/KEYED and owner ${CONTRACT}`);
  assert.ok(!line.includes(key), 'a 32-byte key never reaches a log');
  assert.match(line, /0x\[64-hex\]/);
  assert.ok(!line.includes('KEYED'), 'the keyed RPC URL is masked');
  assert.ok(line.includes(CONTRACT), 'a public address stays readable so the command can still be run');
});

test('R1: no key-shaped secret sits in a tracked code file', () => {
  const dirs = ['lib', 'bin', 'tui'];
  // Public curve constants are not secrets. The secp256k1 group order is printed in every ECDSA reference.
  // A public mainnet transaction hash is not a secret either: chronos study --winners checks its Etherscan path against the
  // winner 0xd3248f… on Arbitrum One (lib/study.cjs SOURCE_TX), readable by anyone on arbiscan.io.
  const PUBLIC = new Set(['0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141', '0xd3248f32286e6fff948db782542f76d9db1a9410716a92e637a6f6982eabb00f']);
  const findings = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) { walk(full); continue; }
      if (!/\.(cjs|js|json)$/.test(name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const match of text.matchAll(/0x[0-9a-fA-F]{64}\b/g)) {
        if (PUBLIC.has(match[0].toLowerCase())) continue;
        findings.push(`${path.relative(ROOT, full)}: ${match[0].slice(0, 10)}…`);
      }
    }
  };
  for (const d of dirs) walk(path.join(ROOT, d));
  assert.deepStrictEqual(findings, [], 'a secret-shaped string in a tracked file fails this scan');
});

test('R1: every command written for Chenzo is one line', () => {
  const bad = [];
  for (const name of fs.readdirSync(path.join(ROOT, 'docs')).filter((n) => n.endsWith('.md'))) {
    const file = path.join(ROOT, 'docs', name);
    for (const [i, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
      const command = line.trim();
      if (!/^chronos\s/.test(command)) continue;
      if (command.includes('<<') || command.endsWith('\\') || command.includes('!') || /\n/.test(command)) {
        bad.push(`docs/${name}:${i + 1}: ${command.slice(0, 60)}`);
      }
    }
  }
  assert.deepStrictEqual(bad, [], 'a heredoc, a backslash continuation or a `!` garbles a Termux paste');
});

// ── R2 ledger ───────────────────────────────────────────────────────────────────────────────────────────────────

test('R2: a sent trade with no fee row has moved no money', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  const hash = '0x' + 'ab'.repeat(32);
  J.recordTrade.sent(dir, { venue: 'route-a', sizeUsd: 100, expectedUsd: 1.2, txHash: hash, block: 7 });
  let s = J.summary(dir);
  assert.strictEqual(s.trades, 1, 'the send is on the record');
  assert.strictEqual(s.settled, 0, 'no receipt, no fill');
  assert.strictEqual(s.realizedUsd, 0);
  assert.strictEqual(s.netUsd, 0, 'money moved: no');
  J.recordTrade.settled(dir, { venue: 'route-a', sizeUsd: 100, expectedUsd: 1.2, realizedUsd: 1.5, gasUsd: 0.2, status: 'success', txHash: hash, block: 7 });
  J.recordTrade.settled(dir, { venue: 'route-a', sizeUsd: 100, expectedUsd: 1.2, realizedUsd: 1.5, gasUsd: 0.2, status: 'success', txHash: hash, block: 7 });
  s = J.summary(dir);
  assert.strictEqual(s.settled, 1, 'a trade written twice still counts once');
  assert.strictEqual(s.netUsd, 1.3, 'money moved: yes, and gas is subtracted');
});

// ── R4 numbers ──────────────────────────────────────────────────────────────────────────────────────────────────

test('R4: the live switch stops on two reverts in a row and on the daily gas cap', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  const policy = { CHRONOS_MODE: 'auto', MAX_CONSECUTIVE_REVERTS: 2, MAX_DAILY_GAS_USD: 5, GUARD_MIN_SENDS: 5, EXEC_MIN_GAS_ETH: 0.002, PROMOTE_MIN_WINS: 1, PROMOTE_MIN_WIN_RATE_BPS: 1 };
  const shadow = { wins: 9, sims: 10, winRate: 0.9, perDayUsd: 50 };
  const live = (reverts, lossGasUsd) => ({ day: M.utcDay(now), netUsd: 0, sent: 3, reverted: reverts, consecutiveReverts: reverts, gasUsd: 0, lossGasUsd });
  const run = (l) => M.evaluate({ policy, goMinUsdPerDay: 0, maxDailyDrawdownUsd: 5, exec: { executorReady: true }, shadow, live: l, prev: { mode: 'LIVE' }, now });

  assert.strictEqual(run(live(1, 0)).mode, 'LIVE', 'one revert is not a stop');
  const two = run(live(2, 0));
  assert.strictEqual(two.mode, 'SHADOW', 'two reverts in a row stop the live switch');
  assert.match(two.heldWhy, /reverts in a row/);
  const cap = run(live(0, 5));
  assert.strictEqual(cap.mode, 'SHADOW', 'the daily gas cap stops the live switch');
  assert.match(cap.heldWhy, /gas lost to reverts today/);
});

test('R4: a trade below the floor is not approved', () => {
  const cfg = { MIN_NET_PROFIT_USD: 1, FLOOR_GAS_MULT: 2, GAS_CEILING_GWEI: 0.05, MAX_SLIPPAGE_BPS: 50, MAX_LEGS: 4 };
  assert.strictEqual(E.floorUsd(cfg, 0.75), 1.5, 'the floor is the larger of your minimum and twice this send gas');
  const d = E.decide({
    cand: { netUsd: 1.2, gasUsd: 0.75, impacts: [10, 10], amount: 1 },
    cfg, gasGwei: 0.01, assetUsd: 1, route: { markets: [{ executable: true }] }, availableLiquidity: null, flashEnabled: true,
  });
  assert.strictEqual(d.approved, false);
  assert.ok(d.reasons.some((r) => /below floor/.test(r)), 'the refusal names the floor: ' + d.reasons.join('; '));
});

// ── R5 canon ───────────────────────────────────────────────────────────────────────────────────────────────────

test('R5: every imported document names its source and its import date', () => {
  const dir = path.join(ROOT, 'docs', 'imported');
  const bad = [];
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    if (!/^Source:/m.test(text)) bad.push(`docs/imported/${name}: no Source line`);
    if (!/Imported \d{4}-\d{2}-\d{2}/.test(text)) bad.push(`docs/imported/${name}: no import date`);
  }
  assert.deepStrictEqual(bad, [], 'a claim row without its URL and date is removed, not softened');
});

// ── R7 profit ──────────────────────────────────────────────────────────────────────────────────────────────────

test('R7: a confirmed send with no profit event books its gas as a loss, never a profit', async () => {
  const weth = '0x' + '22'.repeat(20);
  const assets = [{ address: weth, symbol: 'WETH', decimals: 18, price8: 200_000_000_000n }];
  const hash = '0x' + '11'.repeat(32);
  const receipts = { [hash]: { status: 1, gasUsed: 100000n, gasPrice: 10n ** 9n, blockNumber: 5, logs: [] } };
  const provider = { getTransactionReceipt: async (h) => receipts[String(h).toLowerCase()] || null };

  const none = await RZ.verifyRealized({ provider, contract: CONTRACT, hashes: [hash], assets, wethAddress: weth, taxBps: 3000, tradeHashes: [hash] });
  assert.strictEqual(none.executions[0].noProfitEvent, true, 'a receipt with no Arbitrage event is not a profit');
  assert.ok(none.totalNetUsd < 0, 'it books the gas as a loss');
  assert.strictEqual(none.profiting, false);

  const pending = await RZ.verifyRealized({ provider: { getTransactionReceipt: async () => null }, contract: CONTRACT, hashes: [hash], assets, wethAddress: weth, taxBps: 3000, tradeHashes: [hash] });
  assert.strictEqual(pending.executions.length, 0, 'a quote or an unmined send books nothing');
  assert.strictEqual(pending.totalNetUsd, 0);

  const noContract = await RZ.verifyRealized({ provider, contract: null, hashes: [hash], assets });
  assert.strictEqual(noContract.note, 'no contract address set', 'no contract is said plainly, never guessed');
});
