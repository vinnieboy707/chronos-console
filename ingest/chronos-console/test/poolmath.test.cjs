'use strict';
// Local pool-state engine (lib/poolmath.cjs). Three kinds of reference:
//  1. published vectors from Uniswap's own test suites (v3-core test/TickMath.spec.ts + its snapshot,
//     test/SqrtPriceMath.spec.ts, test/SwapMath.spec.ts), reproduced to the wei;
//  2. the REAL Uniswap V3 contracts: UniswapV3Factory (whose pool init code hashes to the canonical
//     POOL_INIT_CODE_HASH 0xe34f199b…8b54) and QuoterV2, deployed from their published npm artifacts
//     (test/fixtures/uniswap-v3/, from @uniswap/v3-core@1.0.1 and @uniswap/v3-periphery@1.4.4) on ganache; every local
//     quote is compared with QuoterV2 at the same block: amount out AND price after, exact;
//  3. the contract formulas for V2 / Camelot (UniswapV2Library, CamelotPair source).
// The real counterpart on Arbitrum One is the poolmath-real check (live pools vs their QuoterV2 / routers).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const solc = require('solc');
const ganache = require('ganache');
const { ethers } = require('ethers');
const P = require('../lib/poolmath.cjs');

const E = 10n ** 18n;
const isqrt = (n) => { if (n < 2n) return n; let x = n; let y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; };
const encodePriceSqrt = (r1, r0) => isqrt((BigInt(r1) << 192n) / BigInt(r0)); // floor(sqrt(r1/r0) * 2^96), as the spec's helper
const throwsMiss = (fn) => assert.throws(fn, (e) => e instanceof P.Miss);
const tally = { vectors: 0, quoter: 0, crossings: 0 };

test('TickMath: published vectors (v3-core test/TickMath.spec.ts and __snapshots__/TickMath.spec.ts.snap)', () => {
  const snap = [[-50, '79030349367926598376800521322'], [-100, '78833030112140176575862854579'], [-250, '78244023372248365697264290337'], [-500, '77272108795590369356373805297'], [-1000, '75364347830767020784054125655'], [-2500, '69919044979842180277688105136'], [-3000, '68192822843687888778582228483'], [-4000, '64867181785621769311890333195'], [-5000, '61703726247759831737814779831'], [-50000, '6504256538020985011912221507'], [-150000, '43836292794701720435367485'], [-250000, '295440463448801648376846'], [-500000, '1101692437043807371'], [-738203, '7409801140451'], [50, '79426470787362580746886972461'], [100, '79625275426524748796330556128'], [250, '80224679980005306637834519095'], [500, '81233731461783161732293370115'], [1000, '83290069058676223003182343270'], [2500, '89776708723587163891445672585'], [3000, '92049301871182272007977902845'], [4000, '96768528593268422080558758223'], [5000, '101729702841318637793976746270'], [50000, '965075977353221155028623082916'], [150000, '143194173941309278083010301478497'], [250000, '21246587762933397357449903968194344'], [500000, '5697689776495288729098254600827762987878'], [738203, '847134979253254120489401328389043031315994541']];
  for (const [t, v] of snap) { assert.strictEqual(P.getSqrtRatioAtTick(t).toString(), v, `getSqrtRatioAtTick(${t})`); tally.vectors++; }
  const explicit = [[P.MIN_TICK, '4295128739'], [P.MIN_TICK + 1, '4295343490'], [P.MAX_TICK - 1, '1461373636630004318706518188784493106690254656249'], [P.MAX_TICK, '1461446703485210103287273052203988822378723970342']];
  for (const [t, v] of explicit) { assert.strictEqual(P.getSqrtRatioAtTick(t).toString(), v); tally.vectors++; }
  throwsMiss(() => P.getSqrtRatioAtTick(P.MIN_TICK - 1)); throwsMiss(() => P.getSqrtRatioAtTick(P.MAX_TICK + 1)); tally.vectors += 2;
  const ticks = [['4295128739', -887272], ['79228162514264337593543', -276325], ['79228162514264337593543950', -138163], ['9903520314283042199192993792', -41591], ['28011385487393069959365969113', -20796], ['56022770974786139918731938227', -6932], ['79228162514264337593543950336', 0], ['112045541949572279837463876454', 6931], ['224091083899144559674927752909', 20795], ['633825300114114700748351602688', 41590], ['79228162514264337593543950336000', 138162], ['79228162514264337593543950336000000', 276324], ['1461446703485210103287273052203988822378723970341', 887271], ['4295343490', P.MIN_TICK + 1], ['1461373636630004318706518188784493106690254656249', P.MAX_TICK - 1]];
  for (const [r, t] of ticks) { assert.strictEqual(P.getTickAtSqrtRatio(BigInt(r)), t, `getTickAtSqrtRatio(${r})`); tally.vectors++; }
  throwsMiss(() => P.getTickAtSqrtRatio(P.MIN_SQRT_RATIO - 1n)); throwsMiss(() => P.getTickAtSqrtRatio(P.MAX_SQRT_RATIO)); tally.vectors += 2;
  // the spec's defining property: the greatest tick whose ratio is <= the input (checked by bisection on random inputs)
  let seed = 7n; const rnd = () => { seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n); return seed; };
  for (let i = 0; i < 300; i++) {
    const r = P.MIN_SQRT_RATIO + (((rnd() << 128n) | (rnd() << 64n) | rnd()) % (P.MAX_SQRT_RATIO - P.MIN_SQRT_RATIO));
    let lo = P.MIN_TICK; let hi = P.MAX_TICK;
    while (lo < hi) { const mid = Math.floor((lo + hi + 1) / 2); if (P.getSqrtRatioAtTick(mid) <= r) lo = mid; else hi = mid - 1; }
    assert.strictEqual(P.getTickAtSqrtRatio(r), lo);
  }
});

