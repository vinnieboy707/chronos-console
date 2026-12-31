// PURPOSE: Executor module or file in chronos-console.
'use strict';
// Live executor. Sends ChronosFlashArb.execute(...) only when, at that moment:
//   the mode controller says LIVE · nothing else is in flight · the route is out of cooldown ·
//   every contract and flash-loan requirement passes (shadow preflight) · a fresh simulation from the executor
//   shows net profit ≥ your floor after the flash fee, gas and the priority-fee bid · gas is under your ceiling.
// The contract's minProfit makes the transaction revert instead of losing money if the market moves first; the
// only thing a revert costs is its gas, which is capped per day. The executor key never leaves Cloud KMS.
// Every sent transaction is written to data/executions.jsonl before it is broadcast, so realized profit is
// verified from its receipt even if this process stops.
// Speed: execute() returns as soon as one node accepts the signed bytes (status 'sent'). The receipt is awaited in the
// background; the in-flight hold stays until that work ends, so a second trade is still refused meanwhile. When it
// ends, the stats, the journal, the spending cap and data/race.jsonl are written and onSettled(result) is called.
// The signed bytes are broadcast once (to every configured node) and never again: no retry resends a transaction.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const SH = require('./shadow.cjs');
const { utcDay } = require('./mode.cjs');
const RT = require('./racetel.cjs');

const GWEI = 10n ** 9n;
const usdToWei = (usd, ethPrice8) => (BigInt(Math.floor(usd * 1e8)) * 10n ** 18n) / BigInt(ethPrice8);
const weiToUsd = (wei, ethPrice8) => Number((BigInt(wei) * BigInt(ethPrice8)) / 10n ** 18n) / 1e8;

