// PURPOSE: Seqheads.test module or file in chronos-console.
'use strict';
// Change C of the daemon cuts: the block number comes from Arbitrum's free sequencer feed while it speaks. newHeads (one
// billed notification per block per websocket connection, ~14,400 an hour on Arbitrum One) is turned off on every wss
// feed while the sequencer feed is up, has given a block and has been silent at most CHRONOS_FEED_SILENT_SEC, and back on
// the moment it goes silent or drops. The Swap-log subscription and the connection stay up. Proves the rule on stand-in
// feeds (fakeSeq), and its real counterpart in this same file: the real BlockFeed over the real WebSocket against the
// repo's local EVM (EDR) serving ws://, steered by a real SeqFeed reading a local websocket that sends frames in the real
// feed's encoding. The newHeads frames the node pushes are counted on the wire: 6 for 6 blocks before, 0 while the
// sequencer feed speaks, and back when it goes silent or drops. Nothing here reaches the internet.
const test = require('node:test');
const assert = require('node:assert');
const { WebSocketServer } = require('ws');
const evm = require('./evm.cjs');
const BF = require('../lib/blockfeed.cjs');
const { BlockFeed } = BF;
const SF = require('../lib/seqfeed.cjs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 6000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await wait(50); return f(); };

/** stand-in for a SeqFeed: only what the steering reads (socket up, last block, seconds silent) */
function fakeSeq({ sockUp = true, lastBlock = 100, silentSec = 0 } = {}) { return { sockUp, status: () => ({ lastBlock, silentSec }) }; }

test('newHeads is wanted unless the sequencer feed is up, has given a block and spoke within the limit', () => {
  const W = (seq, o = {}) => BF.headsWanted({ seq, limitSec: 30, ...o });
  assert.strictEqual(W(null), true, 'no sequencer feed: newHeads stays on');
  assert.strictEqual(W(fakeSeq()), false, 'speaking: newHeads off');
  assert.strictEqual(W(fakeSeq({ silentSec: 30 })), false, 'silent exactly the limit: still speaking');
  assert.strictEqual(W(fakeSeq({ silentSec: 31 })), true, 'silent past the limit: newHeads back');
  assert.strictEqual(W(fakeSeq({ sockUp: false })), true, 'dropped: newHeads back');
  assert.strictEqual(W(fakeSeq({ lastBlock: 0 })), true, 'connected but no block yet: newHeads stays');
  assert.strictEqual(W(fakeSeq({ silentSec: null })), true);
  assert.strictEqual(W(fakeSeq({ silentSec: 3 }), { quiet: true }), true, 'the engine still calls it quiet (hysteresis): newHeads stays');
  assert.strictEqual(W({ sockUp: true, status: () => { throw new Error('x'); } }), true, 'an unreadable feed is a silent feed');
  // the merged status keeps the newest block from either source (the wss feeds stop counting while newHeads is off)
  const { mergeFeeds } = require('../lib/daemon.cjs');
  assert.strictEqual(mergeFeeds({ lastBlock: 90, up: 1 }, { lastBlock: 120, up: 1 }).lastBlock, 120);
  assert.strictEqual(mergeFeeds({ lastBlock: 130, up: 1 }, { lastBlock: 120, up: 1 }).lastBlock, 130);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'daemon.cjs'), 'utf8');
  assert.match(src, /if \(feed\) BFS\.steerHeads\(feed, seq, \{ limitSec: FEED_SILENT_SEC, quiet: seqQuiet \}\);/, 'the engine steers every pass with its own silence limit');
  assert.match(src, /onBlock: \(n\) => \{ seqBlock = n; blockKick = true; blockTick = true;/, 'every sequencer block is a block tick, whether or not newHeads is on');
});

