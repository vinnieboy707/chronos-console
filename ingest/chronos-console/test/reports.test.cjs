// PURPOSE: Reports.test module or file in chronos-console.
'use strict';
// The untested program, group "reports". Every test here proves a NUMBER against fixed input, or a formatter against
// exact output. A missing or zero value must not read as a real number. Nothing here reaches a network.
const test = require('node:test');
const assert = require('node:assert');
const { ethers: _ethers } = require('ethers');
const BA = require('../lib/balances.cjs');
const MODE = require('../lib/mode.cjs');
const MS = require('../lib/milestones.cjs');
const HD = require('../tui/hd.cjs');
const W = require('../tui/widgets.cjs');
const ANSI = require('../tui/ansi.cjs');

const enc = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const vis = (s) => ANSI.strip(s);
const node = (amount, eth = 0n) => ({ send: async () => '0x10', getBalance: async () => eth, call: async () => enc(amount) });

test('balances: the amounts a node returns are the amounts reported for each token and for ETH', async () => {
  const contract = '0x' + 'a'.repeat(40);
  const t1 = { symbol: 'USDC', address: '0x' + '1'.repeat(40), decimals: 6 };
  const t2 = { symbol: 'WETH', address: '0x' + '2'.repeat(40), decimals: 18 };
  const out = await BA.readAt(node(1234567n, 5000000000000000000n), 16, [contract], [t1, t2]);
  assert.strictEqual(out[contract].eth, 5000000000000000000n, 'five ETH exactly');
  assert.strictEqual(out[contract].tokens[t1.address], 1234567n, '1.234567 USDC in base units');
  assert.strictEqual(out[contract].tokens[t2.address], 1234567n);
});

test('balances: the index reader maps its JSON to the same base units, and a missing value stays null, not zero', async () => {
  const a = '0x' + 'a'.repeat(40);
  const tok = '0x' + '1'.repeat(40);
  const feed = async (u) => ({
    ok: true,
    json: async () => (String(u).endsWith('/token-balances')
      ? [{ token: { address_hash: tok }, value: '2500000' }]
      : { coin_balance: '1000000000000000000' }),
  });
  const out = await BA.readBlockscout('http://127.0.0.1:9', [a], feed);
  assert.strictEqual(out[a].eth, 1000000000000000000n);
  assert.strictEqual(out[a].tokens[tok.toLowerCase()], 2500000n);
  const empty = await BA.readBlockscout('http://127.0.0.1:9', [a], async () => ({ ok: true, json: async () => ({}) }));
  assert.strictEqual(empty[a].eth, null, 'no coin_balance is null, not zero');
  assert.deepStrictEqual(empty[a].tokens, {});
});

test('shadow mode: the numbers are counts and a rate over the window, and no simulations is a rate of zero, not NaN', () => {
  const now = 1765500000000;
  const runs = [
    { at: now - 3600000, stage: 'done', win: true, netUsd: 2 },
    { at: now - 3500000, stage: 'simulation', win: false, netUsd: 0 },
    { at: now - 3400000, stage: 'done', win: true, netUsd: 1 },
    { at: now - 3300000, stage: 'preflight', netUsd: 0 },
  ];
  const s = MODE.shadowStats(runs, now);
  assert.strictEqual(s.runs, 4); assert.strictEqual(s.sims, 3); assert.strictEqual(s.wins, 2);
  assert.ok(Math.abs(s.winRate - 2 / 3) < 1e-12, 'two wins of three simulations');
  assert.strictEqual(s.sumNetUsd, 3);
  assert.strictEqual(s.observedMin, 60, 'one hour of observation');
  assert.ok(Math.abs(s.perDayUsd - 72) < 1e-9, '$3 an hour is $72 a day');
  assert.strictEqual(s.lastBlocked.stage, 'preflight');
  const none = MODE.shadowStats([], now);
  assert.strictEqual(none.winRate, 0); assert.strictEqual(none.perDayUsd, null, 'no observation is null, never a rate');
  assert.strictEqual(none.runs, 0);
});

test('milestones: a finished step reports how long it took, a running one how long so far, and a step with neither says nothing', () => {
  const list = [{ id: 'a', done: true }, { id: 'b', done: false }];
  const now = 1000000;
  const out = MS.withTimes(list, { done: { a: { tookMs: 1500 } }, current: { id: 'b', at: now - 3000 } }, now);
  assert.strictEqual(out[0].tookMs, 1500); assert.strictEqual(out[0].runningMs, null);
  assert.strictEqual(out[1].runningMs, 3000); assert.strictEqual(out[1].tookMs, null);
  const bare = MS.withTimes(list, {}, now);
  assert.deepStrictEqual(bare.map((m) => [m.tookMs, m.runningMs]), [[null, null], [null, null]], 'no time is null, not 0');
});

test('milestones: the ladder lines name the exact rungs and the money after the reserve', () => {
  const l = MS.ladderLines(0);
  assert.match(l[0], /^PROFIT LADDER TO \$100,000: 0\/\d+ rungs · next: .+ \(\d+% of the way\)$/);
  assert.ok(l.slice(1).every((x) => / \(you keep \$[\d,]+ after the 30% tax reserve\)$/.test(x)), 'every rung prints the kept money with thousands separators');
  const done = MS.ladderLines(100000);
  assert.match(done[0], /\/\d+ rungs · complete$/);
});

test('hd.short: thousands and millions round to one decimal, a dollar keeps its sign, and a non-number is a dash', () => {
  assert.strictEqual(HD.short(1234), '1.2k');
  assert.strictEqual(HD.short(1234567), '1.2M');
  assert.strictEqual(HD.short(1234, '$'), '$1.2k');
  assert.strictEqual(HD.short(-1234, '$'), '-$1.2k');
  assert.strictEqual(HD.short(42.5), '42.50');
  assert.strictEqual(HD.short(0.0004), '0.000');
  assert.strictEqual(HD.short(NaN), '—', 'a missing value is a dash, never 0.000');
  assert.strictEqual(HD.short(undefined), '—');
});

test('widgets.sparkline: it draws one cell per value and never turns an empty series into a number', () => {
  const s = W.sparkline([1, 2, 3, 4], 4);
  assert.strictEqual(vis(s).length, 4);
  const empty = vis(W.sparkline([], 6));
  assert.strictEqual(empty.length, 6);
  assert.ok(!/[0-9]/.test(empty), 'an empty series is dots and spaces, not digits');
  const flat = vis(W.sparkline([5, 5, 5], 3));
  assert.strictEqual(flat.length, 3);
});

test('widgets.box and hjoin: the frame is exact, and two blocks line up by their widest cell', () => {
  const b = W.box('T', ['a', '42'], 20).map(vis);
  assert.strictEqual(b.length, 4, 'top, two lines, bottom');
  for (const line of b) assert.strictEqual([...line].length, 20, `every line is 20 wide: ${JSON.stringify(line)}`);
  assert.match(b[0], /^╭─ T /);
  const joined = W.hjoin([['a', 'bb'], ['cc', 'd']], 1).map(vis);
  assert.strictEqual(joined[0], 'a  cc');
  assert.strictEqual(joined[1], 'bb d ');
});

test('ansi: strip removes every escape, withBg wraps a line in its background, and neither changes the text', () => {
  const painted = '\u001b[31mred\u001b[0m text';
  assert.strictEqual(ANSI.strip(painted), 'red text');
  const bg = ANSI.withBg('ok', '#112233');
  assert.strictEqual(ANSI.strip(bg), 'ok', 'the text is unchanged, only wrapped');
  assert.ok(bg.includes('\u001b['), 'a colour is present when colour is on');
});
