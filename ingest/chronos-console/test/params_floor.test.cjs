// PURPOSE: Params floor.test module or file in chronos-console.
'use strict';
// A floor below the money a trade costs is a licence to lose. The floor is a minimum of the trade's net: the engine
// subtracts the flash premium (Aave 5 bps, or 0 from Balancer, Morpho or Uniswap V4) and the gas before comparing
// (lib/engine.cjs evaluate*: net = gross − premium − gas). On top of that, the suggested floor alone must still pay a
// whole send's gas at the gas ceiling, so a quote that is off by a full send cannot turn a kept trade into a loss.
// These read the values the setup wizard offers, so the suggestion itself cannot be optimistic.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'lib', 'catalog.cjs'), 'utf8');
const num = (key) => {
  const m = SRC.match(new RegExp("key: '" + key + "'[^}]*?suggest: '([^']+)'"));
  assert.ok(m, 'no suggestion for ' + key);
  return Number(m[1]);
};
const ETH_USD = 1660;          // measured on Arbitrum One this session (verify-real quote)
const AAVE_BPS = 5;            // live premium

test('the suggested profit floor pays a whole send\'s gas at the gas ceiling, on top of the premium and gas it is net of', () => {
  const floor = num('MIN_NET_PROFIT_USD');
  const gwei = num('GAS_CEILING_GWEI');
  const units = num('GAS_UNITS_ASSUMED');
  const gasUsd = units * gwei * 1e-9 * ETH_USD;
  assert.ok(floor >= gasUsd, `floor ${floor} is below one send's gas at the ceiling: ${gasUsd.toFixed(4)}`);
  // the premium is not part of this margin because it is already subtracted: a $1,000 Aave loan pays $0.50 before
  // any floor is compared, and the engine's net is after it
  const E = require('../lib/engine.cjs');
  assert.strictEqual(typeof E.flashPremium, 'function');
  assert.strictEqual(E.flashPremium(1000n * 10n ** 6n, AAVE_BPS), 500000n, '5 bps of 1,000 USDC is 0.5 USDC');
});

test('the floor stays reachable: under 5% of the screen size', () => {
  const floor = num('MIN_NET_PROFIT_USD');
  const size = num('SCREEN_SIZE_USD');
  assert.ok(floor <= size * 0.05, `floor ${floor} would reject almost every ${size} USDC route`);
});

test('the gas ceiling is a real Arbitrum price, not a wish', () => {
  const gwei = num('GAS_CEILING_GWEI');
  assert.ok(gwei >= 0.01 && gwei <= 0.5, `GAS_CEILING_GWEI ${gwei} is outside what Arbitrum One actually clears at`);
});
