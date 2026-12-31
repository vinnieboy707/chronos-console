// PURPOSE: Seqsubmit.test module or file in chronos-console.
'use strict';
// Direct sequencer submit (speed pack, lib/seqsubmit.cjs) and the byte reader under it (lib/rawtx.cjs).
// R1: the lane never signs; it forwards only bytes the executor recorded in data/executions.jsonl after every check,
// once, to the documented endpoint, after checking type 2, chain 42161, destination = your contract and value 0. Every
// refusal is proven here with the stand-in sequencer (fakeSequencer) never called. The stand-in's real counterpart is
// chronos verify-real (sequencer-endpoint), which asks the real endpoint eth_chainId and sends no transaction. Where the
// ethers package is installed, the reader is also checked against a transaction really signed by ethers.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const RAW = require('../lib/rawtx.cjs');
const SQ = require('../lib/seqsubmit.cjs');

const CONTRACT = '0x31837899Aa8e17a5EF802A17e86149216545D076';
const OTHER = '0x000000000000000000000000000000000000dEaD';
const hasEthers = (() => { try { require.resolve('ethers'); return true; } catch (_) { return false; } })(); // the reader's own tests run without it

/** a signed-shaped EIP-1559 transaction (stand-in signature: the lane checks the bytes, not who signed them) */
function txBytes({ chainId = 42161n, to = CONTRACT, value = 0n, nonce = 7n, data = '0xdeadbeef', type = 2, r = 1n, s = 2n } = {}) {
  const body = RAW.rlpEncode([chainId, nonce, 1000n, 20000000n, 900000n, to, value, data, [], 1n, r, s]);
  return '0x' + Buffer.concat([Buffer.from([type]), body]).toString('hex');
}
function dataDirWith(hashes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-seqsubmit-'));
  if (hashes) fs.writeFileSync(path.join(dir, 'executions.jsonl'), hashes.map((h, i) => JSON.stringify({ txHash: h, at: new Date(i).toISOString(), route: 'r' })).join('\n') + '\n');
  return dir;
}
/** the sequencer endpoint, played locally: records every post and answers as told */
function fakeSequencer(answer = (body) => ({ jsonrpc: '2.0', id: body.id, result: RAW.keccak256(body.params[0]) }), { status = 200, reject = null } = {}) {
  const posts = [];
  const fn = async (url, opts) => {
    const body = JSON.parse(opts.body); posts.push({ url, body, signal: !!opts.signal });
    if (reject) throw reject;
    const j = answer(body);
    return { ok: status >= 200 && status < 300, status, json: async () => { if (j === undefined) throw new Error('not json'); return j; } };
  };
  fn.posts = posts;
  return fn;
}
const lane = (dir, fetchFn, extra = {}) => new SQ.SequencerLane({ contract: CONTRACT, dataDir: dir, fetchFn, url: 'http://127.0.0.1:9/seq', testOnly: true, ...extra });

