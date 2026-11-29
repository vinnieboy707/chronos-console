// ─── cell L: proposal for the VP to paste ─────────────────────────────────────────────────────────────────────────
// 1) Paste this entry into the CHECKS object of lib/realcheck.cjs (next to 'real-quote'). It uses the file's own
//    PASS / FAIL / SKIP, USDC, WETH, ROOT, fs, path and ethers. Read-only: eth_calls only, nothing is sent.
//    The pools are not hard-coded: each one is resolved from its venue's factory in venues.json, so a wrong address
//    can never be "verified". Every local quote must equal the chain's own answer at the same block, to the wei
//    (V3: amount out AND sqrtPriceX96After from QuoterV2); a local "not sure" (null) on these modest sizes is also a
//    failure here (strict), because on a freshly loaded pool it means the loader or the window is wrong.

  'poolmath-real': {
    title: 'local pool math equals the chain: Uniswap V3 0.05% USDC/WETH, Pancake V3 USDC/WETH, V2 USDC/WETH pairs vs QuoterV2 / routers at one block',
    async run(x) {
      const PM = require('./poolmath.cjs'); const p = await x.provider();
      const venues = JSON.parse(fs.readFileSync(process.env.CHRONOS_VENUES_FILE || path.join(ROOT, 'venues.json'), 'utf8')).venues;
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

// 2) counterparts.json proposal (test/counterparts.json is owned by another cell right now). The guard in
//    test/realcheck.test.cjs scans test/mocks/*.sol and test/fixtures/*.json + fixtures/v2/ only, so it does NOT see
//    the new files below; register them anyway (the rule is: every stand-in has a real counterpart). Suggested: move
//    PoolMathActor from the test file into test/mocks/PoolMathMocks.sol and extend the guard to fixtures/uniswap-v3/.
//
//    "contracts": {
//      "PoolMathActor": { "real": "the routers and LPs that call UniswapV3Pool.mint / swap / burn on Arbitrum One (their logs drive the local state)", "checks": ["poolmath-real"] }
//    },
//    "fixtures": {
//      "uniswap-v3/UniswapV3Factory.json": { "real": "Uniswap V3 factory 0x1F98431c8aD98523631AE4a59f267346ea31F984 and its pools on Arbitrum One (the npm artifact; its pool init code hashes to the canonical POOL_INIT_CODE_HASH 0xe34f199b…8b54)", "checks": ["poolmath-real"] },
//      "uniswap-v3/QuoterV2.json": { "real": "QuoterV2 0x61fFE014bA17989E743c5F6cB21bF9697530B21e (Uniswap) and 0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997 (Pancake) on Arbitrum One", "checks": ["poolmath-real"] }
//    }
//    MockERC20 / MockMulticall3 are reused from test/mocks/ChainMocks.sol (already registered); add "poolmath-real"
//    to MockMulticall3's checks, since loadPools reads through aggregate3.
//
// 3) bin/chronos.cjs: 'test/poolmath.test.cjs' was added to the `chronos test` list by cell L (after cycles.test.cjs).
