// PURPOSE: Seqsubmit module or file in chronos-console.
'use strict';
// Direct submission to Arbitrum One's sequencer (speed pack). Off by default: EXEC_SEQUENCER_SUBMIT=on adds ONE more
// lane to the executor's broadcast list. The executor already sends the same signed bytes to every node you set and to
// Arbitrum's public RPC at once; this lane sends them straight to the sequencer as well, without waiting on a node
// to pass them along. Under PGA the sequencer orders each 125 ms round by priority fee and breaks ties by "the
// arrival timestamp recorded when the transaction first reached the Sequencer", so a few ms saved can decide a tie.
//
// Sources (read 2026-12-18):
//   endpoint  https://docs.arbitrum.io/build-decentralized-apps/reference/node-providers — Arbitrum One sequencer
//             endpoint https://arb1-sequencer.arbitrum.io/rpc, "Direct submission path to the chain's sequencer for
//             write traffic", "Accepts only eth_sendRawTransaction and eth_sendRawTransactionConditional".
//   chain     https://docs.arbitrum.io/for-devs/dev-tools-and-resources/chain-info (same endpoint, Arbitrum One row)
//   ordering  https://docs.arbitrum.io/how-arbitrum-works/timeboost/gentle-introduction — "PGA is active on Arbitrum
//             One. It replaces Timeboost's express lane and its delay logic"; K = 2 rounds per 250 ms block = 125 ms.
//   answer    https://docs.arbitrum.io/notices/transaction-submission-changes-notice — from early 2027 the answer to
//             eth_sendRawTransaction means "entered the sequencer's queue", not "included". The executor already treats
//             an acceptance as "received" and confirms from the receipt, so nothing here reads it as inclusion.
//
// What this lane will and will not do (R1):
//   · It never signs and holds no key. It forwards bytes the executor's signer already signed.
//   · It forwards only bytes that passed every executor check: the executor writes each signed transaction's hash to
//     data/executions.jsonl BEFORE it broadcasts, so the lane refuses any bytes whose Keccak-256 is not the newest hash
//     in that record. Bytes that did not come through Executor.execute() have no record and are refused.
//   · It checks the bytes again on its own: EIP-1559 type 2, chain id 42161, destination = your contract, value 0.
//   · It sends a given transaction once. A second call with the same bytes is refused: a retry never resends.
//   · A refusal throws, naming the check, the expected value and the value it saw; nothing is posted.
//   · The url is the documented constant. It cannot be pointed elsewhere from .env (signed bytes handed to an unknown
//     host could be front-run); only a test builds a lane against its own local stand-in.
const fs = require('fs');
const path = require('path');
const { isAddress } = require('./addr.cjs');
const { redact } = require('./safety.cjs');
const RAW = require('./rawtx.cjs');

const SEQUENCER_URL = 'https://arb1-sequencer.arbitrum.io/rpc';
const SOURCES = Object.freeze({
  endpoint: 'https://docs.arbitrum.io/build-decentralized-apps/reference/node-providers',
  chainInfo: 'https://docs.arbitrum.io/for-devs/dev-tools-and-resources/chain-info',
  ordering: 'https://docs.arbitrum.io/how-arbitrum-works/timeboost/gentle-introduction',
  answer: 'https://docs.arbitrum.io/notices/transaction-submission-changes-notice',
});
const CHAIN_ID = 42161n;
const TIMEOUT_MS = 3000; // a send that has not answered in 3 s has lost its 125 ms round long ago; the other lanes carry it
const MAX_RAW_BYTES = 128 * 1024;
const TAIL_BYTES = 16 * 1024;
// node wordings for "I already hold this exact transaction" (geth: already known). "nonce too low" is NOT one of them.
const DUPLICATE = /already known|known transaction|already imported|alreadyknown|transaction already exists|tx already in mempool/i;

/** EXEC_SEQUENCER_SUBMIT: only the exact word "on" turns it on (unset, empty or anything else: off) */
const enabled = (get) => String((get && get('EXEC_SEQUENCER_SUBMIT')) ?? '').trim().toLowerCase() === 'on';

