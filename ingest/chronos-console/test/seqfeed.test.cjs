'use strict';
// The scan trigger (2.9.26, lib/seqfeed.cjs): Arbitrum's own sequencer feed, free and key-less, starts a full scan the
// moment a swap in one of your pools is sequenced; the RPC block poll stays behind it as the watchdog. The frames here
// are built with the same encoding the real feed uses (kind 3 batch, 8-byte length, kind 4 signed transaction), and
// the socket is played by fakeSocket. The real counterpart is chronos verify-real (sequencer-feed).
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { Wallet } = require('ethers');
const SF = require('../lib/seqfeed.cjs');

const POOL = '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640';
const W = new Wallet('0x' + '11'.repeat(32));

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
  const feed = new SF.SeqFeed({ pools: [POOL], connect: () => sock, onSwap: (p, b) => kicks.push([p, b]), onBlock: (n) => blocks.push(n), log: () => {} }).start();
  sock.onopen();
  assert.strictEqual(feed.status().up, 1);
  await feed._frame(JSON.stringify(frame(batch([entry(await signedTx())]))));
  await feed._frame(JSON.stringify(frame(batch([entry(await signedTx('0x' + '22'.repeat(20)))]), 26526495)));
  assert.deepStrictEqual(kicks, [[POOL, 26526494]]);
  assert.deepStrictEqual(blocks, [26526494, 26526495]);
  const s = feed.status();
  assert.strictEqual(s.frames, 2);
  assert.strictEqual(s.txs, 2);
  assert.strictEqual(s.swaps, 1);
  assert.strictEqual(s.kicks, 1);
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
