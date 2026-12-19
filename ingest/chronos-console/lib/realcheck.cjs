'use strict';
// The real counterpart of every stand-in in the test suite. The tests use local stand-ins (a local chain, test
// contracts, fake KMS / sync / notification / webhook endpoints) so they can prove failure handling that the real
// systems cannot be made to produce on demand. Each stand-in is listed in test/counterparts.json with the check below
// that exercises the SAME behaviour against the real system, and `chronos verify-real` runs them all. A check that
// cannot run here (nothing configured, or it belongs to the cloud engine) says so and is never counted as a pass.
// Read-only on chain: nothing is signed or sent. The only outward actions are a test notification on this phone, a
// signed "verify" event to your webhook, and a device status request to your release service.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const { redact } = require('./safety.cjs');
const V = require('./venues.cjs');

const ROOT = path.join(__dirname, '..');
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const { isAddress: isAddr } = require('./addr.cjs');
const PASS = 'pass', FAIL = 'fail', SKIP = 'not run';
// every table the portal page uses (portal/counterparts.json; its render test checks the two lists match)
const PORTAL_TABLES = ['agent_events', 'approvals', 'balances_verified', 'chain_policies', 'chain_trades', 'competitors', 'devices', 'executions', 'heartbeats', 'mainnet_progress', 'opportunities', 'payouts', 'pool_moves', 'profit_gap', 'releases', 'reports', 'revenue_entries', 'route_insights', 'route_stats', 'shadow_runs', 'venue_usage'];
// the portal's public values (the page ships them; row-level security, not secrecy, protects the data)
const portalUrl = () => process.env.CHRONOS_PORTAL_SUPABASE_URL || 'https://cgahfflzotplqsanetbb.supabase.co';
const PORTAL_KEY = 'sb_publishable_exkb61LomNl-4_hFaxmPvg_YJm7TIXn'; // the Chronos project's publishable key (2.9.71: the old one was refused)
const portalKey = () => process.env.CHRONOS_PORTAL_PUBLISHABLE_KEY || PORTAL_KEY;
const KEY_NAME = 'CHRONOS_PORTAL_PUBLISHABLE_KEY';
/** the key the portal is asked with, and whether the person set it (in .env or this shell) */
function portalKeyFor(x) {
  const explicit = String((x && x.get ? x.get(KEY_NAME) : process.env[KEY_NAME]) || '').trim();
  return { explicit, key: explicit || portalKey() };
}
/** a key the portal refuses is one missing key, not a broken database or a dead relay: say it once and name it */
const refusedKey = (explicit, status, why, what) => `no usable key for the portal: ${explicit ? `${KEY_NAME} you set` : `${KEY_NAME} is not set and the built-in key`} was refused (HTTP ${status}${why ? ': ' + why : ''}), so the ${what} cannot be asked — chronos set ${KEY_NAME}`;
/** asks the portal once (one table, one row) whether it accepts the key → { refused, status, why } */
async function keyProbe(key, fetchImpl) {
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10000);
  try {
    const r = await (fetchImpl || fetch)(`${portalUrl()}/rest/v1/${PORTAL_TABLES[0]}?select=*&limit=1`, { headers: { apikey: key }, signal: ac.signal });
    const body = await r.text(); let j = null; try { j = JSON.parse(body); } catch (_) { /* not json */ }
    const keyRefused = (r.status === 401 || r.status === 403) && !/42501|permission denied/i.test(body);
    return { refused: keyRefused, status: r.status, why: keyRefused ? String((j && j.message) || body.slice(0, 80)).trim() : '' };
  } catch (_) { return { refused: false, status: 0, why: '' }; } // unreachable portal: the check itself reports that
  finally { clearTimeout(timer); }
}

