'use strict';
// COMPONENTS — one alphabetical index of everything Chronos talks to outside itself: chain nodes and public endpoints,
// indexers, AI providers, data APIs, the Supabase database and its storage, Google, the phone and the tools. It is
// GENERATED (lib/docs.cjs writes COMPONENTS.md) from the code's own tables, so a service cannot be added to the engine
// and stay out of the index: test/components.test.cjs fails when a catalog key, a provider, a measured public endpoint
// or a venue is not claimed by an entry here.
//
// The call parameters are the zero-waste part, and they are the same numbers the code runs on:
//   page     rows asked for in one response (the service's own maximum, unless it caps lower)
//   batch    rows per write, or calls per JSON-RPC batch
//   range    blocks per eth_getLogs query (never wider than the endpoint measured in lib/networks.cjs)
//   cacheMs  window in which an identical question is answered from memory instead of the network
//   gapMs    minimum gap between two calls to that host (lib/apipace.cjs paces from GAPS below)
//   timeoutMs when the call is abandoned (a hung call is waste: it holds a slot and answers nothing)
//   attempts calls to the SAME host after a failure: 1 means none — a limit or a failure fails over to another host
// Nothing here prints or holds a value: `keys` are variable NAMES.
const fs = require('fs');
const path = require('path');
const PR = require('./providers.cjs');
const N = require('./networks.cjs');

