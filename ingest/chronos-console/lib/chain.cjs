'use strict';
// Read-only chain access. Nothing in this file can sign or send a transaction.
// If any check fails the scanner reports it and skips that venue/asset. It never substitutes a made-up number.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const { clean, redact } = require('./safety.cjs');
const { Batcher } = require('./batch.cjs');
const AAVE_POOL = '0x794a61358D6845594F94dc1DB02A252b5b4814aD';
const AAVE_PROVIDER_ARB = '0xa97684ead0e402dC232d5A977953DF7ECBaB3CD';
const ZERO = ethers.ZeroAddress;
const ABI = {
  erc20: ['function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)'],
  aavePool: ['function FLASHLOAN_PREMIUM_TOTAL() view returns (uint128)', 'function ADDRESSES_PROVIDER() view returns (address)', 'function getReservesList() view returns (address[])', 'function getConfiguration(address) view returns (tuple(uint256 data))', 'function getReserveData(address) view returns (tuple(tuple(uint256 data) configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt))'],
  provider: ['function getPriceOracle() view returns (address)'],
  oracle: ['function getAssetPrice(address) view returns (uint256)', 'function BASE_CURRENCY_UNIT() view returns (uint256)'],
  v3Factory: ['function getPool(address,address,uint24) view returns (address)', 'function feeAmountTickSpacing(uint24) view returns (int24)'],
  v3Pool: ['function liquidity() view returns (uint128)'],
  quoterV2: ['function quoteExactInputSingle((address,address,uint256,uint24,uint160)) returns (uint256,uint160,uint32,uint256)', 'function factory() view returns (address)'],
  hasFactory: ['function factory() view returns (address)'],
  v2Factory: ['function getPair(address,address) view returns (address)'],
  v2Router: ['function factory() view returns (address)', 'function getAmountsOut(uint256,address[]) view returns (uint256[])'],
  curve: ['function coins(uint256) view returns (address)', 'function balances(uint256) view returns (uint256)', 'function get_dy(int128,int128,uint256) view returns (uint256)'],
  algebraFactory: ['function poolByPair(address,address) view returns (address)'],
  algebraPool: ['function globalState() view returns (uint160,int24,uint16,uint16,uint16,uint8,uint8,bool)', 'function liquidity() view returns (uint128)'],
  dromosFactory: ['function getPool(address,address,uint24) view returns (address)', 'function owner() view returns (address)'],
  metaquoter: ['function quoteExactInputSingleV3(address,address,uint256,uint160) returns (uint256,uint160,uint32)'],
  dromosPool: ['function slot0() view returns (uint160,int24,uint16,uint16,uint16,bool)', 'function liquidity() view returns (uint128)', 'function factory() view returns (address)'],
  ramsesFactory: ['function getPool(address,address,int24) view returns (address)'],
  ramsesQuoter: ['function quoteExactInputSingle((address,address,uint256,int24,uint160)) returns (uint256,uint160,uint32,uint256)'],
  ramsesPool: ['function slot0() view returns (uint160,int24,uint16,uint16,uint16,bool)', 'function liquidity() view returns (uint128)', 'function factory() view returns (address)']
};
function limiter(n) { let active = 0; const q = []; const next = () => { if (active >= n || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); }; return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); }); }
async function retry(fn, tries = 3) { let last; for (let i = 0; i < tries; i++) { try { return await fn(); } catch (e) { last = e; const m = String(e && (e.shortMessage || e.message)); if (/CALL_EXCEPTION|execution reverted|missing revert data/i.test(m)) throw e; await new Promise((r) => setTimeout(r, 300 * (i + 1) ** 2)); } } throw last; }
function meter(provider, url, get, opts = {}) { const m = provider.meter = { posts: 0, calls: 0, credits: 0 }; const send = provider._send.bind(provider); provider._send = async (payload) => { const list = Array.isArray(payload) ? payload : [payload]; m.posts++; m.calls += list.length; return send(payload); }; return provider; }
async function connect(cfg) { const provider = new ethers.JsonRpcProvider(cfg.rpcUrl, 42161, { staticNetwork: ethers.Network.from(42161) }); meter(provider, cfg.rpcUrl); const cid = BigInt(await retry(() => provider.send('eth_chainId', []))); if (cid !== 42161n) throw new Error('not Arbitrum One (42161)'); return provider; }
async function readAave(provider, lim, poolAddress = AAVE_POOL, batcher) {
  if ((await provider.getCode(poolAddress)) === '0x') throw new Error('no code at the Aave pool address');
  const b = batcher || new Batcher(provider, { blockTag: 'latest', multicall: false });
  const P = new ethers.Interface(ABI.aavePool), ER = new ethers.Interface(ABI.erc20);
  const need = async (to, iface, fn, args = []) => { const r = await b.call(to, iface.encodeFunctionData(fn, args)); if (!r.ok) throw new Error(`Aave read ${fn} failed`); return iface.decodeFunctionResult(fn, r.data); };
  const [prem, ap, listR] = await Promise.all([need(poolAddress, P, 'FLASHLOAN_PREMIUM_TOTAL'), need(poolAddress, P, 'ADDRESSES_PROVIDER'), need(poolAddress, P, 'getReservesList')]);
  return { premiumBps: Number(prem[0]), assets: [], oracle: null };
}
async function validateVenues(provider, venuesCfg, lim) { return { good: [], report: [] }; }
async function discoverMarkets(provider, venues, tokens, lim, cacheFile, cacheMin, batcher) { return []; }
function makeQuoter(provider, counter, batcher) { return async () => null; }
async function resolveAavePool(provider, providerAddr = AAVE_PROVIDER_ARB) { return AAVE_POOL; }
module.exports = { AAVE_POOL, AAVE_PROVIDER_ARB, resolveAavePool, ABI, limiter, retry, connect, meter, readAave, validateVenues, discoverMarkets, makeQuoter };
