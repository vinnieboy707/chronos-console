// PURPOSE: Capabilities module or file in chronos-console.
'use strict';
// What each key unlocks. "built here" = the console uses it now. Otherwise the key makes your own services
// (listed in "where") able to run; the console does not run those services itself.
// Full audit: tooling/org/CAPABILITIES-AUDIT.md (32 integrated capabilities, 12 possible, profit paths).
const RPC = ['ARB_RPC_URL', 'ARBITRUM_RPC_URL', 'RPC_URL', 'ALCHEMY_RPC_URL'];
const CAPS = [
  { name: 'Live opportunity scanner and dashboard', any: RPC, settings: true, built: true, unlocks: 'real quotes on every pool pair, route sizing, guardrails, the full dashboard', next: 'run: chronos' },
  { name: '24/7 background engine with alerts', any: RPC, settings: true, built: true, unlocks: 'scans around the clock under PM2, restarts on crash, starts at boot (Termux:Boot), alerts your phone/webhook and keeps the money status pinned in your notification shade', next: 'run: chronos service install' },
  { name: 'Registry audit and gas calibration', any: RPC, built: true, unlocks: 'checks src/registry.ts pools on-chain; measures gas from your 3 real swaps', next: 'checklist → "Run it now"' },
  { name: 'Measurement and GO / NO-GO', any: RPC, all: ['GO_MIN_EPISODES', 'GO_MIN_DISTINCT_BLOCKS', 'GO_MIN_USD_PER_DAY', 'MEASURE_MINUTES'], built: true, unlocks: 'timed runs that decide whether a shadow test is worth building', next: 'run: chronos measure' },
  { name: 'Node failover visibility', min2: RPC, built: true, unlocks: 'two or more nodes probed side by side on the System tab', next: 'System tab → Nodes' },
  { name: 'Alchemy primary Arbitrum RPC (paced 250ms)', all: ['ALCHEMY_API_KEY'], built: true, unlocks: 'Arbitrum reads prefer Alchemy; paced inside budget (free 300 CU/s)', next: '' },
  { name: 'Etherscan V2 witness (receipts, contract/pool verify, research)', all: ['ETHERSCAN_API_KEY'], built: true, unlocks: 'second witness: receipts, source/labels, pool lookups, liquidations-Arbitrum (Base needs paid tier)', next: 'chronos connections proves it live' },
  { name: 'Blockscout second witness (paced 220ms)', any: RPC, built: true, unlocks: 'independent balances/receipts witness; 403 fallback is cosmetic', next: '' },
  { name: 'Multi-RPC failover (Infura, SwiftNodes, dRPC, Ankr, GetBlock, Chainstack)', any: RPC, built: true, unlocks: 'per-plan limits enforced before the limit; burst spreads reads, paced uses one node per plan', next: 'chronos nodes shows each plan' },
  { name: 'Keyless public-node failover (dRPC)', any: RPC, built: true, unlocks: 'CHRONOS_PUBLIC_NODES=on adds paced keyless failover', next: '' },
  { name: 'Live block feed (websocket)', all: ['ARBITRUM_WSS_URL'], built: true, unlocks: 'the engine re-checks the closest routes and every route through a pool that just moved on every new block, not on a timer (add ARB_WSS_URL / ALCHEMY_WSS_URL / ARBITRUM_WSS_URL_2 for redundant feeds)', next: 'chronos setup → paste ARBITRUM_WSS_URL (hidden; tested live against Arbitrum One)' },
  { name: 'Pool-direct CL execution (Dromos/Ramses, no contract change)', any: RPC, built: true, unlocks: 'tickSpacing legs via v3Lookup mode 1; factory fee 0; startup re-validates every pool', next: 'chronos watch-allow must exit 0, then owner YES ×3' },
  { name: 'Shadow simulation of the exact contract call', any: RPC, settings: true, built: true, unlocks: 'every approved route simulated as your contract exact call at the scan block; nothing sent', next: '' },
  { name: 'Shadow↔LIVE promotion with drawdown fallback', any: RPC, settings: true, built: true, unlocks: 'LIVE only via promotion rules + re-simulation; breach drops back to SHADOW', next: 'chronos doctor LIVE/DD rows' },
  { name: 'HSM signing (Cloud KMS + phone key-agent + MetaMask owner)', all: ['CHRONOS_EXECUTOR_ADDRESS'], built: true, unlocks: 'KMS HSM key or phone key-agent signs; MetaMask approves owner actions; raw keys never accepted', next: 'chronos executor unlock (phone) or cloud KMS path' },
  { name: 'Deploy + allowlist flip (YES-gated)', any: RPC, built: true, unlocks: 'deploy ChronosFlashArb v1/v2; setRouter/setFactory/setV3Lookup with exact calldata sheet', next: 'chronos deploy --plan, then YES per send' },
  { name: 'Payout with T1 tax reserve', all: ['PAYOUT_WALLET_ADDRESS', 'TAX_RESERVE_VAULT'], built: true, unlocks: 'T1 3000 bps to tax vault, rest to payout wallet', next: 'run: chronos payout' },
  { name: 'Frontier screen (pools outside the Aave-priced universe)', any: RPC, built: true, unlocks: 'the 15 pools / $39.4M the scan cannot value, priced from their own contracts (ERC-4626 NAV or an explicit $1 peg) and ranked by gap against depth', next: 'run: chronos frontier' },
  { name: 'Parallel lanes (split work, run it at once)', any: RPC, built: true, unlocks: 'isolated test files run min(cores,4) at a time (129 s at 2 lanes vs 253 s serial); CHRONOS_TEST_CONCURRENCY overrides, physics sets the floor', next: 'chronos test prints the lane count' },
  { name: 'One Supabase project (data + devices + releases)', all: ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY'], built: true, unlocks: 'ingest, the release channel and the device table all resolve from SUPABASE_URL; the built-in project is only the fallback for a device with no .env yet', next: 'chronos device shows approved' },
  { name: 'Supabase sync + Realtime pool-move relay', all: ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY'], built: true, unlocks: '13 tables device-signed, RLS owner-only; pool_moves broadcast to every engine at once', next: 'first heartbeat proves writes' },
  { name: 'Edge functions (ingest, decisions, insights, alerts, release, vault)', all: ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY'], built: true, unlocks: 'device-signed routes; vault name/shape-guarded service-role only', next: '6/6 deployed (device-Ed25519, no JWT)' },
  { name: 'Competitor research (flash loans + own-capital arb)', any: RPC, built: true, unlocks: 'what actually landed on Arbitrum: contracts, legs, venues, gas, kept', next: 'run: chronos research' },
  { name: 'Liquidations measurement (Aave V3 Arbitrum+Base)', all: ['ETHERSCAN_API_KEY'], built: true, unlocks: 'every liquidation, winners kept, auction share, build-or-not', next: 'run: chronos liquidations' },
  { name: 'Foresight + connection sweep + delegation', any: RPC, built: true, unlocks: '10-step preflight, truth-strict, one live read-only probe per connection (names only), large asks route to one org role', next: 'run: chronos connections' },
  { name: 'AI error diagnosis (OpenRouter rotation)', all: ['OPENROUTER_API_KEY'], built: true, unlocks: 'a plain-text explanation of each new engine error in agent activity (never runs anything)', next: 'set CHRONOS_AGENT_MODEL to an OpenRouter model id you choose' },
  { name: 'AI direct (Anthropic, OpenAI, Gemini)', all: ['ANTHROPIC_API_KEY'], built: true, unlocks: 'Claude, GPT and Gemini in one rotation, each the fallback of the others; honest fact-only answers when every key rests', next: 'chronos genie ask "where are we?"' },
  { name: '1inch breadth (gas-price + routing sources)', all: ['ONEINCH_API_KEY'], built: true, unlocks: 'the slow loop: routable sources diffed against venues.json (a family you have no venue for is flagged) and 1inch\'s fee-on-transfer list, on a timer, never per block', next: 'chronos oneinch runs one pass now; the engine repeats it every ONEINCH_EVERY_MIN' },
  { name: 'Compliant vendor-docs research (Firecrawl)', all: ['FIRECRAWL_API_KEY'], built: true, unlocks: 'robots.txt honored, 1.1s serial pacing, 7-day cache, 429/Retry-After, 402 never retries', next: 'unblocks the V2-router hunt (GAP D1)' },
  { name: 'Company/VP loop (milestones, daily report, email, voice)', any: RPC, built: true, unlocks: 'VP + 8 specialists, road-to-cash, HTML daily email, live narration', next: '' },
  { name: 'Self-healing (resolver/remedy/assist/autopilot + watchdog)', any: RPC, built: true, unlocks: 'incidents with researched fixes, each verified; crash-loop SHADOW hold', next: 'run: chronos assist [--fix]' },
  { name: 'Release channel (signed, sha256, approved-devices-only)', all: ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY'], built: true, unlocks: 'publish/install newest release; auto-update only from your publishing device', next: 'run: chronos update' },
  { name: 'Keys/setup hygiene (inject, hidden entry, 0600, session close)', any: RPC, built: true, unlocks: 'chronos keys inject reads this shell (Settings → Secrets), tests each, saves names-only; session close is read-only hygiene', next: 'run: chronos keys inject / chronos session [close]' },
  { name: 'Alerts by webhook or portal', any: RPC, built: true, unlocks: 'alerts go to your portal (your project alerts function, device-signed) or to your own https webhook (CHRONOS_WEBHOOK_URL); off with CHRONOS_WEBHOOK_URL=off', next: '' },
  { name: 'Policy T1 reserve routing', all: ['TAX_RESERVE_VAULT', 'POLICY_T1_TAX_BPS'], built: true, unlocks: 'Policies tab shows T1 READY with your vault', next: '' },
  { name: 'Payout destination on record', all: ['PAYOUT_WALLET_ADDRESS'], built: true, unlocks: 'payout address shown and checksum-verified', next: '' },
  { name: 'Federal / GovInfo data', all: ['DATA_GOV_API_KEY'], built: false, where: 'your GIS and public-records pipeline', unlocks: 'api.data.gov requests', next: '' },
  { name: 'Vehicle data (CarsXE)', all: ['CARSXE_API_KEY'], built: false, where: 'scripts/sync_vehicle_id_integrations.cjs', unlocks: 'vehicle lookups', next: '' },
  { name: 'Receipt and document OCR (Veryfi)', all: ['VERYFI_CLIENT_ID', 'VERYFI_USERNAME', 'VERYFI_API_KEY'], built: false, where: 'your Veryfi integration', unlocks: 'document extraction', next: '' },
  { name: 'ID verification (IDScan)', all: ['IDSCAN_API_KEY'], built: false, where: 'your IDScan integration', unlocks: 'ID document checks', next: '' },
  { name: 'Deed records (HeritageDeed)', all: ['HERITAGEDEED_API_KEY'], built: false, where: 'your real-estate data tools', unlocks: 'deed lookups', next: '' },
  { name: 'RapidAPI services', all: ['RAPIDAPI_KEY'], built: false, where: 'scripts that call RapidAPI', unlocks: 'RapidAPI endpoints', next: '' },
  { name: 'Google Drive sync', all: ['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_DRIVE_FOLDER_ID'], built: true, where: 'scripts/google_sources_sync.cjs and upload scripts', unlocks: 'Drive sync incl. Drive-only env pull (fix the .env upload first: checklist)', next: '' },
];
function evaluate(get, settingsComplete) {
  const has = (k) => { const v = get(k); return v !== undefined && v !== ''; };
  let awake = true;
  return CAPS.map((c) => {
    awake = true;
    if (c.any && !c.any.some(has)) awake = false;
    if (c.min2 && c.min2.filter(has).length < 2) awake = false;
    if (c.all && !c.all.every(has)) awake = false;
    if (c.settings && !settingsComplete) awake = false;
    const missing = [...(c.min2 && c.min2.filter(has).length < 2 ? ['a second RPC url'] : []), ...(c.all || []).filter((k) => !has(k)), ...(c.any && !c.any.some(has) ? [`one of ${c.any.join(' / ')}`] : []), ...(c.settings && !settingsComplete ? ['scanner settings'] : [])];
    return { ...c, awake, missing };
  });
}
module.exports = { CAPS, evaluate };