test('Keccak-256: the sponge equals Node\'s own SHA3-256 at every length across several blocks, and the 0x01 pad gives the published Keccak vectors', () => {
  for (let n = 0; n <= 420; n++) {
    const b = crypto.randomBytes(n);
    assert.strictEqual(RAW.sha3_256(b), '0x' + crypto.createHash('sha3-256').update(b).digest('hex'), `length ${n}`);
  }
  assert.strictEqual(RAW.keccak256('0x'), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.strictEqual(RAW.keccak256(Buffer.from('abc')), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  assert.strictEqual(RAW.keccak256(Buffer.from('The quick brown fox jumps over the lazy dog')), '0x4d741b6f1eb29cb2a9b9911c82f56fa8d73b04959d3d9d222895df6c0b28aa15');
});

test('the reader decodes a type 2 transaction and refuses every other shape', () => {
  const raw = txBytes({ value: 5n });
  const t = RAW.decodeType2(raw);
  assert.deepStrictEqual([t.chainId, t.nonce, t.maxPriorityFeePerGas, t.maxFeePerGas, t.gasLimit, t.value, t.to, t.data], [42161n, 7n, 1000n, 20000000n, 900000n, 5n, CONTRACT.toLowerCase(), '0xdeadbeef']);
  assert.strictEqual(t.hash, RAW.keccak256(raw));
  assert.throws(() => RAW.decodeType2(txBytes({ type: 1 })), /type 0x1, expected 0x2/);
  assert.throws(() => RAW.decodeType2('0x' + RAW.rlpEncode([1n, 2n, 3n]).toString('hex')), /type/); // legacy: a list, no type byte
  assert.throws(() => RAW.decodeType2('0x02' + RAW.rlpEncode([1n, 2n, 3n]).toString('hex')), /3 fields/);
  assert.throws(() => RAW.decodeType2(txBytes({ to: '0x' })), /20-byte destination/);
  assert.throws(() => RAW.decodeType2(txBytes({ r: 0n })), /not signed/);
  assert.throws(() => RAW.decodeType2(raw + '00'), /bytes after/);
  assert.throws(() => RAW.decodeType2(raw.slice(0, -4)), /past the end|does not match/);
  assert.throws(() => RAW.decodeType2('0x0'), /whole bytes/);
});

test('the lane forwards recorded bytes once, to the sequencer, and returns the hash it answered', async () => {
  const raw = txBytes(); const h = RAW.keccak256(raw);
  const seq = fakeSequencer();
  const l = lane(dataDirWith(['0x' + '11'.repeat(32), h]), seq);
  const r = await l.broadcastTransaction(raw);
  assert.deepStrictEqual([r.hash, r.duplicate], [h, false]);
  assert.strictEqual(seq.posts.length, 1);
  assert.deepStrictEqual([seq.posts[0].body.method, seq.posts[0].body.params], ['eth_sendRawTransaction', [raw]]);
  assert.ok(seq.posts[0].signal, 'every post has a timeout');
  await assert.rejects(l.broadcastTransaction(raw), (e) => e.refused && e.check === 'once', 'a second send of the same bytes is refused');
  assert.strictEqual(seq.posts.length, 1, 'never posted twice');
  assert.deepStrictEqual([l.stats.accepted, l.stats.refused], [1, 1]);
});

test('every refusal names its check, expected and seen value, and posts nothing', async () => {
  const cases = [
    ['chain id', txBytes({ chainId: 1n }), '42161'],
    ['destination', txBytes({ to: OTHER }), CONTRACT.toLowerCase()],
    ['amount', txBytes({ value: 1n }), '0 wei'],
    ['decode', txBytes({ type: 1 }), 'EIP-1559'],
    ['bytes', 12345, 'signed transaction bytes'],
  ];
  for (const [check, raw, expected] of cases) {
    const seq = fakeSequencer();
    const l = lane(dataDirWith([typeof raw === 'string' && raw.startsWith('0x02') ? RAW.keccak256(raw) : '0x' + '22'.repeat(32)]), seq);
    await assert.rejects(l.broadcastTransaction(raw), (e) => e.refused && e.check === check && e.message.includes(expected) && /saw/.test(e.message) && /Nothing was sent/.test(e.message), check);
    assert.strictEqual(seq.posts.length, 0, `${check}: nothing posted`);
  }
});

test('bytes the executor did not record are refused: no record file, or another hash is the newest', async () => {
  const raw = txBytes(); const h = RAW.keccak256(raw);
  for (const [why, dir] of [['no record', dataDirWith(null)], ['older record only', dataDirWith([h, '0x' + '33'.repeat(32)])], ['empty record', dataDirWith([])]]) {
    const seq = fakeSequencer();
    await assert.rejects(lane(dir, seq).broadcastTransaction(raw), (e) => e.refused && e.check === 'record', why);
    assert.strictEqual(seq.posts.length, 0, why);
  }
  // a record file larger than the tail read, cut mid-line at the start of the tail, still finds the newest hash
  const dir = dataDirWith(null); const pad = JSON.stringify({ txHash: '0x' + '44'.repeat(32), note: 'x'.repeat(300) });
  fs.writeFileSync(path.join(dir, 'executions.jsonl'), Array(80).fill(pad).join('\n') + '\n' + JSON.stringify({ txHash: h }) + '\n');
  assert.strictEqual(SQ.lastRecordedHash(dir), h);
});

test('answers: a duplicate is accepted, a different hash or a refusal is not, and a failed post is never posted again', async () => {
  const raw = txBytes(); const h = RAW.keccak256(raw);
  const dup = fakeSequencer((b) => ({ jsonrpc: '2.0', id: b.id, error: { code: -32000, message: 'already known' } }));
  assert.deepStrictEqual((await lane(dataDirWith([h]), dup).broadcastTransaction(raw)).duplicate, true);
  const lie = fakeSequencer((b) => ({ jsonrpc: '2.0', id: b.id, result: '0x' + '55'.repeat(32) }));
  await assert.rejects(lane(dataDirWith([h]), lie).broadcastTransaction(raw), (e) => e.check === 'answer');
  const no = fakeSequencer((b) => ({ jsonrpc: '2.0', id: b.id, error: { code: -32000, message: 'nonce too low' } }));
  await assert.rejects(lane(dataDirWith([h]), no).broadcastTransaction(raw), /sequencer refused: nonce too low/);
  const http = fakeSequencer(() => undefined, { status: 503 });
  await assert.rejects(lane(dataDirWith([h]), http).broadcastTransaction(raw), /HTTP 503/);
  const down = fakeSequencer(undefined, { reject: new Error('ECONNRESET') });
  const l = lane(dataDirWith([h]), down);
  await assert.rejects(l.broadcastTransaction(raw), /not reached/);
  await assert.rejects(l.broadcastTransaction(raw), (e) => e.check === 'once', 'a send that failed is not resent');
  assert.strictEqual(down.posts.length, 1);
});

test('the lane is built only for the documented endpoint and a real contract address', () => {
  assert.throws(() => new SQ.SequencerLane({ contract: CONTRACT, dataDir: os.tmpdir(), url: 'https://evil.example/rpc', fetchFn: fakeSequencer() }), (e) => e.check === 'endpoint' && !/rpc/.test(e.saw));
  assert.throws(() => new SQ.SequencerLane({ contract: '0x1234', dataDir: os.tmpdir(), fetchFn: fakeSequencer() }), (e) => e.check === 'contract');
  assert.throws(() => new SQ.SequencerLane({ contract: CONTRACT, fetchFn: fakeSequencer() }), (e) => e.check === 'record');
  assert.strictEqual(new SQ.SequencerLane({ contract: CONTRACT, dataDir: os.tmpdir(), fetchFn: fakeSequencer() }).url, 'https://arb1-sequencer.arbitrum.io/rpc');
  assert.strictEqual(SQ.SEQUENCER_URL, 'https://arb1-sequencer.arbitrum.io/rpc');
  assert.ok(Object.values(SQ.SOURCES).every((u) => u.startsWith('https://docs.arbitrum.io/')));
});

test('EXEC_SEQUENCER_SUBMIT is off unless it is exactly on', () => {
  for (const v of [undefined, '', 'off', 'yes', 'true', '1', 'onn']) assert.strictEqual(SQ.enabled(() => v), false, String(v));
  for (const v of ['on', ' ON ']) assert.strictEqual(SQ.enabled(() => v), true, v);
});

test('the probe asks eth_chainId only: a documented refusal or 42161 is reachable, another chain is not', async () => {
  const refused = fakeSequencer((b) => ({ jsonrpc: '2.0', id: b.id, error: { code: -32601, message: 'method not allowed' } }));
  const p1 = await SQ.probe({ fetchFn: refused });
  assert.strictEqual(p1.reachable, true); assert.strictEqual(refused.posts[0].body.method, 'eth_chainId');
  assert.strictEqual((await SQ.probe({ fetchFn: fakeSequencer((b) => ({ id: b.id, result: '0xa4b1' })) })).chainId, 42161);
  const wrong = await SQ.probe({ fetchFn: fakeSequencer((b) => ({ id: b.id, result: '0x1' })) });
  assert.deepStrictEqual([wrong.reachable, wrong.chainId], [false, 1]);
  assert.strictEqual((await SQ.probe({ fetchFn: fakeSequencer(undefined, { reject: new Error('timeout') }) })).reachable, false);
});

test('with ethers installed: a transaction really signed by ethers reads back the same, hash included', { skip: !hasEthers && 'the ethers package is not installed here' }, async () => {
  const { Wallet, keccak256, Transaction } = require('ethers');
  const w = new Wallet('0x' + '5a'.repeat(32)); // TEST-ONLY key
  const raw = await w.signTransaction({ type: 2, chainId: 42161n, nonce: 3, to: CONTRACT, value: 0n, data: '0xabcdef', gasLimit: 700000n, maxFeePerGas: 20000000n, maxPriorityFeePerGas: 12345n });
  const t = RAW.decodeType2(raw); const e = Transaction.from(raw);
  assert.deepStrictEqual([t.hash, t.chainId, t.to, t.value, t.maxPriorityFeePerGas, t.data], [keccak256(raw), e.chainId, e.to.toLowerCase(), e.value, e.maxPriorityFeePerGas, e.data]);
  for (let n = 0; n < 300; n += 37) { const b = crypto.randomBytes(n); assert.strictEqual(RAW.keccak256(b), keccak256(b)); }
  const seq = fakeSequencer();
  assert.strictEqual((await lane(dataDirWith([keccak256(raw)]), seq).broadcastTransaction(raw)).hash, keccak256(raw));
});
