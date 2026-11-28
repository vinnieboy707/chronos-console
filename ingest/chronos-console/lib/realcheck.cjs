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

const ROOT = path.join(__dirname, '..');
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const WETH = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1';
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || '');
const PASS = 'pass', FAIL = 'fail', SKIP = 'not run';
// every table the portal page uses (portal/counterparts.json; its render test checks the two lists match)
const PORTAL_TABLES = ['agent_events', 'approvals', 'balances_verified', 'chain_policies', 'chain_trades', 'competitors', 'devices', 'executions', 'heartbeats', 'mainnet_progress', 'opportunities', 'payouts', 'pool_moves', 'profit_gap', 'releases', 'reports', 'revenue_entries', 'route_insights', 'route_stats', 'shadow_runs', 'venue_usage'];
// the portal's public values (the page ships them; row-level security, not secrecy, protects the data)
const portalUrl = () => process.env.CHRONOS_PORTAL_SUPABASE_URL || 'https://qpjbikkfkpzywyzanrgv.supabase.co';
const PORTAL_KEY = 'sb_publishable_nDPXYh455bf-U7Usq8OV8g_UTkgh1qp';
const portalKey = () => process.env.CHRONOS_PORTAL_PUBLISHABLE_KEY || PORTAL_KEY;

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
  'node-plans': {
    title: 'each node\'s provider and plan are known, it answers within its plan, and the scanning node is paced to fit it (lib/providers.cjs)',
    async run(x) {
      const PR = require('./providers.cjs');
      const nodes = PR.nodeEntries(x.get); if (!nodes.length) return { status: SKIP, detail: 'no https node set' };
      const out = [], bad = [];
      for (const n of nodes) {
        const f = PR.profile(n.url, x.get);
        try {
          // one JSON-RPC batch of 2 (inside every plan's cap) proves the provider accepts batches the way Chronos sends them
          const r = await fetch(n.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }]), signal: AbortSignal.timeout(10000) });
          const txt = await r.text();
          if (r.status === 429 || PR.isLimitError(txt)) { bad.push(`${n.key} (${f.name}${f.plan ? ' ' + f.plan : ''}): at its plan limit now (${r.status})`); continue; }
          const j = JSON.parse(txt); const id = Array.isArray(j) ? j.find((y) => y.id === 1) : null;
          if (!id || BigInt(id.result) !== 42161n) { bad.push(`${n.key}: batch not answered as Arbitrum One`); continue; }
          out.push(`${n.key} ${f.name}${f.plan ? ' ' + f.plan : ''}`);
        } catch (e) { bad.push(`${n.key}: ${redact(e.message).slice(0, 50)}`); }
      }
      const prim = PR.rankForScanning(nodes, x.get)[0];
      const iv = PR.minScanInterval(prim.url, x.get, 236);
      const pace = iv ? ` · scanning node ${prim.key} is paced to one scan per ${iv} s or more (its plan)` : ` · scanning node ${prim.key} has no published limit`;
      return bad.length ? { status: FAIL, detail: bad.join('; ') + pace } : { status: PASS, detail: out.join(', ') + pace };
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
        if (/^0x[0-9a-fA-F]{40}$/.test(c || '')) { let isC = null; try { isC = await w.contract(c); } catch (_) { isC = null; } if (isC === false) bad.push(`${w.name} does not see a contract at ${c}`); else if (isC) cd = ' · your contract seen'; }
        const note = behind < -40 ? ` (${w.name} indexes ${-behind} blocks behind your node: normal)` : '';
        return bad.length ? { status: FAIL, detail: bad.join('; ') } : { status: PASS, detail: `${w.name} block ${head} · your node ${mine}${cd}${note}${tried.length ? ' · ' + tried.join(' · ') : ''}` };
      }
      return { status: FAIL, detail: `no witness answered: ${tried.join(' · ')}${ek ? '' : ' · fix: chronos set ETHERSCAN_API_KEY (a second witness)'}` };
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
  'venues-real': {
    title: 'every venue in venues.json is the real factory / quoter / router it claims',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const venues = JSON.parse(fs.readFileSync(process.env.CHRONOS_VENUES_FILE || path.join(ROOT, 'venues.json'), 'utf8'));
      const { report } = await C.validateVenues(p, venues, C.limiter ? C.limiter(4) : null);
      const bad = report.filter((r) => !r.ok);
      return bad.length ? { status: FAIL, detail: bad.map((r) => `${r.id}: ${r.why}`).join('; ') } : { status: PASS, detail: `${report.length} venues confirmed on chain (${report.filter((r) => r.executable).length} executable)` };
    },
  },
  'real-quote': {
    title: 'a real quote: 1000 USDC → WETH on Uniswap V3 0.05%',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const venues = JSON.parse(fs.readFileSync(process.env.CHRONOS_VENUES_FILE || path.join(ROOT, 'venues.json'), 'utf8'));
      const v = venues.venues.find((y) => y.kind === 'v3' && y.quoter && /uni/i.test(y.id || y.name || ''));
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