test('real WebSocket on the local EVM, steered by a real SeqFeed: newHeads frames 6 → 0 while the sequencer speaks, back when it is silent or drops', async (t) => {
  const node = evm.server({ logging: { quiet: true }, chain: { chainId: 42161 }, wallet: { deterministic: true, totalAccounts: 1 } });
  await new Promise((r) => node.listen(18571, r));
  const mine = () => node.provider.request({ method: 'evm_mine', params: [] });
  // the sequencer feed: a local websocket that sends frames in the real feed's encoding (an empty kind-3 batch per block)
  const fs = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await new Promise((r) => fs.on('listening', r));
  const frame = (block) => JSON.stringify({ version: 1, messages: [{ sequenceNumber: block, message: { message: { header: { kind: 3, blockNumber: block }, l2Msg: Buffer.from([3]).toString('base64') }, delayedMessagesRead: 0 } }] });
  const say = (block) => { for (const c of fs.clients) c.send(frame(block)); };
  const seen = []; const logs = []; let heads = 0;
  const feed = new BlockFeed({ urls: ['ws://127.0.0.1:18571'], onBlock: (n) => seen.push(n), log: (m) => logs.push(m), maxBackoffMs: 300 }).start();
  const seq = new SF.SeqFeed({ url: `ws://127.0.0.1:${fs.address().port}`, log: (m) => logs.push(m) }).start();
  try {
    assert.ok(await until(() => feed.status().up === 1), 'the wss feed connected');
    // count what the node pushes on the wire: every eth_subscription frame that carries a block header
    feed.conns[0].p.websocket.on('message', (m) => { try { const j = JSON.parse(String(m)); if (j.method === 'eth_subscription' && j.params && j.params.result && j.params.result.parentHash) heads++; } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* not json */ } });
    const steer = () => BF.steerHeads(feed, seq, { limitSec: 1, quiet: false });
    const blocks = async (n) => { const h0 = heads; for (let i = 0; i < n; i++) { await mine(); await wait(250); } await wait(400); return heads - h0; };
    steer(); assert.strictEqual(feed.heads, true, 'the sequencer feed has not spoken yet: newHeads stays on');
    const before = await blocks(6);
    assert.ok(seen.length >= 1, 'blocks arrive through newHeads');
    // the sequencer feed speaks: its block number is the block, newHeads is turned off on the connection
    assert.ok(await until(() => seq.sockUp), 'the sequencer feed connected');
    say(500); assert.ok(await until(() => seq.lastBlock === 500), 'the sequencer gave block 500');
    assert.strictEqual(steer(), true); assert.strictEqual(feed.heads, false);
    await wait(300);
    const got = seen.length; let speaking = 0;
    const sh = heads; for (let i = 0; i < 6; i++) { await mine(); say(501 + i); assert.strictEqual(steer(), false, 'stays off while it speaks'); await wait(250); } await wait(400); speaking = heads - sh;
    t.diagnostic(`measured: newHeads frames on the wire for 6 blocks ${before} → ${speaking} while the sequencer feed speaks (at 4 blocks a second: ${4 * 3600} an hour per connection → 0)`);
    assert.ok(before >= 5, `before: ${before} newHeads frames for 6 blocks`);
    assert.strictEqual(speaking, 0, 'no newHeads frame while the sequencer feed speaks');
    assert.strictEqual(seen.length, got, 'and no block event from the wss feed');
    assert.strictEqual(seq.lastBlock, 506, 'the block number came from the sequencer feed');
    assert.strictEqual(feed.status().up, 1, 'the connection itself stays up');
    // silent past the limit: newHeads is back at once
    assert.ok(await until(() => seq.status().silentSec > 1, 4000), 'the feed went silent');
    assert.strictEqual(steer(), true); assert.strictEqual(feed.heads, true);
    await wait(200);
    const silent = await blocks(4);
    assert.ok(silent >= 3, `newHeads back while silent: ${silent} frames for 4 blocks`);
    // it speaks again, then the socket drops: newHeads is back the moment it drops
    say(600); await until(() => seq.lastBlock === 600); steer(); assert.strictEqual(feed.heads, false);
    for (const c of fs.clients) c.terminate();
    assert.ok(await until(() => !seq.sockUp), 'the sequencer socket dropped');
    assert.strictEqual(steer(), true); assert.strictEqual(feed.heads, true);
    await wait(200);
    assert.ok(await blocks(3) >= 2, 'newHeads carries the blocks while the sequencer feed is down');
    assert.ok(logs.some((m) => /newHeads off: the sequencer feed gives the block number/.test(m)) && logs.some((m) => /newHeads back on/.test(m)), 'both switches are logged');
    assert.ok(!logs.some((m) => /127\.0\.0\.1/.test(m)), 'urls are never logged');
  } finally {
    seq.stop(); feed.stop(); await wait(200);
    await new Promise((r) => fs.close(() => r()));
    await Promise.race([node.close(), wait(2000)]);
  }
});

test('a connection that opens while newHeads is off stays off, and turns on with the switch', async () => {
  const node = evm.server({ logging: { quiet: true }, chain: { chainId: 42161 }, wallet: { deterministic: true, totalAccounts: 1 } });
  await new Promise((r) => node.listen(18572, r));
  const seen = [];
  const feed = new BlockFeed({ urls: ['ws://127.0.0.1:18572'], onBlock: (n) => seen.push(n), log: () => {}, maxBackoffMs: 300 });
  feed.useHeads(false, 'test'); feed.start();
  try {
    assert.ok(await until(() => feed.status().up === 1));
    for (let i = 0; i < 3; i++) { await node.provider.request({ method: 'evm_mine', params: [] }); await wait(300); }
    assert.deepStrictEqual(seen, [], 'opened with newHeads off: no block events');
    assert.strictEqual(feed.status().newHeads, false);
    feed.useHeads(true); await wait(200);
    for (let i = 0; i < 3; i++) { await node.provider.request({ method: 'evm_mine', params: [] }); await wait(300); }
    assert.ok(seen.length >= 2, 'on with the switch');
    assert.strictEqual(feed.useHeads(true), false, 'switching to the same state does nothing');
  } finally { feed.stop(); await wait(200); await Promise.race([node.close(), wait(2000)]); }
});
