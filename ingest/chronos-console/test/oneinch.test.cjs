'use strict';
// 1inch slow loop (lib/oneinch.cjs): the routable-source diff against venues.json, the fee-on-transfer list, and the
// two rules that keep it slow — a floor on the cadence and no network call without a key. The service is played by a
// fake fetch; the real counterpart is api.1inch.com, which `chronos oneinch` and `chronos connections` reach live.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const O = require('../lib/oneinch.cjs');

const sources = JSON.stringify({ protocols: [{ id: 'UNISWAP_V3' }, { id: 'SUSHI' }, { id: 'FLUID_DEX_T1' }] });
const tokens = JSON.stringify({ tokens: {
  '0xAAAA000000000000000000000000000000000001': { address: '0xAAAA000000000000000000000000000000000001', symbol: 'FOT', decimals: 18, isFoT: true },
  '0xBBBB000000000000000000000000000000000002': { address: '0xBBBB000000000000000000000000000000000002', symbol: 'WETH', decimals: 18, isFoT: false },
} });
const fake = (answers) => { const seen = []; const f = (url) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { seen.push(url); const a = answers[Math.min(seen.length - 1, answers.length - 1)]; if (a === 'down') throw new Error('getaddrinfo ENOTFOUND api.1inch.com'); return { status: a, ok: a === 200, text: () => (Promise.resolve(a === 200 ? (url.includes('liquidity-sources') ? sources : tokens) : '{"error":"x"}')) }; })()); }); }; f.seen = seen; return f; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-oneinch-'));
const get = (v) => (k) => (k === 'ONEINCH_API_KEY' ? v : undefined);

test('the diff matches the families we trade and flags the ones we do not, whatever the punctuation', () => {
  const venues = [{ id: 'uniswap_v3' }, { id: 'sushi_v3', family: 'SUSHI' }];
  const r = O.compare(['UNISWAP_V3', 'SUSHI', 'FLUID_DEX_T1', 'UNISWAP_V3'], venues);
  assert.strictEqual(r.matched.length, 2, 'two families answer a venue, and a repeated id is counted once');
  assert.strictEqual(r.matched[0].venue, 'uniswap_v3');
  assert.deepStrictEqual(r.missing, ['FLUID_DEX_T1'], 'a family with no venue here is the flag, not a failure');
});

test('the ids 1inch actually returns on Arbitrum answer the venue ids venues.json uses', () => {
  assert.strictEqual(O.canon('ARBITRUM_UNISWAP_V3'), O.canon('uniswap_v3'), 'the chain is in front of the family name');
  assert.strictEqual(O.canon('ARBITRUM_SUSHISWAP_V3'), O.canon('sushi_v3'), 'SUSHISWAP is the same family as sushi');
  assert.strictEqual(O.canon('ARBITRUM_PANCAKESWAP_V3'), O.canon('pancake_v3'));
  const r = O.compare(['ARBITRUM_UNISWAP_V3', 'ARBITRUM_CURVE_V2_TRICRYPTO_NG'], [{ id: 'uniswap_v3' }]);
  assert.deepStrictEqual(r.missing, ['ARBITRUM_CURVE_V2_TRICRYPTO_NG'], 'one venue matches even when 1inch prefixes the chain');
});

test('the fee-on-transfer list is only the tokens 1inch marks isFoT, with lowercase addresses', () => {
  const list = O.feeOnTransfer(JSON.parse(tokens).tokens);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].symbol, 'FOT');
  assert.strictEqual(list[0].address, '0xaaaa000000000000000000000000000000000001');
  assert.deepStrictEqual(O.feeOnTransfer({}), []);
});

