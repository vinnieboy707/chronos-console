// PURPOSE: Latency.test module or file in chronos-console.
'use strict';
// chronos latency (speed pack, lib/latency.cjs): read-only round trips to your nodes, Arbitrum's public RPC and the
// direct sequencer endpoint, and the sequencer feed's open time, frame gap and frame age. Stand-ins: fakeRpcNode (any
// JSON-RPC node), fakeSequencerProbe (the sequencer endpoint) and fakeFeedSocket (the feed). Their real counterparts in
// chronos verify-real: rpc-is-arbitrum and backup-nodes (your nodes), sequencer-endpoint, and sequencer-feed. Proven
// here: a node on another chain is not timed, nothing is ever written to the feed, no url (with its key) is printed,
// and the clock is a stand-in so the numbers are exact.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../lib/latency.cjs');

/** a JSON-RPC node: answers eth_chainId and eth_blockNumber; `chain` decides the chain id; `failEvery` drops calls */
function fakeRpcNode({ chain = '0xa4b1', failEvery = 0, clock = null, stepMs = 40 } = {}) {
  const calls = []; let n = 0;
  const fn = async (url, opts) => {
    const body = JSON.parse(opts.body); calls.push({ url, method: body.method }); n++;
    if (clock) clock.t += stepMs;
    if (failEvery && body.method === 'eth_blockNumber' && n % failEvery === 0) throw new Error('ECONNRESET');
    const result = body.method === 'eth_chainId' ? chain : '0x' + (1000 + n).toString(16);
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  fn.calls = calls;
  return fn;
}
/** the sequencer endpoint: refuses eth_chainId as its docs say (or answers a chain when told) */
function fakeSequencerProbe({ chain = null, clock = null, stepMs = 25 } = {}) {
  const calls = [];
  const fn = async (url, opts) => {
    const body = JSON.parse(opts.body); calls.push({ url, method: body.method });
    if (clock) clock.t += stepMs;
    return { ok: true, status: 200, json: async () => (chain ? { id: 1, result: chain } : { id: 1, error: { code: -32601, message: 'method eth_chainId not allowed' } }) };
  };
  fn.calls = calls;
  return fn;
}
/** a feed socket: opens after openMs, then plays frames [{ afterMs, text }]; records anything written to it */
function fakeFeedSocket({ clock, openMs = 120, frames = [] }) {
  const s = { written: [], closed: false, send(x) { this.written.push(x); }, close() { this.closed = true; } };
  setImmediate(() => { clock.t += openMs; s.onopen && s.onopen(); (async () => { for (const f of frames) { clock.t += f.afterMs; await s.onmessage({ data: f.text }); } })().catch((e) => { queueMicrotask(() => { throw e; }); }); });
  return s;
}
const frame = (seq, ts) => JSON.stringify({ version: 1, messages: [{ sequenceNumber: seq, message: { message: { header: { kind: 3, timestamp: ts }, l2Msg: '' }, delayedMessagesRead: 1 } }] });

test('a node on Arbitrum One is timed N times; another chain is reported and never timed', async () => {
  const clock = { t: 0 }; const now = () => clock.t;
  const ok = fakeRpcNode({ clock, stepMs: 40 });
  const r = await L.measureNode('https://node.example/key', { n: 5, fetchFn: ok, now });
  assert.deepStrictEqual([r.ok, r.rtt.n, r.rtt.p50, r.rtt.min, r.rtt.max], [true, 5, 40, 40, 40]);
  assert.deepStrictEqual(ok.calls.map((c) => c.method), ['eth_chainId', 'eth_blockNumber', 'eth_blockNumber', 'eth_blockNumber', 'eth_blockNumber', 'eth_blockNumber']);
  const other = fakeRpcNode({ chain: '0x1' });
  const o = await L.measureNode('https://eth.example', { n: 5, fetchFn: other });
  assert.deepStrictEqual([o.ok, o.why, other.calls.length], [false, 'chain 1, not Arbitrum One', 1]);
  const flaky = fakeRpcNode({ failEvery: 2 });
  const f = await L.measureNode('https://flaky.example', { n: 4, fetchFn: flaky });
  assert.deepStrictEqual([f.ok, f.rtt.n, f.fails], [true, 2, 2], 'a failed round trip is counted, never timed as fast');
});

test('the sequencer endpoint is asked eth_chainId only; its documented refusal counts as a round trip', async () => {
  const clock = { t: 0 };
  const seq = fakeSequencerProbe({ clock, stepMs: 25 });
  const r = await L.measureSequencer({ n: 3, fetchFn: seq, now: () => clock.t });
  assert.deepStrictEqual([r.ok, r.rtt.n, r.rtt.p50], [true, 3, 25]);
  assert.ok(seq.calls.every((c) => c.method === 'eth_chainId' && c.url === 'https://arb1-sequencer.arbitrum.io/rpc'), 'never a transaction, only the documented url');
  const wrong = await L.measureSequencer({ n: 3, fetchFn: fakeSequencerProbe({ chain: '0x1' }) });
  assert.strictEqual(wrong.ok, false);
});

test('the feed: open time, first frame, gap and age, listen-only', async () => {
  const clock = { t: 1_700_000_000_000 }; let sock = null;
  const frames = [{ afterMs: 30, text: frame(10, 1_700_000_000) }, { afterMs: 250, text: frame(11, 1_700_000_000) }, { afterMs: 250, text: 'not json' }, { afterMs: 250, text: frame(12, 1_700_000_000) }];
  const r = await L.measureFeed({ seconds: 1, now: () => clock.t, connect: (url) => { assert.strictEqual(url, 'wss://arb1-feed.arbitrum.io/feed'); sock = fakeFeedSocket({ clock, openMs: 120, frames }); return sock; } });
  assert.deepStrictEqual([r.ok, r.openMs, r.firstFrameMs, r.frames, r.badFrames], [true, 120, 30, 3, 1]);
  assert.deepStrictEqual([r.intervalMs.min, r.intervalMs.max], [250, 500], 'the gap between good frames');
  assert.deepStrictEqual(r.intervalMs.n, 2);
  assert.strictEqual(r.ageMs.min, 150, 'age measured against the frame\'s own timestamp');
  assert.deepStrictEqual(sock.written, [], 'nothing is ever written to the feed');
  assert.strictEqual(sock.closed, true);
  const none = await L.measureFeed({ seconds: 1, connect: () => { throw new Error('no route'); } });
  assert.deepStrictEqual([none.ok, /could not open/.test(none.why)], [false, true]);
});

test('urls are never printed: a node is named by its setting and domain only', async () => {
  const env = { ARB_RPC_URL: 'https://arb-mainnet.g.alchemy.com/v2/SECRETKEY123', ARB_RPC_URL_2: 'https://arb-mainnet.g.alchemy.com/v2/SECRETKEY123', ARB_RPC_URL_3: 'https://rpc.example.org/?token=TOKEN456' };
  assert.deepStrictEqual(L.nodeTargets((k) => env[k]).map((t) => t.key), ['ARB_RPC_URL', 'ARB_RPC_URL_3'], 'the same url once');
  const r = await L.measure({ get: (k) => env[k], n: 2, skipFeed: true, fetchFn: fakeRpcNode() });
  const text = L.lines(r).join('\n') + JSON.stringify(r);
  assert.ok(!/SECRETKEY123|TOKEN456|\/v2\//.test(text), 'no key, path or query in the output');
  assert.match(text, /ARB_RPC_URL \(alchemy\.com\)/);
  assert.ok(r.nodes.every((x) => x.ok) && r.publicRpc.ok);
});
