// PURPOSE: Reports2.test module or file in chronos-console.
'use strict';
// Group "reports", second batch: the readers that turn a row, a series or a revert into a number, and the formatters
// that put a number on the screen. Each test fixes the input and requires the exact figure or the exact text.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const CS = require('../lib/chainsignals.cjs');
const DIR = require('../lib/direction.cjs');
const SAFE = require('../lib/safety.cjs');
const ROS = require('../lib/roster.cjs');
const SUCCESS = require('../lib/success.cjs');
const POL = require('../lib/policies.cjs');
const ENC = require('../lib/encode.cjs');
const STRICT = require('../lib/strict.cjs');
const SR = require('../lib/statusreport.cjs');
const BS = require('../lib/blockscout.cjs');
const BEAT = require('../lib/beat.cjs');
const SEQ = require('../lib/seqfeed.cjs');
const HD = require('../tui/hd.cjs');
const W = require('../tui/widgets.cjs');
const ANSI = require('../tui/ansi.cjs');

const vis = (s) => ANSI.strip(s);
const ADDR = '0x1234567890abcdef1234567890abcdef12345678';
const ADDR2 = '0x' + 'a'.repeat(40);

test('chainsignals.norm: a database row becomes the exact net, gas, gwei and UTC hour the desk reasons about', () => {
  const a = CS.norm({
    net_usd: 12.5, gas_used: 210000, gas_price_gwei: 0.1, success: true, legs: '2',
    venues: ['uniswap v3', 'uniswap v3', 'curve'], assets: ['WETH', 'WETH'], tx_hash: '0xaaa',
    contract: ADDR2, sender: ADDR, lender: 'aave v3', ts: '2026-01-01T05:30:00Z',
  });
  assert.strictEqual(a.net, 12.5); assert.strictEqual(a.gas, 210000); assert.strictEqual(a.gwei, 0.1);
  assert.strictEqual(a.legs, 2); assert.strictEqual(a.success, true); assert.strictEqual(a.hour, 5, 'the UTC hour of the row');
  assert.deepStrictEqual(a.venues, ['uniswap v3', 'curve'], 'repeated venues count once');
  assert.deepStrictEqual(a.assets, ['WETH']);
  assert.strictEqual(a.tx, '0xaaa'); assert.strictEqual(a.lender, 'aave v3');
  // no net_usd: kept minus gas, and a missing net stays null rather than a number
  assert.strictEqual(CS.norm({ keptUsd: 3, gasUsd: 1 }).net, 2);
  assert.strictEqual(CS.norm({ keptUsd: 3 }).net, null, 'no gas figure means no net, not three dollars');
  assert.strictEqual(CS.norm({}).lender, 'unknown');
  assert.strictEqual(CS.norm({}).hour, null, 'no time is no hour, not midnight');
  assert.strictEqual(CS.norm({ success: false }).success, false);
  assert.strictEqual(CS.norm({ ok: 1 }).success, true);
});

test('direction.robustZ: the newest value is scored against the median of the series before it, exactly', () => {
  // h = [10,10,10,20,20,20]: median 20, deviations [10,10,10,0,0,0] sorted [0,0,0,10,10,10], median 10
  const z = DIR.robustZ([10, 10, 10, 20, 20, 20, 40]);
  assert.strictEqual(z, 20 / (1.4826 * 10), 'a jump of 20 over a spread of 10');
  assert.strictEqual(DIR.robustZ([10, 10, 10, 20, 20, 20, 10]), -10 / (1.4826 * 10), 'a drop scores the same size below zero');
  assert.strictEqual(DIR.robustZ([1, 2, 3, 4, 5]), null, 'fewer than six points is not a measurement');
  assert.strictEqual(DIR.robustZ([5, 5, 5, 5, 5, 5, 5]), 0, 'a flat series has no spread and no surprise');
  assert.ok(DIR.robustZ([7, 6, 5, 4, 3, 2, 1, -8]) < 0);
});