/** id → { title, run(ctx) → { status, detail } } */
const CHECKS = {
  'rpc-is-arbitrum': {
    title: 'your RPC is Arbitrum One and current',
    async run(x) {
      const p = await x.provider();
      const b = await p.getBlock('latest');
      const age = Math.round(Date.now() / 1000 - Number(b.timestamp));
      return age <= 120 ? { status: PASS, detail: `chain 42161 · block ${b.number} · ${age}s old` } : { status: FAIL, detail: `latest block is ${age}s old: the node is behind` };
    },
  },
  'backup-nodes': {
    title: 'every other Arbitrum node you set is Arbitrum One and current (failover and balance checks use them)',
    async run(x) {
      const keys = ['ARB_RPC_URL_2', 'ARB_RPC_URL_3', 'ARB_RPC_URL_4', 'ARB_RPC_URL_5', 'ARBITRUM_RPC_URL', 'RPC_URL', 'ALCHEMY_RPC_URL'].filter((k) => /^https?:\/\//.test(x.get(k) || ''));
      if (!keys.length) return { status: SKIP, detail: 'no backup node set: chronos set ARB_RPC_URL_2 (a different provider)' };
      const bad = [], good = [];
      for (const k of keys) {
        try {
          const p = new ethers.JsonRpcProvider(x.get(k), 42161, { staticNetwork: ethers.Network.from(42161) });
          const [id, b] = await Promise.all([p.send('eth_chainId', []), p.getBlock('latest')]); p.destroy();
          const age = Math.round(Date.now() / 1000 - Number(b.timestamp));
          if (BigInt(id) !== 42161n) bad.push(`${k}: chain ${BigInt(id)}, not Arbitrum One`); else if (age > 120) bad.push(`${k}: ${age}s behind`); else good.push(k);
        } catch (e) { bad.push(`${k}: ${redact(e.shortMessage || e.message).slice(0, 60)}`); }
      }
      return bad.length ? { status: FAIL, detail: bad.join('; ') } : { status: PASS, detail: `${good.join(', ')} answer as Arbitrum One` };
    },
  },
  // Every keyless fallback is held to the same standard as a paid node: its own chain, current head, and an eth_getLogs
  // range of the width Chronos will actually ask it for (lib/networks.cjs records that width per endpoint). A fallback
  // that stopped answering, started refusing the range, or answers another chain fails here — it is never assumed good
  // because it is in a list. Ankr's keyless path is left out until ANKR_ARB_URL/ANKR_API_KEY exists, and that is said.
  'public-fallbacks': {
    title: 'every keyless fallback endpoint answers its own chain, is current, and accepts the eth_getLogs range Chronos uses',
    async run(x) {
      const N = require('./networks.cjs');
      const bad = [], good = [], skipped = [];
      for (const net of [N.NETWORKS.arbitrum, N.NETWORKS.base, N.READ_CHAINS.ethereum]) {
        const eps = N.fallbackRpcs(net, x.get);
        for (const ep of eps) {
          if (net.rpcEnv.includes(ep.name)) continue; // your own node: 'backup-nodes' checks it
          // a listed endpoint measured as never answering is printed, not asked: its refusal is the fact, and a known
          // dead endpoint must not cost a scan a timeout. Any endpoint this table claims is GOOD is enforced below.
          if (ep.answers === false) { skipped.push(`${ep.name} (${net.name}) did not answer when measured: ${ep.note || 'no answer'}`); continue; }
          try {
            const r = await fetch(ep.url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12000), body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }, { jsonrpc: '2.0', id: 4, method: 'eth_getBlockByNumber', params: ['latest', false] }]) });
            const txt = await r.text();
            if (!r.ok || /"error"/.test(txt)) { bad.push(`${ep.name} (${net.name}): ${r.status} ${redact(txt).replace(/\s+/g, ' ').slice(0, 70)}`); continue; }
            const j = JSON.parse(txt); const id = j.find((y) => y.id === 1), head = j.find((y) => y.id === 2), blk = j.find((y) => y.id === 4);
            if (!id || BigInt(id.result) !== BigInt(net.id)) { bad.push(`${ep.name}: answers chain ${id ? BigInt(id.result) : '?'}, not ${net.id}`); continue; }
            // a fresh block, not only the right chain: a node stuck minutes behind answers chain id perfectly well
            const age = blk && blk.result && blk.result.timestamp ? Math.floor(Date.now() / 1000) - Number(BigInt(blk.result.timestamp)) : null;
            if (age === null || age > 300) { bad.push(`${ep.name} (${net.name}): latest block ${age === null ? 'not answered' : `${age} s old (stale)`}`); continue; }
            const width = Number.isFinite(ep.logsBlocks) ? ep.logsBlocks : 10000;
            if (!width) { good.push(`${ep.name} ${net.name} block ${Number(BigInt(head.result))} · head and eth_call only (logs refused: see lib/networks.cjs)`); continue; }
            const to = Number(BigInt(head.result)); const from = Math.max(0, to - width + 1);
            const lr = await fetch(ep.url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12000), body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'eth_getLogs', params: [{ address: net.aavePool, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) }] }) });
            const lt = await lr.text();
            if (!lr.ok || /"error"/.test(lt)) { bad.push(`${ep.name} (${net.name}): eth_getLogs over ${width} blocks refused — ${redact(lt).replace(/\s+/g, ' ').slice(0, 70)}`); continue; }
            good.push(`${ep.name} ${net.name} block ${to} · logs ≤ ${width}`);
          } catch (e) { bad.push(`${ep.name} (${net.name}): ${redact(e.message).slice(0, 60)}`); }
        }
        for (const p of net.publicRpcs || []) if (p.needsKey && !eps.some((e) => e.name.startsWith(p.name))) skipped.push(`${p.name} (${net.name}) needs a key: ${(p.keyEnv || []).join(' or ')}`);
      }
      const note = skipped.length ? ` · left out: ${skipped.join('; ')}` : '';
      if (!good.length) return { status: FAIL, detail: `no keyless fallback answered: ${bad.join('; ') || 'none configured'}${note}` };
      return bad.length ? { status: FAIL, detail: bad.join('; ') + note } : { status: PASS, detail: good.join(' · ') + note };
    },
  },
  'node-plans': {
    title: 'each node\'s provider and plan are known, it answers within its plan, and the scanning node is paced to fit it (lib/providers.cjs)',
    async run(x) {
      const PR = require('./providers.cjs');
      const nodes = PR.nodeEntries(x.get); if (!nodes.length) return { status: SKIP, detail: 'no https node set' };
      const out = [], bad = [], spent = [];
      for (const n of nodes) {
        const f = PR.profile(n.url, x.get);
        try {
          // one JSON-RPC batch of 2 (inside every plan's cap) proves the provider accepts batches the way Chronos sends them
          const r = await fetch(n.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }]), signal: AbortSignal.timeout(10000) });
          const txt = await r.text();
          if (r.status === 429 || PR.isLimitError(txt)) {
            // a spent month is a fact about the plan, not a fault in the console: the node leaves the set and is named,
            // while a burst limit stays a failure (pacing or a bigger plan fixes it within the same hour)
            const why = `${n.key} (${f.name}${f.plan ? ' ' + f.plan : ''}): ${PR.isMonthlyExhausted(txt) ? 'its monthly capacity is spent (it stays out until the plan resets)' : 'at its plan limit now'} (${r.status})`;
            if (PR.isMonthlyExhausted(txt)) spent.push(why); else bad.push(why);
            continue;
          }
          const j = JSON.parse(txt); const id = Array.isArray(j) ? j.find((y) => y.id === 1) : null;
          if (!id || BigInt(id.result) !== 42161n) { bad.push(`${n.key}: batch not answered as Arbitrum One`); continue; }
          out.push(`${n.key} ${f.name}${f.plan ? ' ' + f.plan : ''}`);
        } catch (e) { bad.push(`${n.key}: ${redact(e.message).slice(0, 50)}`); }
      }
      const prim = PR.rankForScanning(nodes, x.get)[0];
      const iv = PR.minScanInterval(prim.url, x.get, 236);
      const pace = iv ? ` · scanning node ${prim.key} is paced to one scan per ${iv} s or more (its plan)` : ` · scanning node ${prim.key} has no published limit`;
      const skip = spent.length ? ` · left out: ${spent.join('; ')}` : '';
      if (!out.length) return { status: FAIL, detail: `no node answers: ${bad.concat(spent).join('; ') || 'the node set is empty'}` };
      return bad.length ? { status: FAIL, detail: bad.join('; ') + pace + skip } : { status: PASS, detail: out.join(', ') + pace + skip };
    },
  },
  'blockscout-witness': {
    title: 'an independent witness (Blockscout, else Etherscan with your key) sees the same chain as your node, and your contract',
    async run(x) {
      // 2.9.15: Blockscout indexes a few seconds behind the chain; a witness that lags is not your node's fault, so only
      // YOUR node falling behind fails (by more than 240 blocks, about a minute). When Blockscout does not answer (it
      // began asking for keys in 2026), Etherscan API V2 with your ETHERSCAN_API_KEY is the witness instead.
      const BS = require('./blockscout.cjs'); const base = BS.baseUrl(x.get); const p = await x.provider();
      const witnesses = [];
      if (base) { const bs = new BS.Blockscout(base, { fetchImpl: x.fetchImpl || fetch }); witnesses.push({ name: 'Blockscout', head: () => bs.head(), contract: async (c) => { const a = await bs.address(c); return a ? a.isContract : false; } }); }
      const ek = x.get('ETHERSCAN_API_KEY');
      if (ek) { const ES = new (require('./etherscan.cjs').Etherscan)(ek, { fetchImpl: x.fetchImpl || fetch }); witnesses.push({ name: 'Etherscan', head: () => ES.head(), contract: (c) => ES.isContract(c) }); }
      if (!witnesses.length) return { status: SKIP, detail: 'no witness: CHRONOS_BLOCKSCOUT_URL is off and no ETHERSCAN_API_KEY' };
      const tried = []; const mine = await p.getBlockNumber();
      for (const w of witnesses) {
        let head; try { head = await w.head(); } catch (e) { tried.push(`${w.name}: ${redact(e.message).slice(0, 60)}`); continue; }
        const behind = head - mine; const bad = [];
        if (behind > 240) bad.push(`your node is ${behind} blocks behind ${w.name}: it is stale (check it, or add another node)`);
        const c = x.get('CHRONOS_FLASH_ARB_ADDRESS'); let cd = '';
        if (isAddr(c || '')) { let isC = null; try { isC = await w.contract(c); } catch (_) { isC = null; } if (isC === false) bad.push(`${w.name} does not see a contract at ${c}`); else if (isC) cd = ' · your contract seen'; }
        const note = behind < -40 ? ` (${w.name} indexes ${-behind} blocks behind your node: normal)` : '';
        return bad.length ? { status: FAIL, detail: bad.join('; ') } : { status: PASS, detail: `${w.name} block ${head} · your node ${mine}${cd}${note}${tried.length ? ' · ' + tried.join(' · ') : ''}` };
      }
      return { status: FAIL, detail: `no witness answered: ${tried.join(' · ')}${ek ? '' : ' · fix: chronos set ETHERSCAN_API_KEY (a second witness)'}` };
    },
  },
  'explorers': {
    title: 'every block explorer you can ask on Arbitrum One answers, and two of them agree on the chain head (lib/explorers.cjs)',
    async run(x) {
      // one head read from each usable explorer (keyless Blockscout instance and Routescan, plus the keyed Blockscout API
      // and Etherscan V2 when their keys are set), then the second route: two different explorers must agree within 240
      // blocks. One answer alone is reported as unconfirmed, never as a pass.
      const X = require('./explorers.cjs');
      const ex = new X.Explorers({ chain: 42161, get: x.get, fetchImpl: x.fetchImpl || fetch });
      const rows = await ex.probe(); const up = rows.filter((r) => r.ok); const asked = rows.filter((r) => r.asked);
      const line = rows.map((r) => (r.ok ? `${r.name} block ${r.head}` : r.asked ? `${r.name}: ${redact(r.why || '').slice(0, 60)}` : `${r.name} not asked (${r.why})`)).join(' · ');
      if (!asked.length) return { status: SKIP, detail: line };
      if (!up.length) return { status: FAIL, detail: `no explorer answered: ${line}` };
      if (up.length < 2) return { status: FAIL, detail: `only one explorer answered, so nothing confirms it: ${line} · fix: chronos set BLOCKSCOUT_API_KEY or chronos set ETHERSCAN_API_KEY (a second route)` };
      const heads = up.map((r) => r.head); const spread = Math.max(...heads) - Math.min(...heads);
      return spread <= 240 ? { status: PASS, detail: `${up.length} of ${rows.length} explorers answer and agree within ${spread} blocks: ${line}` } : { status: FAIL, detail: `explorers disagree by ${spread} blocks: ${line}` };
    },
  },
  // The free keyed providers (lib/endpoints.cjs FREE_KEYS that lib/explorers.cjs asks): with its key set, each answers
  // a read-only head on every chain it serves; OKLink's head is then held against the keyless Blockscout or Routescan
  // head (the second route). An absent key is SKIP with the one-line command that sets it, never a failure.
  'free-keys': {
    title: 'each free keyed provider you set (OKLink on Ethereum, Arbitrum One and Base; Helius on Solana) answers a fresh head, confirmed by a second explorer (lib/explorers.cjs)',
    async run(x) {
      const X = require('./explorers.cjs'); const good = [], bad = [], off = [];
      const has = (k) => !!String(x.get(k) || '').trim();
      if (!has('OKLINK_API_KEY')) off.push('OKLink off: chronos set OKLINK_API_KEY');
      else for (const chain of [42161, 8453, 1]) {
        const ex = new X.Explorers({ chain, get: x.get, fetchImpl: x.fetchImpl || fetch });
        const rows = await ex.probe(); const ok = rows.find((r) => r.id === 'oklink'); const other = rows.find((r) => r.ok && r.id !== 'oklink');
        if (!ok || !ok.ok) { bad.push(`OKLink ${X.CHAINS[chain]}: ${redact((ok && ok.why) || 'not asked').slice(0, 60)}`); continue; }
        if (!other) { bad.push(`OKLink ${X.CHAINS[chain]} block ${ok.head}, but no second explorer answered to confirm it`); continue; }
        if (Math.abs(ok.head - other.head) > 240) { bad.push(`OKLink ${X.CHAINS[chain]} block ${ok.head} disagrees with ${other.name} ${other.head}`); continue; }
        good.push(`OKLink ${X.CHAINS[chain]} block ${ok.head} (${other.name} ${other.head})`);
      }
      if (!has('HELIUS_API_KEY')) off.push('Helius off: chronos set HELIUS_API_KEY');
      else {
        const ex = new X.Explorers({ chain: X.SOLANA, get: x.get, fetchImpl: x.fetchImpl || fetch });
        const rows = await ex.probe(); const h = rows.find((r) => r.id === 'helius'); const p = rows.find((r) => r.ok && r.id !== 'helius');
        if (!h || !h.ok) bad.push(`Helius: ${redact((h && h.why) || 'not asked').slice(0, 60)}`);
        else if (p && Math.abs(h.head - p.head) > 600) bad.push(`Helius slot ${h.head} disagrees with ${p.name} ${p.head}`);
        else good.push(`Helius slot ${h.head}${p ? ` (${p.name} ${p.head})` : ' (no second Solana node answered)'}`);
      }
      const note = off.length ? ` · ${off.join(' · ')}` : '';
      if (!good.length && !bad.length) return { status: SKIP, detail: `no free key set${note}` };
      return bad.length ? { status: FAIL, detail: bad.join('; ') + note } : { status: PASS, detail: good.join(' · ') + note };
    },
  },
  'multicall3': {
    title: 'Multicall3 answers on the real chain',
    async run(x) {
      const B = require('./batch.cjs'); const p = await x.provider();
      if (!(await B.multicallAvailable(p))) return { status: FAIL, detail: 'no code at Multicall3 ' + B.MULTICALL3 };
      const b = new B.Batcher(p, { blockTag: 'latest', multicall: true });
      const I = new ethers.Interface(['function decimals() view returns (uint8)']);
      const [u, w] = await Promise.all([b.call(USDC, I.encodeFunctionData('decimals')), b.call(WETH, I.encodeFunctionData('decimals'))]);
      const d = [u, w].map((r) => (r.ok ? Number(I.decodeFunctionResult('decimals', r.data)[0]) : null));
      return d[0] === 6 && d[1] === 18 ? { status: PASS, detail: 'batched reads: USDC 6 decimals, WETH 18' } : { status: FAIL, detail: `batched reads returned ${d.join('/')}` };
    },
  },
  'aave-reads': {
    title: 'real Aave V3: premium, flash-loanable reserves, oracle, liquidity',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const a = await C.readAave(p, C.limiter ? C.limiter(4) : null);
      const flash = a.assets.filter((s) => s.flashEnabled && s.price8 > 0n && s.available !== null);
      const usdc = a.assets.find((s) => s.address === USDC.toLowerCase());
      if (!usdc || usdc.decimals !== 6) return { status: FAIL, detail: 'USDC reserve not read correctly' };
      return flash.length ? { status: PASS, detail: `premium ${a.premiumBps} bps · ${flash.length} flash-loanable reserves priced and with liquidity` } : { status: FAIL, detail: 'no flash-loanable reserve read' };
    },
  },
  'live-price-gate': {
    title: 'the live price gate on your RPC: Chainlink ETH/USD and USDC/USD fresh, sequencer up, Uniswap V3 TWAP and the Aave oracle agree',
    async run(x) {
      // the scan's own path: lib/live.cjs gateCall through a Multicall3 batcher pinned to one block, and the Aave oracle's
      // WETH price at that block (pool → addresses provider → price oracle, as lib/chain.cjs readAave resolves it)
      const PG = require('./livePriceGate.cjs'); const C = require('./chain.cjs'); const B = require('./batch.cjs');
      const p = await x.provider();
      const b = await p.getBlock('latest');
      const batcher = new B.Batcher(p, { blockTag: b.number, multicall: await B.multicallAvailable(p) });
      const one = async (to, sig, args = []) => { const I = new ethers.Interface([sig]); const fn = I.fragments[0].name; const r = await batcher.call(to, I.encodeFunctionData(fn, args)); if (!r.ok) throw new Error(`Aave ${fn} reverted`); return I.decodeFunctionResult(fn, r.data)[0]; };
      const ap = await one(C.AAVE_POOL, 'function ADDRESSES_PROVIDER() view returns (address)');
      const oracle = await one(ap, 'function getPriceOracle() view returns (address)');
      const weth8 = await one(oracle, 'function getAssetPrice(address) view returns (uint256)', [WETH]);
      try {
        const r = await PG.enforce({ call: require('./live.cjs').gateCall(batcher), block: b, aaveEthUsd: Number(weth8) / 1e8 });
        const eth = r.prices['ETH/USD'];
        return { status: PASS, detail: `block ${b.number} · ETH $${eth.price} (${eth.ageSec}s old) · TWAP ${r.divergenceBps.toFixed(1)} bps · Aave ${r.aaveDivergenceBps.toFixed(1)} bps from Chainlink` };
      } catch (e) { return { status: FAIL, detail: e.gate ? e.gate.reasons.join('; ').slice(0, 200) : redact(e.shortMessage || e.message).slice(0, 160) }; }
    },
  },
  'flash-lenders': {
    // The real counterpart of the scan's stubbed lender reads (test/lenders.test.cjs): the same lib/lenders.cjs table
    // fed from Arbitrum One through the scan's own Multicall3 batcher at one block. Balancer V3's vault holds USDC, the
    // Uniswap V3 WETH/USDC 0.05% pool (found through its factory) holds USDC, and the Uniswap V2 WETH/USDC pair has
    // reserves; each is then offered as a USDC lender by the table, with the fee the contract would repay.
    title: 'flash lenders on the real chain: Balancer V3 vault, a Uniswap V3 pool and a Uniswap V2 pair hold USDC and price as lenders',
    async run(x) {
      const B = require('./batch.cjs'); const LN = require('./lenders.cjs'); const p = await x.provider();
      const blk = await p.getBlock('latest');
      const b = new B.Batcher(p, { blockTag: blk.number, multicall: await B.multicallAvailable(p) });
      const I = new ethers.Interface(['function balanceOf(address) view returns (uint256)', 'function getPool(address,address,uint24) view returns (address)', 'function getPair(address,address) view returns (address)', 'function getReserves() view returns (uint112,uint112,uint32)']);
      const one = async (to, fn, args = []) => { const r = await b.call(to, I.encodeFunctionData(fn, args)); if (!r.ok) throw new Error(`${fn} reverted at ${to}`); return I.decodeFunctionResult(fn, r.data); };
      const ven = (id) => V.loadList().find((v) => v.id === id);
      try {
        const usdc = USDC.toLowerCase(); const weth = WETH.toLowerCase();
        const pool = String((await one(ven('uniswap_v3').factory, 'getPool', [WETH, USDC, 500]))[0]).toLowerCase();
        const pair = String((await one(ven('uniswap_v2').factory, 'getPair', [WETH, USDC]))[0]).toLowerCase();
        const [vaultBal, poolBal, res] = await Promise.all([one(USDC, 'balanceOf', [LN.BALANCER_V3_VAULT]), one(USDC, 'balanceOf', [pool]), one(pair, 'getReserves')]);
        const f3 = ven('uniswap_v3').factory.toLowerCase(); const f2 = ven('uniswap_v2').factory.toLowerCase();
        const deps = {
          premiumBps: 5, aave: { available: null, flashEnabled: true },
          contract: { kind: 3, version: '4.2.0', balancerV3Vault: LN.BALANCER_V3_VAULT, factories: { [f3]: { allowed: true, v2FeeBps: 0, lookup: 0 }, [f2]: { allowed: true, v2FeeBps: 30, lookup: 0 } } },
          balancerV3Flash: { id: 'balancer_v3', feeBps: 0, vault: LN.BALANCER_V3_VAULT, available: new Map([[usdc, BigInt(vaultBal[0])]]) },
          markets: [{ id: 'uv3', venueId: 'uniswap_v3', kind: 'v3', fee: 500, factory: f3, address: pool, pair: [weth, usdc] }, { id: 'uv2', venueId: 'uniswap_v2', kind: 'v2', factory: f2, address: pair, pair: [weth, usdc] }],
          states: new Map([['uv2', { r0: BigInt(res[0]), r1: BigInt(res[1]) }]]),
        };
        const t = LN.table({ asset: usdc, deps, poolBalance: () => BigInt(poolBal[0]) });
        const ids = t.map((l) => l.id);
        const want = ['balancer_v3', 'v3_pool_flash', 'v2_pair_flash'].filter((id) => !ids.includes(id));
        if (want.length) return { status: FAIL, detail: `block ${blk.number}: not offered as USDC lenders: ${want.join(', ')} (vault ${vaultBal[0]}, pool ${poolBal[0]}, pair reserves ${res[0]}/${res[1]})` };
        const usd = (v) => `$${(Number(v) / 1e6).toFixed(0)}`;
        return { status: PASS, detail: `block ${blk.number} · USDC lendable: Balancer V3 ${usd(vaultBal[0])} (0 bps) · Uniswap V3 0.05% pool ${usd(poolBal[0])} (5 bps) · Uniswap V2 pair ${usd(t.find((l) => l.id === 'v2_pair_flash').available)} (30 bps)` };
      } catch (e) { return { status: FAIL, detail: redact(e.shortMessage || e.message).slice(0, 160) }; }
    },
  },
  'venues-real': {
    title: 'every venue in venues.json is the real factory / quoter / router it claims',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const venues = V.loadDoc();
      const { report } = await C.validateVenues(p, venues, C.limiter ? C.limiter(4) : null);
      const bad = report.filter((r) => !r.ok);
      return bad.length ? { status: FAIL, detail: bad.map((r) => `${r.id}: ${r.why}`).join('; ') } : { status: PASS, detail: `${report.length} venues confirmed on chain (${report.filter((r) => r.executable).length} executable)` };
    },
  },
  'real-quote': {
    title: 'a real quote: 1000 USDC → WETH on Uniswap V3 0.05%',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const venues = V.loadList();
      const v = venues.find((y) => y.kind === 'v3' && y.quoter && /uni/i.test(y.id || y.name || ''));
      if (!v) return { status: FAIL, detail: 'no Uniswap V3 quoter in venues.json' };
      const q = new ethers.Contract(v.quoter, C.ABI.quoterV2, p);
      const r = await q.quoteExactInputSingle.staticCall({ tokenIn: USDC, tokenOut: WETH, amountIn: 1000n * 10n ** 6n, fee: 500, sqrtPriceLimitX96: 0n });
      const out = Number(ethers.formatUnits(r[0], 18));
      return out > 0 ? { status: PASS, detail: `1000 USDC → ${out.toFixed(5)} WETH (≈ $${(1000 / out).toFixed(2)} per ETH)` } : { status: FAIL, detail: 'quote returned 0' };
    },
  },
  'wss-feed': {
    title: 'your websocket node streams new Arbitrum blocks',
    async run(x) {
      const { BlockFeed, wssUrls } = require('./blockfeed.cjs');
      const urls = wssUrls(x.get);
      if (!urls.length) return { status: SKIP, detail: 'no wss url set: chronos set ARBITRUM_WSS_URL' };
      const got = await new Promise((resolve) => {
        const seen = [];
        const f = new BlockFeed({ urls, onBlock: (n) => { seen.push(n); if (seen.length >= 2) { f.stop(); resolve(seen); } } }).start();
        setTimeout(() => { f.stop(); resolve(seen); }, 20000);
      });
      return got.length >= 2 ? { status: PASS, detail: `blocks ${got[0]} → ${got[got.length - 1]} received live` } : { status: FAIL, detail: `${got.length} block(s) in 20 s` };
    },
  },
  'contract-deployed': {
    title: 'your deployed contract is the one the engine expects',
    async run(x) {
      const a = String(x.get('CHRONOS_FLASH_ARB_ADDRESS') || '').toLowerCase(); // lowercase: a wrong EIP-55 checksum must not break the read
      if (!isAddr(a)) return { status: SKIP, detail: isAddr(x.get('CONTRACT_ADDRESS')) ? `no Chronos contract yet (CONTRACT_ADDRESS ${x.get('CONTRACT_ADDRESS')} is not used unless it is one): chronos mainnet` : 'no contract address yet: chronos mainnet' };
      const p = await x.provider();
      if ((await p.getCode(a)) === '0x') return { status: FAIL, detail: 'no code at ' + a };
      const c = new ethers.Contract(a, ['function POOL() view returns (address)', 'function owner() view returns (address)', 'function paused() view returns (bool)'], p);
      const [pool, owner, paused] = await Promise.all([c.POOL(), c.owner(), c.paused()]);
      const C = require('./chain.cjs');
      if (pool.toLowerCase() !== C.AAVE_POOL.toLowerCase()) return { status: FAIL, detail: 'contract POOL() is not the real Aave pool' };
      const info = await require('./contractinfo.cjs').read(p, a);
      if ((info.kind === 2 || info.kind === 3) && info.vault && info.vault !== require('./live.cjs').BALANCER_VAULT.toLowerCase()) return { status: FAIL, detail: `contract v2 borrows from ${info.vault}, not the Balancer V2 vault` };
      // the zero-fee lenders are the edge: with none wired every loan pays Aave's 5 bps ($0.50 per $1,000), more than a
      // typical Arbitrum arbitrage earns (all 865 samples on 2026-11-25 paid it). Said loudly, not as a pass.
      const L = require('./live.cjs'); const zero = (info.kind === 2 || info.kind === 3) ? [info.vault && 'Balancer', info.morpho && L.MORPHO && info.morpho === L.MORPHO.toLowerCase() && 'Morpho', info.v4 && L.UNI_V4 && info.v4 === L.UNI_V4.toLowerCase() && 'Uniswap V4'].filter(Boolean) : [];
      if (!zero.length) return { status: FAIL, detail: `contract v${info.kind} has no zero-fee lender (Balancer, Morpho, Uniswap V4): every loan pays Aave 5 bps. ${info.kind === 1 ? 'Deploy contract v2.3: chronos deploy --v2' : 'Redeploy v2.3 with them: chronos deploy --v2'}` };
      return { status: PASS, detail: `contract v${info.kind} · zero-fee lenders: ${zero.join(', ')} · Aave pool wired · owner ${owner.slice(0, 8)}… · ${paused ? 'PAUSED' : 'not paused'}` };
    },
  },
  'contract-v2-probe': {
    title: 'contract v2 against the real Aave, Balancer, Uniswap/Sushi/Pancake (one eth_call, nothing sent)',
    async run(x) {
      const dir = path.join(ROOT, 'contracts', 'v2');
      if (!fs.existsSync(path.join(dir, 'ForkProbe.json'))) return { status: SKIP, detail: 'contract v2 is not in this release' };
      const { runV2Probe } = require('./v2probe.cjs');
      const checks = await runV2Probe(await x.provider(), dir);
      x.extra.v2 = checks;
      const bad = checks.filter((c) => !c.ok);
      return bad.length ? { status: FAIL, detail: `${checks.length - bad.length}/${checks.length}: failed ${bad.map((c) => c.name).join(', ')}` } : { status: PASS, detail: `${checks.length}/${checks.length} real-protocol checks pass` };
    },
  },
  'kms-signer': {
    title: 'the executor key is a real Cloud KMS HSM key',
    async run(x) {
      const k = x.get('CHRONOS_EXECUTOR_KMS_KEY');
      if (!k) return { status: SKIP, detail: 'no KMS key here (it runs on the cloud engine: cloud/gcp-setup.sh)' };
      const { KmsSigner } = require('./kms.cjs');
      try { const addr = await new KmsSigner(k).getAddress(); return { status: PASS, detail: `HSM key answers · address ${addr}` }; }
      catch (e) { return /metadata|ENOTFOUND|169\.254/.test(String(e.message)) ? { status: SKIP, detail: 'KMS signing only works on the cloud engine (no Google metadata server on this device)' } : { status: FAIL, detail: redact(e.message).slice(0, 140) }; }
    },
  },
  'executor-agent': {
    title: 'your executor key on this phone: the key agent is unlocked, signs as the executor, is an operator on your real contract with gas, and refuses anything but a trade',
    async run(x) {
      const KS = require('./keystore.cjs'); const KA = require('./keyagent.cjs');
      const dir = x.dataDir || require('./live.cjs').DATA;
      const ks = KS.executorAddress(dir);
      if (!ks) return { status: SKIP, detail: 'no executor keystore on this device (chronos executor import; or the Cloud KMS key on your cloud engine)' };
      const st = await KA.status(dir);
      if (!st) return { status: FAIL, detail: 'locked: the key agent is not running (a phone restart?): chronos executor unlock' };
      if (st.address.toLowerCase() !== ks.toLowerCase()) return { status: FAIL, detail: `the agent signs as ${st.address}, the keystore is ${ks}: chronos executor lock, then unlock` };
      const want = x.get('CHRONOS_EXECUTOR_ADDRESS');
      if (isAddr(want) && want.toLowerCase() !== ks.toLowerCase()) return { status: FAIL, detail: `CHRONOS_EXECUTOR_ADDRESS is ${want}, the keystore here is ${ks}` };
      const a = String(x.get('CHRONOS_FLASH_ARB_ADDRESS') || '').toLowerCase(); // lowercase: a wrong EIP-55 checksum must not break the read
      if (!isAddr(a)) return { status: SKIP, detail: 'no contract address yet: chronos mainnet' };
      if (st.contract.toLowerCase() !== a.toLowerCase()) return { status: FAIL, detail: `the agent was unlocked for contract ${st.contract}, yours is now ${a}: chronos executor lock, then unlock` };
      // the agent's own policy, on the real agent: a plain ETH transfer to your contract and a call to another address are refused
      const signer = new KA.AgentSigner(dir);
      for (const probe of [{ to: a, value: 1n, data: '0x' }, { to: '0x' + '0'.repeat(39) + '1', value: 0n, data: '0x' }]) {
        try { await signer.signTransaction({ type: 2, chainId: 42161n, nonce: 0, gasLimit: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 0n, ...probe }); return { status: FAIL, detail: 'the key agent signed a transaction that is not a trade: lock it now (chronos executor lock)' }; }
        catch (e) { if (!/refused by the key agent/.test(e.message)) return { status: FAIL, detail: 'policy probe: ' + redact(e.message).slice(0, 120) }; }
      }
      const p = await x.provider();
      const c = new ethers.Contract(a, ['function operators(address) view returns (bool)'], p);
      const [isOp, bal] = await Promise.all([c.operators(ks), p.getBalance(ks)]);
      if (!isOp) return { status: FAIL, detail: `${ks} is not an operator on ${a}: chronos deploy (owner, YES)` };
      const eth = Number(ethers.formatEther(bal));
      return { status: PASS, detail: `unlocked · signs as ${ks} · operator on your contract · ${eth.toFixed(5)} ETH for gas · ${st.signed} signed since unlock · transfer and foreign-address probes refused` };
    },
  },
  'drive-remote': {
    title: 'Google Drive through rclone answers (the key pull on update), and if not, why in words',
    async run(x) {
      const DP = require('./drivepull.cjs');
      const ready = await DP.remoteReady();
      if (!ready.ok) return { status: SKIP, detail: ready.why };
      const folder = x.get('CHRONOS_DRIVE_ENV_FOLDER');
      const { execFile } = require('child_process');
      const target = folder ? `gdrive:${String(folder).replace(/^\/+|\/+$/g, '')}` : 'gdrive:';
      const r = await new Promise((res) => execFile(ready.bin, ['lsf', target, '--max-depth', '1', '--fast-list', '--drive-skip-shortcuts'], { timeout: 60000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => res({ err, stdout: String(stdout || ''), stderr: String(stderr || '') })));
      if (!r.err) return { status: PASS, detail: `${target} answers · ${r.stdout.split('\n').filter(Boolean).length} item(s) at the top` };
      const e = DP.explain(r, 60000, folder);
      return { status: e.fatal ? FAIL : PASS, detail: e.why };
    },
  },
  'data-apis': {
    title: 'your 1inch and Etherscan API keys answer on Arbitrum One (read-only calls)',
    async run(x) {
      const C = require('./catalog.cjs'); const out = []; let bad = false;
      for (const k of ['ONEINCH_API_KEY', 'ETHERSCAN_API_KEY']) {
        const v = x.get(k); if (!v) continue;
        const r = await C.SECRETS.find((s) => s.key === k).test(v);
        out.push(`${k}: ${r.ok ? r.msg : 'FAILED · ' + r.msg}`); if (!r.ok) bad = true;
      }
      if (!out.length) return { status: SKIP, detail: 'neither is set (chronos set ONEINCH_API_KEY · chronos set ETHERSCAN_API_KEY)' };
      return { status: bad ? FAIL : PASS, detail: out.join(' · ') };
    },
  },
  'narrate-voice': {
    title: 'chronos narrate has a voice on this device (the speech engine answers; nothing is spoken by this check)',
    async run(x) {
      const V = require('./voice.cjs'); const b = V.backend(x.get);
      if (!b) return { status: SKIP, detail: 'no speech engine here: on the phone install the Termux:API app, then pkg install termux-api' };
      const e = V.engines(); if (b.bin === 'termux-tts-speak' && (!e || !e.length)) return { status: FAIL, detail: 'termux-tts-speak is installed but no voice engine answered: open the Termux:API app once and allow it' };
      return { status: PASS, detail: `${b.name}${e && e.length ? ` · engines: ${e.map((y) => y.name + (y.default ? ' (default)' : '')).join(', ')}` : ''}` };
    },
  },
  'aave-liquidation-sources': {
    // The claim is what chronos liquidations can really do: Arbitrum through Etherscan (its free plan covers the chain),
    // Base through Base's own node (the free plan refuses Base outright). Each pool answers with its addresses provider.
    title: 'chronos liquidations reads Aave V3 on Arbitrum One through Etherscan and on Base through its own node (each pool answers with its addresses provider)',
    async run(x) {
      const key = x.get('ETHERSCAN_API_KEY');
      const L = require('./liquidations.cjs'); const { ethers } = require('ethers'); const I = new ethers.Interface(['function ADDRESSES_PROVIDER() view returns (address)']);
      const out = []; let bad = false; let tried = 0;
      for (const c of Object.values(L.CHAINS)) {
        const viaEtherscan = c.etherscanFree !== false;
        if (viaEtherscan && !key) { out.push(`${c.name}: no ETHERSCAN_API_KEY (chronos set ETHERSCAN_API_KEY)`); continue; }
        tried++;
        try { const t = L.transportFor(c, { key, fetchImpl: x.fetchImpl || fetch, gapMs: 120, get: x.get }); const p = I.decodeFunctionResult('ADDRESSES_PROVIDER', await t.call(c.pool, I.encodeFunctionData('ADDRESSES_PROVIDER')))[0]; if (p === ethers.ZeroAddress) throw new Error('no provider'); out.push(`${c.name} pool answers through ${viaEtherscan ? 'Etherscan' : 'its own node'} (provider ${p.slice(0, 8)}…)`); }
        catch (e) { bad = true; out.push(`${c.name}: ${redact(e.message).slice(0, 80)}`); }
      }
      if (!tried) return { status: SKIP, detail: out.join(' · ') + ' · Base is free either way: chronos liquidations --base' };
      return { status: bad ? FAIL : PASS, detail: out.join(' · ') };
    },
  },
  'burst-nodes': {
    title: 'scan nodes (burst or fallback): every node in it answers as Arbitrum One through the fast-fail client (no retry on a limit, short timeout); which nodes are kept out and why',
    async run(x) {
      const FAN = require('./fan.cjs'); const PR = require('./providers.cjs');
      const mode = String(x.get('CHRONOS_SCAN_MODE') || 'burst').toLowerCase();
      if (mode === 'paced') return { status: SKIP, detail: 'CHRONOS_SCAN_MODE=paced: burst and fallback are off' };
      const send = x.get('ARB_RPC_URL') || x.get('RPC_URL') || x.get('ARBITRUM_RPC_URL');
      const m = FAN.members(PR.nodeEntries(x.get), x.get, send, mode === 'fallback' ? 'fallback' : String(x.get('CHRONOS_BURST_NODES') || 'free').toLowerCase());
      if (!m.members.length) return { status: SKIP, detail: 'no node can join the scan set: ' + (m.out.map((o) => `${o.key}: ${o.why}`).join('; ') || 'no https nodes') };
      const res = await Promise.all(m.members.map(async (e) => { const t0 = Date.now(); try { const id = BigInt(await FAN.fastProvider(e.url, { get: x.get }).send('eth_chainId', [])); return id === 42161n ? `${e.key} ✓ ${Date.now() - t0} ms` : `${e.key} ✗ chain ${id}`; } catch (err) { return `${e.key} ✗ ${redact(err.shortMessage || err.message).slice(0, 50)}`; } }));
      const bad = res.filter((r) => r.includes('✗'));
      return { status: bad.length === res.length ? FAIL : PASS, detail: `${res.join(' · ')}${m.out.length ? ' · kept out: ' + m.out.map((o) => o.key).join(', ') : ''}${bad.length && bad.length < res.length ? ' (a failing node only cools down; the others carry the scan)' : ''}` };
    },
  },
  'sequencer-feed': {
    title: 'Arbitrum\'s sequencer feed opens without a key and its frames decode to real transactions (the free scan trigger)',
    async run(x) {
      const SF = require('./seqfeed.cjs');
      if (String(x.get('CHRONOS_SEQUENCER_FEED') || '').toLowerCase() === 'off') return { status: SKIP, detail: 'CHRONOS_SEQUENCER_FEED=off: scans stay on the timer' };
      if (!SF.available()) return { status: SKIP, detail: 'no websocket client on this device' };
      const out = await new Promise((resolve) => {
        const f = new SF.SeqFeed({ url: x.get('CHRONOS_FEED_URL') || SF.DEFAULT_URL, pools: [], onBlock: () => {}, log: () => {} }).start();
        let block = null; const s0 = f.status();
        const done = () => { clearInterval(tick); clearTimeout(end); const s = f.status(); f.stop(); resolve({ frames: s.frames, txs: s.txs, openMs: s.openMs, why: s.why, block: block || s.lastBlock }); };
        f.onBlock = (n) => { block = n; };
        const tick = setInterval(() => { const s = f.status(); if (s.frames >= 2 || s.txs >= 5) done(); }, 200);
        const end = setTimeout(done, 20000);
        void s0;
      });
      if (!out.frames) return { status: FAIL, detail: `no frame in 20 s${out.why ? ` (${out.why})` : ''}: the feed may have moved (chronos set CHRONOS_FEED_URL)` };
      return out.txs
        ? { status: PASS, detail: `opened in ${out.openMs} ms · ${out.frames} frames · ${out.txs} transactions decoded · sequencer block ${out.block}` }
        : { status: FAIL, detail: `${out.frames} frame(s) but no transaction decoded: the batch format changed (lib/seqfeed.cjs)` };
    },
  },
  'sequencer-endpoint': {
    title: 'Arbitrum One\'s direct sequencer endpoint answers from here (EXEC_SEQUENCER_SUBMIT): eth_chainId only, refused as documented or 42161; no transaction is sent',
    async run() {
      const SQ = require('./seqsubmit.cjs');
      const p = await SQ.probe();
      return p.reachable ? { status: PASS, detail: `${p.detail} (${SQ.SOURCES.endpoint})` } : { status: FAIL, detail: `${p.detail}: the documented endpoint ${SQ.SEQUENCER_URL} did not answer; leave EXEC_SEQUENCER_SUBMIT off` };
    },
  },
  'pga-fee-history': {
    title: 'your node reports recent priority fees (eth_feeHistory) fresh enough for the PGA bid (EXEC_PGA_BID); read-only',
    async run(x) {
      const PGA = require('./pgabid.cjs');
      const p = await x.provider();
      const latest = Number(BigInt(await p.send('eth_blockNumber', [])));
      try {
        const r = await PGA.readRivalTip(p, { percentile: PGA.percentileFrom(x.get), latestBlock: latest });
        return { status: PASS, detail: `p${PGA.percentileFrom(x.get)} priority fee over the last ${PGA.BLOCKS} blocks: up to ${r.rivalTipPerGas} wei per gas · history ends at block ${r.lastBlock}, head ${latest}` };
      } catch (e) { return { status: FAIL, detail: redact(e.message).slice(0, 160) + ': leave EXEC_PGA_BID off on this node' }; }
    },
  },
  'device-service': {
    title: 'your release service (Supabase) knows this device',
    async run() {
      try { const s = await require('./device.cjs').status(); return s.status === 'approved' ? { status: PASS, detail: `approved · pairing code ${s.code}` } : { status: FAIL, detail: `device is ${s.status}: approve it in the portal → Devices` }; }
      catch (e) { return { status: FAIL, detail: e.status === 403 ? 'not enrolled: chronos device' : 'release service not reachable: ' + redact(e.message).slice(0, 80) }; }
    },
  },
  'phone-notify': {
    title: 'a real notification reaches this phone',
    async run() {
      const { onPath } = require('./notify.cjs');
      if (!onPath('termux-notification')) return { status: SKIP, detail: 'termux-notification not installed (pkg install termux-api, plus the Termux:API app)' };
      const r = require('child_process').spawnSync('termux-notification', ['--id', 'chronos-verify', '--title', 'Chronos verify-real', '--content', 'Notifications work.'], { timeout: 15000 });
      return r.status === 0 ? { status: PASS, detail: 'sent: look for "Chronos verify-real" on your phone' } : { status: FAIL, detail: `termux-notification exited ${r.status}` };
    },
  },
  'alert-webhook': {
    title: 'your alert webhook accepts a signed event',
    async run(x) {
      const url = require('./hookurl.cjs').effective(x.get, 'CHRONOS_ALERT_WEBHOOK_URL');
      if (!url) return { status: SKIP, detail: 'turned off (CHRONOS_ALERT_WEBHOOK_URL=off)' };
      const send = require('./webhook.cjs').createWebhook({ url, secret: x.get('CHRONOS_ALERT_WEBHOOK_SECRET') || null, minGapMs: 0 });
      if (!send) return { status: FAIL, detail: 'webhook url must be https' };
      const r = await send('verify', { message: 'chronos verify-real test event' });
      return r.status >= 200 && r.status < 300 ? { status: PASS, detail: `HTTP ${r.status}` } : { status: FAIL, detail: r.status ? `HTTP ${r.status}` : 'not reachable' };
    },
  },
  'notify-webhook': {
    title: 'your alert notifications webhook (CHRONOS_WEBHOOK_URL) accepts a message',
    async run(x) {
      const HU = require('./hookurl.cjs'); const url = HU.effective(x.get, 'CHRONOS_WEBHOOK_URL');
      if (!url) return { status: SKIP, detail: 'turned off (CHRONOS_WEBHOOK_URL=off)' };
      if (!/^https:\/\//.test(url)) return { status: FAIL, detail: 'must be https' };
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10000);
      try {
        const body = JSON.stringify({ content: 'Chronos verify-real: notifications work.', text: 'Chronos verify-real: notifications work.', title: 'Chronos verify-real', message: 'notifications work', level: 'info', kind: 'verify', channel: 'notify' });
        const r = await fetch(url, { method: 'POST', headers: HU.headersFor(url, body), body, signal: ac.signal });
        return r.ok ? { status: PASS, detail: `HTTP ${r.status}: look for "Chronos verify-real" where this webhook posts` } : { status: FAIL, detail: `HTTP ${r.status}` };
      } catch (_) { return { status: FAIL, detail: 'not reachable' }; } finally { clearTimeout(t); }
    },
  },
  'portal-backend': {
    title: 'your portal database: every table it uses exists and a signed-out visitor can read none of it',
    async run(x) {
      // the key is the first question: a refused key makes every table answer the same 401 "Invalid API key", which
      // reads as 21 broken tables when not one of them was really asked. Say so once, name the key, count it as not run.
      const { explicit, key } = portalKeyFor(x);
      const probe = await keyProbe(key, x && x.fetchImpl);
      if (probe.refused) return { status: SKIP, detail: refusedKey(explicit, probe.status, probe.why, 'tables') };
      const bad = [];
      for (const t of PORTAL_TABLES) {
        const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10000);
        try {
          const r = await fetch(`${portalUrl()}/rest/v1/${t}?select=*&limit=1`, { headers: { apikey: key }, signal: ac.signal });
          const body = await r.text(); let j = null; try { j = JSON.parse(body); } catch (_) { /* not json */ }
          if (r.status === 200 && Array.isArray(j) && j.length === 0) continue;               // allowed to ask, sees nothing
          if ((r.status === 401 || r.status === 403) && /42501|permission denied/i.test(body)) continue; // refused outright
          bad.push(r.status === 200 ? `${t}: a signed-out visitor can read rows` : /PGRST205|42P01|does not exist/.test(body) ? `${t}: table missing` : `${t}: HTTP ${r.status}`);
        } catch (e) { bad.push(`${t}: ${e.name === 'AbortError' ? 'timed out' : 'not reachable'}`); }
        finally { clearTimeout(timer); }
      }
      return bad.length ? { status: FAIL, detail: bad.join('; ') } : { status: PASS, detail: `${PORTAL_TABLES.length} tables present, all closed to signed-out visitors` };
    },
  },
  'balance-nodes': {
    title: 'chronos balances reaches Arbitrum One, Base and Ethereum: each node it uses answers as its own chain with a current block',
    async run(x) {
      const B = require('./walletbalances.cjs'); const ok = [], bad = [];
      for (const n of B.NETS) {
        const node = B.nodeFor(n, x.get); const p = require('./chain.cjs').fixedProvider(node.url, { chainId: n.chainId, timeoutMs: 20000 });
        try {
          const [cid, b] = await Promise.all([p.send('eth_chainId', []), p.getBlock('latest')]); const age = Math.round(Date.now() / 1000 - Number(b.timestamp));
          if (Number(BigInt(cid)) !== n.chainId) bad.push(`${n.name}: ${node.from} answers as chain ${Number(BigInt(cid))}`); else if (age > 300) bad.push(`${n.name}: ${node.from} is ${age}s behind`); else ok.push(`${n.name} ${b.number} (${node.from})`);
        } catch (e) { bad.push(`${n.name}: ${node.from} did not answer (${redact(e.shortMessage || e.message).slice(0, 80)}) · chronos set ${n.keys[0]} https://…`); } finally { p.destroy(); }
      }
      return bad.length ? { status: FAIL, detail: bad.join('; ') } : { status: PASS, detail: ok.join(' · ') };
    },
  },
  'study-source': {
    title: 'chronos study can read Arbitrum One through Etherscan: winner 0xd3248f… comes back (receipt, transaction, block) and is classified as arbitrage; WETH\'s Aave price feed has rounds to price at a block',
    async run(x) {
      const key = x.get('ETHERSCAN_API_KEY'); if (!key) return { status: SKIP, detail: 'no ETHERSCAN_API_KEY (chronos set ETHERSCAN_API_KEY)' };
      const venues = require('./venues.cjs').loadList();
      const r = await require('./study.cjs').sourceCheck({ key, fetchImpl: x.fetchImpl || fetch, venues });
      return { status: r.ok ? PASS : FAIL, detail: redact(r.detail).slice(0, 300) };
    },
  },
  'portal-grants': {
    title: 'every table and view server/schema.sql revokes from anon is closed to a signed-out visitor in the deployed database',
    async run(x) {
      // the grants, not the rows: portal-backend asks whether a table answers at all; this asks each relation the
      // schema itself lists, so a view added to server/schema.sql is compared without anyone remembering it here
      const G = require('./grants.cjs');
      const { explicit, key } = portalKeyFor(x);
      const probe = await keyProbe(key, x && x.fetchImpl);
      if (probe.refused) return { status: SKIP, detail: refusedKey(explicit, probe.status, probe.why, 'grants') };
      const exp = G.expected();
      const rows = await G.probe({ url: portalUrl(), key, fetchImpl: (x && x.fetchImpl) || fetch, relations: exp.relations });
      const d = G.differences(exp, rows);
      // the console shows the last answer, and the block goes next to it as a file to paste (data/live/grants.sql)
      const done = (r) => { if (x && x.dataDir) G.save(x.dataDir, r, G.sql(d, exp)); return r; };
      const bad = G.report(d, exp).filter((l) => !/^could not be asked/.test(l));
      // the statements a leak prints come from server/schema.sql itself, one per line, ready for the SQL editor
      if (bad.length) return done({ status: FAIL, detail: bad.join('\n') });
      if (d.unknown.length) return done({ status: SKIP, detail: `${d.unknown.length} of ${d.relations} relations could not be asked: ${d.unknown.join('; ')}` });
      return done({ status: PASS, detail: `${d.relations} tables and views from server/schema.sql: each revokes anon, and a signed-out visitor may select none of them` });
    },
  },
  'relay-realtime': {
    title: 'the price-move relay: your Supabase Realtime accepts a listener on topic chronos-pool-moves (what every engine joins)',
    async run(x) {
      const RL = require('./relay.cjs');
      const { explicit, key } = portalKeyFor(x);
      const url = RL.realtimeUrl(portalUrl().replace(/\/?$/, '/'), key);
      if (!url) return { status: SKIP, detail: 'not a supabase.co project url' };
      // the key is asked first: a refused key never joins the topic, and the 15 s of silence that follows reads as a
      // dead relay when nothing about the relay was really asked
      const probe = await keyProbe(key, x && x.fetchImpl);
      if (probe.refused) return { status: SKIP, detail: refusedKey(explicit, probe.status, probe.why, 'relay topic') };
      return await new Promise((resolve) => {
        let done = false; const finish = (r) => { if (!done) { done = true; clearTimeout(t); l.stop(); resolve(r); } };
        const t = setTimeout(() => finish({ status: FAIL, detail: l.why ? `no join within 15 s (${l.why})` : 'no join within 15 s' }), 15000);
        const l = new RL.Listener({ url, onPools: () => {}, log: () => finish({ status: PASS, detail: 'joined chronos-pool-moves: engines receive pool moves' }) }).start();
        if (!l.WS) finish({ status: SKIP, detail: 'no websocket client on this device' });
      });
    },
  },
  'ai-agent': {
    title: 'your OpenRouter key and model are accepted (key status only: no completion is billed)',
    async run(x) {
      const key = x.get('OPENROUTER_API_KEY');
      if (!key) return { status: SKIP, detail: 'AI agent off: chronos set OPENROUTER_API_KEY (the model is chosen for you)' };
      const am = await require('./agentmodel.cjs').resolve(x.get, x.dataDir || require('./live.cjs').DATA);
      if (!am) return { status: FAIL, detail: 'OpenRouter model list not reachable' };
      const model = am.model;
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10000);
      try {
        const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${key}` }, signal: ac.signal });
        if (r.status !== 200) return { status: FAIL, detail: `key refused: HTTP ${r.status}` };
        const m = await fetch('https://openrouter.ai/api/v1/models', { signal: ac.signal }).then((y) => y.json());
        const found = (m.data || []).some((y) => y.id === model);
        return found ? { status: PASS, detail: `key accepted · model ${model} exists${am.chosen ? ' (newest Claude Sonnet, chosen for you)' : ''}` } : { status: FAIL, detail: `model ${model} is not offered by OpenRouter` };
      } finally { clearTimeout(t); }
    },
  },
  // contract v3 3.3.0 and FlashLiquidatorV2 stand-ins (test/mocks/V33Mocks.sol) against the real systems: lib/v3real.cjs
  'curve-crypto-real': {
    title: 'Curve crypto pools on Arbitrum One answer the uint256-index family contract v3 3.3.0 calls (coins(uint256), get_dy(uint256,…)) and refuse the stable int128 one (reads only)',
    async run(x) {
      const R = require('./v3real.cjs');
      const r = await R.curveCryptoCheck(await x.provider(), R.CURVE_CRYPTO_FACTORIES.arbitrum);
      return r.ok ? { status: PASS, detail: r.rows.join(' · ') } : { status: FAIL, detail: r.why };
    },
  },
  'v4-pools-real': {
    title: 'the Uniswap V4 PoolManager on Arbitrum One: a real pool key hashes to its PoolId and extsload finds its price, as contract v3 checks before a V4 leg (reads only)',
    async run(x) {
      const R = require('./v3real.cjs');
      const r = await R.v4PoolCheck(await x.provider(), R.v4Manager());
      if (r.skip) return { status: SKIP, detail: r.detail };
      return r.ok ? { status: PASS, detail: r.detail } : { status: FAIL, detail: r.detail };
    },
  },
  'legacy-router-real': {
    title: 'every executable Uniswap-V3-style router in venues.json has the 8-field exactInputSingle contract v3 sends for Dex 0 and Dex 6 (UniV3RouterLegacy) (reads only)',
    async run(x) {
      const r = await require('./v3real.cjs').legacyRouterCheck(await x.provider());
      return r.ok ? { status: PASS, detail: r.rows.join(' · ') } : { status: FAIL, detail: r.why };
    },
  },
  'liquidator-v2-real': {
    title: 'the real Aave V3 pool, its oracle and SwapRouter02 on Arbitrum One have what FlashLiquidatorV2 calls: flashLoanSimple, liquidationCall, a small premium, USDC and WETH prices, exactInput and multicall(deadline) (reads only)',
    async run(x) {
      const R = require('./v3real.cjs'); const N = require('./networks.cjs').NETWORKS.arbitrum;
      const r = await R.liquidatorCheck(await x.provider(), { pool: N.aavePool, router: N.uniswapV3Router, assets: [R.ARB_USDC, N.weth] });
      return r.ok ? { status: PASS, detail: r.rows.join(' · ') } : { status: FAIL, detail: r.why };
    },
  },
  'uniswapx-orders': {
    // the real counterpart of test/fixtures/uniswapx-orders.json (UNVERIFIED stand-in built from the documented schema)
    title: 'chronos uniswapx reads Uniswap\'s Trading API for real: GET /v1/orders (open Dutch_V3) answers with the documented schema (requestId, orders[] with encodedOrder, signature, nonce, orderId, orderStatus, chainId, type); each Arbitrum order decodes as a V3DutchOrder on the documented reactor',
    async run(x) {
      const key = x.get('UNISWAP_API_KEY'); if (!key) return { status: SKIP, detail: 'no UNISWAP_API_KEY (chronos set UNISWAP_API_KEY)' };
      const U = require('./uniswapx.cjs');
      try {
        const r = await U.fetchOpen({ key, fetchImpl: x.fetchImpl || fetch, pages: 1 });
        const bad = r.orders.map((o) => ({ o, c: U.checkOrder(o) })).filter((y) => y.c.skip);
        const detail = `${r.seen} open order(s) in 1 request · ${r.orders.length} Dutch_V3 on Arbitrum One · ${r.malformed.length} without the documented fields · ${bad.length} that do not decode on ${U.REACTOR.slice(0, 10)}…${bad.length ? ` (${bad[0].c.skip})` : ''}`;
        return { status: r.malformed.length || bad.length ? FAIL : PASS, detail: redact(detail) + (r.seen ? '' : ' · no open order right now: only the envelope was checked, run it again later for an order') };
      } catch (e) {
        if (e instanceof U.Refusal) return { status: e.kind === 'network' ? SKIP : FAIL, detail: `${e.message} · fix: ${e.fix}` };
        throw e;
      }
    },
  },
  'uniswapx-fills': {
    title: 'chronos uniswapx reads the UniswapX V3DutchOrderReactor on Arbitrum One through Etherscan: the reactor emits Fill(orderHash, filler, swapper, nonce) logs in the last day',
    async run(x) {
      const key = x.get('ETHERSCAN_API_KEY'); if (!key) return { status: SKIP, detail: 'no ETHERSCAN_API_KEY (chronos set ETHERSCAN_API_KEY)' };
      const U = require('./uniswapx.cjs');
      try {
        const h = await U.history({ key, days: 1, fetchImpl: x.fetchImpl || fetch });
        return { status: h.fills > 0 ? PASS : FAIL, detail: h.fills > 0 ? `${h.fills} Fill logs in the last day by ${h.fillers} filler(s) (blocks ${h.from}–${h.to})` : `no Fill log on ${U.REACTOR} in the last day: the reactor may have moved; check the UniswapX deployments page and run chronos assist` };
      } catch (e) {
        if (e instanceof U.Refusal) return { status: FAIL, detail: `${e.message} · fix: ${e.fix}` };
        throw e;
      }
    },
  },
  'screen-sizes': {
    title: 'multi-size screening on the real chain: 1 USDC → WETH leg quoted at every screen size in one batch, at one block',
    async run(x) {
      // the scan's own path (lib/chain.cjs makeQuoter → lib/batch.cjs Batcher → Multicall3) at your screen sizes:
      // every size answers, more in gives more out, and out per unit falls as the size grows (price impact). The
      // stand-ins in test/screen.test.cjs (fakeSizedPools, fakeMulticallNode) answer with the same shape.
      const C = require('./chain.cjs'); const B = require('./batch.cjs'); const SC = require('./screen.cjs'); const p = await x.provider();
      const v = V.loadList().find((y) => y.kind === 'v3' && y.quoter && /uni/i.test(y.id || y.name || ''));
      if (!v) return { status: FAIL, detail: 'no Uniswap V3 quoter in venues.json' };
      const list = (k) => String((x.get && x.get(k)) || '').split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0);
      const ladder = list('SIZE_LADDER_USD');
      const sizes = SC.screenSizes({ SIZE_LADDER_USD: ladder.length ? ladder : [200, 500, 1000], SCREEN_SIZE_USD: Number((x.get && x.get('SCREEN_SIZE_USD')) || 1000), SCREEN_SIZES_USD: list('SCREEN_SIZES_USD') });
      if (sizes.length < 2) return { status: FAIL, detail: `screen sizes ${sizes.join(',') || 'none'}: fewer than two, nothing to compare` };
      const blk = await p.getBlockNumber();
      const stats = { batches: 0, calls: 0, fallbacks: 0, rpc: 0 }; const counter = { n: 0, fail: 0 };
      const q = C.makeQuoter(p, counter, new B.Batcher(p, { blockTag: blk, multicall: await B.multicallAvailable(p), stats }));
      const m = { id: 'verify:uni-500', kind: 'v3', quoter: v.quoter, fee: 500, pair: [WETH, USDC] };
      const amts = sizes.map((s) => BigInt(Math.round(s)) * 10n ** 6n); // USDC is $1 a unit (6 decimals): sizes in whole USD
      const outs = await Promise.all(amts.map((a) => q(m, USDC, WETH, a)));
      if (outs.some((o) => !(typeof o === 'bigint' && o > 0n))) return { status: FAIL, detail: `block ${blk}: no quote at ${sizes.filter((_, i) => !(outs[i] > 0n)).map((s) => '$' + s).join(', ')}` };
      for (let i = 1; i < outs.length; i++) {
        if (!(outs[i] > outs[i - 1])) return { status: FAIL, detail: `block ${blk}: $${sizes[i]} gave no more WETH than $${sizes[i - 1]}` };
        if (outs[i] * amts[i - 1] > outs[i - 1] * amts[i]) return { status: FAIL, detail: `block ${blk}: WETH per USDC rose from $${sizes[i - 1]} to $${sizes[i]} (no price impact: not a real pool answer)` };
      }
      return { status: PASS, detail: `block ${blk} · ${sizes.length} sizes ($${sizes.join(', $')}) quoted in ${stats.rpc} request(s) · ${counter.n} quote(s) · out per unit falls with size` };
    },
  },
  // Uniswap V4 quote-only pools (lib/v4.cjs): the stand-ins in test/v4quote.test.cjs (fakeV4Chain, the recorded
  // fixture v4-arb-weth-usdc-500.json) play the PoolManager, StateView and V4Quoter. This asks the real ones: the three
  // addresses from venues.json (taken from Uniswap's v4 deployments page) must hold code and point back at the
  // PoolManager, and at ONE block a real V4Quoter quote, both ways, must equal the local StateView estimate within the
  // pool's own swap fee. eth_call only: the quoter is not a view function and nothing is sent.
  'v4-quote': {
    title: 'Uniswap V4 on Arbitrum One: the PoolManager, StateView and V4Quoter addresses check out, and a real V4Quoter quote (WETH/USDC 0.05%, both ways) equals the local StateView estimate within the pool fee',
    async run(x) {
      const V4 = require('./v4.cjs');
      const v = V.loadList().find((y) => y.id === 'uniswap_v4');
      if (!v || !v.stateView || !v.quoter) return { status: FAIL, detail: 'venues.json has no uniswap_v4 entry with stateView and quoter' };
      const p = await x.provider();
      const chk = await V4.checkAddresses(p, v);
      if (!chk.ok) return { status: FAIL, detail: chk.why };
      const block = await p.getBlockNumber();
      const { Batcher } = require('./batch.cjs');
      const b = new Batcher(p, { blockTag: block, multicall: true });
      const key = { currency0: WETH, currency1: USDC, fee: 500, tickSpacing: 10, hooks: V4.ZERO };
      const rows = await V4.quoteVsState({ call: (to, data) => b.call(to, data), venue: v, key, amounts: [{ zeroForOne: true, amountIn: 10n ** 16n }, { zeroForOne: false, amountIn: 10n ** 7n }] });
      const show = (r) => `${r.zeroForOne ? '0.01 WETH→USDC' : '10 USDC→WETH'}: quoter ${r.real === null ? 'no answer' : String(r.real)}, local ${r.local === null ? 'none' : String(r.local)}, fee ${r.feePips ?? '?'} pips`;
      const bad = rows.filter((r) => !r.ok);
      return bad.length ? { status: FAIL, detail: `block ${block}: ${bad.map(show).join('; ')}` } : { status: PASS, detail: `block ${block}: ${rows.map(show).join('; ')}` };
    },
  },
};

/** runs the checks (all, or `only`) against the real systems and records the result in data/live/realcheck.json */
async function verifyReal({ envFile, only = null, log = () => {}, dataDir = null } = {}) {
  const { parseEnvFile } = require('./config.cjs');
  const env = envFile ? parseEnvFile(envFile) : {};
  const get = (k) => (process.env[k] !== undefined ? process.env[k] : env[k]);
  let prov = null;
  const x = {
    get, extra: {}, dataDir,
    async provider() {
      if (prov) return prov;
      const { loadConfig } = require('./config.cjs');
      const cfg = loadConfig(envFile);
      if (!cfg.rpcUrl) throw new Error('no RPC url in .env: chronos setup');
      prov = await require('./chain.cjs').connect(cfg);
      return prov;
    },
  };
  const results = [];
  for (const [id, c] of Object.entries(CHECKS)) {
    if (only && !only.includes(id)) continue;
    let r;
    try { r = await c.run(x); } catch (e) { r = { status: FAIL, detail: redact(e.shortMessage || e.message || String(e)).slice(0, 160) }; }
    results.push({ id, title: c.title, ...r });
    log(results[results.length - 1]);
  }
  const out = { at: new Date().toISOString(), results, v2: x.extra.v2 || null };
  if (dataDir) { try { fs.mkdirSync(path.join(dataDir, 'live'), { recursive: true }); fs.writeFileSync(path.join(dataDir, 'live', 'realcheck.json'), JSON.stringify(out, null, 2), { mode: 0o600 }); } catch (_) { /* best effort */ } }
  return out;
}

module.exports = { CHECKS, verifyReal, PASS, FAIL, SKIP, PORTAL_TABLES, PORTAL_KEY };