test('SqrtPriceMath and SwapMath: published vectors (v3-core test/SqrtPriceMath.spec.ts, test/SwapMath.spec.ts)', () => {
  const one = encodePriceSqrt(1, 1);
  const eq = (a, b) => { assert.strictEqual(a.toString(), String(b)); tally.vectors++; };
  eq(P.getNextSqrtPriceFromInput(one, E, E / 10n, false), '87150978765690771352898345369');
  eq(P.getNextSqrtPriceFromInput(one, E, E / 10n, true), '72025602285694852357767227579');
  eq(P.getNextSqrtPriceFromInput(one, 10n * E, 2n ** 100n, true), '624999999995069620');
  eq(P.getNextSqrtPriceFromInput(one, 1n, (2n ** 256n - 1n) / 2n, true), '1');
  eq(P.getNextSqrtPriceFromInput(1n, 1n, 2n ** 255n, true), '1');
  const sqrtP = 2n ** 160n - 1n; const L = 2n ** 128n - 1n;
  eq(P.getNextSqrtPriceFromInput(sqrtP, L, 2n ** 256n - 1n - (L << 96n) / sqrtP, true), '1');
  eq(P.getNextSqrtPriceFromInput(one, E / 10n, 0n, true), one);
  throwsMiss(() => P.getNextSqrtPriceFromInput(0n, 0n, E / 10n, false));
  throwsMiss(() => P.getNextSqrtPriceFromInput(1n, 0n, E / 10n, true));
  throwsMiss(() => P.getNextSqrtPriceFromInput(2n ** 160n - 1n, 1024n, 1024n, false)); tally.vectors += 3;
  eq(P.getNextSqrtPriceFromOutput(one, E, E / 10n, false), '88031291682515930659493278152');
  eq(P.getNextSqrtPriceFromOutput(one, E, E / 10n, true), '71305346262837903834189555302');
  eq(P.getNextSqrtPriceFromOutput(20282409603651670423947251286016n, 1024n, 262143n, true), '77371252455336267181195264');
  for (const [a, z] of [[4n, false], [5n, false], [262145n, true], [262144n, true]]) throwsMiss(() => P.getNextSqrtPriceFromOutput(20282409603651670423947251286016n, 1024n, a, z));
  tally.vectors += 4;
  const up = P.getAmount0Delta(one, encodePriceSqrt(121, 100), E, true); eq(up, '90909090909090910');
  eq(P.getAmount0Delta(one, encodePriceSqrt(121, 100), E, false), up - 1n);
  eq(P.getAmount1Delta(one, encodePriceSqrt(121, 100), E, true), '100000000000000000');
  eq(P.getAmount1Delta(one, encodePriceSqrt(121, 100), E, false), '99999999999999999');
  eq(P.getAmount0Delta(encodePriceSqrt(2n ** 90n, 1), encodePriceSqrt(2n ** 96n, 1), E, true), P.getAmount0Delta(encodePriceSqrt(2n ** 90n, 1), encodePriceSqrt(2n ** 96n, 1), E, false) + 1n);
  eq(P.getAmount0Delta(one, encodePriceSqrt(2, 1), 0n, true), 0n);
  // SwapMath.computeSwapStep — the eight cases of the spec
  const step = (...a) => P.computeSwapStep(...a);
  let s = step(one, encodePriceSqrt(101, 100), 2n * E, E, 600);
  eq(s.amountIn, '9975124224178055'); eq(s.feeAmount, '5988667735148'); eq(s.amountOut, '9925619580021728'); eq(s.sqrtRatioNextX96, encodePriceSqrt(101, 100));
  s = step(one, encodePriceSqrt(101, 100), 2n * E, -E, 600);
  eq(s.amountIn, '9975124224178055'); eq(s.feeAmount, '5988667735148'); eq(s.amountOut, '9925619580021728');
  s = step(one, encodePriceSqrt(1000, 100), 2n * E, E, 600);
  eq(s.amountIn, '999400000000000000'); eq(s.feeAmount, '600000000000000'); eq(s.amountOut, '666399946655997866');
  eq(s.sqrtRatioNextX96, P.getNextSqrtPriceFromInput(one, 2n * E, E - s.feeAmount, false));
  s = step(one, encodePriceSqrt(10000, 100), 2n * E, -E, 600);
  eq(s.amountIn, '2000000000000000000'); eq(s.feeAmount, '1200720432259356'); eq(s.amountOut, E);
  s = step(417332158212080721273783715441582n, 1452870262520218020823638996n, 159344665391607089467575320103n, -1n, 1);
  eq(s.amountIn, 1); eq(s.feeAmount, 1); eq(s.amountOut, 1); eq(s.sqrtRatioNextX96, '417332158212080721273783715441581');
  s = step(2n, 1n, 1n, 3915081100057732413702495386755767n, 1);
  eq(s.amountIn, '39614081257132168796771975168'); eq(s.feeAmount, '39614120871253040049813'); eq(s.amountOut, 0); eq(s.sqrtRatioNextX96, 1);
  s = step(2413n, 79887613182836312n, 1985041575832132834610021537970n, 10n, 1872);
  eq(s.amountIn, 0); eq(s.feeAmount, 10); eq(s.amountOut, 0); eq(s.sqrtRatioNextX96, 2413);
  const sp = 20282409603651670423947251286016n;
  s = step(sp, (sp * 11n) / 10n, 1024n, -4n, 3000); eq(s.amountOut, 0); eq(s.sqrtRatioNextX96, (sp * 11n) / 10n); eq(s.amountIn, 26215); eq(s.feeAmount, 79);
  s = step(sp, (sp * 9n) / 10n, 1024n, -263000n, 3000); eq(s.amountOut, 26214); eq(s.sqrtRatioNextX96, (sp * 9n) / 10n); eq(s.amountIn, 1); eq(s.feeAmount, 1);
  // LiquidityMath.addDelta reverts LS / LA
  throwsMiss(() => P.addDelta(0n, -1n)); throwsMiss(() => P.addDelta(2n ** 128n - 15n, 15n)); eq(P.addDelta(1n, -1n), 0); tally.vectors += 2;
});