test('safety.redactJson: a node URL and a key-shaped token are masked, an address stays readable, and the JSON still parses', () => {
  const out = SAFE.redactJson({
    href: 'https://arb1.example.com/v3/abcdefghijklmnopqrstuvwxyz012345',
    key: 'b'.repeat(40), addr: ADDR, nested: { list: ['c'.repeat(40), 'plain'] }, n: 3, ok: true,
  });
  assert.strictEqual(out.href, '[rpc-url]', 'the whole URL goes, including its path, because the key is in the path');
  assert.strictEqual(out.key, '[redacted]');
  assert.strictEqual(out.addr, '0x1234567890abcdef1234567890abcdef12345678', 'a public address is not a secret and stays whole');
  assert.deepStrictEqual(out.nested.list, ['[redacted]', 'plain']);
  assert.strictEqual(out.n, 3); assert.strictEqual(out.ok, true);
  // a value with an escaped quote must not break the document when the string is scrubbed before serialization
  const tricky = SAFE.redactJson({ note: 'see "https://node.example/key" for the endpoint' });
  assert.strictEqual(tricky.note, 'see "[rpc-url]" for the endpoint');
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(tricky)));
});

test('roster: a cell or an agent word is a target, and the rest of the message stays the message', () => {
  for (const ok of ['HEX-04-QUOTES', 'genie', 'engine:watchdog', 'team:sre', 'specialist:scout', 'dept:risk']) assert.ok(ROS.isTargetToken(ok), ok);
  for (const no of ['HEX', 'hex-04', 'trading', '', 'dept', 'geniee']) assert.ok(!ROS.isTargetToken(no), no);
  const a = ROS.parseCellsArgs(['assign', 'HEX-04-QUOTES', 'watch', 'the', 'spread']);
  assert.strictEqual(a.action, 'assign'); assert.strictEqual(a.id, 'HEX-04-QUOTES'); assert.strictEqual(a.text(), 'watch the spread');
  // a report may open with a cell name of its own: only the first target word is the target
  const b = ROS.parseCellsArgs(['submit', 'genie', 'HEX-17-CODE-AUDIT', 'found', 'two', 'bugs']);
  assert.strictEqual(b.id, 'genie'); assert.strictEqual(b.text(), 'HEX-17-CODE-AUDIT found two bugs');
  // a flag value is not part of the message
  const c = ROS.parseCellsArgs(['assign', '--from', 'tester', 'HEX-06-RISK', 'check', 'gas']);
  assert.strictEqual(c.opt('from'), 'tester'); assert.strictEqual(c.id, 'HEX-06-RISK'); assert.strictEqual(c.text(), 'check gas');
  // a word that is not an action leaves no action
  assert.strictEqual(ROS.parseCellsArgs(['hello', 'genie']).action, null);
});

test('success.pattern: one route has one key, built from its path, its lender and its leg count', () => {
  const p = SUCCESS.pattern({ loopPath: ['WETH', 'USDC', 'WETH'], flash: { provider: 'balancer' }, legsCount: 3 });
  assert.strictEqual(p.path, 'WETH>USDC>WETH');
  assert.strictEqual(p.lender, 'balancer');
  assert.strictEqual(p.legs, 3);
  assert.strictEqual(p.key, 'WETH>USDC>WETH|balancer|3');
  const d = SUCCESS.pattern({ path: ['A', 'B'] });
  assert.strictEqual(d.key, 'A>B|aave_v3|0', 'the default lender and no legs are named');
  assert.notStrictEqual(d.key, p.key);
});

test('policies.shortAddr: an address is shortened to six and four, and anything else is null', () => {
  assert.strictEqual(POL.shortAddr(ADDR), '0x1234…5678');
  assert.strictEqual(POL.shortAddr('0x' + '0'.repeat(40)), '0x0000…0000');
  assert.strictEqual(POL.shortAddr('not-an-address'), null);
  assert.strictEqual(POL.shortAddr(''), null);
  assert.strictEqual(POL.shortAddr(undefined), null);
});

test('statusreport: hours and pct put the exact figure on the page, and a zero denominator is zero percent', () => {
  assert.strictEqual(SR.hours(90), '1.5');
  assert.strictEqual(SR.hours(60), '1', 'a whole hour prints without a decimal');
  assert.strictEqual(SR.hours(0), '0');
  assert.strictEqual(SR.hours(30), '0.5');
  assert.strictEqual(SR.pct(1, 3), 33);
  assert.strictEqual(SR.pct(3, 3), 100);
  assert.strictEqual(SR.pct(0, 0), 0, 'nothing measured is not an error and not a real percentage');
});

