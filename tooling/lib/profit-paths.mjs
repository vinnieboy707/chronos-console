// PURPOSE: Profit paths: which capability earns, what unblocks it, how to prove it.
// Profit paths: which capability earns, what unblocks it, how to prove it.
// Names only — never values. Mirrors tooling/org/CAPABILITIES-AUDIT.md §4–§5.
export const PROFIT_PATHS = [
  { id: 'flash-arb', earns: 'flash-loan arbitrage (core)', needs: ['owner YES ×3 (Dromos flip)', 'KMS or key-agent signer', 'keyed rescan'], prove: 'chronos watch-allow (exit 0) → shadow wins → LIVE resim → receipt → chronos gas 0xTX', floor: 'MIN_NET_PROFIT_USD ≥ max(floor, FLOOR_GAS_MULT × gas)' },
  { id: 'copy-arb', earns: 'competitor-copy arbitrage', needs: ['FIRECRAWL_API_KEY', 'V2-router hunt (19 winners)', 'quote-only → allowlist'], prove: 'chronos research → venue-hunt.json → venue-deep.json → rescan' },
  { id: 'liquidations', earns: 'Aave V3 liquidation auctions', needs: ['ETHERSCAN_API_KEY (Base needs paid tier decision)'], prove: 'chronos liquidations [days] [--arbitrum|--base]: kept > gas + premium' },
  { id: 'fee-free-lenders', earns: 'premium shaved via Balancer/Morpho/UniV4', needs: [], prove: 'scan lender column; default-on, set CHRONOS_MORPHO/CHRONOS_UNI_V4=off to skip' },
  { id: 'fleet-relay', earns: 'fleet edge: every engine re-quotes moved pools at once', needs: ['≥2 engines on Supabase Realtime topic chronos-pool-moves'], prove: 'pool_moves rows + second-engine route_stats at same block' },
  { id: 'depth-discipline', earns: 'losses avoided (thin CL ticks benched)', needs: [], prove: 'killers THIN_AT_SIZE / DEAD_LOSS_PCT bench rows in route_stats' },
];

export function nextProfitAction(gaps = {}) {
  if (!gaps.dromosAllowlisted) return 'owner YES ×3 on 0x31837899…6076 (signing sheet), then chronos watch-allow';
  if (!gaps.signerEnrolled) return 'chronos executor unlock (phone) or CHRONOS_EXECUTOR_KMS_KEY (cloud)';
  if (!gaps.firecrawlKey) return 'add FIRECRAWL_API_KEY, then V2-router hunt for 19 winners';
  return 'keyed rescan at phone floor ($0.05, ladder from $25) → shadow wins → release-check 10/10 → package';
}
