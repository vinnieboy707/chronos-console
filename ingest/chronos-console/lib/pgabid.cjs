// PURPOSE: Pgabid module or file in chronos-console.
'use strict';
// PGA-aware priority-fee bid (speed pack). Off by default: EXEC_PGA_BID=on.
//
// Arbitrum One orders transactions by priority fee in 125 ms rounds (PGA), ties broken by first arrival at the
// sequencer. Participants bid "by setting maxPriorityFeePerGas on a standard EIP-1559 type 2 transaction", and the
// priority fee is min(maxPriorityFeePerGas, maxFeePerGas - baseFee). Sources (read 2026-12-18):
//   https://docs.arbitrum.io/how-arbitrum-works/timeboost/gentle-introduction (PGA active on Arbitrum One, K = 2, 125 ms)
//   https://docs.arbitrum.io/how-arbitrum-works/priority-gas-auction/pga (the priority-fee formula and how to bid)
// The docs give no advice on how much to bid, so this reads what the chain itself shows: one eth_feeHistory over the
// last BLOCKS blocks at your EXEC_PGA_PERCENTILE, and takes the highest of those per-block values as the going rate a
// rival in the same round may be paying. The bid is the larger of your usual profit-share bid (EXEC_TIP_SHARE_BPS) and
// that rate plus one wei per gas.
//
// The guard (R1, R7): the bid never exceeds the surplus of the fresh net above your floor, so a trade that lands keeps
// at least the floor after its own gas and bid; with no surplus the bid is zero. It can only raise the bid toward the
// rivals, never above that cap. The executor caps it again by today's gas-loss cap and spending room, and raises the
// on-chain minProfit to cover the worst-case cost including the bid, exactly as before.
// Fail closed: with EXEC_PGA_BID=on, a fee history that cannot be read, is malformed or is stale refuses the send
// (it throws before anything is signed); it never quietly falls back to a guess.
// Cost: one eth_feeHistory per send attempt (only after the fresh simulation passed and just before signing).

const BLOCKS = 8; // 8 blocks × 250 ms = the last 2 s of rounds
const MAX_STALE_BLOCKS = 3; // the history must end within 3 blocks of the block the executor just read
const DEF_PERCENTILE = 90;

const enabled = (get) => String((get && get('EXEC_PGA_BID')) ?? '').trim().toLowerCase() === 'on';
/** EXEC_PGA_PERCENTILE: whole number 50 to 99 (default 90); anything else is refused, not clamped */
function percentileFrom(get) {
  const v = String((get && get('EXEC_PGA_PERCENTILE')) ?? '').trim();
  if (v === '') return DEF_PERCENTILE;
  if (!/^\d{2}$/.test(v) || Number(v) < 50 || Number(v) > 99) throw new Error(`EXEC_PGA_PERCENTILE must be a whole number from 50 to 99, saw "${v.slice(0, 12)}": chronos set EXEC_PGA_PERCENTILE 90`);
  return Number(v);
}

// the executor's own USD/wei conversions (lib/executor.cjs), same integer math
const weiToUsd = (wei, ethPrice8) => Number((BigInt(wei) * BigInt(ethPrice8)) / 10n ** 18n) / 1e8;
/** USD (in whole 1e-8 units, rounded UP, plus two units) whose executor conversion back to wei is at least `wei` */
const usdCoveringWei = (wei, ethPrice8) => { const units = (BigInt(wei) * BigInt(ethPrice8) + 10n ** 18n - 1n) / 10n ** 18n; return Number(units + 2n) / 1e8; };

const hexBig = (h, what) => { if (typeof h !== 'string' || !/^0x[0-9a-fA-F]+$/.test(h)) throw new Error(`PGA bid: ${what} is not a hex number (${String(h).slice(0, 20)})`); return BigInt(h); };

/**
 * The going priority fee per gas in the last BLOCKS blocks at `percentile` → { rivalTipPerGas (wei, bigint), lastBlock }.
 * One eth_feeHistory. Throws (refuses the send) when it cannot be read, is malformed, or ends too far behind latestBlock.
 */