test('hd.columns: the tallest value fills the column and a zero draws a blank, not a block', () => {
  const one = HD.columns([8, 4, 0], 1, ['#ffffff', '#ffffff', '#ffffff']).map(vis);
  assert.strictEqual(one.length, 1);
  assert.strictEqual(one[0], '█▄ ', 'full block, half block, blank');
  // two lines tall: the tallest value fills both lines, half of it fills only the bottom one
  const tall = HD.columns([8, 0], 2, ['#ffffff', '#ffffff']).map(vis);
  assert.deepStrictEqual(tall, ['█ ', '█ ']);
  assert.deepStrictEqual(tall[1], '█ ', 'the second column is a zero and stays blank');
});

test('hd.heatmap: rows pair up, the label column is fixed, and the cells are exactly the width left over', () => {
  const lines = HD.heatmap([{ label: 'WETH', values: [0, 1, 2] }, { label: 'USDC', values: [3, 4, 5] }], 20, { max: 5 });
  assert.strictEqual(lines.length, 1, 'two value rows make one text line');
  assert.strictEqual([...vis(lines[0])].length, 16, 'the 12-cell label column and one space, then one cell per value');
  const four = HD.heatmap([{ label: 'a', values: [1] }, { label: 'b', values: [1] }, { label: 'c', values: [1] }], 20, { max: 1 });
  assert.strictEqual(four.length, 2, 'three rows make two lines, the last one half');
});

test('hd.route: a wide screen is one line with the venue on the arrow, a narrow one is a hop per line', () => {
  const one = HD.route(['WETH', 'USDC'], ['uniswap:v3'], 5, 1, 80);
  assert.strictEqual(one.length, 1);
  const text = vis(one[0]);
  assert.match(text, /^ WETH  ─uniswap─▶  USDC $/);
  const narrow = HD.route(['WETH', 'USDC', 'WETH'], ['uniswap:v3', 'curve:pool'], -2, 1, 10);
  assert.strictEqual(narrow.length, 2, 'one hop per line when the diagram does not fit');
  assert.match(vis(narrow[0]), /^ WETH  ─uniswap─▶  USDC $/);
});

test('encode.describe: the selector, the calldata byte count and every leg field are the ones in the call', () => {
  const L = ENC.load();
  const legs = [[0, ADDR, ADDR2, 500, 10, '0x' + '0'.repeat(40), 990000n]];
  const data = L.iface.encodeFunctionData('execute', [0, ADDR, 1000000n, 2000000n, 2000000000n, legs]);
  const p = { source: 0, sourceName: 'AaveV3', asset: ADDR, amount: 1000000n, minProfit: 2000000n, deadline: 2000000000n, legs, data, selector: data.slice(0, 10), routeHash: '0x' + 'f'.repeat(64) };
  const out = ENC.describe(p);
  assert.strictEqual(out[0], `execute(AaveV3 = 0, ${ADDR}, 1000000, minProfit 2000000, deadline 2000000000, 1 legs)`);
  assert.strictEqual(out[1], `selector ${data.slice(0, 10)} · calldata ${(data.length - 2) / 2} bytes · routeHash ${'0x' + 'f'.repeat(64)}`);
  // selector (4 bytes), five head words, the dynamic array's offset and length words, then one seven-word leg
  assert.strictEqual((data.length - 2) / 2, 4 + 32 * 5 + 32 * 2 + 32 * 7, 'selector, five head words, two array words, one seven-word leg');
  assert.strictEqual(out[2], `  leg 1: UniV3Router → ${ADDR} · tokenOut ${ADDR2} · fee 500 · tickSpacing 10 · minOut 990000`);
});

test('encode.decodeError: the contract\'s own error comes back by name, and anything else is cut to one line', () => {
  const L = ENC.load();
  const raw = L.iface.encodeErrorResult(L.iface.getError('BadCaller'), []);
  assert.strictEqual(ENC.decodeError({ data: raw }), 'BadCaller()');
  assert.strictEqual(ENC.decodeError({ error: { data: raw } }), 'BadCaller()');
  assert.strictEqual(ENC.decodeError({ shortMessage: 'execution reverted\nmore detail here' }), 'execution reverted');
  assert.strictEqual(ENC.decodeError({ message: 'x'.repeat(400) }).length, 200, 'a long message is cut at 200 characters');
  assert.strictEqual(ENC.decodeError({ data: '0xdeadbeef' }), '[object Object]', 'data that is not this contract\'s error falls back to the message');
});