test('the cadence has a floor no setting can lower, and a due run is due', () => {
  assert.ok(O.MIN_EVERY_MIN >= 60, 'this is a slow loop: a minute is the fastest it may ever run');
  const now = Date.parse('2026-12-05T12:00:00Z');
  assert.strictEqual(O.due(null, 720, now), true, 'no previous run: due');
  assert.strictEqual(O.due('2026-12-05T11:59:00Z', 720, now), false, 'a minute after the last run is not due');
  assert.strictEqual(O.due('2026-12-05T11:59:00Z', 1, now), false, 'a setting of 1 minute is clamped to the floor');
  assert.strictEqual(O.due('2026-12-05T00:00:00Z', 720, now), true, 'twelve hours later is due');
  assert.strictEqual(O.due('not a date', 720, now), true, 'an unreadable timestamp does not wedge the loop');
});

test('a run writes the diff and the blacklist, and reports only families that were not missing before', async (t) => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = fake([200, 200]);
  const r = await O.run({ get: get('k'.repeat(24)), dataDir: dir, venues: [{ id: 'uniswap_v3' }], fetchImpl: f, now: Date.parse('2026-12-05T12:00:00Z') });
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.sources, 3);
  assert.deepStrictEqual(r.newFamilies, ['FLUID_DEX_T1', 'SUSHI'], 'first run: every family we lack is new');
  assert.strictEqual(r.foT, 1);
  assert.strictEqual(f.seen[0], 'https://api.1inch.com/swap/v6.1/42161/liquidity-sources');
  assert.strictEqual(f.seen[1], 'https://api.1inch.com/swap/v6.1/42161/tokens');
  assert.strictEqual(f.seen.length, 2, 'two calls a run, never one per block');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'live', 'oneinch.json'), 'utf8'));
  assert.deepStrictEqual(saved.foTAddresses, ['0xaaaa000000000000000000000000000000000001']);
  assert.deepStrictEqual(saved.missing, ['FLUID_DEX_T1', 'SUSHI']);
  const again = await O.run({ get: get('k'.repeat(24)), dataDir: dir, venues: [{ id: 'uniswap_v3' }], fetchImpl: fake([200, 200]), now: Date.parse('2026-12-05T13:00:00Z') });
  assert.deepStrictEqual(again.newFamilies, [], 'the same missing families are not new twice');
});

test('no key means no call; a refusal is reported by status word and saves nothing over the last good run', async (t) => {
  const dir = tmp(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const none = fake([200, 200]);
  const nk = await O.run({ get: get(''), dataDir: dir, venues: [], fetchImpl: none });
  assert.strictEqual(nk.status, 'no-key');
  assert.strictEqual(none.seen.length, 0, 'a helper with no key spends no quota');
  const refused = await O.run({ get: get('k'.repeat(24)), dataDir: dir, venues: [], fetchImpl: fake([401]) });
  assert.strictEqual(refused.status, 'refused');
  assert.match(refused.detail, /liquidity-sources: HTTP 401/);
  assert.strictEqual(fs.existsSync(path.join(dir, 'live', 'oneinch.json')), false, 'nothing is written from a refusal');
  const down = await O.run({ get: get('k'.repeat(24)), dataDir: dir, venues: [], fetchImpl: fake(['down']) });
  assert.strictEqual(down.status, 'unreachable', 'a network error is not a refusal, and not a pass');
});

test('the fee-on-transfer list from the last run is the blacklist the engine reads at start-up (live.init)', async () => {
  const d = tmp();
  assert.strictEqual(O.blacklist(d).size, 0, 'no run yet: nothing is blacklisted, nothing is invented');
  const r = await O.run({ get: get('k'), dataDir: d, venues: [{ id: 'uniswap_v3' }], fetchImpl: fake([200, 200]) });
  assert.strictEqual(r.status, 'ok');
  const bl = O.blacklist(d);
  assert.deepStrictEqual([...bl], ['0xaaaa000000000000000000000000000000000001'], 'only the isFoT token, lowercase');
  // live.init drops these from the extra/nominated tokens before discovery
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'live.cjs'), 'utf8');
  assert.match(src, /require\('\.\/oneinch\.cjs'\)\.blacklist\(DATA\)/);
  assert.match(src, /!fot\.has\(String\(t\.address\)\.toLowerCase\(\)\)/);
});
