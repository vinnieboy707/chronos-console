'use strict';
// The real counterpart of every stand-in in the test suite. The tests use local stand-ins (a local chain, test
// contracts, fake KMS / sync / notification / webhook endpoints) so they can prove failure handling that the real
// systems cannot be made to produce on demand. Each stand-in is listed in test/counterparts.json with the check below
// that exercises the SAME behaviour against the real system, and `chronos verify-real` runs them all. A check that
// cannot run here (nothing configured, or it belongs to the cloud engine) says so and is never counted as a pass.
// Read-only on chain: nothing is signed or sent. The only outward actions are a test notification on this phone, a
// signed "verify" event to your webhook, a device status request to your release service, and a device-signed ping
// to your portal function (portal-deployed; it never tries a passcode, so it can never lock you out).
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
  'backup-nodes': {
    title: 'every other Arbitrum node you set is Arbitrum One and current (failover and balance checks use them)',
    async run(x) {
      const keys = ['ARB_RPC_URL_2', 'ARB_RPC_URL_3', 'ARB_RPC_URL_4', 'ARB_RPC_URL_5', 'ARBITRUM_RPC_URL', 'RPC_URL', 'ALCHEMY_RPC_URL'].filter((k) => /^https?:\/\//.test(x.get(k) || ''));
      if (!keys.length) return { status: SKIP, detail: 'no backup node set: chronos set ARB_RPC_URL_2 (a different provider)' };
      const bad = [], good = [];
      for (const k of keys) {
        try {
          const p = require('./chain.cjs').fixedProvider(x.get(k), { timeoutMs: 20000 });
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
          out.push(`${n.key} ${f.name}${f.plan ? ' ' + f.plan : PR.P[f.id] && PR.P[f.id].planKey ? ' (plan not set)' : ''}`);
        } catch (e) { bad.push(`${n.key}: ${redact(e.message).slice(0, 50)}`); }
      }
      const prim = PR.rankForScanning(nodes, x.get)[0];
      const iv = PR.minScanInterval(prim.url, x.get, 236);
      const pace = iv ? ` · scanning node ${prim.key} is paced to one scan per ${iv} s or more (its plan)` : ` · scanning node ${prim.key} has no published limit`;
      // a node kept out of burst mode only because its plan is unknown: the one command that decides it
      const hints = require('./fan.cjs').planHints(nodes, x.get).map((h) => ` · ${h.key} (${h.provider}) is kept out of burst mode only because its plan is unknown: ${h.cmd} (${h.plans.join(', ')})`).join('');
      // keys you set that are not used as nodes at all (never the url)
      const unused = PR.unusedNodes(x.get).map((u) => ` · ${u.key} not used: ${u.why}`).join('');
      const tail = pace + hints + unused;
      return bad.length ? { status: FAIL, detail: bad.join('; ') + tail } : { status: PASS, detail: out.join(', ') + tail };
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
  'price-feeds-live': {
    title: 'every Aave oracle price is backed by a fresh Chainlink feed (ETH/USD and USDC/USD must be); fixed-price and stale sources are listed as refused',
    async run(x) {
      const C = require('./chain.cjs'); const PF = require('./pricefeed.cjs'); const p = await x.provider();
      const a = await C.readAave(p, C.limiter ? C.limiter(4) : null, undefined, undefined, { maxAgeS: PF.maxAgeS(x.get) });
      const by = (addr) => a.assets.find((s) => s.address === addr.toLowerCase());
      const need = [['ETH/USD (WETH)', by(WETH)], ['USDC/USD', by(USDC)]];
      const bad = need.filter(([, s]) => !s || !s.priceLive).map(([n, s]) => `${n}: ${s ? s.priceRefused : 'reserve not found'}`);
      const age = (s) => (s && s.feed && Number.isFinite(s.feed.ageS) ? `${Math.round(s.feed.ageS / 60)} min` : '?');
      const refused = a.refused.map((r) => `${r.symbol} (${r.kind}: ${r.why})`);
      const live = a.assets.filter((s) => s.priceLive).length;
      const tail = ` · ${live} live · refused: ${refused.length ? refused.join('; ') : 'none'}`;
      if (bad.length) return { status: FAIL, detail: `${bad.join('; ')}${tail}` };
      return { status: PASS, detail: `ETH/USD ${age(by(WETH))} old, USDC/USD ${age(by(USDC))} old (limit ${a.maxAgeS}s)${tail}` };
    },
  },
  'venues-real': {
    title: 'every venue in venues.json is the real factory / quoter / router it claims',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const venues = require('./venues.cjs').loadDoc();
      const { report } = await C.validateVenues(p, venues, C.limiter ? C.limiter(4) : null);
      const bad = report.filter((r) => !r.ok);
      return bad.length ? { status: FAIL, detail: bad.map((r) => `${r.id}: ${r.why}`).join('; ') } : { status: PASS, detail: `${report.length} venues confirmed on chain (${report.filter((r) => r.executable).length} executable)` };
    },
  },
  'poolmath-real': {
    title: 'local pool math equals the chain: Uniswap V3 0.05% USDC/WETH, Pancake V3 USDC/WETH, V2 USDC/WETH pairs vs QuoterV2 / routers at one block',
    async run(x) {
      const PM = require('./poolmath.cjs'); const p = await x.provider();
      const venues = require('./venues.cjs').loadList();
      const V3F = new ethers.Interface(['function getPool(address,address,uint24) view returns (address)']);
      const V2F = new ethers.Interface(['function getPair(address,address) view returns (address)']);
      const want = [
        { venueId: 'uniswap_v3', kind: 'v3', fee: 500 },
        { venueId: 'pancake_v3', kind: 'v3', fee: 500 },
        { venueId: 'uniswap_v2', kind: 'v2' }, { venueId: 'sushi_v2', kind: 'v2' }, { venueId: 'pancake_v2', kind: 'v2' }, { venueId: 'camelot_v2', kind: 'v2' },
      ];
      const block = (await p.getBlock('latest')).number;
      const markets = []; const missing = [];
      for (const w of want) {
        const v = venues.find((y) => y.id === w.venueId);
        if (!v) { missing.push(w.venueId + ': not in venues.json'); continue; }
        const data = w.kind === 'v3' ? V3F.encodeFunctionData('getPool', [USDC, WETH, w.fee]) : V2F.encodeFunctionData('getPair', [USDC, WETH]);
        const a = ethers.getAddress('0x' + (await p.call({ to: v.factory, data, blockTag: block })).slice(26, 66));
        if (a === ethers.ZeroAddress) { missing.push(w.venueId + ': factory has no USDC/WETH pool'); continue; }
        markets.push({ id: `${w.venueId}:${a.slice(0, 8)}`, venueId: w.venueId, kind: w.kind, address: a.toLowerCase(), quoter: v.quoter, router: v.router });
      }
      if (!markets.some((m) => m.venueId === 'uniswap_v3') || !markets.some((m) => m.venueId === 'pancake_v3') || !markets.some((m) => m.kind === 'v2')) return { status: FAIL, detail: 'pools not found: ' + missing.join('; ') };
      const states = await PM.loadPools(p, markets, { blockTag: block, radius: 2 });
      const sizes = { [USDC.toLowerCase()]: [1000n * 10n ** 6n, 10000n * 10n ** 6n, 100000n * 10n ** 6n], [WETH.toLowerCase()]: [3n * 10n ** 17n, 3n * 10n ** 18n, 3n * 10n ** 19n] };
      const lines = []; let bad = 0; let compared = 0;
      for (const m of markets) {
        const s = states.get(m.address);
        if (!s || s.unsupported) { bad++; lines.push(`${m.id}: not loaded (${s && s.unsupported})`); continue; }
        if (s.camelot && s.stableSwap) { lines.push(`${m.id}: stable pair, not ported (skipped)`); continue; }
        const r = await PM.verify(p, s, sizes, m, { strict: true });
        compared += r.compared;
        const mism = r.rows.filter((y) => y.match === false); const unsure = r.rows.filter((y) => y.match === null);
        if (!r.ok) bad++;
        lines.push(`${m.id}: ${r.compared}/${r.rows.length} equal${mism.length ? ` · MISMATCH ${mism.map((y) => `${y.amountIn}: local ${y.local} vs chain ${y.real}`).join(', ')}` : ''}${unsure.length ? ` · unsure ${unsure.map((y) => y.why).join(', ')}` : ''}`);
      }
      const detail = `block ${block} · ` + lines.join(' | ') + (missing.length ? ' | ' + missing.join('; ') : '');
      return bad === 0 && compared >= 18 ? { status: PASS, detail } : { status: FAIL, detail };
    },
  },
  'real-quote': {
    title: 'a real quote: 1000 USDC → WETH on Uniswap V3 0.05%',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const venues = require('./venues.cjs').loadDoc();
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
    },
  },
  'cl-quotes-real': {
    title: 'the concentrated-liquidity venues answer the engine\'s own quote path: Dromos MetaQuoter, Ramses QuoterV2, Algebra globalState',
    async run(x) {
      const C = require('./chain.cjs'); const p = await x.provider();
      const venues = require('./venues.cjs').loadList();
      const pick = (kind) => { const v = venues.find((y) => y.kind === kind); const pl = v && (v.pools || []).find((q) => q.coins && q.coins.map((c) => c.toLowerCase()).includes(USDC.toLowerCase()) && q.coins.map((c) => c.toLowerCase()).includes(WETH.toLowerCase())); return v && pl ? { v, pl } : null; };
      const counter = { n: 0, fail: 0 };
      const quote = C.makeQuoter(p, counter);
      const out = [], bad = [];
      for (const kind of ['dromos', 'ramses']) {
        const s = pick(kind);
        if (!s) { bad.push(`${kind}: no WETH/USDC pool in venues.json`); continue; }
        const m = { id: `${s.v.id}:${s.pl.address.slice(0, 8).toLowerCase()}`, kind, quoter: s.v.quoter, address: s.pl.address, tickSpacing: Number(s.pl.fee || 0) };
        const got = await quote(m, USDC, WETH, 10n * 10n ** 6n);
        if (got && got > 0n) out.push(`${kind} 10 USDC → ${Number(ethers.formatUnits(got, 18)).toFixed(6)} WETH`);
        else if (kind === 'ramses') out.push('ramses: no quote (its WETH/USDC pools hold no or dust liquidity; quote-only venue)');
        else bad.push(`${kind}: the quoter answered no amount for ${s.pl.address}`);
      }
      const a = pick('algebra');
      if (a) {
        const r = await p.call({ to: a.pl.address, data: new ethers.Interface(C.ABI.algebraPool).encodeFunctionData('globalState') });
        const sqrt = r && r.length >= 66 ? BigInt('0x' + r.slice(2, 66)) & ((1n << 160n) - 1n) : 0n;
        if (sqrt > 0n) out.push('algebra globalState has a Q96 price'); else bad.push('algebra: globalState returned no price');
      }
      return bad.length ? { status: FAIL, detail: bad.join('; ') + '. Fix: check the venue entry in venues.json against the venue\'s own docs, then chronos verify-real again' } : { status: PASS, detail: out.join(' · ') };
    },
  },
  'allowlist-read': {
    title: 'your contract\'s allowlist read back for every executable venue (chronos watch-allow)',
    async run(x) {
      const a = x.get('CHRONOS_FLASH_ARB_ADDRESS');
      if (!isAddr(a)) return { status: SKIP, detail: 'no Chronos contract yet: chronos set CHRONOS_FLASH_ARB_ADDRESS 0x… (or chronos mainnet)' };
      const W = require('./allowwatch.cjs'); const p = await x.provider();
      const wants = require('./venues.cjs').loadList().filter((v) => v.executable && v.factory).flatMap(W.wantsFor);
      const r = await W.check(new ethers.Contract(ethers.getAddress(String(a).toLowerCase()), W.READ_ABI, p), wants);
      if (r.unreadable.length) return { status: SKIP, detail: `${r.unreadable.length} read(s) went unanswered by your node: run chronos verify-real again` };
      // a missing allowlist entry is real, read-back state: reported, with the owner's fix, not as a broken check
      return { status: PASS, detail: r.ok ? `${wants.length} allowlist item(s) read back, every executable venue allowed` : `${wants.length} read back · ${r.missing.length} still to sign: ${r.missing.map((m) => `${m.kind}:${m.id}`).join(', ')} (chronos watch-allow lists them; chronos deploy --v2 sends them with your YES)` };
    },
  },
  'contract-deployed': {
    title: 'your deployed contract is the one the engine expects',
    async run(x) {
      const a = x.get('CHRONOS_FLASH_ARB_ADDRESS');
      if (!isAddr(a)) return { status: SKIP, detail: isAddr(x.get('CONTRACT_ADDRESS')) ? `no Chronos contract yet (CONTRACT_ADDRESS ${x.get('CONTRACT_ADDRESS')} is not used unless it is one): chronos mainnet` : 'no contract address yet: chronos mainnet' };
      const p = await x.provider();
      if ((await p.getCode(a)) === '0x') return { status: FAIL, detail: 'no code at ' + a };
      const c = new ethers.Contract(a, ['function POOL() view returns (address)', 'function owner() view returns (address)', 'function paused() view returns (bool)'], p);
      const [pool, owner, paused] = await Promise.all([c.POOL(), c.owner(), c.paused()]);
      const C = require('./chain.cjs');
      if (pool.toLowerCase() !== C.AAVE_POOL.toLowerCase()) return { status: FAIL, detail: 'contract POOL() is not the real Aave pool' };
      const info = await require('./contractinfo.cjs').read(p, a);
      if (info.kind === 2 && info.vault && info.vault !== require('./live.cjs').BALANCER_VAULT.toLowerCase()) return { status: FAIL, detail: `contract v2 borrows from ${info.vault}, not the Balancer V2 vault` };
      // the zero-fee lenders are the edge: with none wired every loan pays Aave's 5 bps ($0.50 per $1,000), more than a
      // typical Arbitrum arbitrage earns (all 865 samples on 2026-11-25 paid it). Said loudly, not as a pass.
      const L = require('./live.cjs'); const zero = info.kind === 2 ? [info.vault && 'Balancer', info.morpho && L.MORPHO && info.morpho === L.MORPHO.toLowerCase() && 'Morpho', info.v4 && L.UNI_V4 && info.v4 === L.UNI_V4.toLowerCase() && 'Uniswap V4'].filter(Boolean) : [];
      if (!zero.length) return { status: FAIL, detail: `contract v${info.kind} has no zero-fee lender (Balancer, Morpho, Uniswap V4): every loan pays Aave 5 bps. ${info.kind === 1 ? 'Deploy contract v2.3: chronos deploy --v2' : 'Redeploy v2.3 with them: chronos deploy --v2'}` };
      return { status: PASS, detail: `contract v${info.kind} · zero-fee lenders: ${zero.join(', ')} · Aave pool wired · owner ${owner.slice(0, 8)}… · ${paused ? 'PAUSED' : 'not paused'}` };
    },
  },
  'owner-wallet': {
    title: 'the owner wallet: the MetaMask page starts on this device, and owner() of your contract reads on Arbitrum One (what the page checks before preparing anything) and matches how you sign owner actions',
    async run(x) {
      // the real counterpart of the stand-in browser wallet: MetaMask itself is exercised by chronos owner connect
      // (it connects, switches to Arbitrum One and passes this same owner check; nothing is sent)
      // the page itself starts on this device's loopbacks (127.0.0.1 and ::1, where "localhost" leads) and answers
      const WB = require('./walletbridge.cjs'); const br = WB.startBridge({ timeoutMs: 20000 }); let served;
      try { await br.listening; served = (await fetch(br.urlFor('127.0.0.1'), { signal: AbortSignal.timeout(5000) })).status; } catch (e) { return { status: FAIL, detail: 'the MetaMask page could not start here: ' + redact(e.message).slice(0, 120) }; } finally { br.close(); }
      if (served !== 200) return { status: FAIL, detail: `the MetaMask page answered HTTP ${served} on this device` };
      const a = x.get('CHRONOS_FLASH_ARB_ADDRESS');
      if (!isAddr(a)) return { status: SKIP, detail: 'the MetaMask page starts here · no contract address yet: chronos mainnet (the account you deploy with becomes the owner)' };
      const { readOwner } = require('../tui/owner.cjs');
      const o = await readOwner(await x.provider(), ethers.getAddress(a.toLowerCase()));
      if (o === null) return { status: FAIL, detail: `no contract at ${a} on Arbitrum One` };
      const mm = String(x.get('CHRONOS_OWNER_SIGNER') || '').toLowerCase() === 'metamask';
      const ks = require('./keystore.cjs').ownerAddress(x.dataDir || require('./live.cjs').DATA);
      if (!mm && ks && ks.toLowerCase() !== o.toLowerCase()) return { status: FAIL, detail: `owner() is ${o}, your owner keystore here is ${ks}: deploy and payouts with it are refused (use MetaMask: --metamask)` };
      return { status: PASS, detail: `the MetaMask page starts here · owner() is ${o} · ${mm ? 'signed in MetaMask: use that account there; test it with chronos owner connect (sends nothing)' : ks ? 'your keystore here is the owner' : 'sign owner actions with that account (MetaMask: --metamask; test with chronos owner connect)'}` };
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
      const a = x.get('CHRONOS_FLASH_ARB_ADDRESS');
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
      const r = await new Promise((res) => { execFile(ready.bin, ['lsf', target, '--max-depth', '1', '--fast-list', '--drive-skip-shortcuts'], { timeout: 60000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => res({ err, stdout: String(stdout || ''), stderr: String(stderr || '') })); });
      if (!r.err) return { status: PASS, detail: `${target} answers · ${r.stdout.split('\n').filter(Boolean).length} item(s) at the top` };
      const e = DP.explain(r, 60000, folder);
      return { status: e.fatal ? FAIL : PASS, detail: e.why };
    },
  },
  'env-backup': {
    title: 'your encrypted .env backup on Drive opens with this device\'s key and matches the live .env (names only)',
    async run(x) {
      // the real counterpart of fakeDrive (test/envbackup.test.cjs): real rclone, the real Drive file, this device's key
      const EB = require('./envbackup.cjs'); const DP = require('./drivepull.cjs');
      if (!x.envBackup) { const ready = await DP.remoteReady(); if (!ready.ok) return { status: SKIP, detail: EB.linkWhy(ready) }; }
      return EB.checkSync({ envFile: x.envFile || require('./live.cjs').findEnvFile(), get: x.get, ...(x.envBackup || {}) });
    },
  },
  'oneinch-sources': {
    title: '1inch answers the slow loop for real: liquidity sources and the token list on Arbitrum (chronos oneinch)',
    async run(x) {
      if (!x.get('ONEINCH_API_KEY')) return { status: SKIP, detail: 'ONEINCH_API_KEY is not set: chronos set ONEINCH_API_KEY' };
      const O = require('./oneinch.cjs'); const os = require('os');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-oneinch-real-')); // a scratch copy: your real state file is untouched
      try {
        const r = await O.run({ get: x.get, dataDir: dir, venues: require('./venues.cjs').loadList() });
        if (r.status === 'unreachable') return { status: SKIP, detail: `api.1inch.com unreachable from here (${r.detail}): run chronos verify-real again` };
        if (r.status !== 'ok') return { status: FAIL, detail: `${r.status}: ${r.detail}. Fix: check the key at business.1inch.com/portal, then chronos set ONEINCH_API_KEY` };
        return { status: PASS, detail: `${r.sources} routable sources (${r.matched} answer a venue here) · ${r.tokens} tokens · ${r.foT} fee-on-transfer` };
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  'data-apis': {
    title: 'your 1inch, Etherscan and Uniswap API keys answer (read-only calls)',
    async run(x) {
      const C = require('./catalog.cjs'); const out = []; let bad = false;
      for (const k of ['ONEINCH_API_KEY', 'ETHERSCAN_API_KEY', 'UNISWAP_API_KEY']) {
        const v = x.get(k); if (!v) continue;
        const r = await C.SECRETS.find((s) => s.key === k).test(v);
        out.push(`${k}: ${r.ok ? r.msg : 'FAILED · ' + r.msg}`); if (!r.ok) bad = true;
      }
      if (!out.length) return { status: SKIP, detail: 'none is set (chronos set ONEINCH_API_KEY · chronos set ETHERSCAN_API_KEY · chronos set UNISWAP_API_KEY)' };
      return { status: bad ? FAIL : PASS, detail: out.join(' · ') };
    },
  },
  'narrate-voice': {
    title: 'chronos narrate has a voice on this device (the speech engine answers; nothing is spoken by this check)',
    async run(x) {
      const V = require('./voice.cjs'); const b = V.backend(x.get);
      if (!b) return { status: SKIP, detail: 'no speech engine here: on the phone install the Termux:API app, then pkg install termux-api' };
      const e = await V.engines(); if (b.bin === 'termux-tts-speak' && (!e || !e.length)) return { status: FAIL, detail: 'termux-tts-speak is installed but no voice engine answered: open the Termux:API app once and allow it' };
      return { status: PASS, detail: `${b.name}${e && e.length ? ` · engines: ${e.map((y) => y.name + (y.default ? ' (default)' : '')).join(', ')}` : ''}` };
    },
  },
  'aave-liquidation-sources': {
    title: 'chronos liquidations can read Aave V3 on Arbitrum One through Etherscan, and on Base through Etherscan or a Base node (each pool answers with Aave\'s addresses provider)',
    async run(x) {
      const key = x.get('ETHERSCAN_API_KEY'); if (!key) return { status: SKIP, detail: 'no ETHERSCAN_API_KEY (chronos set ETHERSCAN_API_KEY)' };
      // Arbitrum One (what the build decision rests on) must pass; Base passes through Etherscan or a Base node, and is
      // "not run" (with its fix) when neither reaches it: shown as such, never counted as a pass. A wrong pool fails.
      const parts = await require('./liquidations.cjs').probe({ key, rpcUrls: { base: x.get('BASE_RPC_URL') || '' }, fetchImpl: x.fetchImpl || fetch, rpcOpts: x.rpcOpts || {} });
      const detail = parts.map((p) => redact(p.detail + (p.status !== 'pass' && p.fix ? ` · fix: ${p.fix}` : ''))).join(' · ');
      const status = parts.some((p) => p.status === 'fail') ? FAIL : parts.some((p) => p.status === 'pass') ? PASS : SKIP;
      return { status, detail, parts: parts.map((p) => ({ chain: p.chain, status: p.status })) };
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
  'burst-nodes': {
    title: 'burst mode: every node in it answers as Arbitrum One through the fast-fail client (no retry on a limit, short timeout); which nodes are kept out and why',
    async run(x) {
      const FAN = require('./fan.cjs'); const PR = require('./providers.cjs');
      if (String(x.get('CHRONOS_SCAN_MODE') || 'burst').toLowerCase() === 'paced') return { status: SKIP, detail: 'CHRONOS_SCAN_MODE=paced: burst mode is off' };
      const send = x.get('ARB_RPC_URL') || x.get('RPC_URL') || x.get('ARBITRUM_RPC_URL');
      const m = FAN.members(PR.nodeEntries(x.get), x.get, send, String(x.get('CHRONOS_BURST_NODES') || 'free').toLowerCase());
      if (!m.members.length) return { status: SKIP, detail: 'no node can join burst mode: ' + (m.out.map((o) => `${o.key}: ${o.why}`).join('; ') || 'no https nodes') };
      const res = await Promise.all(m.members.map(async (e) => { const t0 = Date.now(); try { const id = BigInt(await FAN.fastProvider(e.url, { get: x.get }).send('eth_chainId', [])); return id === 42161n ? `${e.key} ✓ ${Date.now() - t0} ms` : `${e.key} ✗ chain ${id}`; } catch (err) { return `${e.key} ✗ ${redact(err.shortMessage || err.message).slice(0, 50)}`; } }));
      const bad = res.filter((r) => r.includes('✗'));
      return { status: bad.length === res.length ? FAIL : PASS, detail: `${res.join(' · ')}${m.out.length ? ' · kept out: ' + m.out.map((o) => o.key).join(', ') : ''}${FAN.planHints(PR.nodeEntries(x.get), x.get).map((h) => ` · ${h.key}: plan unknown, ${h.cmd}`).join('')}${bad.length && bad.length < res.length ? ' (a failing node only cools down; the others carry the scan)' : ''}` };
    },
  },
  'device-service': {
    title: 'your release service (Supabase) knows this device',
    async run() {
      try { const s = await require('./device.cjs').status(); return s.status === 'approved' ? { status: PASS, detail: `approved · pairing code ${s.code}` } : { status: FAIL, detail: `device is ${s.status}: approve it in the portal → Devices` }; }
      catch (e) { return { status: FAIL, detail: e.status === 403 ? 'not enrolled: chronos device' : 'release service not reachable: ' + redact(e.message).slice(0, 80) }; }
    },
  },
  'node-dist': {
    title: 'the Node.js 22 download deploy/cloud/bootstrap.sh uses: nodejs.org lists both Linux tarballs with a sha256 and serves them',
    async run() {
      const DIST = 'https://nodejs.org/dist/latest-v22.x';
      let text;
      try { const r = await fetch(DIST + '/SHASUMS256.txt', { signal: AbortSignal.timeout(20000) }); if (!r.ok) return { status: FAIL, detail: `SHASUMS256.txt: HTTP ${r.status}` }; text = await r.text(); }
      catch (e) { return { status: FAIL, detail: 'nodejs.org not reachable: ' + redact(e.message).slice(0, 80) }; }
      const out = [];
      for (const arch of ['x64', 'arm64']) {
        const m = text.match(new RegExp('^([0-9a-f]{64})  (node-v22\\.\\d+\\.\\d+-linux-' + arch + '\\.tar\\.xz)$', 'm'));
        if (!m) return { status: FAIL, detail: `no Node.js 22 linux-${arch} tarball listed: the bootstrap would refuse to install Node` };
        const h = await fetch(`${DIST}/${m[2]}`, { method: 'HEAD', signal: AbortSignal.timeout(20000) }).catch((e) => ({ ok: false, status: redact(e.message).slice(0, 40) }));
        if (!h.ok) return { status: FAIL, detail: `${m[2]} listed but not served (HTTP ${h.status})` };
        out.push(`${m[2]} ${m[1].slice(0, 12)}…`);
      }
      return { status: PASS, detail: out.join(' · ') + ' (the bootstrap checks the whole file against this sum before unpacking)' };
    },
  },
  'phone-notify': {
    title: 'a real notification reaches this phone (bounded: 15 s, the whole process group killed after)',
    async run() {
      const { onPath, runBounded } = require('./notify.cjs');
      if (!onPath('termux-notification')) return { status: SKIP, detail: 'termux-notification not installed (pkg install termux-api, plus the Termux:API app)' };
      if (!process.env.TERMUX_API_VERSION && process.env.TERMUX_APK_RELEASE) return { status: FAIL, detail: 'the Termux:API app is not installed, so termux-notification would wait forever (not called): install Termux:API from F-Droid, open it once' };
      const r = await runBounded(onPath('termux-notification'), ['--id', 'chronos-verify', '--title', 'Chronos verify-real', '--content', 'Notifications work.'], { timeoutMs: 15000 });
      if (r.timedOut) return { status: FAIL, detail: 'no answer in 15 s: the Termux:API app is missing, not allowed, or held by Android (open it once; chronos phone)' };
      return r.code === 0 ? { status: PASS, detail: `sent in ${r.ms} ms: look for "Chronos verify-real" on your phone` } : { status: FAIL, detail: `termux-notification exited ${r.code}` };
    },
  },
  'termux-api-app': {
    title: 'the Termux:API app on this phone answers (TERMUX_API_VERSION, then one 8 s termux-battery-status)',
    async run() {
      const PH = require('./phone.cjs'); const d = PH.realDeps();
      if (!PH.isTermux(d.env)) return { status: SKIP, detail: 'not a phone (no Termux here)' };
      const a = await PH.termuxApi(d);
      return a.ok ? { status: PASS, detail: a.detail } : { status: FAIL, detail: `${a.detail} · fix: ${a.fix}` };
    },
  },
  'phone-watchdog': {
    title: 'the phone watchdog: ~/.chronos/bin/chronos-watchdog.sh is current and executable and Android\'s job scheduler holds job 4242',
    async run() {
      const PH = require('./phone.cjs'); const d = PH.realDeps();
      if (!PH.isTermux(d.env)) return { status: SKIP, detail: 'not a phone (no Termux here)' };
      const SV = d.service; const ws = SV.scriptState(SV.WATCHDOG_FILE(), SV.watchdogScript());
      if (ws !== 'on') return { status: FAIL, detail: `watchdog script ${ws}: chronos phone` };
      const a = await PH.termuxApi(d); if (!a.ok) return { status: FAIL, detail: `cannot ask the job scheduler: ${a.detail} · fix: ${a.fix}` };
      const r = await d.run('termux-job-scheduler', ['--pending'], { timeoutMs: 8000 });
      if (r.timedOut) return { status: FAIL, detail: 'termux-job-scheduler --pending gave no answer in 8 s: open the Termux:API app once' };
      return new RegExp(`Pending Job ${SV.JOB_ID}\\b`).test(r.stdout) ? { status: PASS, detail: `job ${SV.JOB_ID} pending (every 15 min, kept across reboots) · log data/logs/watchdog.log` } : { status: FAIL, detail: `job ${SV.JOB_ID} is not scheduled: chronos phone` };
    },
  },
  'phone-termux': {
    title: 'this phone\'s Termux keeps the engine alive: install source, Termux:Boot and its boot script, the Termux-open hook, PM2 and its socket, phantom process killer',
    async run() {
      const PH = require('./phone.cjs'); const d = PH.realDeps();
      if (!PH.isTermux(d.env)) return { status: SKIP, detail: 'not a phone (no Termux here)' };
      const items = await PH.phoneDoctor(d);
      const must = ['Termux install source', 'Termux:Boot app', 'boot script', 'restart when Termux opens', 'restart hook reached at login', 'restart hook in fish', 'PM2', 'PM2 socket path', 'phantom process killer', 'stopped on purpose'];
      const bad = items.filter((x) => must.includes(x.name) && x.state === 'todo');
      const unk = items.filter((x) => must.includes(x.name) && x.state === 'unknown');
      const tail = unk.length ? ` · unknown (not counted as a pass): ${unk.map((x) => x.name).join(', ')}` : '';
      return bad.length ? { status: FAIL, detail: bad.map((x) => `${x.name}: ${x.detail} · fix: ${x.fix}`).join('; ') + tail } : { status: PASS, detail: `${items.filter((x) => must.includes(x.name) && x.state === 'ok').map((x) => x.name).join(', ')} ok${tail}` };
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
  'portal-grants': {
    title: 'every table and view server/schema.sql revokes from anon is closed to a signed-out visitor in the deployed database',
    async run(x) {
      // the grants, not the rows (ported from Freebuff 2.9.72–2.9.75): a relation that answers a signed-out visitor with
      // no rows still has the grant, so it is counted; the fix printed is the schema's own revoke statements
      const G = require('./grants.cjs');
      const exp = G.expected();
      const rows = await G.probe({ url: portalUrl(), key: portalKey(), relations: exp.relations });
      if (rows.length && rows.every((r) => r.live === 'refused')) return { status: SKIP, detail: `the portal refused the publishable key (${rows[0].why}). Fix: export CHRONOS_PORTAL_PUBLISHABLE_KEY=<your project's publishable key> in the shell that runs chronos verify-real (the built-in key is your project's), then run it again` };
      const d = G.differences(exp, rows);
      const done = (r) => { if (x && x.dataDir) G.save(x.dataDir, r, G.sql(d, exp)); return r; };
      const bad = G.report(d, exp).filter((l) => !/^could not be asked/.test(l));
      if (bad.length) return done({ status: FAIL, detail: bad.join('\n') });
      if (d.unknown.length) return done({ status: SKIP, detail: `${d.unknown.length} of ${d.relations} relations could not be asked: ${d.unknown.join('; ')}` });
      return done({ status: PASS, detail: `${d.relations} tables and views from server/schema.sql: each revokes anon, and a signed-out visitor may select none of them` });
    },
  },
  'portal-backend': {
    title: 'your portal database: every table it uses exists and a signed-out visitor can read none of it',
    async run() {
      const bad = [];
      for (const t of PORTAL_TABLES) {
        const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10000);
        try {
          const r = await fetch(`${portalUrl()}/rest/v1/${t}?select=*&limit=1`, { headers: { apikey: portalKey() }, signal: ac.signal });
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
  'relay-realtime': {
    title: 'the price-move relay: your Supabase Realtime accepts a listener on topic chronos-pool-moves (what every engine joins)',
    async run() {
      const RL = require('./relay.cjs');
      const url = RL.realtimeUrl(portalUrl().replace(/\/?$/, '/'), portalKey());
      if (!url) return { status: SKIP, detail: 'not a supabase.co project url' };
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
  'ai-openrouter-free': {
    title: 'OpenRouter lists free models (:free, price 0) and one answers a tiny completion with your key (free: nothing billed)',
    run: (x) => freeAiProbe(x, 'OPENROUTER_API_KEY'),
  },
  'ai-groq': {
    title: 'Groq\'s model list reads with GROQ_API_KEY and a free model answers a tiny completion',
    run: (x) => freeAiProbe(x, 'GROQ_API_KEY'),
  },
  'ai-gemini': {
    title: 'Gemini\'s model list reads with GEMINI_API_KEY and a free flash model answers a tiny completion',
    run: (x) => freeAiProbe(x, 'GEMINI_API_KEY'),
  },
  'ai-paid-price': {
    title: 'the paid AI models\' prices read live from OpenRouter\'s model list (no live price, no paid call); no completion: it would be billed',
    async run(x) {
      const LLM = require('./llm.cjs');
      const orKey = LLM.OR_KEYS.find((k) => x.get(k)); const ant = x.get('ANTHROPIC_API_KEY');
      if (!orKey && !ant) return { status: SKIP, detail: 'not set: no paid AI key (OPENROUTER_API_KEY or ANTHROPIC_API_KEY); paid AI stays off' };
      const am = require('./agentmodel.cjs').current(x.get, x.dataDir || require('./live.cjs').DATA);
      const b = new LLM.Brain({ get: (k) => (k === orKey || k === 'ANTHROPIC_API_KEY' || k === 'CHRONOS_ANTHROPIC_MODEL' || k === 'CHRONOS_AI_PAID_DAILY_USD' ? x.get(k) : undefined), orModel: am && am.model });
      const lanes = await b.paidLanes(); const out = [], bad = [];
      if (orKey && !(am && am.model)) bad.push('no paid OpenRouter model chosen yet (chronos ai-agent check, or set CHRONOS_AGENT_MODEL)');
      for (const l of lanes.filter((y, i, a) => a.findIndex((z) => z.model === y.model) === i)) {
        if (l.price) out.push(`${l.model}: $${(l.price.prompt * 1e6).toFixed(2)} / $${(l.price.completion * 1e6).toFixed(2)} per million tokens (live)`); else bad.push(`${l.model}: no live price (paid calls refused)`);
      }
      const cap = `cap $${b.paidCap}/day (CHRONOS_AI_PAID_DAILY_USD${b.paidCap ? '' : ': paid AI off'})`;
      return bad.length ? { status: FAIL, detail: bad.join('; ') + ' · ' + cap } : { status: PASS, detail: out.join('; ') + ' · ' + cap };
    },
  },
  'portal-deployed': {
    title: 'your portal function (your agent from any browser): health, a signed-out visitor refused, a device-signed ping, the page served as HTML with its CSP, its tables closed to signed-out visitors',
    async run(x) {
      const base = `${portalUrl()}/functions/v1/portal`;
      const get = async (u, h = {}) => { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10000); try { return await fetch(u, { headers: h, signal: ac.signal }); } finally { clearTimeout(t); } };
      let h; try { h = await get(base + '/api/health'); } catch (_) { return { status: FAIL, detail: 'your Supabase project is not reachable from here' }; }
      if (h.status === 404) return { status: SKIP, detail: 'not deployed yet: apply server/schema.sql, then deploy the portal function (docs: "Your agent")' };
      const hj = await h.json().catch(() => ({}));
      if (h.status !== 200 || !hj.ok) return { status: FAIL, detail: `health answered HTTP ${h.status}${hj.error ? ': ' + redact(hj.error).slice(0, 120) : ''} (deployed with --no-verify-jwt? schema applied?)` };
      const st = await get(base + '/api/state');
      if (st.status !== 401) return { status: FAIL, detail: `a signed-out visitor got HTTP ${st.status} from /api/state instead of 401: redeploy the shipped portal function` };
      let ping; try { ping = await require('./sync.cjs').createSync({ url: x.get('CHRONOS_SYNC_URL') }).call('portal', { op: 'ping' }); }
      catch (e) { return { status: FAIL, detail: `device-signed ping refused: ${redact(e.message).slice(0, 120)}${/403/.test(e.message) ? ' · approve this device in your portal → Devices' : ''}` }; }
      const pg = await get(base); const ct = pg.headers.get('content-type') || ''; const csp = pg.headers.get('content-security-policy') || '';
      if (!/^text\/html/.test(ct)) return { status: FAIL, detail: `the page arrives as ${ct || 'nothing'}: Supabase serves HTML from functions only on a custom domain (Project Settings → Custom Domains); chronos chat works meanwhile` };
      if (!/script-src 'nonce-[A-Za-z0-9+/=]+'/.test(csp) || /unsafe-inline|https?:/.test(csp)) return { status: FAIL, detail: 'the page has no strict content security policy: redeploy the shipped portal function' };
      const bad = [];
      for (const t of ['agent_chat', 'portal_auth', 'portal_sessions', 'portal_failures']) {
        const r = await get(`${portalUrl()}/rest/v1/${t}?select=*&limit=1`, { apikey: portalKey() }); const body = await r.text();
        let j = null; try { j = JSON.parse(body); } catch (_) { /* not json */ }
        if ((r.status === 200 && Array.isArray(j) && j.length === 0) || ((r.status === 401 || r.status === 403) && /42501|permission denied/i.test(body))) continue;
        bad.push(r.status === 200 ? `${t}: a signed-out visitor can read rows` : `${t}: HTTP ${r.status}`);
      }
      if (bad.length) return { status: FAIL, detail: bad.join('; ') };
      if (!ping.passcode_set) return { status: FAIL, detail: 'deployed, but no passcode yet: chronos set CHRONOS_PORTAL_PASSCODE on your primary device (its engine sends the salted hash)' };
      return { status: PASS, detail: `deployed · page HTML with a nonce CSP · signed-out visitors refused · passcode set · your tables closed to the public · open ${base}` };
    },
  },
  'chat-engine': {
    title: 'chronos chat reaches your running engine: a /agents request through the local channel comes back signed',
    async run(x) {
      const dataDir = x.dataDir || require('./live.cjs').DATA; const LS = require('./livestate.cjs');
      const s = LS.read(dataDir);
      if (!s.ok || !LS.alive(s.state, 120000)) return { status: SKIP, detail: 'the engine is not running on this device (chronos service start)' };
      try {
        const list = await require('./chatbridge.cjs').localClient({ dataDir, timeoutMs: 20000 }).list();
        return Array.isArray(list) && list.length ? { status: PASS, detail: `${list.length} agent(s) answered: ${list.map((a) => a.id).join(', ').slice(0, 120)}` } : { status: FAIL, detail: 'the engine answered with no agents' };
      } catch (e) { return { status: FAIL, detail: redact(e.message).slice(0, 160) + ' · chronos service restart, then chronos chat' }; }
    },
  },
};

/** one free AI provider, for real: its live model list and a tiny completion through the brain (free only, never paid) */
async function freeAiProbe(x, setting) {
  const key = x.get(setting);
  if (!key) return { status: SKIP, detail: `not set: chronos set ${setting} (free)` };
  const LLM = require('./llm.cjs');
  const b = new LLM.Brain({ get: (k) => (k === setting ? key : k === 'CHRONOS_AI_MODE' ? 'free-only' : undefined), timeoutMs: 30000 });
  const notes = []; const lanes = await b.freeLanes(notes);
  if (!lanes.length) return { status: FAIL, detail: `model list: ${notes.join('; ') || 'no free model'}` };
  const r = await b.ask({ task: 'chat', messages: [{ role: 'user', content: 'Reply with the single word: ok' }], maxTokens: 16 }).catch((e) => ({ err: e }));
  if (r.err) return { status: FAIL, detail: redact(r.err.message).slice(0, 200) };
  if (r.paid || r.costUsd > 0) return { status: FAIL, detail: `${r.via} was not free (cost $${r.costUsd})` };
  return { status: PASS, detail: `${lanes.length} free model(s) listed (${[...new Set(lanes.map((l) => l.model))].slice(0, 3).join(', ')}) · ${r.via} answered "${redact(r.text).trim().slice(0, 20)}" · free` };
}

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