async function readRivalTip(provider, { percentile = DEF_PERCENTILE, latestBlock, blocks = BLOCKS } = {}) {
  if (!provider || typeof provider.send !== 'function') throw new Error('PGA bid: no node to read the fee history from');
  if (!Number.isSafeInteger(latestBlock) || latestBlock <= 0) throw new Error(`PGA bid: no current block to check the fee history against (saw ${latestBlock})`);
  const h = await provider.send('eth_feeHistory', ['0x' + blocks.toString(16), 'latest', [percentile]]);
  if (!h || !Array.isArray(h.reward) || !h.reward.length) throw new Error('PGA bid: eth_feeHistory gave no rewards: the node does not report priority fees');
  const oldest = Number(hexBig(h.oldestBlock, 'oldestBlock'));
  const lastBlock = oldest + h.reward.length - 1;
  if (lastBlock < latestBlock - MAX_STALE_BLOCKS) throw new Error(`PGA bid: fee history is stale: it ends at block ${lastBlock}, the executor read block ${latestBlock} (more than ${MAX_STALE_BLOCKS} behind)`);
  let top = 0n;
  for (const row of h.reward) {
    if (!Array.isArray(row) || row.length < 1) throw new Error('PGA bid: eth_feeHistory reward row is not a list');
    const v = hexBig(row[0], 'reward');
    if (v > top) top = v;
  }
  return { rivalTipPerGas: top, lastBlock };
}

/**
 * Pure. → { tipUsd, rivalUsd, capped } where tipUsd = min(max(shareTipUsd, rival + 1 wei per gas), surplusUsd), never < 0.
 * surplusUsd = fresh net before the bid minus your floor: a landed trade keeps ≥ floor after its bid.
 */
function bidTipUsd({ shareTipUsd, rivalTipPerGas, gasLimit, ethPrice8, surplusUsd }) {
  const gl = BigInt(gasLimit);
  const share = Number.isFinite(shareTipUsd) && shareTipUsd > 0 ? shareTipUsd : 0;
  const rivalUsd = gl > 0n ? usdCoveringWei((BigInt(rivalTipPerGas) + 1n) * gl, ethPrice8) : 0;
  const want = Math.max(share, rivalUsd);
  const cap = Number.isFinite(surplusUsd) ? Math.max(0, surplusUsd) : 0; // an unknown surplus bids nothing
  const tipUsd = Math.min(want, cap);
  return { tipUsd, rivalUsd, capped: want > cap };
}

/** what the executor holds as `this.pga` when EXEC_PGA_BID=on */
function fromEnv(get, { log = () => {} } = {}) {
  if (!enabled(get)) return null;
  const percentile = percentileFrom(get);
  return {
    percentile,
    last: null,
    /** the executor's call: the profit-share bid it would have made, raised toward the rivals, capped by the surplus */
    async wantTipUsd({ provider, latestBlock, gasLimit, ethPrice8, shareTipUsd, surplusUsd }) {
      const r = await readRivalTip(provider, { percentile, latestBlock });
      const b = bidTipUsd({ shareTipUsd, rivalTipPerGas: r.rivalTipPerGas, gasLimit, ethPrice8, surplusUsd });
      this.last = { at: Date.now(), block: r.lastBlock, rivalTipWei: r.rivalTipPerGas.toString(), shareTipUsd, rivalUsd: b.rivalUsd, tipUsd: b.tipUsd, capped: b.capped };
      if (b.capped) log(`PGA bid: rivals pay ${r.rivalTipPerGas} wei per gas (p${percentile}); bid capped at the surplus above your floor ($${b.tipUsd.toFixed(6)})`);
      return b.tipUsd;
    },
  };
}

module.exports = { BLOCKS, MAX_STALE_BLOCKS, DEF_PERCENTILE, enabled, percentileFrom, readRivalTip, bidTipUsd, fromEnv, weiToUsd, usdCoveringWei };