test('V2 / Camelot getAmountOut: the contract formula, edge cases, directional fees, fail closed', () => {
  const mk = (o) => ({ kind: 'v2', address: '0xp', token0: '0xa', token1: '0xb', reserve0: 1000n * E, reserve1: 2_000_000n * 10n ** 6n, loadedBlock: 10, syncedBlock: 10, cursor: [10, Infinity], stale: null, feeNum: 997n, feeDen: 1000n, ...o });
  const p = mk();
  const ref = (a, rI, rO) => (a * 997n * rO) / (rI * 1000n + a * 997n); // UniswapV2Library.getAmountOut
  for (const a of [10n ** 12n, E, 50n * E, 999n * E, 10n ** 30n]) assert.strictEqual(P.quote(p, '0xa', a).amountOut, ref(a, p.reserve0, p.reserve1));
  assert.strictEqual(P.quote(p, '0xB', 1000n * 10n ** 6n).amountOut, ref(1000n * 10n ** 6n, p.reserve1, p.reserve0), 'direction by token, case-insensitive');
  assert.strictEqual(P.quote(p, '0xa', 0n), null, 'zero in');
  assert.strictEqual(P.quote(mk({ reserve0: 0n }), '0xa', E), null, 'empty reserve');
  assert.strictEqual(P.quote(p, '0xc', E), null, 'token not in pair');
  assert.strictEqual(P.quote(p, '0xa', 2n ** 255n), null, 'SafeMath overflow');
  assert.strictEqual(P.quote(mk({ reserve1: 1n }), '0xa', 1n), null, 'rounds to zero: null like the eth_call path');
  // Pancake 9975/10000 differs from 997/1000
  const pc = mk({ feeNum: 9975n, feeDen: 10000n });
  assert.strictEqual(P.quote(pc, '0xa', E).amountOut, (E * 9975n * p.reserve1) / (p.reserve0 * 10000n + E * 9975n));
  assert.notStrictEqual(P.quote(pc, '0xa', E).amountOut, P.quote(p, '0xa', E).amountOut);
  // Camelot: the fee of the INPUT token, denominator 100000
  const cm = mk({ camelot: true, fee0: 300n, fee1: 40n, stableSwap: false });
  const cref = (a, rA, rB, f) => (a * (100000n - f) * rB) / (rA * 100000n + a * (100000n - f));
  assert.strictEqual(P.quote(cm, '0xa', E).amountOut, cref(E, cm.reserve0, cm.reserve1, 300n));
  assert.strictEqual(P.quote(cm, '0xb', 10n ** 9n).amountOut, cref(10n ** 9n, cm.reserve1, cm.reserve0, 40n));
  assert.strictEqual(P.quote({ ...cm, stableSwap: true }, '0xa', E), null, 'stable curve not ported');
  tally.vectors += 14;
});

