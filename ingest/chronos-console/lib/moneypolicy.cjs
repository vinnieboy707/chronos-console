// PURPOSE: Moneypolicy module or file in chronos-console.
'use strict';
// Real money, in writing: the handling rules this stack enforces, every way it can earn (with the maths and the
// exact data each model needs), and what is untapped right now. Written to be auditable: each policy names the code
// that enforces it, each model says whether it is live, partial or not started, and each untapped lead carries the
// route out and what it needs from you. Nothing here signs, sends, lends, borrows for real or moves a cent: the
// models are measurements, and a dollar is real only when a receipt proves it.
const POLICIES = [
  { id: 'custody', rule: 'Keys never leave the device or the cloud HSM; no private key, seed or keystore passphrase is written to a repo, a log or an email.', why: 'a leaked key is an instant, total loss', enforced: 'lib/keystore.cjs · lib/keyagent.cjs · lib/safety.cjs (redaction)' },
  { id: 'executor-is-not-a-wallet', rule: 'The executor holds gas only. Profit is swept to the owner; it is never accumulated where a bug can reach it.', why: 'an exploited executor should cost gas, not the balance', enforced: 'lib/execution.cjs · lib/payout.cjs' },
  { id: 'receipts-only', rule: 'A dollar is "made" only from a mined transaction receipt. Quotes, simulations and backtests are labelled as such, always.', why: 'a quote dressed as profit is how traders lie to themselves', enforced: 'lib/realized.cjs · lib/genie.cjs · lib/genieemail.cjs' },
  { id: 'simulate-then-send', rule: 'Every send is re-simulated in the same block immediately before signing; a revert or a net below the floor cancels it.', why: 'the gap that was there when you looked may be gone when you send', enforced: 'lib/execution.cjs · lib/engine.cjs' },
  { id: 'per-trade-and-daily-caps', rule: 'A single trade and a single day are capped; anything that would exceed a cap waits, it does not get an exception.', why: 'the fastest way to zero is one very confident trade', enforced: 'lib/spend.cjs · lib/execpolicy.cjs' },
  { id: 'tax-reserve', rule: '30% of realised profit is reserved before any payout is planned. The reserve is not trading capital.', why: 'tax is a liability, not a windfall', enforced: 'lib/payout.cjs · lib/treasury.cjs' },
  { id: 'owner-approval', rule: 'Nothing that spends real money happens without an explicit YES from you in that run: no queued approvals, no "always allow".', why: 'consent that is assumed is not consent', enforced: 'lib/mainnet.cjs · lib/deploy.cjs · tui/approve.cjs' },
  { id: 'shadow-first', rule: 'A new route, venue or model runs in shadow until its measured win rate and net are positive; then, and only then, LIVE.', why: 'measure before you risk', enforced: 'lib/mode.cjs · lib/shadow.cjs' },
  { id: 'one-ledger', rule: 'Every movement is recorded once, against a transaction hash, in one ledger; the on-chain balance is reconciled to it daily.', why: 'two books is the same as no books', enforced: 'lib/realized.cjs · server/schema.sql (executions, revenue_entries, payouts)' },
  { id: 'stop-on-repeat-failure', rule: 'Three infrastructure failures in a row pause sends and keep shadow scanning; a crash loop holds SHADOW with a reason.', why: 'a broken pipe should not be fed money', enforced: 'lib/watchdog.cjs · lib/daemon.cjs' },
  { id: 'allowlists', rule: 'The contract can only call factories, routers and tokens its owner allowlisted; a new venue is an owner action, never automatic.', why: 'an arbitrary call target is an arbitrary loss', enforced: 'contracts/v2 + lib/allowwatch.cjs' },
  { id: 'no-leverage-outside-the-transaction', rule: 'Borrowing exists only inside a flash loan that must repay in the same transaction. No carry, no margin, no bridge exposure.', why: 'the only safe debt is debt that cannot outlive the block', enforced: 'contracts/v2 (Aave/Balancer callbacks)' },
  { id: 'audit-trail', rule: 'Conversations, decisions, releases and errors are append-only and hash-linked; a gap is reported, never smoothed over.', why: 'if it is not written down, it did not happen', enforced: 'lib/geniehistory.cjs · lib/company.cjs · SEAL.json' },
  { id: 'records-and-tax', rule: 'Revenue records, gas and fees are kept per trade for at least seven years; off-ramping uses a documented, KYC-compliant route.', why: 'profit you cannot explain is a problem, not a win', enforced: 'Supabase revenue_entries/reports · lib/payout.cjs' },
];