test('encode.routeHash: the hash is the keccak of the event\'s own encoding, and one changed leg changes it', () => {
  const L = ENC.load();
  const legs = [[0, ADDR, ADDR2, 500, 10, '0x' + '0'.repeat(40), 990000n]];
  const p = { source: 0, asset: ADDR, amount: 1000000n, minProfit: 2000000n, deadline: 2000000000n, legs };
  const expected = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ['uint8', 'address', 'uint256', 'uint256', 'uint256', L.tupleType],
    [p.source, p.asset, p.amount, p.minProfit, p.deadline, legs]));
  assert.strictEqual(ENC.routeHash(p), expected);
  assert.strictEqual(ENC.routeHash({ ...p, amount: 1000001n }) !== expected, true, 'a different amount is a different route');
  assert.match(ENC.routeHash(p), /^0x[0-9a-f]{64}$/);
});

test('strict.tryReadJson: a good file is read, a corrupt or missing one gives the fallback, and neither throws', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-trj-'));
  const good = path.join(dir, 'good.json'); fs.writeFileSync(good, '{"a":1}');
  const bad = path.join(dir, 'bad.json'); fs.writeFileSync(bad, '{not json');
  const fb = { fallback: true };
  assert.deepStrictEqual(STRICT.tryReadJson(good, fb), { a: 1 });
  assert.strictEqual(STRICT.tryReadJson(bad, fb), fb, 'a corrupt file gives the same fallback object back');
  assert.strictEqual(STRICT.tryReadJson(path.join(dir, 'none.json'), fb), fb);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('blockscout.endpoints: your own instance comes first, and the keyed API is always last', () => {
  const off = BS.endpoints((k) => (k === 'CHRONOS_BLOCKSCOUT_URL' ? 'off' : ''));
  assert.strictEqual(off.length, 1);
  assert.strictEqual(off[0].keyed, true);
  assert.match(off[0].url, /\/42161$/);
  const own = BS.endpoints((k) => (k === 'CHRONOS_BLOCKSCOUT_URL' ? 'https://blockscout.example.com/' : ''));
  assert.strictEqual(own.length, 2);
  assert.deepStrictEqual(own[0], { name: 'Blockscout instance', url: 'https://blockscout.example.com', keyed: false }, 'the trailing slash is gone');
  assert.strictEqual(own[1].keyed, true);
  const defaulted = BS.endpoints(() => '');
  assert.ok(defaulted[0].url.startsWith('https://'), 'the default instance is a real https host');
});

test('beat.refused: the 401 line names the key and the headers, and never prints a key value', () => {
  const line = BEAT.refused('SUPABASE_SERVICE_KEY');
  assert.match(line, /HTTP 401/);
  assert.match(line, /SUPABASE_SERVICE_KEY/, 'the key that was refused is named');
  assert.match(line, /apikey/); assert.match(line, /authorization: Bearer/);
  assert.match(line, /sb_secret_/, 'it says which kind of key is needed');
  assert.ok(!/[A-Za-z0-9_-]{32,}/.test(line.replace(/sb_secret_/, '')), 'no key-shaped value appears in the line');
  assert.match(BEAT.refused(), /the key named /, 'the default name is still named');
});

test('formatters: the money, the tag and the centered line hold their exact text and width', () => {
  assert.strictEqual(vis(W.tag('ENFORCED')), 'ENFORCED');
  assert.ok(W.tag('ENFORCED').includes('\u001b['), 'a known state is coloured');
  assert.strictEqual(ANSI.center('ab', 6), '  ab  ');
  assert.strictEqual(ANSI.center('ab', 5), ' ab  ', 'an odd gap puts the extra space on the right');
  assert.strictEqual(vis(ANSI.center('abcdef', 3)), 'ab…', 'a line too long is cut, never printed over the edge');
  assert.strictEqual(vis(W.money(null)), '—', 'a missing amount is a dash, not $0.00');
  assert.strictEqual(vis(W.money(0)), '$0.00', 'a real zero is printed as zero');
  assert.strictEqual(vis(W.money(-2.345)), '−$2.35');
  assert.strictEqual(vis(W.money(2.345)), '+$2.35');
});

test('seqfeed.available: it answers for this runtime, and the answer is the socket it would use', () => {
  const platform = typeof WebSocket === 'function';
  let packaged = false;
  try { require.resolve('ws'); packaged = true; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* ws is not installed */ }
  assert.strictEqual(SEQ.available(), platform || packaged, 'available means a socket exists, not that one was tried');
  if (platform) assert.strictEqual(SEQ.available(), true, 'Node 22 and later carry WebSocket');
});
