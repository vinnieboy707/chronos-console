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
const ABI = { erc20: ['function decimals() view returns (uint8)'] };
function limiter(n) { let active = 0; const q = []; const next = () => { if (active >= n || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); }; return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); }); }
async function retry(fn, tries = 3) { let last; for (let i = 0; i < tries; i++) { try { return await fn(); } catch (e) { last = e; const m = String(e && (e.shortMessage || e.message)); if (/CALL_EXCEPTION|execution reverted|missing revert data/i.test(m)) throw e; await new Promise((r) => setTimeout(r, 300 * (i + 1) ** 2)); } } throw last; }
function meter(provider, url, get, opts = {}) { return provider; }
async function connect(cfg) { const provider = new ethers.JsonRpcProvider(cfg.rpcUrl, 42161, { staticNetwork: ethers.Network.from(42161) }); const cid = BigInt(await retry(() => provider.send('eth_chainId', []))); if (cid !== 42161n) throw new Error('not Arbitrum One'); return provider; }
async function readAave(provider, lim, poolAddress = AAVE_POOL, batcher) { throw new Error('full chain.cjs second half syncs next; this stub parses only'); }
async function validateVenues(provider, venuesCfg, lim) { return { good: [], report: [] }; }
async function discoverMarkets() { return []; }
function makeQuoter() { return async () => null; }
async function resolveAavePool() { return AAVE_POOL; }
module.exports = { AAVE_POOL, AAVE_PROVIDER_ARB, resolveAavePool, ABI, limiter, retry, connect, meter, readAave, validateVenues, discoverMarkets, makeQuoter };