/** a refusal: names the check, what was expected and what was seen; the lane posts nothing */
function refuse(check, expected, saw) {
  return Object.assign(new Error(`sequencer lane refused (${check}): expected ${expected}, saw ${saw}. Nothing was sent by this lane`), { check, expected, saw, refused: true });
}

/** the newest transaction hash the executor recorded before broadcasting (null when there is none) */
function lastRecordedHash(dataDir) {
  const file = path.join(dataDir, 'executions.jsonl');
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (_) { return null; } // no record file: nothing was recorded, so nothing may be sent
  try {
    const size = fs.fstatSync(fd).size; const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      let rec; try { rec = JSON.parse(lines[i]); } catch (_) { continue; } // the first line of the tail may be cut mid-record
      return rec && typeof rec.txHash === 'string' ? rec.txHash.toLowerCase() : null;
    }
    return null;
  } finally { fs.closeSync(fd); }
}

class SequencerLane {
  /**
   * contract: your ChronosFlashArb address (the only destination ever forwarded) · dataDir: where the executor records
   * its sends · fetchFn / url / testOnly: tests only (a local stand-in) · log: one line per send
   */
  constructor({ contract, dataDir, fetchFn = globalThis.fetch, url = SEQUENCER_URL, testOnly = false, timeoutMs = TIMEOUT_MS, log = () => {}, now = () => Date.now() } = {}) {
    if (!isAddress(contract)) throw refuse('contract', 'your ChronosFlashArb address (0x + 40 hex)', String(contract));
    if (!dataDir) throw refuse('record', 'the executor\'s data folder', 'none');
    if (url !== SEQUENCER_URL && !testOnly) throw refuse('endpoint', SEQUENCER_URL, String(url).replace(/^(https?:\/\/[^/]+).*/, '$1'));
    if (typeof fetchFn !== 'function') throw refuse('client', 'a fetch function', typeof fetchFn);
    Object.assign(this, { contract: contract.toLowerCase(), dataDir, fetchFn, url, timeoutMs, log, now });
    this.name = 'sequencer';
    this.sent = new Set();
    this.stats = { sent: 0, accepted: 0, duplicate: 0, refused: 0, failed: 0, lastMs: null };
  }

  /** every check on the bytes, before anything is posted → the decoded transaction (throws a refusal) */
  check(raw) {
    if (typeof raw !== 'string' || !raw.startsWith('0x')) throw refuse('bytes', 'signed transaction bytes as 0x hex', typeof raw);
    if ((raw.length - 2) / 2 > MAX_RAW_BYTES) throw refuse('size', `at most ${MAX_RAW_BYTES} bytes`, `${(raw.length - 2) / 2} bytes`);
    let tx; try { tx = RAW.decodeType2(raw); } catch (e) { throw refuse('decode', 'a signed EIP-1559 (type 2) transaction', e.message); }
    if (tx.chainId !== CHAIN_ID) throw refuse('chain id', String(CHAIN_ID), String(tx.chainId));
    if (tx.to !== this.contract) throw refuse('destination', this.contract, tx.to);
    if (tx.value !== 0n) throw refuse('amount', '0 wei (a trade sends no ETH)', `${tx.value} wei`);
    if (this.sent.has(tx.hash)) throw refuse('once', 'a transaction this lane has not sent yet (a retry never resends)', `${tx.hash} again`);
    const recorded = lastRecordedHash(this.dataDir);
    if (recorded !== tx.hash) throw refuse('record', `the newest hash in ${path.join(path.basename(this.dataDir), 'executions.jsonl')} (written by the executor after every check, before any broadcast)`, recorded ? `${recorded} there, ${tx.hash} handed over` : 'no record at all');
    return tx;
  }