class Executor {
  /**
   * spend: the daily spending cap (lib/spend.cjs): a send whose worst-case revert would not fit is not made.
   * onSettled(result): called once per sent trade when its receipt work ends (success, reverted or pending); its
   * errors are caught and logged, never thrown.
   */
  constructor({ provider, broadcast = [], signer, contract, policy, cfg, dataDir, log = () => {}, spend = null, onSettled = () => {} }) {
    Object.assign(this, { provider, broadcast, signer, contract, policy, cfg, dataDir, log, spend, onSettled });
    this.inFlight = null; this.routeLast = new Map();
    this._from = null; this._chainId = null; // cached after the first good read; cleared on rebind
    this._bg = new Set(); // receipt work still running
    this.stateFile = path.join(dataDir, 'exec_state.json');
    try { this.stats = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch (_) { this.stats = null; }
    this._roll();
  }
  _roll() { const d = utcDay(Date.now()); if (!this.stats || this.stats.day !== d) this.stats = { day: d, gasUsd: 0, lossGasUsd: 0, netUsd: 0, sent: 0, succeeded: 0, reverted: 0, consecutiveReverts: this.stats ? this.stats.consecutiveReverts : 0, pending: this.stats && Array.isArray(this.stats.pending) ? this.stats.pending : [] }; if (!Array.isArray(this.stats.pending)) this.stats.pending = []; }
  /**
   * A trade that had no receipt within 120 s, settled later from its receipt (lib/realized.cjs): a revert is counted
   * exactly as if it had been seen at once (reverts in a row, today's gas loss, your daily spending cap).
   * → true when this settled one of its pending trades
   */
  settle(txHash, { status, gasUsd }) {
    this._roll(); const h = String(txHash).toLowerCase(); const i = this.stats.pending.indexOf(h); if (i < 0) return false;
    this.stats.pending.splice(i, 1); const g = Number.isFinite(gasUsd) ? gasUsd : 0;
    this.stats.gasUsd += g;
    if (status === 'reverted') { this.stats.reverted++; this.stats.consecutiveReverts++; this.stats.netUsd -= g; this.stats.lossGasUsd += g; if (this.spend) this.spend.record('gas-loss', g); }
    else { this.stats.succeeded++; this.stats.consecutiveReverts = 0; }
    this._save(); return true;
  }
  _save() { try { fs.mkdirSync(this.dataDir, { recursive: true }); fs.writeFileSync(this.stateFile + '.tmp', JSON.stringify(this.stats), { mode: 0o600 }); fs.renameSync(this.stateFile + '.tmp', this.stateFile); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* stats also live in memory */ } }
  /** the engine reconnected (failover, re-initialise): every read, simulation and send moves to the new node */
  rebind(provider) { if (!provider || provider === this.provider) return; this.provider = provider; this._from = null; this._chainId = null; if (this.signer && typeof this.signer.connect === 'function') this.signer = this.signer.connect(provider); }
  /** resolves when no background receipt work is outstanding (tests and shutdown) */
  async whenSettled() { while (this._bg.size) await Promise.allSettled([...this._bg]); }
  resetReverts() { this._roll(); this.stats.consecutiveReverts = 0; this._save(); }
  today() { this._roll(); return { ...this.stats }; }

  /** Ready to send? KMS key reachable, executor is an operator on your contract, enough ETH for gas. */
  async readiness() {
    try {
      const address = await this.signer.getAddress();
      const c = new ethers.Contract(this.contract, SH.IFACE, this.provider);
      const [isOp, bal] = await Promise.all([c.operators(address), this.provider.getBalance(address)]);
      const gasEth = Number(ethers.formatEther(bal));
      if (!isOp) return { executorReady: false, why: `executor ${address} is not an operator: owner must call setOperator`, address, gasEth };
      if (gasEth < this.policy.EXEC_MIN_GAS_ETH) return { executorReady: false, why: `executor has ${gasEth.toFixed(5)} ETH; needs ≥ ${this.policy.EXEC_MIN_GAS_ETH}`, address, gasEth };
      return { executorReady: true, why: null, address, gasEth };
    } catch (e) { return { executorReady: false, why: 'executor key not reachable: ' + SH.decodeError(e) }; }
  }

  /**
   * Try to send one opportunity. cand: approved candidate with runParams and routeKey. aave: { pool, flashEnabled,
   * availableLiquidity }. px: { assetPrice8, decimals, ethPrice8 }. detectAt: optional ms timestamp of when the engine
   * first saw the swap behind this trade. Returns what happened (never throws). A trade a node accepted returns at once
   * with status 'sent'; its final result goes to onSettled.
   */
  async execute({ cand, aave, px, detectAt }) {
    const P = this.policy;
    if (this.inFlight) return { sent: false, reason: 'another transaction is in flight' };
    const key = cand.routeKey || JSON.stringify(cand.runParams.legs.map((l) => l.router));
    if (Date.now() - (this.routeLast.get(key) || 0) < P.EXEC_ROUTE_COOLDOWN_SEC * 1000) return { sent: false, reason: 'route cooling down' };
    this.inFlight = key;
    let handedOff = false; // once true, the background receipt work owns the in-flight hold
    try {
      if (!this._from) this._from = await this.signer.getAddress();
      const from = this._from;
      // direct calls (no 250 ms request reuse): a stale block, base fee or nonce must never reach a signature. The block,
      // the pending nonce and (first time only) the chain id are read at once. The nonce is never cached across sends.
      const [raw0, nonceHex, chainId] = await Promise.all([
        this.provider.send('eth_getBlockByNumber', ['latest', false]),
        this.provider.send('eth_getTransactionCount', [from, 'pending']),
        this._chainId !== null ? this._chainId : this.provider.getNetwork().then((n) => n.chainId),
      ]);
      this._chainId = chainId;
      const nonce = Number(BigInt(nonceHex));
      const block = { number: Number(BigInt(raw0.number)), timestamp: Number(BigInt(raw0.timestamp)) };
      const baseFee = raw0.baseFeePerGas ? BigInt(raw0.baseFeePerGas) : BigInt(await this.provider.send('eth_gasPrice', []));
      if (baseFee > BigInt(Math.round(this.cfg.GAS_CEILING_GWEI * 1e9))) return { sent: false, reason: `base fee ${ethers.formatUnits(baseFee, 'gwei')} gwei above GAS_CEILING_GWEI` };
      const params = { ...cand.runParams, deadline: Number(block.timestamp) + this.cfg.DEADLINE_SECONDS };
      // preflight and the fresh simulation run at once; a failed requirement is still the reason given first
      const [pfR, simR] = await Promise.allSettled([
        SH.preflight({ provider: this.provider, contract: this.contract, executor: from, params, aave, flash: cand.flash }),
        SH.simulate({ provider: this.provider, contract: this.contract, executor: from, params }),
      ]);
      if (pfR.status === 'rejected') throw pfR.reason;
      const pf = pfR.value;
      if (!pf.ok) return { sent: false, reason: 'requirement not met: ' + pf.checks.filter((c) => !c.ok).map((c) => c.name).join(', ') };
      if (simR.status === 'rejected') throw simR.reason;
      const sim = simR.value;
      if (!sim.ok) return { sent: false, reason: 'fresh simulation failed: ' + sim.error };
      const gasLimit = (sim.gas * 12n) / 10n > BigInt(P.EXEC_MAX_GAS_UNITS) ? BigInt(P.EXEC_MAX_GAS_UNITS) : (sim.gas * 12n) / 10n;
      if (sim.gas > BigInt(P.EXEC_MAX_GAS_UNITS)) return { sent: false, reason: `needs ${sim.gas} gas > EXEC_MAX_GAS_UNITS` };
      const profitUsd = Number((sim.profit * BigInt(px.assetPrice8)) / 10n ** BigInt(px.decimals)) / 1e8;
      const baseCostUsd = weiToUsd(sim.gas * baseFee, px.ethPrice8);
      const netBeforeTip = profitUsd - baseCostUsd;
      const floor = require('./engine.cjs').floorUsd(this.cfg, baseCostUsd); // your minimum, or FLOOR_GAS_MULT (1.5) × this send's own gas
      if (netBeforeTip < floor) return { sent: false, reason: `fresh net $${netBeforeTip.toFixed(4)} below floor $${floor}` };
      // Priority-fee bid (Arbitrum orders each 125 ms round by priority fee): EXEC_TIP_SHARE_BPS of the trade's gross
      // profit, at least EXEC_TIP_MIN_GWEI per gas, never more than the surplus above your floor (a won trade still keeps
      // ≥ floor), and never more than what a revert could cost inside today's loss cap.
      this._roll();
      const remaining = P.MAX_DAILY_GAS_USD - this.stats.lossGasUsd;
      const worstBaseUsd = weiToUsd(gasLimit * baseFee * 2n, px.ethPrice8);
      if (worstBaseUsd > remaining) return { sent: false, reason: 'MAX_DAILY_GAS_USD: a revert now could exceed today\'s gas-loss cap' };
      if (this.spend) { const a = this.spend.allow('gas-loss', worstBaseUsd); if (!a.ok) return { sent: false, reason: a.why }; }
      const minTipUsd = weiToUsd(gasLimit * BigInt(Math.round(P.EXEC_TIP_MIN_GWEI * 1e9)), px.ethPrice8);
      const shareTipUsd = Math.max((profitUsd * P.EXEC_TIP_SHARE_BPS) / 10000, minTipUsd);
      const wantTipUsd = this.pga ? await this.pga.wantTipUsd({ provider: this.provider, latestBlock: block.number, gasLimit, ethPrice8: px.ethPrice8, shareTipUsd, surplusUsd: netBeforeTip - floor }) : shareTipUsd; // EXEC_PGA_BID=on: raised toward rivals, capped at the surplus (lib/pgabid.cjs)
      const tipBudgetUsd = Math.max(0, Math.min(wantTipUsd, netBeforeTip - floor, remaining - worstBaseUsd, this.spend ? this.spend.room() - worstBaseUsd : Infinity)); // a reverted send pays its bid too
      const tipPerGas = gasLimit > 0n ? usdToWei(tipBudgetUsd, px.ethPrice8) / gasLimit : 0n;
      // The contract's minProfit came from the scan; the bid comes from this fresher simulation. Before signing, the
      // on-chain minimum is raised to cover this send's worst-case cost (gas limit at the max fee, bid included) plus
      // your floor, and the call is simulated again at that minimum: a trade that lands can never come in under the
      // floor after its own gas and bid. If it cannot guarantee that, nothing is sent.
      const worstPaidUsd = weiToUsd(gasLimit * (baseFee * 2n + tipPerGas), px.ethPrice8);
      const needRaw = BigInt(Math.ceil(((worstPaidUsd + floor) * 10 ** Number(px.decimals) * 1e8) / Number(px.assetPrice8)));
      if (needRaw > BigInt(params.minProfit)) {
        params.minProfit = needRaw.toString();
        const sim2 = await SH.simulate({ provider: this.provider, contract: this.contract, executor: from, params });
        if (!sim2.ok) return { sent: false, reason: `fresh profit cannot guarantee gas + bid + floor ($${(worstPaidUsd + floor).toFixed(4)}) on-chain: ${sim2.error}` };
        sim.data = sim2.data;
      }
      const tx = { type: 2, chainId, nonce, to: this.contract, data: sim.data, value: 0n, gasLimit, maxPriorityFeePerGas: tipPerGas, maxFeePerGas: baseFee * 2n + tipPerGas };
      const raw = await this.signer.signTransaction(tx);
      const hash = ethers.keccak256(raw);
      // record first, then broadcast to every configured node (same signed bytes; duplicates are harmless)
      const rec = { txHash: hash, at: new Date().toISOString(), route: key, expectedNetUsd: +(netBeforeTip - tipBudgetUsd).toFixed(6), tipGwei: ethers.formatUnits(tipPerGas, 'gwei'), gasLimit: gasLimit.toString(), block: Number(block.number) };
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.appendFileSync(path.join(this.dataDir, 'executions.jsonl'), JSON.stringify(rec) + '\n', { mode: 0o600 });
      // The receipt, written BEFORE the bytes are broadcast and not caught: a trade that cannot be recorded is not sent.
      require('./journal.cjs').recordTrade.sent(this.dataDir, {
        venue: key, sizeUsd: params && params.amountUsd, expectedUsd: rec.expectedNetUsd, txHash: hash, block: rec.block,
        note: `tip ${rec.tipGwei} gwei · gas limit ${gasLimit.toString()} · broadcast to ${1 + this.broadcast.length} node(s)`,
      });
      this.routeLast.set(key, Date.now());
      // one broadcast per node, this once only: nothing below ever sends these bytes again
      const sends = [this.provider, ...this.broadcast].map((p) => (async () => { await p.broadcastTransaction(raw); return true; })());
      try { await Promise.any(sends); } catch (e) { return { sent: false, reason: 'no node accepted the transaction: ' + SH.decodeError(e.errors ? e.errors[0] : e), txHash: hash }; }
      const sentAt = Date.now();
      const seen = Number.isFinite(detectAt) ? detectAt : null;
      const race = { detectAt: seen, sentAt, detectToSendMs: seen === null ? null : sentAt - seen };
      this.stats.sent++; this._save();
      this.log(`sent ${hash} ${key} expected net $${rec.expectedNetUsd}`);
      handedOff = true;
      const job = this._settle({ hash, key, params, rec, px, race, sentBlock: rec.block });
      this._bg.add(job); job.finally(() => this._bg.delete(job)).catch(() => { /* _settle never throws by contract; this keeps the cleanup chain observed */ });
      return { sent: true, txHash: hash, status: 'sent', block: rec.block, race };
    } catch (e) {
      return { sent: false, reason: 'executor error: ' + SH.decodeError(e) };
    } finally { if (!handedOff) this.inFlight = null; }
  }

  /**
   * Background receipt work for one sent trade. Never throws. Releases the in-flight hold when the receipt work ends,
   * before onSettled runs (so onSettled may start the next trade).
   */
  async _settle(ctx) {
    let result;
    try { result = await this._receipt(ctx); } catch (e) {
      // bookkeeping failed after the trade was sent: it stays a pending trade (if not yet counted) so its receipt is
      // checked later and a revert still counts against your caps; nothing is resent
      if (!ctx.counted) { try { this._roll(); if (!this.stats.pending.includes(ctx.hash.toLowerCase())) this.stats.pending.push(ctx.hash.toLowerCase()); this._save(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* stats also live in memory */ } }
      result = { sent: true, txHash: ctx.hash, status: 'pending', reason: 'settling failed: ' + SH.decodeError(e), block: ctx.rec.block, race: ctx.race };
      this.log(`settling ${ctx.hash} failed: ${SH.decodeError(e)}`);
    } finally { this.inFlight = null; }
    try { await this.onSettled(result); } catch (e) { this.log(`onSettled failed: ${SH.decodeError(e)}`); }
    return result;
  }

  async _receipt(ctx) {
    const { hash, key, params, rec, px, race, sentBlock } = ctx;
    const raceLine = (x) => RT.append(this.dataDir, { txHash: hash, route: key, detectAt: race.detectAt, sentAt: race.sentAt, detectToSendMs: race.detectToSendMs, sentBlock, tipGwei: rec.tipGwei, ...x });
    const rc = await this.provider.waitForTransaction(hash, 1, 120000).catch(() => null);
    if (!rc) {
      require('./journal.cjs').recordTrade.settled(this.dataDir, { venue: key, sizeUsd: params && params.amountUsd, expectedUsd: rec.expectedNetUsd, realizedUsd: null, gasUsd: null, status: 'pending', txHash: hash, block: rec.block, note: 'no receipt within 120 s' });
      this._roll(); this.stats.pending.push(hash.toLowerCase()); this._save(); ctx.counted = true;
      raceLine({ landedBlock: null, landedIndex: null, blocksToLand: null, status: 'pending', possibleRivals: null });
      return { sent: true, txHash: hash, status: 'pending', reason: 'no receipt within 120 s (it is recorded; its receipt is checked later and a revert still counts against your caps)', block: rec.block, race };
    }
    const landedBlock = (rc.blockNumber !== null && rc.blockNumber !== undefined) ? Number(rc.blockNumber) : null;
    const idx = (rc.index !== null && rc.index !== undefined) ? rc.index : rc.transactionIndex;
    const landedIndex = (idx !== null && idx !== undefined) ? Number(idx) : null;
    const landed = { landedBlock, landedIndex, blocksToLand: landedBlock !== null && Number.isFinite(sentBlock) ? landedBlock - sentBlock : null };
    const gasUsd = weiToUsd(BigInt(rc.gasUsed) * BigInt(rc.gasPrice || rc.effectiveGasPrice || 0n), px.ethPrice8);
    this._roll();
    this.stats.gasUsd += gasUsd;
    if (rc.status === 1) {
      const ev = rc.logs.filter((l) => l.address.toLowerCase() === this.contract.toLowerCase()).map((l) => { try { return SH.IFACE.parseLog(l); } catch (_) { return null; } }).find((x) => x && x.name === 'Arbitrage');
      const pUsd = ev ? Number((ev.args.profit * BigInt(px.assetPrice8)) / 10n ** BigInt(px.decimals)) / 1e8 : 0;
      this.stats.succeeded++; this.stats.consecutiveReverts = 0; this.stats.netUsd += pUsd - gasUsd; this._save(); ctx.counted = true;
      require('./journal.cjs').recordTrade.settled(this.dataDir, { venue: key, sizeUsd: params && params.amountUsd, expectedUsd: rec.expectedNetUsd, realizedUsd: pUsd, gasUsd, status: 'success', txHash: hash, block: rec.block, note: 'contract reported profit' });
      raceLine({ ...landed, status: 'success', possibleRivals: null }); // rivals are read only for a revert
      return { sent: true, txHash: hash, status: 'success', profitUsd: pUsd, gasUsd, netUsd: pUsd - gasUsd, block: rec.block, race };
    }
    this.stats.reverted++; this.stats.consecutiveReverts++; this.stats.netUsd -= gasUsd; this.stats.lossGasUsd += gasUsd; this._save(); ctx.counted = true;
    if (this.spend) this.spend.record('gas-loss', gasUsd);
    require('./journal.cjs').recordTrade.settled(this.dataDir, { venue: key, sizeUsd: params && params.amountUsd, expectedUsd: rec.expectedNetUsd, realizedUsd: 0, gasUsd, status: 'reverted', txHash: hash, block: rec.block, note: 'reverted on-chain; only gas was spent' });
    raceLine({ ...landed, status: 'reverted', possibleRivals: await this._possibleRivals(landedBlock, landedIndex) });
    return { sent: true, txHash: hash, status: 'reverted', gasUsd, netUsd: -gasUsd, reason: 'reverted on-chain (market moved first; only gas was spent)', block: rec.block, race };
  }

  /**
   * POSSIBLE rivals of a reverted trade: up to 3 transactions earlier in the block it landed in (lower index), not to
   * our contract, highest priority fee first. The engine cannot prove which transaction took the route: these are
   * leads only. One read (eth_getBlockByNumber with full transactions), at most once per reverted send; sends are one
   * at a time with a route cooldown, so this is bounded. A failed read is null, never an empty list.
   */
  async _possibleRivals(landedBlock, landedIndex) {
    if (landedBlock === null || landedIndex === null) return null;
    try {
      const b = await this.provider.send('eth_getBlockByNumber', ['0x' + landedBlock.toString(16), true]);
      if (!b || !Array.isArray(b.transactions)) return null;
      const baseFee = (b.baseFeePerGas !== null && b.baseFeePerGas !== undefined) ? BigInt(b.baseFeePerGas) : 0n;
      const ours = String(this.contract).toLowerCase();
      const rows = [];
      for (const t of b.transactions) {
        if (!t || typeof t !== 'object' || (t.transactionIndex === null || t.transactionIndex === undefined)) continue;
        if (t.type === '0x6a') continue; // ArbOS's own start-of-block transaction: the chain itself, never a trader
        const index = Number(BigInt(t.transactionIndex));
        if (!(index < landedIndex)) continue;
        if (t.to && String(t.to).toLowerCase() === ours) continue;
        let tip = (t.maxPriorityFeePerGas !== null && t.maxPriorityFeePerGas !== undefined) ? BigInt(t.maxPriorityFeePerGas) : (t.gasPrice !== null && t.gasPrice !== undefined) ? BigInt(t.gasPrice) - baseFee : 0n;
        if (tip < 0n) tip = 0n;
        rows.push({ hash: t.hash, to: t.to || null, index, tip });
      }
      rows.sort((a, b2) => (b2.tip > a.tip ? 1 : b2.tip < a.tip ? -1 : a.index - b2.index));
      return rows.slice(0, 3).map((r) => ({ hash: r.hash, to: r.to, index: r.index, tipGwei: ethers.formatUnits(r.tip, 'gwei') }));
    } catch (_) { return null; } // unknown, not "no rivals"
  }
}

module.exports = { Executor, GWEI };
