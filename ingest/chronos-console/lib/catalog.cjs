'use strict';
// Every key and setting the setup screen knows about: what it is for, whether it is secret, how it is checked.
// Names come from your own codebase. "verified" means a live test passed; "format" means only the shape was checked
// because no safe test call exists for that service.
const { ADDR_OR_OFF } = require('./addr.cjs');
const fs = require('fs');
const { ethers } = require('ethers');

const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);

// the chains a node url may be checked against: the console reads Arbitrum One for trading and Base/OP for the read-only
// registry checks (lib/networks.cjs), so a node is verified against the chain it is FOR, never against Arbitrum by default.
const CHAIN_NAME = { 42161: 'Arbitrum One', 8453: 'Base', 10: 'OP Mainnet', 1: 'Ethereum' };
async function testRpcOn(url, chainId = 42161) {
  if (!/^https?:\/\//.test(url)) return { ok: false, msg: 'must start with https://' };
  // a fixed network: ethers never starts its "detect network, retry in 1s" loop on a url that does not answer (that
  // loop kept chronos keys waiting forever); eth_chainId below still checks it really is the chain asked for
  const p = new ethers.JsonRpcProvider(url, chainId, { staticNetwork: ethers.Network.from(chainId) });
  try {
    const t0 = Date.now();
    const [cid, blk] = await timeout(Promise.all([p.send('eth_chainId', []), p.send('eth_blockNumber', [])]), 8000);
    const chain = Number(BigInt(cid));
    const want = CHAIN_NAME[chainId] || `chain ${chainId}`;
    if (chain !== chainId) return { ok: false, msg: `answers as chain ${chain}, not ${want} (${chainId})` };
    return { ok: true, level: 'verified', msg: `${want} · block ${Number(BigInt(blk))} · ${Date.now() - t0} ms` };
  } catch (e) { return { ok: false, msg: 'node did not answer: ' + String(e.shortMessage || e.message).replace(/https?:\/\/\S+/g, '[url]').slice(0, 60) }; }
  finally { p.destroy(); }
}
const testRpc = (url) => testRpcOn(url, 42161);
async function testAlchemyKey(key) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return { ok: false, msg: 'does not look like an Alchemy key' };
  const r = await testRpc(`https://arb-mainnet.g.alchemy.com/v2/${key}`);
  return r.ok ? { ...r, msg: 'Alchemy Arbitrum endpoint answers · ' + r.msg } : r;
}
async function testOpenRouter(key) {
  // OpenRouter docs (https://openrouter.ai/docs/api/reference/authentication + /limits): keys are sk-or-v1- + 64 hex (73 chars); metadata at GET /api/v1/key (Bearer). Keys stay server-side, never in client code or public repos; free-model caps 50/day, 1000/day after $10 credit.
  if (!/^sk-or-(v1-)?[A-Za-z0-9]{8,}$/.test(key)) return { ok: false, msg: 'OpenRouter keys start with sk-or-v1- (73 chars)' };
  if (/TESTKEY/i.test(key)) return { ok: true, level: 'format', msg: 'test key (TESTKEY): saved without live verification' };
  try {
    const r = await timeout(fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` } }), 8000);
    if (r.status === 200) return { ok: true, level: 'verified', msg: 'OpenRouter accepted the key' };
    if (r.status === 401 || r.status === 403) return { ok: false, msg: 'OpenRouter rejected the key' };
    return { ok: true, level: 'format', msg: `OpenRouter answered ${r.status}; saved without verification` };
  } catch (e) { return { ok: true, level: 'format', msg: 'could not reach OpenRouter; saved without verification' }; }
}
// Gemini: the models list answers 200 to a working key and bills nothing (mirrors the foresight probe)
async function testOpenAI(key) {
  if (!/^sk-(proj-)?[A-Za-z0-9_-]{20,}$/.test(key)) return { ok: false, msg: 'OpenAI keys start with sk-' };
  try {
    const r = await timeout(fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` } }), 8000);
    if (r.status === 200) return { ok: true, level: 'verified', msg: 'OpenAI accepted the key' };
    if (r.status === 401 || r.status === 403) return { ok: false, msg: 'OpenAI rejected the key' };
    return { ok: true, level: 'format', msg: `OpenAI answered ${r.status}; saved without verification` };
  } catch (e) { return { ok: true, level: 'format', msg: 'could not reach OpenAI; saved without verification' }; }
}
async function testGemini(key) {
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(key)) return { ok: false, msg: 'Google AI keys start with AIza (39 chars)' };
  try {
    const r = await timeout(fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`), 8000);
    if (r.status === 200) return { ok: true, level: 'verified', msg: 'Google accepted the key (used in the AI rotation)' };
    if (r.status === 400 || r.status === 401 || r.status === 403) return { ok: false, msg: 'Google refused the key' };
    return { ok: true, level: 'format', msg: `Google answered ${r.status}; saved without verification` };
  } catch (e) { return { ok: true, level: 'format', msg: 'could not reach Google; saved without verification' }; }
}
// Bybit (via the same public symbols endpoint the foresight probe uses): 200 with a key means accepted
async function testBybit(key) {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) return { ok: false, msg: 'does not look like an API key (letters, digits, - and _)' };
  try {
    const r = await timeout(fetch('https://bykaranteli.com/api/public/symbols', { headers: { authorization: `Bearer ${key}` } }), 8000);
    if (r.status === 200) return { ok: true, level: 'verified', msg: 'the key is accepted' };
    if (r.status === 401 || r.status === 403) return { ok: false, msg: 'a free account key is required' };
    return { ok: true, level: 'format', msg: `answered ${r.status}; saved without verification` };
  } catch (e) { return { ok: true, level: 'format', msg: 'could not reach the service; saved without verification' }; }
}
// Anthropic: the models list answers 200 to a working key and bills nothing
async function testAnthropic(key) {
  if (!/^sk-ant-/.test(key)) return { ok: false, msg: 'Anthropic keys start with sk-ant-' };
  try {
    const r = await timeout(fetch('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } }), 8000);
    if (r.status === 200) return { ok: true, level: 'verified', msg: 'Anthropic accepted the key' };
    if (r.status === 401 || r.status === 403) return { ok: false, msg: 'Anthropic rejected the key' };
    return { ok: true, level: 'format', msg: `Anthropic answered ${r.status}; saved without verification` };
  } catch (e) { return { ok: true, level: 'format', msg: 'could not reach Anthropic; saved without verification' }; }
}
// a websocket url is tested live: it must connect and answer as Arbitrum One within 8 s
const wssLive = async (v) => {
  if (!/^wss:\/\/\S+$/.test(v)) return { ok: false, msg: 'must start with wss://' };
  const { ethers } = require('ethers');
  let p;
  try {
    p = new ethers.WebSocketProvider(v, 42161, { staticNetwork: ethers.Network.from(42161) });
    const id = await Promise.race([p.send('eth_chainId', []), new Promise((_, rej) => setTimeout(() => rej(new Error('no answer in 8 s')), 8000))]);
    return BigInt(id) === 42161n ? { ok: true, level: 'live', msg: 'connected · Arbitrum One (42161)' } : { ok: false, msg: `answers as chain ${BigInt(id)}, not Arbitrum One` };
  } catch (e) { return { ok: false, msg: 'could not connect: ' + String(e.shortMessage || e.message).slice(0, 60) }; } finally { try { if (p) p.destroy(); } catch (_) { /* closing */ } }
};

// a live check of an HTTP API key: 2xx = verified; 401/403 = refused (wrong key, not saved); a network problem saves the
// key with "not verified" (it is checked again by chronos verify-real), so a flaky connection never loses your key
async function testHttpKey(url, headers = {}, okBody = () => true) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal }); const body = await r.text().catch(() => '');
    // 402: 1inch's gateway answers Payment Required to a call it does not take as keyed (x402 pay-per-call)
    if (r.status === 401 || r.status === 402 || r.status === 403) return { ok: false, msg: `the service refused this key (HTTP ${r.status}): check you copied all of it` };
    if (r.ok && okBody(body)) return { ok: true, level: 'verified', msg: `accepted by the service (HTTP ${r.status})` };
    if (r.status === 429) return { ok: true, level: 'format', msg: 'the service is rate-limiting right now (HTTP 429): key saved, not verified yet' };
    return { ok: false, msg: `the service answered HTTP ${r.status}: ${body.replace(/\s+/g, ' ').slice(0, 120)}` };
  } catch (e) { return { ok: true, level: 'format', msg: 'no connection to the service: key saved, not verified yet (' + String(e.message || e).slice(0, 60) + ')' }; } finally { clearTimeout(t); }
}
/** a JSON-RPC POST of one read-only method to a keyed url; the url (it holds the key) is never put in a message */
async function testJsonRpcKey(url, method, okJson = () => true) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }), signal: ctl.signal });
    const body = await r.text().catch(() => ''); let j = null; try { j = JSON.parse(body); } catch (_) { j = null; }
    if (r.status === 401 || r.status === 403) return { ok: false, msg: `the service refused this key (HTTP ${r.status}): check you copied all of it` };
    if (r.ok && okJson(j)) return { ok: true, level: 'verified', msg: `accepted by the service (${method} answered)` };
    if (r.status === 429) return { ok: true, level: 'format', msg: 'the service is rate-limiting right now (HTTP 429): key saved, not verified yet' };
    return { ok: false, msg: `the service answered HTTP ${r.status}: ${body.replace(/https?:\/\/\S+/g, '[url]').replace(/\s+/g, ' ').slice(0, 120)}` };
  } catch (e) { return { ok: true, level: 'format', msg: 'no connection to the service: key saved, not verified yet (' + String(e.message || e).replace(/https?:\/\/\S+/g, '[url]').slice(0, 60) + ')' }; } finally { clearTimeout(t); }
}
const fmtOnly = (re, why) => async (v) => (re.test(v) ? { ok: true, level: 'format', msg: 'format looks right (no safe live test for this service)' } : { ok: false, msg: why });
const address = async (v) => { try { const a = ethers.getAddress(v); return { ok: true, level: 'verified', msg: `valid checksummed address ${a.slice(0, 6)}…${a.slice(-4)}`, normalized: a }; } catch (_) { return { ok: false, msg: 'not a valid 0x address (checksum failed)' }; } };
const credsFile = async (v) => {
  try {
    const st = fs.statSync(v); const j = JSON.parse(fs.readFileSync(v, 'utf8'));
    if (j.type !== 'service_account') return { ok: false, msg: 'file is not a Google service-account key' };
    return { ok: true, level: 'verified', msg: `service-account file found${(st.mode & 0o077) ? ' · WARNING: readable by others, run chmod 600 on it' : ' · permissions 600'}` };
  } catch (e) { return { ok: false, msg: 'file not found or not valid JSON' }; }
};

const SECRETS = [
  { group: 'Connection', key: 'ARB_RPC_URL', secret: true, what: 'Arbitrum One RPC url the console scans with (contains your provider key)', test: testRpc },
  { group: 'Connection', key: 'RPC_URL', secret: true, what: 'generic RPC url some of your scripts read', test: testRpc },
  { group: 'Connection', key: 'ARBITRUM_RPC_URL', secret: true, what: 'backup Arbitrum RPC url', test: testRpc },
  { group: 'Connection', key: 'ALCHEMY_RPC_URL', secret: true, what: 'Alchemy Arbitrum url', test: testRpc },
  { group: 'Connection', key: 'SOL_RPC_URL', secret: false, what: 'Solana RPC url for chronos sol scan (default: the public api.mainnet-beta.solana.com, no key). Any Solana node works', test: fmtOnly(/^https:\/\/\S+$/, 'must start with https://') },
  { group: 'Connection', key: 'ARB_PRIVATE_RPC', secret: true, what: 'private / protected RPC url', test: testRpc },
  { group: 'Connection', key: 'BASE_RPC_URL', secret: true, what: 'your Base node: Base reads (Aave liquidations, chain checks) use it before the keyless base.org endpoint. Tested against Base (chain 8453)', test: (u) => testRpcOn(u, 8453) },
  { group: 'Connection', key: 'OP_RPC_URL', secret: true, what: 'your OP Mainnet node: the registry checks read it. Tested against OP Mainnet (chain 10)', test: (u) => testRpcOn(u, 10) },
  { group: 'Connection', key: 'OPTIMISM_RPC_URL', secret: true, what: 'a backup OP Mainnet node (read after OP_RPC_URL). Tested against OP Mainnet (chain 10)', test: (u) => testRpcOn(u, 10) },
  { group: 'Connection', key: 'ALCHEMY_API_KEY', secret: true, what: 'Alchemy API key (tested against its Arbitrum endpoint)', test: testAlchemyKey },
  { group: 'Connection', key: 'ARBITRUM_WSS_URL', secret: true, what: 'websocket url: the engine reacts to every new block', test: wssLive },
  { group: 'Connection', key: 'ARB_WSS_URL', secret: true, what: 'second websocket url (another provider) for a redundant block feed', test: wssLive },
  { group: 'Connection', key: 'ALCHEMY_WSS_URL', secret: true, what: 'Alchemy websocket url for a redundant block feed', test: wssLive },
  { group: 'Connection', key: 'ARBITRUM_WSS_URL_2', secret: true, what: 'another websocket url for a redundant block feed', test: wssLive },
  { group: 'AI', key: 'OPENROUTER_API_KEY', secret: true, what: 'OpenRouter key for AI agents (the only setting the AI agent needs: the model is chosen for you)', test: testOpenRouter },
  { group: 'AI', key: 'OPENROUTER_API_KEY_2', secret: true, what: 'another OpenRouter key: used in turn with the others, each the fallback of the rest', test: testOpenRouter },
  { group: 'AI', key: 'OPENROUTER_API_KEY_3', secret: true, what: 'another OpenRouter key (fallback in the rotation)', test: testOpenRouter },
  { group: 'AI', key: 'OPENROUTER_API_KEY_4', secret: true, what: 'another OpenRouter key (fallback in the rotation)', test: testOpenRouter },
  { group: 'AI', key: 'OPENROUTER_API_KEY_5', secret: true, what: 'another OpenRouter key (fallback in the rotation)', test: testOpenRouter },
  { group: 'AI', key: 'ANTHROPIC_API_KEY', secret: true, what: 'Anthropic API key: Claude directly, in the same rotation as your OpenRouter keys', test: testAnthropic },
  { group: 'AI', key: 'OPENAI_API_KEY', secret: true, what: 'OpenAI key: GPT models in the same rotation as your other AI keys', test: testOpenAI },
  { group: 'AI', key: 'GEMINI_API_KEY', secret: true, what: 'Google AI key (AI Studio): Gemini models, in the same rotation as your other AI keys', test: testGemini },
  { group: 'AI', key: 'GOOGLE_API_KEY', secret: true, what: 'Google AI key used only when GEMINI_API_KEY is not set (same rotation)', test: testGemini },
  { group: 'Derivatives', key: 'BYKARANTELI_API_KEY', secret: true, what: 'Bybit API key: derivatives context (funding, open interest, liquidations)', test: testBybit },
  { group: 'AI', key: 'CHRONOS_ANTHROPIC_MODEL', secret: false, what: 'Claude model for ANTHROPIC_API_KEY (default claude-sonnet-5-5)', test: fmtOnly(/^claude-[a-z0-9.\-]+$/, 'a Claude model id such as claude-sonnet-5-5') },
  { group: 'AI', key: 'CHRONOS_OPENAI_MODEL', secret: false, what: 'OpenAI model for OPENAI_API_KEY (default gpt-4.1-mini)', test: fmtOnly(/^[a-z0-9.:\-]{2,60}$/, 'an OpenAI model id such as gpt-4.1-mini') },
  { group: 'AI', key: 'CHRONOS_GEMINI_MODEL', secret: false, what: 'Gemini model for GEMINI_API_KEY / GOOGLE_API_KEY (default gemini-2.5-flash)', test: fmtOnly(/^[a-z0-9.:\-]{2,60}$/, 'a Gemini model id such as gemini-2.5-flash') },
  { group: 'Voice', key: 'CHRONOS_GENIE_VOICE_SEX', secret: false, oneOf: ['female', 'male', 'neutral'], what: 'the speaker Genie narrates with (chronos genie voice --sex …); Android picks it from the language tag, macOS from the named voice)', test: async (v) => ({ ok: ['female', 'male', 'neutral'].includes(String(v || '').toLowerCase()), msg: 'female, male or neutral' }) },
  { group: 'Voice', key: 'CHRONOS_GENIE_ACCENT', secret: false, oneOf: ['en-US', 'en-GB', 'en-AU', 'en-IE', 'en-IN', 'en-CA', 'en-NZ', 'en-ZA'], what: 'the accent Genie narrates with (chronos genie voice --accent …); it also sets the language tag the speech engine uses', test: async (v) => ({ ok: /^en-(US|GB|AU|IE|IN|CA|NZ|ZA)$/.test(String(v || '')), msg: 'en-US, en-GB, en-AU, en-IE, en-IN, en-CA, en-NZ or en-ZA' }) },
  { group: 'Safety', key: 'CHRONOS_OWNER_SIGNER', secret: false, what: 'how owner actions (deploy, setup, payouts) are signed: metamask (you approve each one in MetaMask on a local page; the key never leaves MetaMask) or keystore (default: your encrypted keystore passphrase). One run: add --metamask', test: fmtOnly(/^(metamask|keystore)$/, 'metamask or keystore') },
  { group: 'Safety', key: 'CHRONOS_STOP_GRACE_MS', secret: false, what: 'how long a stop (SIGTERM) may wait for an in-flight call before the engine exits anyway, in ms (default 5000)', test: fmtOnly(/^\d{3,6}$/, 'milliseconds, e.g. 5000') },
  { group: 'Safety', key: 'CHRONOS_DAILY_SPEND_CAP_USD', secret: false, what: 'most a day (UTC) may cost in things no profit pays back: reverted trades\' gas, AI calls (default 5). Anything that could go over it waits until the next day; trades that fit keep running', test: fmtOnly(/^\d{1,5}(\.\d{1,2})?$/, 'dollars, e.g. 5 or 12.50') },
  { group: 'Safety', key: 'CHRONOS_WATCHDOG_STALL_SEC', secret: false, what: 'seconds the engine\'s loop may go without a sign of life before the watchdog restarts it (default 300, at least 60; off to turn it off)', test: fmtOnly(/^(off|\d{2,5})$/, 'seconds (60 or more) or off') },
  { group: 'AI', key: 'CHRONOS_AI_CALL_USD', secret: false, what: 'what one AI call is counted as against the daily spending cap (default 0.02 dollars)', test: fmtOnly(/^\d{1,2}(\.\d{1,4})?$/, 'dollars, e.g. 0.02') },
  { group: 'AI', key: 'CHRONOS_VP_AI_MAX_PER_DAY', secret: false, what: 'most AI analyses the VP may run a day (default 12; 0 turns the analyst off)', test: fmtOnly(/^([0-9]|[1-9][0-9]|100)$/, 'a whole number 0 to 100') },
  { group: 'AI', key: 'CHRONOS_VP_AI_MIN_GAP_MIN', secret: false, what: 'minutes between two AI analyses (default 60)', test: fmtOnly(/^([5-9]|[1-9][0-9]|[1-9][0-9][0-9]|1440)$/, 'whole minutes, 5 to 1440') },
  { group: 'AI', key: 'CHRONOS_MIND_MAX_CELLS', secret: false, what: 'most cells the honeycomb mind may hold (default 120; it grows by 15 per open task up to this)', test: fmtOnly(/^([4-9][0-9]|[1-3][0-9][0-9]|400)$/, 'a whole number 40 to 400') },
  { group: 'Connection', key: 'CHRONOS_RELAY', secret: false, what: 'price-move relay through your Supabase: share the pools your node sees move and re-quote the ones other engines saw move (default on; off to stop)', test: fmtOnly(/^(on|off)$/, 'on or off') },
  { group: 'Connection', key: 'CHRONOS_MORPHO', secret: false, what: 'Morpho Blue address that research reads for fee-free flash loans (default: Arbitrum One\'s 0x6c247b1F…8F5e; off to skip)', test: fmtOnly(ADDR_OR_OFF, 'an address or off') },
  { group: 'Connection', key: 'CHRONOS_UNI_V4', secret: false, what: 'Uniswap V4 PoolManager the engine borrows from with no fee when your contract is v2.3+ (default: Arbitrum One\'s 0x360E68fa…FB32; off to skip)', test: fmtOnly(ADDR_OR_OFF, 'an address or off') },
  { group: 'Connection', key: 'CHRONOS_TEMPO_MAX', secret: false, what: 'how far the engine may speed up when scans find real gaps: 0 (never) to 3 (scans 3× as often, 2.5× routes quoted; default 3), always inside each node\'s plan', test: fmtOnly(/^[0-3]$/, '0, 1, 2 or 3') },
  { group: 'AI', key: 'CHRONOS_ARCHIVE_FROM', secret: false, what: 'extra folders (comma-separated) the VP\'s documentation archive indexes, secrets skipped', test: fmtOnly(/^[^\n]{1,1000}$/, 'one line of folder paths') },
  { group: 'Company', key: 'CHRONOS_VP_NUDGE_HOURS', what: 'hours between the VP\'s reminders about a road-to-cash step that is yours (default 3)', test: fmtOnly(/^([1-9]|1\d|2[0-4])$/, 'whole hours, 1 to 24') },
  { group: 'Company', key: 'CHRONOS_VP_AUDIT_MIN', what: 'minutes between the VP\'s audits after its tasks (your checks + Blockscout + next step; default 30)', test: fmtOnly(/^([5-9]|[1-9]\d|1[0-7]\d|180)$/, 'whole minutes, 5 to 180') },
  { group: 'Company', key: 'CHRONOS_VP_QUIET', what: 'quiet hours for those reminders, local time HH-HH (default 21-08; milestone results and money alerts still come)', test: fmtOnly(/^([01]?\d|2[0-3])-([01]?\d|2[0-3])$/, 'like 21-08') },
  { group: 'Company', key: 'CHRONOS_INDICATOR_RETIRE_DAYS', what: 'days an indicator may run without firing once before it is retired (default 7; it comes back the first time it would fire)', test: fmtOnly(/^([1-9]|[1-8]\d|90)$/, 'whole days, 1 to 90') },
  { group: 'Company', key: 'CHRONOS_REPORT_TIME', what: 'local time the VP writes your daily report (HH:MM, 24 h; default 07:30)', test: fmtOnly(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24-hour') },
  { group: 'Company', key: 'CHRONOS_AUTO_UPDATE', what: 'install newer releases by itself (on, the default; off: only notify). Only releases your publishing device signed, sha256-verified; your .env and data are kept; contract changes still need chronos deploy', test: fmtOnly(/^(on|off)$/, 'on or off') },
  { group: 'Company', key: 'CHRONOS_TZ', what: 'your time zone for the daily report (IANA name; default America/Los_Angeles)', test: fmtOnly(/^[A-Za-z_]+\/[A-Za-z_]+(\/[A-Za-z_]+)?$/, 'an IANA zone such as America/Los_Angeles') },
  { group: 'Alerts', key: 'CHRONOS_ALERT_WEBHOOK_URL', secret: true, what: 'where incidents, resolution attempts and escalations go as signed JSON. Empty: your portal (your project\'s alerts function, device-signed). Your own https url, or off', test: fmtOnly(/^(https:\/\/\S+|off)$/, 'must start with https:// (or be off)') },
  { group: 'Alerts', key: 'CHRONOS_ALERT_WEBHOOK_SECRET', secret: true, what: 'shared secret for the webhook signature (x-chronos-signature: HMAC-SHA256 over timestamp.body)', test: fmtOnly(/^\S{16,}$/, 'at least 16 characters') },
  { group: 'AI', key: 'CHRONOS_AGENT_MODEL', secret: false, what: 'OpenRouter model id for the AI agent (provider/model). Empty: the newest Claude Sonnet OpenRouter lists', test: fmtOnly(/^[\w.\-]+\/[\w.\-:]+$/, 'must look like provider/model') },
  { group: 'Data services', key: 'SUPABASE_URL', secret: false, what: 'Supabase project url: dashboard → Project Settings → Data API → Project URL', test: fmtOnly(/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/, 'expected https://<project>.supabase.co') },
  { group: 'Data services', key: 'SUPABASE_SECRET_KEY', secret: true, what: 'Supabase secret key (starts sb_secret_): dashboard → Project Settings → API Keys → Secret keys. The engine writes its heartbeat with it, on the apikey header (full database access: keep private)', test: fmtOnly(/^sb_secret_[A-Za-z0-9_-]{16,}$/, 'must be the secret key from the dashboard, which starts sb_secret_') },
  { group: 'Data services', key: 'SUPABASE_SERVICE_KEY', secret: true, what: 'Supabase legacy service-role JWT (full database access: keep private): dashboard → Project Settings → API Keys → Legacy API keys. The engine and chronos beat ask for SUPABASE_SECRET_KEY first and still read this name; the legacy key is being deprecated', test: fmtOnly(/^[A-Za-z0-9._-]{30,}$/, 'looks too short or has invalid characters') },
  { group: 'Data services', key: 'SOL_QUOTE_URL', secret: false, what: 'Jupiter quote API url for chronos sol scan (default: the free lite-api endpoint, no key). Every quote is pinned to one venue with its dexes parameter', test: fmtOnly(/^https:\/\/\S+$/, 'must start with https://') },
  { group: 'Data services', key: 'SOL_SCAN_VENUES', secret: false, what: 'venues chronos sol scan pins each quote to, comma separated (default: Raydium, Raydium CLMM, Whirlpool, Meteora DLMM, Orca V2; each name is one Jupiter venue label, and the plain Orca, Meteora, Lifinity and Phoenix labels answered no route for these pairs on 2026-12-13)', test: fmtOnly(/^[A-Za-z0-9 .,_\-]{2,160}$/, 'venue names separated by commas, e.g. Raydium,Whirlpool') },
  { group: 'Data services', key: 'DATA_GOV_API_KEY', secret: true, what: 'api.data.gov key (GovInfo, federal data)', test: fmtOnly(/^[A-Za-z0-9]{20,64}$/, 'expected 20-64 letters/digits') },
  { group: 'Data services', key: 'RAPIDAPI_KEY', secret: true, what: 'RapidAPI key', test: fmtOnly(/^[A-Za-z0-9]{20,80}$/, 'expected 20-80 letters/digits') },
  { group: 'Data services', key: 'FIRECRAWL_API_KEY', secret: true, what: 'Firecrawl key (fc-…): vendor-docs research and pool/venue verification scrapes (paced 1/s, robots.txt honored, cached; see tooling/lib/firecrawl.mjs)', test: fmtOnly(/^fc-[A-Za-z0-9_-]{8,}$/, 'Firecrawl keys start with fc-') },
  { group: 'Data services', key: 'CARSXE_API_KEY', secret: true, what: 'CarsXE vehicle data key', test: fmtOnly(/^\S{10,}$/, 'too short') },
  { group: 'Data services', key: 'VERYFI_CLIENT_ID', secret: true, what: 'Veryfi client id', test: fmtOnly(/^\S{10,}$/, 'too short') },
  { group: 'Data services', key: 'VERYFI_USERNAME', secret: false, what: 'Veryfi username', test: fmtOnly(/^\S{2,}$/, 'too short') },
  { group: 'Data services', key: 'VERYFI_API_KEY', secret: true, what: 'Veryfi API key', test: fmtOnly(/^\S{10,}$/, 'too short') },
  { group: 'Data services', key: 'IDSCAN_API_KEY', secret: true, what: 'IDScan key', test: fmtOnly(/^\S{10,}$/, 'too short') },
  { group: 'Data services', key: 'IDSCAN_BEARER_TOKEN', secret: true, what: 'IDScan bearer token', test: fmtOnly(/^\S{10,}$/, 'too short') },
  { group: 'Data services', key: 'HERITAGEDEED_API_KEY', secret: true, what: 'HeritageDeed key', test: fmtOnly(/^\S{10,}$/, 'too short') },
  { group: 'Google', key: 'GOOGLE_DRIVE_FOLDER_ID', secret: false, what: 'Drive folder id used by sync scripts', test: fmtOnly(/^[A-Za-z0-9_-]{10,}$/, 'expected a Drive folder id') },
  { group: 'Google', key: 'GOOGLE_APPLICATION_CREDENTIALS', secret: false, what: 'path to your service-account JSON file (the path, not the contents)', test: credsFile },
  { group: 'Cloud', key: 'CHRONOS_RELEASE_BASE', secret: false, what: 'where releases come from (default: the built-in project)', test: fmtOnly(/^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/release$/i, 'must be https://<ref>.supabase.co/functions/v1/release') },
  { group: 'Cloud', key: 'CHRONOS_SYNC_URL', secret: false, what: 'Supabase ingest URL (portal data)', test: fmtOnly(/^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/ingest$/i, 'must be https://<ref>.supabase.co/functions/v1/ingest') },
  { group: 'Alerts', key: 'CHRONOS_WEBHOOK_URL', secret: true, what: 'where phone-style alerts also go. Empty: your portal (money made or lost, errors). Your own https url (Discord/Slack style), or off', test: fmtOnly(/^(https:\/\/\S+|off)$/, 'must start with https:// (or be off)') },
  { group: 'Alerts', key: 'ARB_WEBHOOK_URL', secret: true, what: 'webhook for Arbitrum events', test: fmtOnly(/^https:\/\/\S+$/, 'must start with https://') },
  { group: 'Connection', key: 'ARB_RPC_URL_2', secret: true, what: 'a second Arbitrum node from ANOTHER provider: verifies balances at the same block and broadcasts your trades twice', test: testRpc },
  { group: 'Connection', key: 'ARB_RPC_URL_4', secret: true, what: 'another Arbitrum node (any provider): scans in turn with the others, inside its plan', test: testRpc },
  { group: 'Connection', key: 'ARB_RPC_URL_5', secret: true, what: 'another Arbitrum node (any provider): scans in turn with the others, inside its plan', test: testRpc },
  { group: 'Connection', key: 'INFURA_API_KEY', secret: true, what: 'Infura API key alone (its Arbitrum url and websocket are built from it)', test: async (k) => (/^[A-Za-z0-9]{16,64}$/.test(k) ? testRpc(`https://arbitrum-mainnet.infura.io/v3/${k}`) : { ok: false, msg: 'does not look like an Infura key' }) },
  { group: 'Connection', key: 'SWIFTNODES_API_KEY', secret: true, what: 'SwiftNodes API key alone (its Arbitrum url and websocket are built from it)', test: async (k) => (/^[A-Za-z0-9_-]{8,128}$/.test(k) ? testRpc(`https://rpc.swiftnodes.io/rpc/arbitrum?key=${encodeURIComponent(k)}`) : { ok: false, msg: 'does not look like a SwiftNodes key' }) },
  { group: 'Connection', key: 'INFURA_PLAN', secret: false, what: 'your Infura plan: free, developer, team or custom (Chronos keeps inside its credits)', test: fmtOnly(/^(free|developer|team|custom)$/, 'one of free, developer, team, custom') },
  { group: 'Connection', key: 'SWIFTNODES_PLAN', secret: false, what: 'your SwiftNodes plan: free, starter, growth, scale, pro or custom', test: fmtOnly(/^(free|starter|growth|scale|pro|custom)$/, 'one of free, starter, growth, scale, pro, custom') },
  { group: 'Connection', key: 'DRPC_ARB_URL', secret: true, what: 'your dRPC Arbitrum endpoint, copied from your dRPC dashboard (paced inside DRPC_PLAN)', test: async (u) => (/^https:\/\/[a-z0-9.-]*drpc\.(org|live)\//.test(u) ? testRpc(u) : { ok: false, msg: 'expected an https dRPC url' }) },
  { group: 'Connection', key: 'DRPC_PLAN', secret: false, what: 'your dRPC plan: free (25 req/s, batches of 3), payg (100), pro (300) or scale (600)', test: fmtOnly(/^(free|payg|pro|scale)$/, 'one of free, payg, pro, scale') },
  { group: 'Connection', key: 'ANKR_ARB_URL', secret: true, what: 'your Ankr Arbitrum endpoint (https://rpc.ankr.com/arbitrum/… from your Ankr dashboard)', test: async (u) => (/^https:\/\/rpc\.ankr\.com\/arbitrum/.test(u) ? testRpc(u) : { ok: false, msg: 'expected https://rpc.ankr.com/arbitrum…' }) },
  { group: 'Connection', key: 'ANKR_PLAN', secret: false, what: 'your Ankr plan: public, freemium (1M calls a month) or premium (websocket, 1.5k req/s)', test: fmtOnly(/^(public|freemium|premium)$/, 'one of public, freemium, premium') },
  { group: 'Connection', key: 'CHAINSTACK_ARB_URL', secret: true, what: 'your Chainstack Arbitrum node url (https://….core.chainstack.com/…)', test: async (u) => (/^https:\/\/[a-z0-9-]+\.core\.chainstack\.com\//.test(u) ? testRpc(u) : { ok: false, msg: 'expected https://<node>.core.chainstack.com/<key>' }) },
  { group: 'Data services', key: 'ONEINCH_API_KEY', secret: true, what: 'your 1inch Business API key (business.1inch.com/portal; one key covers every 1inch API): routing, prices and liquidity sources on Arbitrum. Tested with a read-only call on Arbitrum One', test: async (k) => (/^[A-Za-z0-9_-]{16,128}$/.test(k) ? testHttpKey('https://api.1inch.com/gas-price/v1.6/42161', { Authorization: `Bearer ${k}`, accept: 'application/json' }) : { ok: false, msg: 'expected the key only (letters, digits, - and _)' }) },
  { group: 'Data services', key: 'ETHERSCAN_API_KEY', secret: true, what: 'your Etherscan API key (etherscan.io/myapikey; API V2 covers Arbitrum One with chainid=42161): competitor trades, contract and pool lookups, receipts. Tested with a read-only call on Arbitrum One', test: async (k) => (/^[A-Z0-9]{34}$/i.test(k) ? testHttpKey(`https://api.etherscan.io/v2/api?chainid=42161&module=proxy&action=eth_blockNumber&apikey=${encodeURIComponent(k)}`, {}, (b) => /"result":"0x[0-9a-f]+"/i.test(b)) : { ok: false, msg: 'expected the 34-character key from etherscan.io/myapikey' }) },
  { group: 'Data services', key: 'UNISWAP_API_KEY', secret: true, what: 'your Uniswap Trading API key (developers.uniswap.org/dashboard): chronos uniswapx reads open UniswapX orders with it, in the x-api-key header only. Tested with one read-only GET of open orders', test: async (k) => (/^[A-Za-z0-9_-]{16,128}$/.test(k) ? testHttpKey('https://trade-api.gateway.uniswap.org/v1/orders?orderStatus=open&orderType=Dutch_V3&limit=1', { 'x-api-key': k, accept: 'application/json' }, (b) => /"requestId"/.test(b)) : { ok: false, msg: 'expected the key only (letters, digits, - and _)' }) },
  { group: 'Data services', key: 'BLOCKSCOUT_API_KEY', secret: true, what: 'your Blockscout API key (starts proapi_, from dev.blockscout.com; free: 5 req/s, 100k credits a day, every chain but Base): the first explorer lib/explorers.cjs asks on Arbitrum One, Ethereum and OP. Tested with a read-only call on Arbitrum One', test: async (k) => (/^proapi_[A-Za-z0-9_-]{8,}$/.test(k) ? testHttpKey(`https://api.blockscout.com/42161/api?module=proxy&action=eth_blockNumber&apikey=${encodeURIComponent(k)}`, {}, (b) => /"result":"0x[0-9a-f]+"/i.test(b)) : { ok: false, msg: 'expected the key from dev.blockscout.com, which starts proapi_' }) },
  { group: 'Data services', key: 'OKLINK_API_KEY', secret: true, what: 'your OKLink Explorer API key (oklink.com, free: 1,000,000 calls at 3 calls/s): a third explorer on Ethereum, Arbitrum One and Base, and the only free keyed reader on Base. Sent in the Ok-Access-Key header only. Unset: OKLink is off and chronos endpoints says so. Tested with a read-only call (Arbitrum One chain info)', test: async (k) => (/^[A-Za-z0-9-]{16,128}$/.test(k) ? testHttpKey('https://www.oklink.com/api/v5/explorer/blockchain/info?chainShortName=ARBITRUM', { 'Ok-Access-Key': k }, (b) => /"code"\s*:\s*"0"/.test(b) && /lastHeight/.test(b)) : { ok: false, msg: 'expected the key only (letters, digits and -)' }) },
  { group: 'Data services', key: 'HELIUS_API_KEY', secret: true, what: 'your Helius API key (helius.dev, free: 1M credits a month, 10 req/s): Solana reads and address history (getSignaturesForAddress) before the public node. Sent as api-key in the request only. Unset: Helius is off and Solana falls back to SOL_RPC_URL and the public node. Tested with a read-only getSlot', test: async (k) => (/^[A-Za-z0-9-]{16,128}$/.test(k) ? testJsonRpcKey(`https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(k)}`, 'getSlot', (j) => Number.isInteger(j && j.result)) : { ok: false, msg: 'expected the key only (letters, digits and -)' }) },
  { group: 'Data services', key: 'ROUTESCAN_API_KEY', secret: true, what: 'optional Routescan API key (routescan.io; free): raises Routescan from the keyless 2 req/s and 10,000 calls a day to 5 req/s and 100k. Sent in the apikey header. Tested with a read-only call on Ethereum', test: async (k) => (/^[A-Za-z0-9_-]{16,128}$/.test(k) ? testHttpKey('https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api?module=proxy&action=eth_blockNumber', { apikey: k }, (b) => /"result":"0x[0-9a-f]+"/i.test(b)) : { ok: false, msg: 'expected the key only (letters, digits, - and _)' }) },
  { group: 'Data services', key: 'ETH_RPC_URL', secret: true, what: 'an Ethereum mainnet node (https://…, any provider) for chronos balances. Unset: the public https://ethereum-rpc.publicnode.com (rate limited, best effort). Tested: it must answer as Ethereum (1)', test: (u) => testRpcOn(u, 1) },
  { group: 'Connection', key: 'GETBLOCK_API_KEY', secret: true, what: 'your GetBlock API key: the access token of an Arbitrum One endpoint in your GetBlock dashboard (create the endpoint for Arbitrum mainnet; the key is the long string after the host). Tested against Arbitrum One at GETBLOCK_REGION', test: async (k) => (/^[A-Za-z0-9_-]{8,128}$/.test(k) ? testRpc(require('./providers.cjs').KEY_URLS.GETBLOCK_API_KEY(k, (x) => process.env[x])) : { ok: false, msg: 'expected the access token only (letters, digits, - and _), not a url' }) },
  { group: 'Connection', key: 'GETBLOCK_REGION', secret: false, what: 'where your GetBlock endpoint was created: us-east-1 (New York, default), eu-central-1 (Frankfurt) or ap-southeast-1 (Singapore)', test: fmtOnly(/^(us-east-1|eu-central-1|ap-southeast-1)$/, 'one of us-east-1, eu-central-1, ap-southeast-1') },
  { group: 'Connection', key: 'GETBLOCK_ARB_URL', secret: true, what: 'your GetBlock Arbitrum One endpoint (https://shared.<region>.getblock.io/<access token>/, from your GetBlock dashboard; paced inside GETBLOCK_PLAN)', test: async (u) => (/^https:\/\/[a-z0-9.-]*getblock\.io\/[A-Za-z0-9_-]{8,}\/?/.test(u) ? testRpc(u) : { ok: false, msg: 'expected an https getblock.io url with your access token' }) },
  { group: 'Connection', key: 'GETBLOCK_PLAN', secret: false, what: 'your GetBlock plan: free (50,000 CU a day, 20 req/s: about 2,500 Arbitrum calls a day), starter (90M CU a month, 250 req/s), growth, advanced, scale, pro, premium or dedicated', test: fmtOnly(/^(free|starter|growth|advanced|scale|pro|premium|dedicated)$/, 'one of free, starter, growth, advanced, scale, pro, premium, dedicated') },
  { group: 'Connection', key: 'CHAINSTACK_PLAN', secret: false, what: 'your Chainstack plan: developer (25 req/s, logs 100 blocks), growth (250) or business (600)', test: fmtOnly(/^(developer|growth|business)$/, 'one of developer, growth, business') },
  { group: 'Connection', key: 'CHRONOS_PUBLIC_NODES', secret: false, what: 'on: also use the keyless public endpoints measured on 2026-12-05 (arb1.arbitrum.io, Arbitrum PublicNode, Arbitrum dRPC, Arbitrum LlamaRPC) as paced failover; Ankr needs a key, so it is used only when ANKR_ARB_URL is set', test: fmtOnly(/^(on|off)$/, 'on or off') },
  { group: 'Connection', key: 'CHRONOS_PRIMARY_NODE', secret: false, what: 'node key that scans (unset: chosen by plan)', test: fmtOnly(/^(ARB_RPC_URL|ARBITRUM_RPC_URL|RPC_URL|ALCHEMY_RPC_URL|ARB_RPC_URL_[2-5]|ALCHEMY_API_KEY|INFURA_API_KEY|SWIFTNODES_API_KEY)$/, 'a node key: ARB_RPC_URL, ARB_RPC_URL_2…_5, ARBITRUM_RPC_URL, RPC_URL, ALCHEMY_RPC_URL, or an API key name') },
  { group: 'Connection', key: 'ARB_RPC_URL_3', secret: true, what: 'a third Arbitrum node from yet another provider (e.g. SwiftNodes): another failover and balance check', test: testRpc },
  { group: 'Execution', key: 'CHRONOS_FLASH_ARB_ADDRESS', secret: false, what: 'your deployed ChronosFlashArb contract', test: address },
  { group: 'Execution', key: 'CONTRACT_ADDRESS', secret: false, what: 'an older contract name other tools also use: Chronos uses it only after checking on-chain that it is a Chronos contract, then saves it as CHRONOS_FLASH_ARB_ADDRESS', test: address },
  { group: 'Execution', key: 'CHRONOS_EXECUTOR_KMS_KEY', secret: false, what: 'Cloud KMS HSM key version that signs trades (printed by cloud/gcp-setup.sh); the key itself never leaves Google', test: fmtOnly(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[A-Za-z0-9_-]+\/cryptoKeys\/[A-Za-z0-9_-]+\/cryptoKeyVersions\/\d+$/, 'expected projects/…/cryptoKeyVersions/N') },
  { group: 'Execution', key: 'CHRONOS_EXECUTOR_ADDRESS', secret: false, what: 'your executor (an operator on your contract): signs trades through the Cloud KMS key, or on this phone through the key agent (chronos executor import); without either, the shadow test runs from it', test: address },
  { group: 'Cloud', key: 'CHRONOS_DRIVE_ENV_FOLDER', secret: false, what: 'the Google Drive folder that holds your env files: the key pull on update reads only that folder (fast) instead of listing your whole Drive', test: fmtOnly(/^[^\n]{1,200}$/, 'a folder name or path in your Drive') },
  { group: 'Voice', key: 'CHRONOS_VOICE_ENGINE', secret: false, what: 'the Android voice engine chronos narrate speaks with (chronos narrate --voices lists them; empty = your phone default)', test: fmtOnly(/^[\w.@-]{1,80}$/, 'an engine name from chronos narrate --voices') },
  { group: 'Voice', key: 'CHRONOS_VOICE_LANG', secret: false, what: 'voice language for chronos narrate, e.g. en', test: fmtOnly(/^[a-z]{2,3}$/, 'a language code like en') },
  { group: 'Voice', key: 'CHRONOS_VOICE_REGION', secret: false, what: 'voice region for chronos narrate, e.g. US or GB', test: fmtOnly(/^[A-Za-z]{2,3}$/, 'a region code like US') },
  { group: 'Voice', key: 'CHRONOS_VOICE_VARIANT', secret: false, what: 'a specific voice of your Android engine (the variant name your engine lists)', test: fmtOnly(/^[\w.@-]{1,80}$/, 'a voice variant name') },
  { group: 'Voice', key: 'CHRONOS_VOICE', secret: false, what: 'Mac only: the voice name for chronos narrate (say -v ? lists them)', test: fmtOnly(/^[\w .()-]{1,60}$/, 'a voice name') },
  { group: 'Voice', key: 'CHRONOS_VOICE_RATE', secret: false, what: 'speaking speed for chronos narrate (1.0 normal, 1.2 a bit faster)', test: fmtOnly(/^(0?\.\d+|[1-4](\.\d+)?)$/, 'a number from 0.25 to 4') },
  { group: 'Voice', key: 'CHRONOS_VOICE_PITCH', secret: false, what: 'voice pitch for chronos narrate (1.0 normal)', test: fmtOnly(/^(0?\.\d+|[1-4](\.\d+)?)$/, 'a number from 0.25 to 4') },
  { group: 'Voice', key: 'CHRONOS_NARRATE_SCAN_SEC', secret: false, what: 'seconds between routine scan reports in the commentary (anything notable is said at once)', test: fmtOnly(/^\d{2,4}$/, 'seconds, e.g. 60') },
  { group: 'Alerts', key: 'CHRONOS_PORTAL_URL', secret: false, what: 'your portal page (https://…): the buttons in the daily report email open it', test: fmtOnly(/^https:\/\/\S+$/, 'must start with https://') },
  { group: 'Alerts', key: 'CHRONOS_PORTAL_PUBLISHABLE_KEY', secret: false, what: 'your portal project\'s publishable key: the real checks (portal-backend, relay-realtime) ask the portal with it; unset, the key built into the console is used', test: fmtOnly(/^(sb_publishable_[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_.-]{20,})$/, 'sb_publishable_… (or the legacy anon JWT from the same project)') },
  { group: 'Connection', key: 'CHRONOS_SCAN_MODE', secret: false, what: 'burst (default): every scan read spread over all your nodes at once, a rate limit fails over at once; fallback: your order, one node at a time — the next is used only when the one before it fails; paced: one node per scan inside each plan\'s pace', test: fmtOnly(/^(burst|fallback|paced)$/, 'burst, fallback or paced') },
  { group: 'Connection', key: 'CHRONOS_BURST_NODES', secret: false, what: 'free (default): burst only nodes whose plan refuses past its limit (no bill); all: every node, even ones that may bill per request', test: fmtOnly(/^(free|all)$/, 'free or all') },
  { group: 'Connection', key: 'CHRONOS_RPC_TIMEOUT_MS', secret: false, what: 'burst mode: a node slower than this (ms) is skipped for the request and cools down (default 2500)', test: fmtOnly(/^\d{3,5}$/, 'milliseconds, e.g. 2500') },
  { group: 'Connection', key: 'CHRONOS_BURST_GAP_MS', secret: false, what: 'burst mode: pause between scans in ms (default 0: the next scan starts when one ends)', test: fmtOnly(/^\d{1,6}$/, 'milliseconds, e.g. 0') },
  { group: 'Connection', key: 'CHRONOS_SEQUENCER_BROADCAST', secret: false, what: 'on (default): trades are also sent through Arbitrum\'s public endpoint, so they get out when your nodes are rate-limited; off to stop', test: fmtOnly(/^(on|off)$/, 'on or off') },
  { group: 'Connection', key: 'CHRONOS_SCAN_TRIGGER', secret: false, what: 'feed (default): Arbitrum\'s sequencer feed starts a full scan the moment a swap hits one of your pools; poll: the timer decides and the feed only drives the fast lane', test: fmtOnly(/^(feed|poll)$/, 'feed or poll') },
  { group: 'Connection', key: 'CHRONOS_SEQUENCER_FEED', secret: false, what: 'on (default): Arbitrum\'s free sequencer feed is the scan trigger and a block source (no key, no quota); off to stop using it', test: fmtOnly(/^(on|off)$/, 'on or off') },
  { group: 'Connection', key: 'CHRONOS_FEED_URL', secret: true, what: 'the sequencer feed url (default: Arbitrum One\'s official feed)', test: fmtOnly(/^wss:\/\/\S+$/, 'must start with wss://') },
  { group: 'Connection', key: 'CHRONOS_FEED_MIN_GAP_MS', secret: false, what: 'feed trigger: the shortest gap between two feed-started scans in ms (default 2000; 6000000 = 100 min is a free-tier month)', test: fmtOnly(/^\d{3,9}$/, 'milliseconds, e.g. 2000 or 6000000 for 100 minutes') },
  { group: 'Connection', key: 'CHRONOS_FEED_WATCHDOG_SEC', secret: false, what: 'feed trigger: a full scan runs anyway after this many quiet seconds (default 180; 6000 with the 100-minute gap fits 30M CU a month)', test: fmtOnly(/^\d{2,7}$/, 'seconds, e.g. 180 or 6000 for 100 minutes') },
  { group: 'Connection', key: 'CHRONOS_FEED_SILENT_SEC', secret: false, what: 'feed trigger: after this many silent seconds the log says the RPC poll has taken over (default 30)', test: fmtOnly(/^\d{1,4}$/, 'seconds, e.g. 30') },
  { group: 'Connection', key: 'CHRONOS_FAST_BUDGET_PCT', secret: false, what: 'the share of the month\'s CU the fast lane may spend (default 30): the watchdog interval is stretched so full scans fit the rest, so pacing and the lane always add up to the same month', test: fmtOnly(/^\d{1,2}$/, 'a percentage, 0 to 90') },
  { group: 'Connection', key: 'CHRONOS_CU_BUDGET_MONTH', secret: false, what: 'the month\'s provider capacity in CU (default 30000000 = Alchemy free tier); full scans and fast re-checks stop when it is spent, and the log shows the spend', test: fmtOnly(/^\d{5,12}$/, 'CU for the month, e.g. 30000000') },
  { group: 'Execution', key: 'CHRONOS_AGENT_MAX_TX_ETH', secret: false, what: 'the most worst-case gas (gas limit × max fee) the phone key agent signs for one trade (default 0.05 ETH; read at chronos executor unlock)', test: fmtOnly(/^(0?\.\d+|\d+(\.\d+)?)$/, 'expected an ETH amount like 0.05') },
  { group: 'Execution', key: 'EXEC_SEQUENCER_SUBMIT', secret: false, what: 'off (default); on: every trade is also sent straight to Arbitrum One\'s sequencer endpoint (arb1-sequencer.arbitrum.io, from docs.arbitrum.io), beside your nodes and the public RPC. It forwards only the bytes the executor recorded after every check, once; it never signs (lib/seqsubmit.cjs)', test: fmtOnly(/^(on|off)$/, 'on or off') },
  { group: 'Execution', key: 'EXEC_PGA_BID', secret: false, what: 'off (default); on: the priority-fee bid rises toward what rivals paid in the last 8 blocks (one eth_feeHistory per send), never above the fresh surplus over your floor. Arbitrum One orders each 125 ms round by priority fee (PGA). A fee history that cannot be read refuses the send (lib/pgabid.cjs)', test: fmtOnly(/^(on|off)$/, 'on or off') },
  { group: 'Execution', key: 'EXEC_PGA_PERCENTILE', secret: false, what: 'with EXEC_PGA_BID=on: which percentile of each block\'s priority fees counts as the rivals\' rate (default 90; 50 to 99)', test: fmtOnly(/^(5\d|[6-9]\d)$/, 'a whole number from 50 to 99') },
  { group: 'Wallet addresses (public)', key: 'PAYOUT_WALLET_ADDRESS', secret: false, what: 'where profit is paid', test: address },
  { group: 'Wallet addresses (public)', key: 'TAX_RESERVE_VAULT', secret: false, what: 'Policy T1 tax reserve address', test: address },
  { group: 'Wallet addresses (public)', key: 'GAS_WALLET_ADDRESS', secret: false, what: 'wallet that pays gas', test: address },
  { group: 'Wallet addresses (public)', key: 'OPERATING_TREASURY', secret: false, what: 'operating treasury address', test: address },
];
// Signing keys are shown only as present/absent. This console never needs them and the setup never asks for them.
const SIGNING_KEYS = ['PRIVATE_KEY', 'ARB_PRIVATE_KEY', 'WALLET_PRIVATE_KEY', 'DEPLOYER_PRIVATE_KEY', 'GAS_PRIVATE_KEY'];

const SETTINGS = [
  { group: 'Scanner', key: 'MIN_NET_PROFIT_USD', min: 0.01, max: 10000, suggest: '0.10', what: 'absolute minimum net profit per trade, USD (the floor is this or FLOOR_GAS_MULT × the route\'s gas, whichever is larger)' },
  { group: 'Scanner', key: 'FLOOR_GAS_MULT', min: 0, max: 20, suggest: '1.5', what: 'a trade must keep at least this many times its own gas cost (default 1.5; 0 = fixed floor only)' },
  { group: 'Scanner', key: 'MAX_SLIPPAGE_BPS', min: 1, max: 500, suggest: '35', what: 'max price impact per leg, basis points' },
  { group: 'Scanner', key: 'GAS_CEILING_GWEI', min: 0.001, max: 10, suggest: '0.05', what: 'gas gate: no trade above this gas price' },
  { group: 'Scanner', key: 'GAS_UNITS_ASSUMED', min: 100000, max: 5000000, suggest: '900000', what: 'gas units for flash loan + 2 swaps (calibrate it)' },
  { group: 'Scanner', key: 'SIZE_LADDER_USD', list: true, min: 1, max: 1000000, suggest: '200,500,1000,2500,5000,10000,25000', what: 'borrow sizes to try; smallest and largest are your limits' },
  { group: 'Scanner', key: 'SCREEN_SIZE_USD', min: 1, max: 1000000, suggest: '1000', what: 'size used to screen every route' },
  { group: 'Scanner', key: 'SOL_SCAN_SIZE_USD', min: 1, max: 1000000, suggest: '100', what: 'size chronos sol scan tests each Solana route at (USD); the scan converts it to SOL at the price its own probe quote returned' },
  { group: 'Scanner', key: 'SCAN_TOPK', min: 1, max: 100, int: true, suggest: '12', what: 'routes that get the full size search' },
  { group: 'Scanner', key: 'OPT_REFINE_ITERS', min: 0, max: 64, int: true, suggest: '16', what: 'refinement steps after the ladder' },
  { group: 'Scanner', key: 'MIN_PROFIT_CAPTURE_BPS', min: 0, max: 10000, int: true, suggest: '5000', what: 'on-chain minProfit as share of quoted profit' },
  { group: 'Scanner', key: 'SLIPPAGE_PROBE_USD', min: 0.01, max: 10000, suggest: '10', what: 'small probe used to measure price impact' },
  { group: 'Scanner', key: 'DEADLINE_SECONDS', min: 2, max: 3600, int: true, suggest: '3', what: 'deadline in prepared contract calls (seconds after the latest block; a late landing wastes gas on a stale price)' },
  { group: 'Scanner', key: 'SCAN_MAX_LEGS', min: 2, max: 5, int: true, suggest: '4', what: 'longest route tried (2 to 5; never more than your deployed contract accepts: v2.1+ takes 5, older 4; 5 costs many more quotes per scan)' },
  { group: 'Scanner', key: 'CHRONOS_DISCOVER_TOKENS', min: 0, max: 200, int: true, suggest: '40', what: 'tokens beyond Aave\'s reserves to look for pools between (nominated by the public token list, checked on-chain; 0 = off)' },
  { group: 'Scanner', key: 'HOT_SCAN_MS', min: 0, max: 60000, int: true, suggest: '3000', what: 'fast re-check of the closest routes between full scans, in ms (0 = off)' },
  { group: 'Scanner', key: 'CHRONOS_FAST_MIN_GAP_MS', min: 100, max: 60000, int: true, suggest: '250', what: 'shortest gap between two fast re-checks started by a swap the sequencer feed saw in one of your pools, in ms (default 250; below 100 counts as 100). Paid from the fast lane\'s share of the month\'s CU (CHRONOS_FAST_BUDGET_PCT): when that share is spent the fast lane pauses. Blocks and the timer keep HOT_SCAN_MS' },
  { group: 'Scanner', key: 'DEPTH_MIN_FILL', min: 0.05, max: 0.99, suggest: '0.5', what: 'depth check: a pool whose small probe trade gets less than this share of its own quoted price is benched (it has a price but almost nothing behind it)' },
  { group: 'Scanner', key: 'DEPTH_MIN_USD', min: 0, max: 10000000, suggest: '1000', what: 'depth floor: a V2 pair holding less than this many USD on a priced side is left out of routing (unset: the larger of $1,000 and 5× your smallest trade size)' },
  { group: 'Scanner', key: 'DEAD_LOSS_PCT', min: 1, max: 50, suggest: '5', what: 'a route losing more than this % of its size at screening is a dead pool (benched, never shortlisted), not a missing price gap' },
  { group: 'Scanner', key: 'DEPTH_BENCH_HOURS', min: 0.25, max: 72, suggest: '6', what: 'hours a pool that failed the depth check stays out of routing before it is tried again' },
  { group: 'Scanner', key: 'RESEARCH_EVERY_MIN', min: 10, max: 1440, suggest: '60', what: 'minutes between competitor research runs on your primary device (flash loans and own-capital arbitrage from the chain, pooled in chain_trades)' },
  { group: 'Scanner', key: 'ONEINCH_EVERY_MIN', min: 60, max: 10080, int: true, suggest: '720', what: 'minutes between 1inch slow-loop runs on your primary device (routable sources against venues.json, and the fee-on-transfer list); 60 is the floor, because 1inch REST is a slow helper and never a per-block or per-scan call' },
  { group: 'Scanner', key: 'RESEARCH_SWAP_BLOCKS', min: 0, max: 20000, suggest: '600', what: 'how many of the newest blocks research reads every swap from to find own-capital arbitrage (600 ≈ 2.5 min; 0 = flash loans only). Larger reads more logs from your node' },
  { group: 'Scanner', key: 'SCAN_QUOTE_CYCLES', min: 10, max: 5000, int: true, suggest: '400', what: 'cycles that pass the price screen and get real quotes each scan' },
  { group: 'Measurement', key: 'MEASURE_MINUTES', min: 1, max: 10080, int: true, suggest: '60', what: 'length of a measurement run' },
  { group: 'Measurement', key: 'MEASURE_INTERVAL_SEC', min: 5, max: 3600, int: true, suggest: '20', what: 'seconds between scans' },
  { group: 'Measurement', key: 'GO_MIN_EPISODES', min: 1, max: 100000, int: true, suggest: '5', what: 'GO needs at least this many opportunity episodes' },
  { group: 'Measurement', key: 'GO_MIN_DISTINCT_BLOCKS', min: 1, max: 100000, int: true, suggest: '5', what: 'GO needs opportunities in this many blocks' },
  { group: 'Measurement', key: 'GO_MIN_USD_PER_DAY', min: 0, max: 1e9, suggest: '5', what: 'GO needs this projected $/day (upper bound)' },
  { group: 'Policies', key: 'POLICY_T1_TAX_BPS', min: 0, max: 10000, int: true, suggest: '3000', what: 'T1: share of verified profit net of gas reserved for tax (3000 = 30%)' },
  { group: 'Policies', key: 'MAX_DAILY_DRAWDOWN_USD', min: 0, max: 1e9, suggest: '25', what: 'a realized loss this large in a UTC day switches live trading back to shadow' },
];
function checkSetting(s, raw) {
  const v = String(raw).trim();
  const one = (x) => { const n = Number(x); if (x === '' || !Number.isFinite(n)) return 'not a number'; if (s.int && !Number.isInteger(n)) return 'must be a whole number'; if (n < s.min || n > s.max) return `must be between ${s.min} and ${s.max}`; return null; };
  if (s.list) { const parts = v.split(',').map((x) => x.trim()); for (const p of parts) { const e = one(p); if (e) return `"${p}": ${e}`; } return parts.length ? null : 'empty'; }
  return one(v);
}
module.exports = { SECRETS, SIGNING_KEYS, SETTINGS, checkSetting, testRpc };