  /**
   * The executor's broadcast call: one eth_sendRawTransaction to the sequencer, this once. → { hash, duplicate, ms }.
   * Throws a refusal (nothing posted) or the sequencer's own answer when it does not accept.
   */
  async broadcastTransaction(raw) {
    let tx;
    try { tx = this.check(raw); } catch (e) { this.stats.refused++; this.log(e.message); throw e; }
    this.sent.add(tx.hash); // marked before the post: even a send that times out is never posted again
    if (this.sent.size > 1000) this.sent.delete(this.sent.values().next().value);
    this.stats.sent++;
    const t0 = this.now();
    let res, body = null;
    try {
      res = await this.fetchFn(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] }), signal: AbortSignal.timeout(this.timeoutMs) });
      try { body = await res.json(); } catch (_) { body = null; } // a non-JSON answer is judged by its HTTP status below
    } catch (e) { this.stats.failed++; throw Object.assign(new Error('sequencer not reached: ' + redact(String((e && e.message) || e)).slice(0, 80)), { lane: 'sequencer' }); }
    const ms = this.now() - t0; this.stats.lastMs = ms;
    if (body && body.error) {
      const msg = String(body.error.message || body.error.code || 'refused');
      if (DUPLICATE.test(msg)) { this.stats.duplicate++; this.log(`sequencer lane: ${tx.hash} already held by the sequencer (${ms} ms)`); return { hash: tx.hash, duplicate: true, ms }; }
      this.stats.failed++;
      throw Object.assign(new Error('sequencer refused: ' + redact(msg).slice(0, 120)), { lane: 'sequencer', rpc: body.error });
    }
    if (!res.ok) { this.stats.failed++; throw Object.assign(new Error(`sequencer answered HTTP ${res.status}`), { lane: 'sequencer' }); }
    if (!body || typeof body.result !== 'string') { this.stats.failed++; throw Object.assign(new Error('sequencer answered without a transaction hash'), { lane: 'sequencer' }); }
    if (body.result.toLowerCase() !== tx.hash) { this.stats.failed++; throw refuse('answer', tx.hash, body.result); }
    this.stats.accepted++;
    this.log(`sequencer lane: ${tx.hash} accepted in ${ms} ms`);
    return { hash: tx.hash, duplicate: false, ms };
  }
}

/**
 * Round trip to the sequencer endpoint without sending anything: one eth_chainId. The docs say the endpoint takes only
 * eth_sendRawTransaction(Conditional), so a JSON-RPC refusal proves it answers; 0xa4b1 proves the chain too. Used by
 * chronos latency and chronos verify-real. → { reachable, chainId, ms, detail }
 */
async function probe({ url = SEQUENCER_URL, fetchFn = globalThis.fetch, timeoutMs = 5000, now = () => Date.now() } = {}) {
  const t0 = now();
  try {
    const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), signal: AbortSignal.timeout(timeoutMs) });
    const ms = now() - t0;
    let j = null; try { j = await res.json(); } catch (_) { j = null; } // judged below: no JSON-RPC answer is a failure
    if (j && typeof j.result === 'string') {
      let id = null; try { id = BigInt(j.result); } catch (_) { id = null; } // an unreadable chain id is reported as such
      return id === CHAIN_ID ? { reachable: true, chainId: 42161, ms, detail: `answers as chain 42161 in ${ms} ms` } : { reachable: false, chainId: id === null ? null : Number(id), ms, detail: `answers as chain ${id}, not Arbitrum One: never send there` };
    }
    if (j && j.error) return { reachable: true, chainId: null, ms, detail: `answers in ${ms} ms and refuses eth_chainId, as documented (it takes only eth_sendRawTransaction)` };
    return { reachable: false, chainId: null, ms, detail: `HTTP ${res.status} with no JSON-RPC answer` };
  } catch (e) { return { reachable: false, chainId: null, ms: now() - t0, detail: 'not reachable: ' + redact(String((e && e.message) || e)).slice(0, 80) }; }
}

module.exports = { SEQUENCER_URL, SOURCES, CHAIN_ID, TIMEOUT_MS, enabled, refuse, lastRecordedHash, SequencerLane, probe, DUPLICATE };