const MODELS = [
  { id: 'flash-dex-arb', name: 'Flash-loan DEX arbitrage (Aave/Balancer)', live: true,
    formula: 'net = size × gap − flash premium − gas − slippage; win when net > floor', edge: 'a price gap between two pools on the same chain, larger than fees + gas',
    needs: ['two executable venues', 'a quoter per venue', 'flash liquidity', 'gas measured per route'], untapped: 'every pool the scanner does not quote is a gap it cannot see',
    do: 'run: chronos scan — then chronos gaps for what blocked the closest route', need: 'nothing: this model is live' },
  { id: 'triangular', name: 'Triangular / multi-leg cycles', live: true,
    formula: 'net = size × (Π rate_i − 1) − fees − gas; legs 3–5 in one transaction', edge: 'a cycle whose product of rates exceeds 1 after fees',
    needs: ['the same pool set', 'leg limit your contract accepts (4, or 5 on v2.1+)'], untapped: 'cycles through a third asset are only found when that asset is in the scan list',
    do: 'run: chronos scan with SCAN_MAX_LEGS at your contract limit', need: 'SCAN_EXTRA_TOKENS if you want a token the Aave reserves do not include' },
  { id: 'stable-peg', name: 'Stablecoin peg dislocations (USDC/USDT/DAI/FRAX)', live: true,
    formula: 'net = size × |1 − price| − fees − gas; only when the peg deviation exceeds cost', edge: 'a stable trading away from $1 across two venues',
    needs: ['deep stable pools', 'a redemption path you actually have'], untapped: 'peg gaps are frequent, small and fast: the scanner sees them only when the stables are in the market list',
    do: 'run: chronos scan and read the USDC/USDT legs in chronos gaps', need: 'nothing: measured when the pools are listed' },
  { id: 'cex-dex', name: 'CEX–DEX basis (latency and transfer)', live: false,
    formula: 'net = size × (cex price − dex price) − taker fees (both sides) − withdrawal/transfer cost − gas − slippage', edge: 'a basis bigger than two taker fees plus the transfer and the time it takes',
    needs: ['a CEX API key with read (and, to trade, trade) permission', 'an on-chain hedge venue', 'withdrawal limits and a transfer-time model'], untapped: 'this is the largest untapped model in the stack: the engine has never seen a CEX price',
    do: 'add a read-only exchange key, then measure basis for a week before risking anything', need: 'a read-only API key for one exchange (BINANCE_API_KEY or BYBIT read-only) — never a withdrawal-enabled key' },
  { id: 'funding-basis', name: 'Perpetual funding / cash-and-carry basis', live: false,
    formula: 'net = size × (funding rate × periods held) − spot borrow or holding cost − fees; delta-neutral when the perp hedge equals the spot leg', edge: 'persistently positive funding you can hedge without margin calls',
    needs: ['perp venue access', 'a spot leg with collateral', 'a margin and liquidation model'], untapped: 'funding is paid every few hours whether or not anyone trades it',
    do: 'measure funding on one venue for 14 days; if the annualised basis beats the cost of carry, build the hedge', need: 'perp venue credentials (read-only first) and a decision on collateral' },
  { id: 'liquidations', name: 'Liquidation keepers (Aave / Compound)', live: false,
    formula: 'bonus = repaid × liquidation bonus − gas − swap slippage to convert the seized collateral', edge: 'a position below its health factor, and a keeper that sees it before the bots do',
    needs: ['mempool or fast block subscription', 'a debt asset and a swap route for the collateral', 'gas priority bidding'], untapped: 'liquidations pay a protocol-set bonus; the stack can already read health but does not watch for it',
    do: 'read: chronos liquidations (measurement only, no sends)', need: 'a websocket endpoint (ARBITRUM_WSS_URL) and a decision on the gas ceiling for competitive bids' },
  { id: 'jit-liquidity', name: 'JIT liquidity (Uniswap V3, one block)', live: false,
    formula: 'fees earned in the block − gas for add/remove − impermanent loss inside the block (≈0 when it reverts)', edge: 'a large swap about to land that you can provide liquidity around',
    needs: ['mempool visibility', 'concentrated-liquidity position management', 'capital that can move in one block'], untapped: 'requires seeing the swap before it lands: without a mempool feed this stays theoretical',
    do: 'do not start until liquidations works: it needs the same mempool plumbing', need: 'mempool access (a private relay or a node with txpool)' },
  { id: 'idle-capital', name: 'Idle capital (what you already hold)', live: false,
    formula: 'yield = idle stable × supply APY × days / 365; gas reserve stays untouched', edge: 'no edge needed: it is the risk-free alternative to leaving it in the wallet',
    needs: ['the wallet balance', 'an Aave supply rate', 'a decision that supplied capital is not trading capital'], untapped: 'stables sitting in the wallet earn nothing while the same dollar supplied to Aave earns the borrow demand',
    do: 'read: chronos treasury, then decide; supplying is an owner action with its own transaction', need: 'a decision: is any idle stable allowed to be supplied, and how much stays liquid?' },
  { id: 'research-alpha', name: 'Competitor-flow alpha (what actually wins here)', live: true,
    formula: 'not a trade: a measurement of which venues, legs and sizes keep profit after gas, from real competitor transactions', edge: 'knowing the winning route shape before quoting it',
    needs: ['ETHERSCAN_API_KEY', 'a competitor sample'], untapped: 'every competitor route the research has not classified is a route shape the scanner is not trying',
    do: 'run: chronos research', need: 'nothing: it needs a key you already set or none at all' },
];

