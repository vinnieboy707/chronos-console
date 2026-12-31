// PURPOSE: Seqfeed.test module or file in chronos-console.
'use strict';
// The scan trigger (2.9.26, lib/seqfeed.cjs): Arbitrum's own sequencer feed, free and key-less, starts a full scan the
// moment a swap in one of your pools is sequenced; the RPC block poll stays behind it as the watchdog. The frames here
// are built with the same encoding the real feed uses (kind 3 batch, 8-byte length, kind 4 signed transaction), and
// the socket is played by fakeSocket. The real counterpart is chronos verify-real (sequencer-feed).
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { Wallet } = require('ethers');
const { Interface } = require('ethers');
const SF = require('../lib/seqfeed.cjs');

const POOL = '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640';
const ROUTER = '0x111111125421ca6dc452d289314280a0f8842a65';
const WETH = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1';
const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const W = new Wallet('0x' + '11'.repeat(32));
const SWAP = new Interface(['function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)']);
const ERC20 = new Interface(['function transfer(address to, uint256 amount)', 'function approve(address spender, uint256 amount)']);
const pairs = new Map([[SF.pairKey(WETH, USDC), [POOL]]]);

async function signedTx(to = POOL, data = '0x38ed1739') {
  const raw = await W.signTransaction({ type: 2, chainId: 42161, nonce: 0, gasLimit: 200000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, to, value: 0n, data });
  return Buffer.from(raw.slice(2), 'hex');
}
const entry = (bytes, kind = 4) => Buffer.concat([Buffer.from([kind]), bytes]);
// the real wire: [kind 3][8-byte length][entry]… — no batch header byte at this level
function batch(entries) {
  const parts = [Buffer.from([3])];
  for (const e of entries) { const l = Buffer.alloc(8); l.writeBigUInt64BE(BigInt(e.length)); parts.push(l, e); }
  return Buffer.concat(parts);
}
const frame = (l2, block = 26526494) => ({ version: 1, messages: [{ sequenceNumber: 1, message: { message: { header: { kind: 3, blockNumber: block }, l2Msg: l2.toString('base64') }, delayedMessagesRead: 0 } }] });

function fakeSocket() {
  const s = { closed: false, close() { this.closed = true; } };
  return s;
}

test('a batch of signed transactions decodes to their target and selector', async () => {
  const tx = await signedTx();
  const txs = SF.parseL2Msg(batch([entry(tx)]));
  assert.strictEqual(txs.length, 1);
  assert.strictEqual(txs[0].to, POOL);
  assert.strictEqual(txs[0].selector, '0x38ed1739');
});

test('a nested batch is unpacked, plain and brotli-packed', async () => {
  const tx = await signedTx();
  const inner = Buffer.concat([Buffer.from([0]), batch([entry(tx)]).subarray(1)]); // entry kind 3, header 0 = plain
  const packed = Buffer.concat([Buffer.from([1]), zlib.brotliCompressSync(batch([entry(tx)]).subarray(1))]); // header 1 = brotli
  const plain = SF.parseL2Msg(batch([entry(inner, 3)]));
  const brotliPacked = SF.parseL2Msg(batch([entry(packed, 3)]));
  assert.strictEqual(plain.length, 1);
  assert.strictEqual(brotliPacked.length, 1);
  assert.strictEqual(plain[0].to, POOL);
  assert.strictEqual(brotliPacked[0].to, POOL);
});

test('a brotli-compressed transaction (kind 5) decodes too', async () => {
  const tx = await signedTx();
  const txs = SF.parseL2Msg(batch([entry(zlib.brotliCompressSync(tx), 5)]));
  assert.strictEqual(txs.length, 1);
  assert.strictEqual(txs[0].to, POOL);
});

test('garbage never throws: an unknown kind, a truncated length and a non-JSON frame are ignored', async () => {
  assert.deepStrictEqual(SF.parseL2Msg(Buffer.from([3, 0, 0, 0, 0, 0, 0, 0, 99, 1, 2])), []);
  assert.deepStrictEqual(SF.parseL2Msg(Buffer.from([9, 9, 9])), []);
  assert.deepStrictEqual(SF.parseFrame({ messages: [{ message: { message: { header: {}, l2Msg: 'AAAA' } } }] }), [{ block: null, txs: [] }]);
});