test('V2 events: Sync sets reserves, Camelot fee update, unknown / out-of-order / removed / not-synced → null', () => {
  const C = ethers.AbiCoder.defaultAbiCoder();
  const base = () => ({ kind: 'v2', address: '0xpair', token0: '0xa', token1: '0xb', reserve0: 5n * E, reserve1: 5n * E, loadedBlock: 100, syncedBlock: 100, cursor: [100, Infinity], stale: null, camelot: true, fee0: 300n, fee1: 300n, stableSwap: false });
  const log = (bn, i, topic, data, extra = {}) => ({ address: '0xPAIR', blockNumber: bn, index: i, topics: [topic], data, ...extra });
  const sync = (bn, i, r0, r1) => log(bn, i, P.T.sync, C.encode(['uint112', 'uint112'], [r0, r1]));
  let p = base();
  assert.strictEqual(P.apply(p, sync(100, 3, 1n, 1n)).skipped, 'already in the loaded state');
  assert.strictEqual(p.reserve0, 5n * E);
  assert.ok(P.apply(p, sync(101, 2, 7n * E, 3n * E)).applied);
  assert.strictEqual(P.quote(p, '0xa', E, 101), null, 'not advanced to block 101 yet');
  assert.ok(P.advance(p, 101));
  assert.strictEqual(P.quote(p, '0xa', E, 101).amountOut, (E * 99700n * 3n * E) / (7n * E * 100000n + E * 99700n));
  assert.strictEqual(P.quote(p, '0xa', E, 102), null, 'state older than the asked block');
  assert.ok(P.apply(p, log(102, 0, P.T.camelotFee, C.encode(['uint16', 'uint16'], [100, 2000]))).applied);
  P.advance(p, 102);
  assert.strictEqual(P.quote(p, '0xb', E, 102).amountOut, (E * 98000n * 7n * E) / (3n * E * 100000n + E * 98000n), 'token1 fee now 2%');
  assert.ok(P.apply(p, log(103, 0, ethers.id('Transfer(address,address,uint256)'), '0x')).applied, 'LP token transfer is harmless');
  // out of order
  assert.ok(P.apply(p, sync(103, 5, 1n, 1n)).applied);
  assert.match(P.apply(p, sync(103, 4, 1n, 1n)).stale, /out-of-order/);
  assert.strictEqual(P.quote(p, '0xa', E), null);
  // unknown topic
  p = base(); assert.match(P.apply(p, log(101, 0, ethers.id('Weird(uint256)'), '0x')).stale, /unknown/); assert.strictEqual(P.quote(p, '0xa', E), null);
  // reorg
  p = base(); assert.match(P.apply(p, { ...sync(101, 0, 1n, 1n), removed: true }).stale, /reorg/);
  // Camelot curve switch
  p = base(); assert.match(P.apply(p, log(101, 0, P.T.camelotStable, C.encode(['bool', 'bool'], [false, true]))).stale, /curve/);
  // another pool's log is not ours and changes nothing
  p = base(); assert.strictEqual(P.apply(p, { ...sync(101, 0, 1n, 1n), address: '0xother' }).skipped, 'another address'); assert.strictEqual(p.stale, null);
  // advance cannot go back
  p = base(); P.advance(p, 105); assert.strictEqual(P.advance(p, 104), false); assert.ok(p.stale);
  // a log inside an already-advanced block is out of order
  p = base(); P.advance(p, 105); assert.match(P.apply(p, sync(105, 1, 1n, 1n)).stale, /out-of-order/);
});

// ───────────── the real Uniswap V3 contracts on ganache ─────────────
const ACTOR = `pragma solidity ^0.8.24;
interface IPMPool { function mint(address,int24,int24,uint128,bytes calldata) external returns (uint256,uint256); function burn(int24,int24,uint128) external returns (uint256,uint256);
  function swap(address,bool,int256,uint160,bytes calldata) external returns (int256,int256); function token0() external view returns (address); function token1() external view returns (address); }
interface IPMTok { function transfer(address,uint256) external returns (bool); }
// test actor: holds tokens and pays the real pool's callbacks (the real counterpart is any router / LP on Arbitrum)
contract PoolMathActor {
  function mint(address p, int24 lo, int24 hi, uint128 a) external { IPMPool(p).mint(address(this), lo, hi, a, ""); }
  function burn(address p, int24 lo, int24 hi, uint128 a) external { IPMPool(p).burn(lo, hi, a); }
  function swap(address p, bool z, int256 a, uint160 lim) external { IPMPool(p).swap(address(this), z, a, lim, ""); }
  function uniswapV3MintCallback(uint256 a0, uint256 a1, bytes calldata) external { if (a0 > 0) IPMTok(IPMPool(msg.sender).token0()).transfer(msg.sender, a0); if (a1 > 0) IPMTok(IPMPool(msg.sender).token1()).transfer(msg.sender, a1); }
  function uniswapV3SwapCallback(int256 d0, int256 d1, bytes calldata) external { if (d0 > 0) IPMTok(IPMPool(msg.sender).token0()).transfer(msg.sender, uint256(d0)); if (d1 > 0) IPMTok(IPMPool(msg.sender).token1()).transfer(msg.sender, uint256(d1)); }
}`;