const ROOT = path.join(__dirname, '..');
const cell = (s) => String(s === undefined || s === null ? '—' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Per-host pacing. lib/apipace.cjs imports this object, so the index and the pacer are one table, not two.
// names a component owns that are deliberately NOT catalog.cjs keys: a shell variable the tooling reads, and the two
// names the Supabase Vault route accepts (public.chronos_set_secret refuses anything else)
const EXTERNAL_NAMES = ['GITHUB_TOKEN', 'resend_api_key', 'alert_email'];

const GAPS = {
  'alchemy.com': 250,           // 300 CU/s: 4/s keeps mixed eth_call/getLogs load inside the window
  'api.etherscan.io': 350,      // 3 calls/s on the free plan
  'api.blockscout.com': 220,    // 5 req/s
  'arbitrum.blockscout.com': 220,
  'eth.blockscout.com': 220,     // the keyless instances lib/explorers.cjs asks (300 req/min per IP)
  'base.blockscout.com': 220,
  'optimism.blockscout.com': 220,
  'api.routescan.io': 500,      // keyless 2 req/s per IP (a free key allows 5/s; the keyless rate is kept)
  'openrouter.ai': 1000,        // advisory: keep completions sparse
  'oklink.com': 420,            // OKLink free plan 3 calls/s: 2.4/s keeps 80% headroom (oklink.com/docs/en, read 2026-12-19)
  'helius-rpc.com': 125,        // Helius free plan RPC 10 req/s: 8/s (helius.dev/docs/billing/plans-and-rate-limits)
  'drpc.org': 50,               // dRPC free 25 RPS: 20/s (drpc.org/docs/howitworks/ratelimiting)
  'publicnode.com': 120,        // PublicNode publishes no rate: the floor, named so its owner row is checked
  '1rpc.io': 120,               // 1RPC public tier is 200 a day: the day cap (lib/daycap.cjs) carries it, not the gap
  'lite-api.jup.ag': 1100,      // the free lite plan allows 60 quotes a minute: one a second keeps a scan inside it
  'api.mainnet-beta.solana.com': 250, // the public Solana node: one priority-fee read a scan, paced anyway
  'api.firecrawl.dev': 1000,    // credit-metered scrape API
  'supabase.co': 120,           // writes are batched; the gap stops bursts
  DEFAULT: 120,
};

/**
 * One entry per component. `keys` are prefixes of catalog.cjs SECRETS names it owns; `providers` are lib/providers.cjs
 * ids; `endpoints` are lib/networks.cjs PUBLIC_RPCS names. Coverage is checked, so a new key/provider/endpoint with no
 * owner fails the suite instead of quietly missing from the index.
 */
const SERVICES = [
  { name: '1inch', kind: 'DEX aggregator', what: 'routing, prices and liquidity sources on Arbitrum One', where: 'lib/oneinch.cjs', keys: ['ONEINCH_'], page: 100, batch: 1, cacheMs: 300000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: '1RPC', kind: 'Chain node', what: 'a keyless Ethereum read endpoint of last resort (200 requests a day)', where: 'lib/networks.cjs', endpoints: ['1RPC'], hosts: ['1rpc.io'], page: 1000, batch: 1, range: 50, cacheMs: 0, gapMs: 120, timeoutMs: 15000, attempts: 1, note: 'public tier 200 requests a day, 50-block logs (chainstack.com, read 2026-12-19); day cap CHRONOS_1RPC_DAY_CAP' },
  { name: 'Alchemy', kind: 'Chain node', what: 'primary Arbitrum One reads and the block feed', where: 'lib/providers.cjs', providers: ['alchemy'], hosts: ['alchemy.com'], keys: ['ALCHEMY_API_KEY', 'ALCHEMY_RPC_URL', 'ALCHEMY_WSS_URL'], page: 1000, batch: 100, range: 10000, cacheMs: 0, gapMs: 250, timeoutMs: 15000, attempts: 1 },
  { name: 'Ankr', kind: 'Chain node', what: 'Arbitrum (and Base) node; its keyless path now refuses calls without a key', where: 'lib/providers.cjs', providers: ['ankr'], endpoints: ['Ankr'], keys: ['ANKR_ARB_URL', 'ANKR_PLAN'], page: 1000, batch: 100, range: 100, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Anthropic', kind: 'AI provider', what: "the VP's analyst when its key is the one in use", where: 'lib/agents.cjs', keys: ['ANTHROPIC_API_KEY'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 60000, attempts: 1 },
  { name: 'Arbitrum One', kind: 'Chain', what: 'the chain this install trades on: contract, venues, Aave and Morpho reads', where: 'lib/networks.cjs', providers: ['public'], endpoints: ['Arbitrum sequencer'], keys: ['ARB_RPC_URL', 'ARBITRUM_RPC_URL', 'RPC_URL', 'ARB_PRIVATE_RPC', 'ARB_RPC_URL_2', 'ARB_RPC_URL_3', 'ARB_RPC_URL_4', 'ARB_RPC_URL_5', 'ARB_WSS_URL', 'ARBITRUM_WSS_URL', 'ARBITRUM_WSS_URL_2'], page: 1000, batch: 100, range: 10000, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Arbitrum sequencer', kind: 'Chain endpoint', what: 'speed pack, off by default: trades also sent straight to arb1-sequencer.arbitrum.io (once, only the bytes the executor recorded), and the PGA priority-fee bid read from your own node (one eth_feeHistory per send)', where: 'lib/seqsubmit.cjs, lib/pgabid.cjs', keys: ['EXEC_SEQUENCER_SUBMIT', 'EXEC_PGA_BID', 'EXEC_PGA_PERCENTILE'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 3000, attempts: 1, note: 'the endpoint takes only eth_sendRawTransaction(Conditional) (docs.arbitrum.io node-providers); chronos latency and verify-real ask it eth_chainId only' },
  { name: 'Base', kind: 'Chain', what: 'read-only: Aave pool, Uniswap and Morpho addresses; no contract deployed here yet', where: 'lib/networks.cjs', endpoints: ['Base (base.org)', 'PublicNode'], keys: ['BASE_RPC_URL'], page: 1000, batch: 100, range: null, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1, note: 'logs are read from PublicNode at up to 10,000 blocks; base.org refuses eth_getLogs (-32011), so it carries head and eth_call only' },
  { name: 'Blockscout', kind: 'Chain indexer', what: 'the independent witness: chain head, a contract, balances, receipts', where: 'lib/blockscout.cjs', providers: ['publicnode'], hosts: ['api.blockscout.com', 'arbitrum.blockscout.com', 'eth.blockscout.com', 'base.blockscout.com', 'optimism.blockscout.com'], keys: ['CHRONOS_BLOCKSCOUT_URL', 'BLOCKSCOUT_API_KEY'], page: 50, batch: 1, cacheMs: 0, gapMs: 220, timeoutMs: 10000, attempts: 1, note: 'per-instance hosts answer 403 to non-browser clients and the multichain API answers 402 without a key (measured 2026-12-05): it is the witness, never the reader' },
  { name: 'Bykaranteli', kind: 'Derivatives data', what: 'funding and basis readings for the derivatives checks', where: 'lib/dataapis.cjs', keys: ['BYKARANTELI_API_KEY'], page: 100, batch: 1, cacheMs: 600000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'CarsXE', kind: 'Data API', what: 'catalogued vehicle lookup (enabled only when its key is set)', where: 'lib/dataapis.cjs', keys: ['CARSXE_API_KEY'], page: 100, batch: 1, cacheMs: 600000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Chainstack', kind: 'Chain node', what: 'an Arbitrum node you own, paced inside its plan', where: 'lib/providers.cjs', providers: ['chainstack'], keys: ['CHAINSTACK_ARB_URL', 'CHAINSTACK_PLAN'], page: 1000, batch: 100, range: 100, note: 'the developer plan caps eth_getLogs at 100 blocks; a paid plan is read at its own cap (lib/providers.cjs)', cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Cloud KMS', kind: 'Signing service', what: 'the HSM key that signs trades when the phone key agent is not the signer', where: 'lib/kms.cjs', keys: ['CHRONOS_EXECUTOR_KMS_KEY'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Data.gov', kind: 'Data API', what: 'catalogued public dataset lookup (enabled only when its key is set)', where: 'lib/dataapis.cjs', keys: ['DATA_GOV_API_KEY'], page: 1000, batch: 1, cacheMs: 600000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'dRPC', kind: 'Chain node', what: 'keyless Arbitrum/Base reads in 100-block windows, or your own endpoint', where: 'lib/providers.cjs', providers: ['drpc'], endpoints: ['dRPC'], hosts: ['drpc.org'], keys: ['DRPC_ARB_URL', 'DRPC_PLAN'], page: 1000, batch: 3, range: 100, cacheMs: 0, gapMs: 50, timeoutMs: 15000, attempts: 1 },
  { name: 'Ethereum', kind: 'Chain', what: 'read-only: ETH and main token balances of your owner, executor and contract for chronos balances; nothing is sent', where: 'lib/walletbalances.cjs', endpoints: ['PublicNode'], keys: ['ETH_RPC_URL'], page: null, batch: 1, range: null, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1, note: 'your ETH_RPC_URL, else the public https://ethereum-rpc.publicnode.com (rate limited); each node must answer as chain 1' },
  { name: 'Etherscan V2', kind: 'Chain indexer', what: 'verification, receipts and the Arbitrum liquidation measurement', where: 'lib/etherscan.cjs', hosts: ['api.etherscan.io'], keys: ['ETHERSCAN_API_KEY'], page: 1000, batch: 1, cacheMs: 0, gapMs: 350, timeoutMs: 15000, attempts: 1, note: 'responses cap at 1,000 records: narrow the range instead of paging past it' },
  { name: 'Firecrawl', kind: 'Web scraper', what: 'allowlisted documentation reads for research', where: 'lib/foresight.cjs + tooling/lib/firecrawl.mjs', hosts: ['api.firecrawl.dev'], keys: ['FIRECRAWL_API_KEY'], page: null, batch: 1, cacheMs: 0, gapMs: 1000, timeoutMs: 30000, attempts: 1, note: 'robots.txt and a per-url cache are enforced in tooling/lib/firecrawl.mjs' },
  { name: 'Gemini', kind: 'AI provider', what: 'an alternate model for the VP and Genie', where: 'lib/agents.cjs', keys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 60000, attempts: 1 },
  { name: 'GetBlock', kind: 'Chain node', what: 'an Arbitrum node you own, metered in compute units', where: 'lib/providers.cjs', providers: ['getblock'], keys: ['GETBLOCK_API_KEY', 'GETBLOCK_ARB_URL', 'GETBLOCK_PLAN', 'GETBLOCK_REGION'], page: 1000, batch: 100, range: 10000, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'GitHub', kind: 'Tooling', what: 'pushing sealed commits (assistant-only; the engine never reads it)', where: 'tooling (GITHUB_TOKEN)', keys: ['GITHUB_TOKEN'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 30000, attempts: 1 },
  { name: 'Gmail', kind: 'Tooling', what: 'reading the owner\'s mail when asked (assistant-only: an integration, not a variable)', where: 'assistant integrations', keys: [], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 30000, attempts: 1 },
  { name: 'Google Drive', kind: 'Object storage', what: 'the env-file pull on update and the release mirror', where: 'lib/drivepull.cjs', keys: ['GOOGLE_DRIVE_FOLDER_ID', 'GOOGLE_APPLICATION_CREDENTIALS', 'CHRONOS_DRIVE_ENV_FOLDER'], page: 1000, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 30000, attempts: 1 },
  { name: 'Helius', kind: 'Chain node', what: 'Solana reads and address history (getSignaturesForAddress), asked before SOL_RPC_URL and the public node', where: 'lib/explorers.cjs', hosts: ['helius-rpc.com'], keys: ['HELIUS_API_KEY'], page: 1000, batch: 1, cacheMs: 0, gapMs: 125, timeoutMs: 10000, attempts: 1, note: 'free plan 1M credits a month, RPC 10 req/s, 1 credit a call (helius.dev/docs/billing, read 2026-12-19); day cap CHRONOS_HELIUS_DAY_CAP' },
  { name: 'HeritageDeed', kind: 'Data API', what: 'catalogued deed lookup (enabled only when its key is set)', where: 'lib/dataapis.cjs', keys: ['HERITAGEDEED_API_KEY'], page: 100, batch: 1, cacheMs: 600000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'IDScan', kind: 'Data API', what: 'catalogued identity-document lookup (enabled only when its keys are set)', where: 'lib/dataapis.cjs', keys: ['IDSCAN_API_KEY', 'IDSCAN_BEARER_TOKEN'], page: 100, batch: 1, cacheMs: 600000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Infura', kind: 'Chain node', what: 'an Arbitrum node you own, paced inside its daily credits', where: 'lib/providers.cjs', providers: ['infura'], keys: ['INFURA_API_KEY', 'INFURA_PLAN'], page: 1000, batch: 100, range: 10000, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Jupiter', kind: 'DEX aggregator', what: 'Solana quotes pinned to one venue at a time, so two venues can be compared at the same block', where: 'lib/solana.cjs', hosts: ['lite-api.jup.ag'], keys: ['SOL_QUOTE_URL', 'SOL_SCAN_'], page: 1, batch: 1, cacheMs: 0, gapMs: 1100, timeoutMs: 15000, attempts: 1, note: 'the lite plan needs no key and allows 60 quotes a minute; a scan asks one a second' },
  { name: 'LlamaRPC', kind: 'Chain node', what: 'a keyless Arbitrum option: listed and named, but measured as not answering', where: 'lib/networks.cjs', providers: ['llamarpc'], endpoints: ['LlamaRPC'], page: 1000, batch: 1, range: 0, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1, note: 'no TLS answer on 2026-12-05: kept as the last try so a failure names LlamaRPC' },
  { name: 'OKLink', kind: 'Chain indexer', what: 'a third explorer on Ethereum, Arbitrum One and Base (head, receipts, logs): the only free keyed reader on Base', where: 'lib/explorers.cjs', hosts: ['oklink.com'], keys: ['OKLINK_API_KEY'], page: 1000, batch: 1, cacheMs: 0, gapMs: 420, timeoutMs: 10000, attempts: 1, note: 'free plan 1,000,000 calls at 3 calls/s, key in the Ok-Access-Key header (oklink.com/docs/en, read 2026-12-19); day cap CHRONOS_OKLINK_DAY_CAP' },
  { name: 'OP Mainnet', kind: 'Chain', what: 'read-only: registry entry and shared contract addresses; no contract deployed here yet', where: 'lib/networks.cjs', keys: ['OP_RPC_URL', 'OPTIMISM_RPC_URL'], page: 1000, batch: 100, range: 0, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'OpenAI', kind: 'AI provider', what: 'an alternate model for the VP and Genie', where: 'lib/agents.cjs', keys: ['OPENAI_API_KEY'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 60000, attempts: 1 },
  { name: 'OpenRouter', kind: 'AI provider', what: 'the default model route, with a key rotation of up to five keys', where: 'lib/agents.cjs', hosts: ['openrouter.ai'], keys: ['OPENROUTER_API_KEY'], page: null, batch: 1, cacheMs: 0, gapMs: 1000, timeoutMs: 60000, attempts: 1 },
  { name: 'PublicNode', kind: 'Chain node', what: 'keyless Arbitrum (head and eth_call only: eth_getLogs answered HTTP 403), Base (10,000-block logs) and Ethereum reads', where: 'lib/providers.cjs', providers: ['publicnode'], endpoints: ['PublicNode'], hosts: ['publicnode.com'], page: 1000, batch: 1, range: null, cacheMs: 0, gapMs: 120, timeoutMs: 15000, attempts: 1 },
  { name: 'QuickNode', kind: 'Chain node', what: 'an Arbitrum node you own (no published per-call cost, so it is never a burst member)', where: 'lib/providers.cjs', providers: ['quicknode'], page: 1000, batch: 100, range: 10000, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'RapidAPI', kind: 'Data API', what: 'catalogued marketplace gateway (enabled only when its key is set)', where: 'lib/dataapis.cjs', keys: ['RAPIDAPI_KEY'], page: 100, batch: 1, cacheMs: 600000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Resend', kind: 'Email', what: 'the report and alert mail the Supabase functions send', where: 'server/functions + Supabase Vault', keys: ['resend_api_key'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Routescan', kind: 'Chain indexer', what: 'the keyless Etherscan-style explorer lib/explorers.cjs asks between Blockscout and Etherscan, on Ethereum (and Arbitrum, Base and OP where it serves them)', where: 'lib/explorers.cjs', hosts: ['api.routescan.io'], keys: ['ROUTESCAN_API_KEY'], page: 1000, batch: 1, cacheMs: 0, gapMs: 500, timeoutMs: 10000, attempts: 1, note: 'keyless 2 req/s and 10,000 calls a day per IP; a free key (sent in the apikey header) gives 5 req/s and 100k a day (docs.routescan.io, read 2026-12-18)' },
  { name: 'Solana', kind: 'Chain', what: 'the read-only scan\'s priority fee and the mints its routes are quoted between', where: 'lib/solana.cjs', hosts: ['api.mainnet-beta.solana.com'], keys: ['SOL_RPC_URL', 'SOL_SCAN_SIZE_USD', 'SOL_SCAN_VENUES'], page: 1, batch: 1, cacheMs: 0, gapMs: 250, timeoutMs: 15000, attempts: 1 },
  { name: 'Supabase', kind: 'Database and storage', what: 'Postgres, PostgREST, Realtime, Storage and Vault behind the portal and the engine', where: 'lib/supabase.cjs + server/', hosts: ['supabase.co'], keys: ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_KEY', 'CHRONOS_PORTAL_URL', 'CHRONOS_PORTAL_PUBLISHABLE_KEY', 'CHRONOS_SYNC_URL', 'CHRONOS_RELEASE_BASE', 'CHRONOS_RELAY'], page: 1000, batch: 100, cacheMs: 0, gapMs: 120, timeoutMs: 15000, attempts: 1, note: 'PostgREST answers at most 1,000 rows: page with limit/offset rather than asking again for everything' },
  { name: 'SwiftNodes', kind: 'Chain node', what: 'an Arbitrum node you own, paced inside its monthly requests', where: 'lib/providers.cjs', providers: ['swiftnodes'], keys: ['SWIFTNODES_API_KEY', 'SWIFTNODES_PLAN'], page: 1000, batch: 20, range: 100, note: 'the free plan caps eth_getLogs at 100 blocks; a paid plan is read at its own cap (lib/providers.cjs)', cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Termux:API', kind: 'Device', what: 'the phone: notifications, speech and the key agent behind its signature', where: 'lib/notify.cjs', keys: ['CHRONOS_VOICE_ENGINE'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 10000, attempts: 1 },
  { name: 'Uniswap Trading API', kind: 'Order book', what: 'read-only: open UniswapX Dutch_V3 orders on Arbitrum One for chronos uniswapx (nothing is signed or sent)', where: 'lib/uniswapx.cjs', hosts: ['trade-api.gateway.uniswap.org'], keys: ['UNISWAP_API_KEY'], page: 50, batch: 1, cacheMs: 0, gapMs: 250, timeoutMs: 20000, attempts: 1, note: 'at most --pages requests per run (default 5), 4 a second' },
  { name: 'Veryfi', kind: 'Data API', what: 'catalogued document-capture lookup (enabled only when its keys are set)', where: 'lib/dataapis.cjs', keys: ['VERYFI_CLIENT_ID', 'VERYFI_USERNAME', 'VERYFI_API_KEY'], page: 100, batch: 1, cacheMs: 600000, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Wallets you control', kind: 'On-chain addresses', what: 'gas wallet, payout wallet, tax reserve and operating treasury (public addresses, never keys)', where: 'lib/payout.cjs', keys: ['GAS_WALLET_ADDRESS', 'PAYOUT_WALLET_ADDRESS', 'TAX_RESERVE_VAULT', 'OPERATING_TREASURY', 'CHRONOS_FLASH_ARB_ADDRESS', 'CONTRACT_ADDRESS', 'CHRONOS_EXECUTOR_ADDRESS'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 15000, attempts: 1 },
  { name: 'Webhooks you own', kind: 'Outbound alerts', what: 'your own alert endpoint: HMAC-signed, device-signed when it is this project\'s function', where: 'lib/webhook.cjs', keys: ['CHRONOS_ALERT_WEBHOOK_URL', 'CHRONOS_ALERT_WEBHOOK_SECRET', 'CHRONOS_WEBHOOK_URL', 'ARB_WEBHOOK_URL'], page: null, batch: 1, cacheMs: 0, gapMs: null, timeoutMs: 8000, attempts: 1 },
];

/** the venue registry, as components: one entry per protocol the console can quote or trade */
function protocols() {
  const v = JSON.parse(read('venues.json')).venues || [];
  return v.map((x) => ({ id: x.id, name: x.name || x.id, kind: `${x.kind} venue`, what: x.kind === 'curve' ? `${(x.pools || []).length} listed pools` : `factory ${x.factory}`, where: 'venues.json' }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** the database and the storage, read from server/schema.sql (the file that recreates the live project) */
function database() {
  const sql = read('server/schema.sql');
  const names = (re) => [...sql.matchAll(re)].map((m) => m[1]).sort();
  const tables = names(/create table public\.(\w+) \(/g);
  const views = names(/create (?:or replace )?view public\.(\w+)/gi);
  const funcs = [...new Set(names(/create or replace function public\.(\w+)/gi))];
  const tablesUpper = names(/create table public\.(\w+)/gi);
  const cron = [...sql.matchAll(/cron\.schedule\('([\w-]+)', '([^']+)'/g)].map((m) => `${m[1]} (${m[2]})`);
  const buckets = [...sql.matchAll(/storage\.buckets[\s\S]{0,400}?'([a-z-]+)'/g)].map((m) => m[1]);
  const retention = [...sql.matchAll(/delete from public\.(\w+) where \w+ < now\(\) - interval '([^']+)'/g)].map((m) => `${m[1]} ${m[2]}`);
  return { tables: tables.length ? tables : tablesUpper, views, funcs, cron, buckets: [...new Set(buckets)], retention };
}

function databaseMarkdown() {
  const d = database();
  return [
    `**Postgres (Supabase).** ${d.tables.length} tables, ${d.views.length} owner-read views, ${d.funcs.length} SECURITY DEFINER functions, ${d.cron.length} cron jobs, one private Storage bucket. Source: \`server/schema.sql\`, which recreates an empty project exactly; \`test/server.test.cjs\` proves every table and column the code uses is defined there.`,
    '',
    '| Object | Kind | What it holds |',
    '| --- | --- | --- |',
    ...d.tables.map((t) => `| \`${t}\` | table | rows the engine writes; row-level security, owner-only read |`),
    ...d.views.map((v) => `| \`${v}\` | view | computed for the portal from \`chain_trades\` and the tables above |`),
    ...d.funcs.map((f) => `| \`${f}()\` | function | SECURITY DEFINER, revoked from every client role |`),
    '',
    `**Cron.** ${d.cron.join(' · ')}.`,
    '',
    `**Storage.** ${d.buckets.map((b) => `\`${b}\` (private)`).join(', ') || 'no bucket recorded'}: release archives, read by the installer through a signed function, never public.`,
    '',
    `**Retention (so the database does not grow without a bound).** ${d.retention.join(' · ')}.`,
    '',
    '**Call parameters.** PostgREST answers at most **1,000 rows** and the engine writes in batches of **100**, with a **120 ms** gap per host; a read asks for the columns it needs and pages with `limit`/`offset` rather than repeating a full scan.',
  ].join('\n');
}

/** the A–Z table: what it is, where it is used, and which variable names it owns */
function markdown() {
  const rows = [...SERVICES].sort((a, b) => a.name.localeCompare(b.name));
  return [
    '| Component | Kind | What it is for | Where | Variable names it owns |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((s) => `| **${cell(s.name)}** | ${cell(s.kind)} | ${cell(s.what)}${s.note ? ' — ' + cell(s.note) : ''} | \`${cell(s.where)}\` | ${(s.keys || []).map((k) => '`' + k + '`').join(', ') || '—'} |`),
  ].join('\n');
}

/** the call-parameter table: one row per component that makes calls */
function callMarkdown() {
  const rows = [...SERVICES].filter((s) => s.page || s.range || s.gapMs).sort((a, b) => a.name.localeCompare(b.name));
  return [
    '| Component | Page (rows) | Batch | Range (blocks) | Cache | Gap | Timeout | Attempts |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((s) => `| **${cell(s.name)}** | ${cell(s.page)} | ${cell(s.batch)} | ${cell(s.range)} | ${s.cacheMs ? s.cacheMs + ' ms' : '—'} | ${s.gapMs ? s.gapMs + ' ms' : '—'} | ${s.timeoutMs} ms | ${s.attempts} |`),
  ].join('\n');
}

/** what the index does not cover: a gap, named, never a silent omission */
function coverage() {
  const C = require('./catalog.cjs');
  const owned = (key) => SERVICES.some((s) => (s.keys || []).some((p) => key === p || key.startsWith(p)));
  const missingKeys = C.SECRETS.map((s) => s.key).filter((k) => !/^CHRONOS_/.test(k) && !owned(k));
  const providerIds = new Set(SERVICES.flatMap((s) => s.providers || []));
  const missingProviders = Object.keys(PR.P).filter((id) => !providerIds.has(id));
  const endpointNames = new Set(SERVICES.flatMap((s) => s.endpoints || []));
  const missingEndpoints = [].concat(...Object.values(N.PUBLIC_RPCS).map((list) => list.map((e) => e.name))).filter((n) => !endpointNames.has(n));
  const venueIds = new Set(protocols().map((p) => String(p.id)));
  const missingVenues = (JSON.parse(read('venues.json')).venues || []).map((v) => v.id).filter((id) => !venueIds.has(String(id)));
  // the other direction: a name the index prints must be a key some registry reads (or a declared external name), never
  // a plausible-looking invention. The registries are the same union ENV-LEDGER.md accounts for.
  const known = new Set([
    ...C.SECRETS.map((s) => s.key), ...C.SETTINGS.map((s) => s.key),
    ...Object.keys(require('./config.cjs').RPC_KEYS || {}),
    ...Object.values(N.NETWORKS).flatMap((n) => n.rpcEnv),
    ...(require('./envkeys.cjs').ENV_KEYS || []).map((e) => e.key),
    ...EXTERNAL_NAMES,
  ]);
  const unknownKeys = SERVICES.flatMap((s) => s.keys || []).filter((k) => ![...known].some((c) => c === k || c.startsWith(k)));
  return { missingKeys: [...new Set(missingKeys)], missingProviders, missingEndpoints: [...new Set(missingEndpoints)], missingVenues, unknownKeys: [...new Set(unknownKeys)] };
}

/**
 * Zero-waste audit: the invariants that make a call worth making. Returns findings; an empty list is the claim, and
 * test/components.test.cjs fails on any finding — so a parameter that wastes a request cannot be added quietly.
 */
function audit() {
  const out = [];
  for (const s of SERVICES) {
    if (!/^\w[\w .:+-]*$/.test(s.name) || s.name.length < 2) out.push(`${s.name}: name is not a plain alphabetical heading`);
    if (s.attempts !== 1) out.push(`${s.name}: attempts ${s.attempts} — a failure fails over to another host, it is not retried on this one (§3.8)`);
    if (!(s.timeoutMs > 0 && s.timeoutMs <= 120000)) out.push(`${s.name}: timeout ${s.timeoutMs} ms — a call that can hang forever holds the slot and answers nothing`);
    if (s.cacheMs > 0 && !s.page) out.push(`${s.name}: a cache window with no page size says nothing about how much an answer holds`);
    if (s.range !== undefined && s.range !== null) {
      for (const list of Object.values(N.PUBLIC_RPCS)) for (const ep of list) {
        if (!(s.endpoints || []).includes(ep.name)) continue;
        if (s.range > ep.logsBlocks) out.push(`${s.name}: asks for ${s.range}-block logs, but ${ep.name} accepts ${ep.logsBlocks}`);
      }
    }
    if (s.page && /etherscan|supabase/i.test(s.name) && s.page > 1000) out.push(`${s.name}: page ${s.page} exceeds the 1,000-record cap`);
  }
  // every paced host has exactly one owner, and its gap is the pacer's number
  for (const host of Object.keys(GAPS)) {
    if (host === 'DEFAULT') continue;
    const own = SERVICES.filter((s) => s.hosts && s.hosts.includes(host));
    if (own.length !== 1) out.push(`${host}: ${own.length} components claim the pacer's gap (need exactly 1)`);
    else if (own[0].gapMs !== GAPS[host]) out.push(`${host}: index says ${own[0].gapMs} ms, the pacer says ${GAPS[host]} ms`);
  }
  return out;
}

module.exports = { GAPS, SERVICES, protocols, database, databaseMarkdown, markdown, callMarkdown, coverage, audit };