test('a swap in a watched pool starts a scan; a swap elsewhere does not', async () => {
  const sock = fakeSocket(); const kicks = []; const blocks = [];
  const feed = new SF.SeqFeed({ pools: [POOL], connect: () => sock, onSwap: (pools, b, tx, kind) => kicks.push([pools, b, kind]), onBlock: (n) => blocks.push(n), log: () => {} }).start();
  sock.onopen();
  assert.strictEqual(feed.status().up, 1);
  await feed._frame(JSON.stringify(frame(batch([entry(await signedTx())]))));
  await feed._frame(JSON.stringify(frame(batch([entry(await signedTx('0x' + '22'.repeat(20)))]), 26526495)));
  assert.deepStrictEqual(kicks, [[[POOL], 26526494, 'pool']]);
  assert.deepStrictEqual(blocks, [26526494, 26526495]);
  const s = feed.status();
  assert.strictEqual(s.frames, 2);
  assert.strictEqual(s.txs, 2);
  assert.strictEqual(s.swaps, 1);
  assert.strictEqual(s.kicks, 1);
  assert.strictEqual(s.poolDirect, 1);
  assert.strictEqual(s.viaRouter, 0);
});

test('a router swap is attributed to the pools its path names: two watched tokens are the signal', async () => {
  const sock = fakeSocket(); const kicks = [];
  const feed = new SF.SeqFeed({ tokens: [WETH, USDC], pairs, connect: () => sock, onSwap: (pools, b, tx, kind) => kicks.push([pools, kind]), log: () => {} }).start();
  sock.onopen();
  const data = SWAP.encodeFunctionData('swapExactTokensForTokens', [1_000_000n, 0n, [USDC, WETH], ROUTER, 2_000_000_000n]);
  await feed._frame(JSON.stringify(frame(batch([entry(await signedTx(ROUTER, data))]))));
  assert.deepStrictEqual(kicks, [[[POOL], 'router']]);
  const s = feed.status();
  assert.strictEqual(s.viaRouter, 1);
  assert.strictEqual(s.poolDirect, 0);
  assert.strictEqual(s.kicks, 1);
  assert.deepStrictEqual(s.topRouters, [`${ROUTER.slice(0, 10)}… 1`]);
});

test('a transfer or an approval is not a swap, even to a watched token', async () => {
  const sock = fakeSocket(); const kicks = [];
  const feed = new SF.SeqFeed({ pools: [POOL], tokens: [WETH, USDC], pairs, connect: () => sock, onSwap: () => kicks.push(1), log: () => {} }).start();
  sock.onopen();
  await feed._frame(JSON.stringify(frame(batch([entry(await signedTx(USDC, ERC20.encodeFunctionData('transfer', [ROUTER, 5n])))]))));
  await feed._frame(JSON.stringify(frame(batch([entry(await signedTx(USDC, ERC20.encodeFunctionData('approve', [ROUTER, 5n])))]))));
  assert.deepStrictEqual(kicks, []);
  assert.strictEqual(feed.status().swaps, 0);
});

test('addresses are read out of ABI-encoded calldata, whole words only', () => {
  const data = SWAP.encodeFunctionData('swapExactTokensForTokens', [1n, 0n, [USDC, WETH], ROUTER, 1n]);
  const found = SF.addressesIn(data);
  assert.ok(found.includes(USDC) && found.includes(WETH) && found.includes(ROUTER));
  assert.ok(!found.includes('0x' + '0'.repeat(40)));
});

test('the socket is replaced when it drops: the feed says it is down, backs off, and reconnects', async () => {
  const socks = [];
  const feed = new SF.SeqFeed({ connect: () => { const s = fakeSocket(); socks.push(s); return s; }, log: () => {}, maxBackoffMs: 1000 }).start();
  socks[0].onopen();
  assert.strictEqual(feed.status().up, 1);
  socks[0].onclose();
  const down = feed.status();
  assert.strictEqual(down.up, 0);
  assert.strictEqual(down.failed, 1);
  assert.match(down.why, /closed/);
  feed.stop();
});

test('trigger-to-scan latency: p50 and p95 of the samples, null when there are none', () => {
  assert.strictEqual(SF.latencyStats([]), null);
  const s = SF.latencyStats([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 200].map((ms) => ({ ms })));
  assert.strictEqual(s.n, 11);
  assert.strictEqual(s.p50, 60);
  assert.strictEqual(s.p95, 200);
});