async function chain() {
  const mocks = fs.readFileSync(path.join(__dirname, 'mocks', 'ChainMocks.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'M.sol': { content: mocks }, 'A.sol': { content: ACTOR } }, settings: { evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter((e) => e.severity === 'error'); if (errs.length) throw new Error(errs[0].formattedMessage);
  const art = { ...out.contracts['M.sol'], ...out.contracts['A.sol'] };
  const eth = ganache.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 2 } });
  const bp = new ethers.BrowserProvider(eth); const signer = await bp.getSigner(0);
  const dep = async (abi, bytecode, ...a) => { const c = await new ethers.ContractFactory(abi, bytecode, signer).deploy(...a); await c.waitForDeployment(); return c; };
  const depM = (n, ...a) => dep(art[n].abi, '0x' + art[n].evm.bytecode.object, ...a);
  const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'uniswap-v3', n + '.json'), 'utf8'));
  const F = fx('UniswapV3Factory'); const Q = fx('QuoterV2');
  const factory = await dep(F.abi, F.bytecode);
  const mc = await depM('MockMulticall3');
  const tA = await depM('MockERC20', 'TKA', 18); const tB = await depM('MockERC20', 'TKB', 18);
  const quoter = await dep(Q.abi, Q.bytecode, await factory.getAddress(), await tA.getAddress());
  const actor = await depM('PoolMathActor');
  const A = await actor.getAddress();
  for (const t of [tA, tB]) await (await t.mint(A, 10n ** 40n)).wait();
  const [t0, t1] = [await tA.getAddress(), await tB.getAddress()].sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1));
  const poolAbi = ['function initialize(uint160)', 'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)', 'function liquidity() view returns (uint128)'];
  const tx = async (p) => (await p).wait();
  const makePool = async (fee, sqrtP) => {
    await tx(factory.createPool(t0, t1, fee));
    const addr = await factory.getPool(t0, t1, fee);
    const pool = new ethers.Contract(addr, poolAbi, signer);
    await tx(pool.initialize(sqrtP));
    return { address: addr.toLowerCase(), pool, fee };
  };
  // explicit gas: ganache's estimate leaves too little for the pool's callback under the 63/64 rule
  const G = { gasLimit: 8000000n };
  const act = { mint: (...a) => actor.mint(...a, G), burn: (...a) => actor.burn(...a, G), swap: (...a) => actor.swap(...a, G) };
  return { bp, signer, factory, mc: await mc.getAddress(), quoter: await quoter.getAddress(), Q, actor: act, t0, t1, makePool, tx };
}

async function quoterOut(env, pool, tokenIn, amountIn, block) {
  const q = new ethers.Contract(env.quoter, env.Q.abi, env.bp);
  const tokenOut = tokenIn === env.t0 ? env.t1 : env.t0;
  try { const r = await q.quoteExactInputSingle.staticCall({ tokenIn, tokenOut, amountIn, fee: pool.fee, sqrtPriceLimitX96: 0 }, { blockTag: block }); return { out: BigInt(r[0]), sqrt: BigInt(r[1]), crossed: Number(r[2]) }; } catch (_) { return null; }
}

// compare every local quote with QuoterV2 at the state's block; returns counts
async function compareAll(env, pool, st, sizes, label) {
  const res = { match: 0, nullLocal: 0, crossedMax: 0 };
  for (const tin of [env.t0, env.t1]) {
    for (const a of sizes) {
      const loc = P.explain(st, tin, a, st.syncedBlock);
      const real = await quoterOut(env, pool, tin, a, st.syncedBlock);
      if (!loc.ok && loc.why === 'zero out') { assert.ok(real && real.out === 0n, `${label}: local says 0 out, QuoterV2 says ${real && real.out}`); res.match++; tally.quoter++; continue; }
      if (!loc.ok) {
        assert.match(loc.why, /window|not loaded|price limit/, `${label}: local unsure for a reason that is not a window/limit: ${loc.why}`);
        res.nullLocal++; continue;
      }
      assert.ok(real, `${label}: QuoterV2 failed where local answered ${loc.amountOut}`);
      assert.strictEqual(loc.amountOut, real.out, `${label}: amount out for ${a} ${tin === env.t0 ? '0→1' : '1→0'}`);
      assert.strictEqual(loc.sqrtPriceX96After, real.sqrt, `${label}: price after for ${a}`);
      res.match++; tally.quoter++; res.crossedMax = Math.max(res.crossedMax, loc.crossedTicks);
      if (loc.crossedTicks > 0) tally.crossings++;
    }
  }
  return res;
}

