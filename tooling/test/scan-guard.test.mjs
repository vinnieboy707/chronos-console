// PURPOSE: The plausibility guard decides whether a quoted edge is money or noise.
// The plausibility guard decides whether a quoted edge is money or noise.
// Identity is an ADDRESS, never a display symbol: USDC.e and native USDC render as the same word
// but are different tokens, so only a repeated address is a degenerate hop. Cases 1-3 use edge
// shapes from REAL scans of Arbitrum One (blocks 527963299 / 527963541); cases 4-5 pin the
// address rule directly. A guard that says "candidate" to case 1 or 2 hands the owner a fake trade.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVerdict } from '../lib/scan-run.mjs';

const A = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'; // native USDC
const E = '0xff970a61a04b1ca14834a43f5d4533ebdDbdc'; // USDC.e (different token, same display word)
const W = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1'; // WETH

test('a venue the contract cannot call is never an opportunity (engine executable flag)', () => {
  const v = parseVerdict({
    path: ['ARB', 'USDC', 'USD0', 'LUSD', 'ARB'],
    pathAddr: ['0x1', '0x2', '0x3', '0x4', '0x1'],
    venues: ['uniswap_v3:3000:0xD17512', 'camelot_v2:0x1C31fB', 'uniswap_v3:100:0x2f4B6b', 'uniswap_v3:500:0xd35D20'],
    executable: [true, false, true, true],
    priced: [true, true, true, true],
    edgeBps: 5651.9,
  });
  assert.equal(v.verdict, 'not-tradable');
  assert.match(v.why, /no adapter/);
});

test('a repeated ADDRESS is a degenerate cycle, even when the symbols read fine', () => {
  const v = parseVerdict({
    path: ['ARB', 'USDC', 'USDC', 'USD0', 'ARB'],
    pathAddr: ['0x1', A, A, '0x4', '0x1'],
    venues: ['uniswap_v3:500:0xb0f6cA', 'uniswap_v3:500:0xc1ad23', 'uniswap_v3:500:0x1C31fB', 'pancake_v3:500:0x81D1cc'],
    executable: [true, true, true, true],
    priced: [true, true, true, true],
    edgeBps: 2397.8,
  });
  assert.equal(v.verdict, 'degenerate-cycle');
  assert.match(v.why, new RegExp(A, 'i'));
});

test('same display word, different addresses, plausible edge: judged on size, not flagged degenerate', () => {
  const v = parseVerdict({
    path: ['USDC', 'USDC', 'WETH', 'USDC'],
    pathAddr: [E, A, W, E],
    venues: ['uniswap_v3:500:0xaaa', 'uniswap_v3:500:0xbbb', 'uniswap_v3:500:0xccc'],
    executable: [true, true, true],
    priced: [true, true, true],
    edgeBps: 120,
  });
  assert.equal(v.verdict, 'candidate');
  assert.match(v.action, /shadow-test/i);
});

test('an absurd edge between callable, vouched venues is treated as stale, not tradeable', () => {
  const v = parseVerdict({
    path: ['WETH', 'USDC', 'WETH'],
    pathAddr: [W, A, W],
    venues: ['uniswap_v3:500:0xaaa', 'sushi_v3:3000:0xbbb'],
    executable: [true, true],
    priced: [true, true],
    edgeBps: 4000,
  });
  assert.equal(v.verdict, 'suspect-stale');
});

test('a negative edge is reported as none', () => {
  const v = parseVerdict({
    path: ['WETH', 'USDC', 'WETH'],
    pathAddr: [W, A, W],
    venues: ['uniswap_v3:500:0xaaa', 'sushi_v3:3000:0xbbb'],
    executable: [true, true],
    priced: [true, true],
    edgeBps: -12,
  });
  assert.equal(v.verdict, 'none');
});