test('a socket that fires its error inside close() is retried once, never re-entered until the stack runs out', () => {
  // Node 22's built-in WebSocket fires error and close synchronously when close() is called while it is still connecting;
  // before the fix _retry closed the socket while still holding it, its own handlers called _retry again, and the engine
  // died of a native stack overflow about two seconds after start
  let closes = 0; const lines = [];
  const sock = { close() { closes++; if (closes > 50) throw new RangeError('re-entered'); if (this.onerror) this.onerror({ message: 'closed before established' }); if (this.onclose) this.onclose(); } };
  const feed = new SF.SeqFeed({ connect: () => sock, log: (l) => lines.push(l), maxBackoffMs: 60000 }).start();
  sock.onerror({ message: 'Connection was closed before it was established.' });
  assert.strictEqual(closes, 1, 'the socket is closed once');
  assert.strictEqual(feed.status().failed, 1, 'one failure is counted, not one per re-entry');
  assert.strictEqual(lines.filter((l) => /sequencer feed down/.test(l)).length, 1, 'one retry is scheduled');
  feed.stop();
});

// restart-feed is what lib/team.cjs asks for while the feed is down, so a reconnect is usually already queued when it
// runs. The queued one must be cancelled: before, its timer fired after restart() and opened a second socket, and the
// socket restart() had opened stayed connected with nobody reading it. This stand-in echoes error inside close(), as
// the platform socket (undici) does for a socket that failed while connecting; the test after it is the real socket.
function fakeFailingSocket() {
  return { closes: 0, close() { this.closes++; if (this.onerror) this.onerror({ message: 'Connection was closed before it was established.' }); } };
}

test('restart while a reconnect is queued opens exactly one socket; stop leaves nothing queued', async () => {
  const socks = []; const lines = [];
  const feed = new SF.SeqFeed({ connect: () => { const s = fakeFailingSocket(); socks.push(s); return s; }, log: (l) => lines.push(l), maxBackoffMs: 20 }).start();
  socks[0].onerror({ message: 'Connection was closed before it was established.' });
  assert.strictEqual(feed.status().failed, 1, 'one failure counted');
  assert.strictEqual(lines.filter((l) => /sequencer feed down/.test(l)).length, 1, 'one reconnect queued');
  feed.restart();
  assert.strictEqual(socks.length, 2, 'restart opens one new socket');
  assert.strictEqual(feed.status().failed, 0, 'restart starts the count again');
  await new Promise((r) => setTimeout(r, 150)); // well past the 20 ms the queued reconnect waited
  assert.strictEqual(socks.length, 2, 'the reconnect queued before restart did not open a second socket');
  assert.strictEqual(feed.sock, socks[1], 'the socket restart opened is the one the feed reads');
  feed.stop();
  assert.strictEqual(socks[1].closes, 1, 'stop closes the live socket once');
  assert.strictEqual(feed.status().failed, 0, 'the error a closing socket echoes is not a new failure');
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(socks.length, 2, 'nothing opens after stop');
});

test('the real platform socket against a local port that drops the connection: the feed fails, backs off, stops cleanly, and the process lives', { skip: typeof WebSocket === 'function' ? false : 'no platform WebSocket in this runtime' }, async () => {
  const net = require('net');
  let conns = 0;
  const srv = net.createServer((c) => { conns++; c.destroy(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const lines = [];
  const feed = new SF.SeqFeed({ url: `ws://127.0.0.1:${srv.address().port}/feed`, log: (l) => lines.push(l), maxBackoffMs: 1000 }).start();
  try {
    const end = Date.now() + 5000;
    while (feed.status().failed < 2 && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    assert.ok(feed.status().failed >= 2, `the feed failed and retried (${feed.status().failed} failure(s))`);
    assert.ok(feed.status().failed < 10, 'a handful of failures in five seconds, not one per stack frame');
    assert.match(lines[0], /sequencer feed down/);
    feed.stop();
    const before = conns;
    await new Promise((r) => setTimeout(r, 1500)); // longer than the longest queued wait
    assert.strictEqual(conns, before, 'after stop, no queued reconnect reaches the server');
  } finally { feed.stop(); srv.close(); }
});