test('V3 against the real UniswapV3Pool + QuoterV2: single-tick and multi-tick swaps, Mint/Burn/Swap logs, window, staleness', { timeout: 600000 }, async () => {
  const env = await chain();
  const sizes = [1n, 1000n, 10n ** 12n, 10n ** 15n, E, 10n * E, 100n * E, 1000n * E, 5000n * E, 20000n * E, 10n ** 23n];
  // fee 500 / spacing 10, price near tick 1234, positions crossing several bitmap words (a word is 2560 ticks here)
  const p500 = await env.makePool(500, P.getSqrtRatioAtTick(1234) + 12345n);
  const positions = [[-887270, 887270, 10n ** 18n], [-600, 600, 3n * 10n ** 19n], [1000, 3000, 5n * 10n ** 19n], [-2000, 1230, 2n * 10n ** 19n], [1240, 1300, 4n * 10n ** 20n], [-6000, 9000, 10n ** 19n], [2600, 5200, 7n * 10n ** 19n], [-3000, -2560, 9n * 10n ** 19n]];
  for (const [lo, hi, a] of positions) await env.tx(env.actor.mint(p500.address, lo, hi, a));
  const market = { id: 'u500', venueId: 'uniswap_v3', kind: 'v3', address: p500.address, quoter: env.quoter };
  const stats = {};
  const st = await P.loadPool(env.bp, market, { multicall: env.mc, stats });
  assert.ok(!st.unsupported, st.unsupported);
  assert.strictEqual(stats.rpc, 4, 'block number + 3 multicall rounds');
  assert.strictEqual(st.fee, 500); assert.strictEqual(st.tickSpacing, 10);
  const slot = await p500.pool.slot0(); assert.strictEqual(st.sqrtPriceX96, BigInt(slot[0])); assert.strictEqual(st.tick, Number(slot[1]));
  let r = await compareAll(env, p500, st, sizes, 'fee 500 fresh');
  assert.ok(r.match >= 12 && r.nullLocal <= 10, 'small and mid sizes answered locally, the rest leave the 5-word window: ' + JSON.stringify(r));
  const deep = await P.loadPool(env.bp, market, { multicall: env.mc, radius: 40 });
  const rd = await compareAll(env, p500, deep, sizes, 'fee 500 radius 40');
  assert.ok(rd.match > r.match && rd.crossedMax >= 6, 'a wider window answers the large sizes too: ' + JSON.stringify(rd));
  assert.ok(r.crossedMax >= 3, 'some swaps cross several initialized ticks: ' + r.crossedMax);

  // real swaps, mints and burns; the logs alone bring the local state to the new block
  const ops = [
    () => env.actor.swap(p500.address, true, 30n * E, P.MIN_SQRT_RATIO + 1n),
    () => env.actor.mint(p500.address, 1100, 1240, 3n * 10n ** 20n), // new initialized tick 1100 (upper 1240 is new too)
    () => env.actor.swap(p500.address, false, 200n * E, P.MAX_SQRT_RATIO - 1n),
    () => env.actor.burn(p500.address, 1240, 1300, 4n * 10n ** 20n), // tick 1300 becomes uninitialized; 1240 stays (the other position)
    () => env.actor.mint(p500.address, -10, 10, 0n + 10n ** 19n),
    () => env.actor.burn(p500.address, -600, 600, 10n ** 19n), // partial burn
    () => env.actor.burn(p500.address, -600, 600, 0n), // a poke: Burn of 0
    () => env.actor.swap(p500.address, true, 5n * E, P.MIN_SQRT_RATIO + 1n),
  ];
  for (const op of ops) await env.tx(op());
  const head = await env.bp.getBlockNumber();
  const logs = await env.bp.getLogs({ address: p500.address, fromBlock: st.loadedBlock - 1, toBlock: head });
  let applied = 0;
  for (const l of logs) { const x = P.apply(st, l); assert.ok(!x.stale, x.stale); if (x.applied) applied++; }
  assert.strictEqual(applied, ops.length, 'every swap / mint / burn log applied (one each)');
  assert.ok(P.advance(st, head));
  const fresh = await P.loadPool(env.bp, market, { multicall: env.mc, blockTag: head });
  for (const k of ['sqrtPriceX96', 'tick', 'liquidity']) assert.strictEqual(st[k], fresh[k], 'log-driven ' + k + ' equals a fresh load');
  for (const [w, bits] of st.words) if (fresh.words.has(w)) assert.strictEqual(bits, fresh.words.get(w), 'bitmap word ' + w);
  for (const [t, info] of fresh.ticks) if (st.words.has((t / 10) >> 8)) assert.deepStrictEqual(st.ticks.get(t), info, 'tick ' + t);
  for (const t of st.ticks.keys()) if (fresh.words.has((t / 10) >> 8)) assert.ok(fresh.ticks.has(t), 'no tick kept that the pool dropped: ' + t);
  assert.ok(!st.ticks.has(1300) && st.ticks.has(1100) && st.ticks.has(1240), 'burn removed tick 1300, mint added 1100');
  assert.strictEqual(P.needsRefresh(st), false, 'price still well inside the window');
  r = await compareAll(env, p500, st, sizes, 'fee 500 after logs');
  assert.ok(r.match >= 10 && r.crossedMax >= 1, JSON.stringify(r));

  // the verifier: exact against QuoterV2 at the same block; a state off by one wei of price is caught
  const v = await P.verify(env.bp, st, [10n ** 12n, 10n ** 15n, E], market);
  assert.ok(v.ok && v.compared === 6, JSON.stringify(v.rows.map((x) => x.why || x.match)));
  const lying = { ...st, sqrtPriceX96: st.sqrtPriceX96 + 1n };
  assert.strictEqual((await P.verify(env.bp, lying, [E], market)).ok, false, 'a one-wei price error is a mismatch');

  // outside the loaded window → null (never a guess); the chain still answers
  await env.tx(env.factory.enableFeeAmount(100, 1)); // as Uniswap governance did on Arbitrum (v3-core 1.0.1 ships 500/3000/10000)
  const p100 = await env.makePool(100, P.getSqrtRatioAtTick(-77));
  for (const [lo, hi, a] of [[-887272, 887272, 10n ** 17n], [-100, 50, 10n ** 21n], [-700, -300, 10n ** 21n], [200, 900, 10n ** 21n]]) await env.tx(env.actor.mint(p100.address, lo, hi, a));
  const m100 = { id: 'u100', venueId: 'uniswap_v3', kind: 'v3', address: p100.address };
  const narrow = await P.loadPool(env.bp, m100, { multicall: env.mc, radius: 0 });
  assert.strictEqual(narrow.window[0], narrow.window[1]);
  assert.strictEqual(P.needsRefresh(narrow), true, 'a one-word window is always at its edge');
  // the price leaves the window through logs: every quote is null, and needsRefresh says reload
  const moved = { ...st, tick: st.tick + 2560 * 3, sqrtPriceX96: P.getSqrtRatioAtTick(st.tick + 2560 * 3) };
  assert.strictEqual(P.needsRefresh(moved), true); assert.strictEqual(P.quote(moved, env.t0, 10n ** 12n), null);
  const big = P.explain(narrow, env.t0, 1000n * E);
  assert.strictEqual(big.ok, false); assert.match(big.why, /outside the loaded tick window/);
  assert.ok(await quoterOut(env, p100, env.t0, 1000n * E, narrow.syncedBlock), 'QuoterV2 answers the same swap');
  const wide = await P.loadPool(env.bp, m100, { multicall: env.mc, radius: 4 });
  // sizes kept below the far ticks: a QuoterV2 walk over ~3500 empty bitmap words of a spacing-1 pool takes minutes on ganache
  r = await compareAll(env, p100, wide, sizes.slice(0, 8), 'fee 100 / spacing 1');
  assert.ok(r.match >= 12 && r.crossedMax >= 2, JSON.stringify(r));
  // a tick the window claims initialized but whose data is missing → null
  const holed = { ...wide, ticks: new Map(wide.ticks) }; holed.ticks.delete([...holed.ticks.keys()].sort((a, b) => a - b).find((t) => t > wide.tick));
  const crossing = sizes.find((a) => { const x = P.explain(wide, env.t1, a); return x.ok && x.crossedTicks >= 1; });
  assert.ok(crossing, 'a size that crosses the next initialized tick above');
  const h = P.explain(holed, env.t1, crossing);
  assert.strictEqual(h.ok, false); assert.match(h.why, /not loaded/, 'a missing tick is never guessed');

  // staleness and fail-closed paths on the real state
  assert.strictEqual(P.quote(st, env.t0, E, head + 1), null, 'state older than the asked block');
  assert.strictEqual(P.quote(st, env.t0, 2n ** 255n), null, 'amount does not fit int256');
  assert.strictEqual(P.quote(st, env.t0, 0n), null);
  const s2 = { ...st, cursor: [...st.cursor] };
  assert.match(P.apply(s2, logs[logs.length - 1]).stale, /out-of-order/, 'a log of a block already advanced past is out of order');
  const s3 = await P.loadPool(env.bp, market, { multicall: env.mc, blockTag: head - 3 });
  const later = logs.filter((l) => l.blockNumber > head - 3);
  assert.match(P.apply(s3, later[1]).stale || 'applied', /applied/);
  assert.match(P.apply(s3, later[0]).stale, /out-of-order/, 'a log older than the last one applied marks the pool stale');
  assert.strictEqual(P.quote(s3, env.t0, E), null);

  // Pancake fee tier 2500 / spacing 50 (same math; the real Pancake pools are compared on Arbitrum by the real check)
  await env.tx(env.factory.enableFeeAmount(2500, 50));
  const p2500 = await env.makePool(2500, P.getSqrtRatioAtTick(-23456));
  for (const [lo, hi, a] of [[-887250, 887250, 10n ** 18n], [-24000, -23000, 3n * 10n ** 20n], [-23500, -20000, 10n ** 20n], [-30000, -23450, 2n * 10n ** 20n]]) await env.tx(env.actor.mint(p2500.address, lo, hi, a));
  const s2500 = await P.loadPool(env.bp, { id: 'u2500', venueId: 'uniswap_v3', kind: 'v3', address: p2500.address }, { multicall: env.mc });
  assert.strictEqual(s2500.tickSpacing, 50); assert.strictEqual(s2500.fee, 2500);
  r = await compareAll(env, p2500, s2500, sizes, 'fee 2500 / spacing 50');
  assert.ok(r.match >= 12 && r.crossedMax >= 2, JSON.stringify(r));
  console.log(`# poolmath reference: ${tally.vectors} published vectors, ${tally.quoter} quotes equal to the real QuoterV2 (${tally.crossings} crossing initialized ticks)`);
});

