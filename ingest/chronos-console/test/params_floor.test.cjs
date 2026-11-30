'use strict';
// A floor below the money a trade costs is a licence to lose: 5 bps of Aave premium plus gas is spent whatever the
// route does. These read the values the setup wizard offers, so the suggestion itself cannot be optimistic.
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

test('the suggested profit floor covers the flash premium and gas at the screen size', () => {
  const floor = num('MIN_NET_PROFIT_USD');
  const size = num('SCREEN_SIZE_USD');
  const gwei = num('GAS_CEILING_GWEI');
  const units = num('GAS_UNITS_ASSUMED');
  const premium = (size * AAVE_BPS) / 10_000;
  const gasUsd = units * gwei * 1e-9 * ETH_USD;
  assert.ok(
    floor >= premium + gasUsd,
    `floor ${floor} is below what a trade costs before it earns: premium ${premium.toFixed(4)} + gas ${gasUsd.toFixed(4)}`,
  );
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