const usd = (n) => (Number.isFinite(n) ? `${n < 0 ? '−' : ''}$${Math.abs(n) < 1 ? Math.abs(n).toFixed(4) : Math.abs(n).toFixed(2)}` : '—');

/** untapped leads from the facts we actually have; an unmeasured lead says so and names the read that would measure it */
function untapped(f = {}) {
  const out = [];
  const h = f.holdings || null;
  if (h && Number.isFinite(h.stableUsd) && h.stableUsd >= 25) out.push({ id: 'idle-stables', measured: true, valueUsd: h.stableUsd, title: `${usd(h.stableUsd)} of stables are idle`, why: 'supplied to Aave they earn the borrow demand; in the wallet they earn nothing', do: 'chronos treasury shows the split; supplying is one owner transaction', need: 'your decision on how much stays liquid' });
  if (h && Number.isFinite(h.ethUsd) && Number.isFinite(h.gasReserveUsd) && h.ethUsd - h.gasReserveUsd >= 100) out.push({ id: 'excess-eth', measured: true, valueUsd: h.ethUsd - h.gasReserveUsd, title: `${usd(h.ethUsd - h.gasReserveUsd)} of ETH is above the gas reserve`, why: 'ETH above the reserve does no work: it is neither gas nor yield', do: 'either keep it as gas headroom or convert on your own terms', need: 'your call: gas headroom or working capital' });
  if (f.aiKeys === 0) out.push({ id: 'no-brain', measured: true, valueUsd: 0, title: 'No AI key: the brain answers from facts only', why: 'the models are free to try; a key costs cents and buys better reasoning', do: 'chronos keys → add OPENAI_API_KEY or GEMINI_API_KEY (hidden prompt)', need: 'a key you are willing to spend a few cents a day on' });
  if (f.venues && f.venues.allowlisted === 0) out.push({ id: 'allowlist-empty', measured: true, valueUsd: 0, title: 'No venue is allowlisted on the contract', why: 'the contract cannot call any factory, so no route can execute', do: 'chronos mainnet shows the allowlist transaction and its cost', need: 'a YES on the allowlist transaction' });
  out.push({ id: 'cex-basis', measured: false, valueUsd: null, title: 'CEX–DEX basis is unmeasured', why: 'the largest source of edge in this stack and the engine has never seen an exchange price', do: 'add a read-only exchange key and run the basis measurement for a week', need: 'a read-only BINANCE_API_KEY or BYBIT read-only key' });
  out.push({ id: 'funding', measured: false, valueUsd: null, title: 'Perpetual funding is unmeasured', why: 'funding is paid every few hours to whoever is positioned for it', do: 'measure 14 days of funding on one perp venue before building the hedge', need: 'perp venue read access and a collateral decision' });
  return out;
}

/** the audit: policies as enforced/not, models as live/partial/not, and the untapped leads */
function audit({ facts = {}, _findings = [] } = {}) {
  const live = MODELS.filter((m) => m.live).length;
  const policies = POLICIES.map((p) => ({ id: p.id, rule: p.rule, enforced: p.enforced, state: 'held' }));
  const leads = untapped(facts);
  return { policies, models: MODELS, live, total: MODELS.length, leads, measured: leads.filter((l) => l.measured).length };
}

/** terminal lines for chronos genie money */
function render({ facts = {}, findings = [] } = {}) {
  const a = audit({ facts, findings });
  const out = ['Money, in writing — the rules, the models, and what is untapped.', '', `Policies (${a.policies.length}, each with the code that enforces it):`];
  for (const p of a.policies) out.push(`  • ${p.id} — ${p.rule}`);
  out.push('', `Profitability models: ${a.live} of ${a.total} live.`);
  for (const m of a.models) out.push(`  ${m.live ? '●' : '○'} ${m.name}${m.live ? '' : ' (not live)'} — edge: ${m.edge}`);
  out.push('', 'Untapped right now:');
  for (const l of a.leads) out.push(`  ${l.measured ? '•' : '○'} ${l.title}${l.measured && l.valueUsd ? ` (${usd(l.valueUsd)})` : ''} — ${l.do} · need: ${l.need}`);
  out.push('', 'Nothing above is a promise of profit: the models are measurements, and a dollar counts only when a receipt proves it.');
  return out;
}

module.exports = { POLICIES, MODELS, audit, render };