test('V3 log decoding: Pancake Swap topic, unknown topic, Uniswap topic on a Pancake pool, unported venues', () => {
  const C = ethers.AbiCoder.defaultAbiCoder();
  const base = (flavor) => ({ kind: 'v3', flavor, address: '0xp', token0: '0xa', token1: '0xb', fee: 500, tickSpacing: 10, sqrtPriceX96: P.getSqrtRatioAtTick(0), tick: 0, liquidity: E, words: new Map([[-1, 0n], [0, 0n]]), ticks: new Map(), loadedBlock: 5, syncedBlock: 5, cursor: [5, Infinity], stale: null });
  const pcs = base('pancake');
  const data = C.encode(['int256', 'int256', 'uint160', 'uint128', 'int24', 'uint128', 'uint128'], [1n, -1n, P.getSqrtRatioAtTick(-7), 3n * E, -7, 0n, 0n]);
  assert.ok(P.apply(pcs, { address: '0xp', blockNumber: 6, index: 0, topics: [P.T.pcsSwap, ethers.ZeroHash, ethers.ZeroHash], data }).applied);
  assert.strictEqual(pcs.tick, -7); assert.strictEqual(pcs.liquidity, 3n * E); assert.strictEqual(pcs.sqrtPriceX96, P.getSqrtRatioAtTick(-7));
  const wrong = base('pancake');
  assert.match(P.apply(wrong, { address: '0xp', blockNumber: 6, index: 0, topics: [P.T.v3Swap], data: '0x' }).stale, /unknown/, 'a Uniswap-shaped Swap on a Pancake pool is not trusted');
  const flash = base('uniswap');
  assert.ok(P.apply(flash, { address: '0xp', blockNumber: 6, index: 0, topics: [ethers.id('Flash(address,address,uint256,uint256,uint256,uint256)')], data: '0x' }).applied, 'Flash changes nothing a quote reads');
  // mint outside the window changes nothing tracked; inside, the bitmap and liquidity follow
  const m = base('uniswap'); const t = (n) => ethers.toBeHex(BigInt.asUintN(256, BigInt(n)), 32);
  const mint = (lo, hi, amt, i) => ({ address: '0xp', blockNumber: 7, index: i, topics: [P.T.mint, ethers.ZeroHash, t(lo), t(hi)], data: C.encode(['address', 'uint128', 'uint256', 'uint256'], [ethers.ZeroAddress, amt, 0n, 0n]) });
  assert.ok(P.apply(m, mint(-20, 30, 5n, 0)).applied);
  assert.strictEqual(m.liquidity, E + 5n); assert.deepStrictEqual(m.ticks.get(-20), { gross: 5n, net: 5n }); assert.deepStrictEqual(m.ticks.get(30), { gross: 5n, net: -5n });
  assert.strictEqual(m.words.get(-1), 1n << 254n); assert.strictEqual(m.words.get(0), 1n << 3n);
  assert.ok(P.apply(m, mint(100000, 100010, 9n, 1)).applied); assert.strictEqual(m.liquidity, E + 5n, 'out of range and outside the window');
  const burn = { address: '0xp', blockNumber: 7, index: 2, topics: [P.T.burn, ethers.ZeroHash, t(-20), t(30)], data: C.encode(['uint128', 'uint256', 'uint256'], [5n, 0n, 0n]) };
  assert.ok(P.apply(m, burn).applied); assert.strictEqual(m.liquidity, E); assert.strictEqual(m.ticks.size, 0); assert.strictEqual(m.words.get(0), 0n);
  // a burn of more than the tick holds is impossible on chain: stale, not negative liquidity
  assert.match(P.apply(m, { ...burn, index: 3 }).stale, /could not be applied/);
  // venues with no port answer null (eth_call), never a guess
  assert.strictEqual(P.quote({ unsupported: 'venue camelot_v3 not ported' }, '0xa', E), null);
});

test('loadPools: one block for every pool, unported venues and failed reads marked, not guessed', async () => {
  const env = await chain();
  const p = await env.makePool(3000, P.getSqrtRatioAtTick(4000));
  await env.tx(env.actor.mint(p.address, -60000, 60000, 10n ** 20n));
  const stats = {};
  const m = await P.loadPools(env.bp, [
    { id: 'a', venueId: 'uniswap_v3', kind: 'v3', address: p.address },
    { id: 'b', venueId: 'sushi_v3', kind: 'v3', address: p.address },
    { id: 'c', venueId: 'curve_stable', kind: 'curve', address: '0x' + '11'.repeat(20) },
    { id: 'd', venueId: 'uniswap_v2', kind: 'v2', address: '0x' + '22'.repeat(20) }, // no contract there: read fails
  ], { multicall: env.mc, stats, radius: 4 });
  assert.strictEqual(stats.rpc, 4, 'three multicall rounds for all pools together (+ the block number)');
  const s = m.get(p.address); assert.ok(!s.unsupported && s.ticks.size === 2);
  assert.match(m.get('0x' + '11'.repeat(20)).unsupported, /not ported/);
  assert.match(m.get('0x' + '22'.repeat(20)).unsupported, /read failed/);
  assert.strictEqual(P.quote(m.get('0x' + '22'.repeat(20)), '0xa', E), null);
});
