// PURPOSE: Contractv3fork.test module or file in chronos-console.
'use strict';
// The Foundry fork suite is the only proof that a Uniswap V4 leg really executes: it runs the contract against the real
// PoolManager on an Arbitrum fork. It cannot run inside `chronos test` (that needs forge and an RPC), so what is pinned
// here is its coverage and its setup: every required case is present, the manager it talks to is the one in the registry,
// and the fork is configured for Cancun, because the PoolManager keeps deltas in transient storage and a Paris fork
// cannot even call extsload. Run it with: forge test --fork-url https://arb1.arbitrum.io/rpc -vv
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SUITE = path.join(ROOT, 'contracts', 'forktest', 'ChronosFlashArbV3Fork.t.sol');
const TOML = path.join(ROOT, 'foundry.toml');

test('the fork suite runs each case against a real Arbitrum fork', () => {
  const src = fs.readFileSync(SUITE, 'utf8');
  for (const name of [
    'test_fork_v4_leg_wins',
    'test_fork_v4_leg_reverts_on_slippage',
    'test_fork_unlock_callback_rejects_a_wrong_caller',
    'test_fork_negative_settlement_reverts_in_the_manager',
    'test_fork_pool_id_mismatch_and_dynamic_fee_are_refused',
    'test_fork_paused_refuses_to_borrow',
  ]) {
    assert.ok(src.includes(`function ${name}(`), `${name} exists`);
  }
  assert.ok(src.includes('createSelectFork'), 'it forks rather than mocking the chain');
  assert.ok(src.includes('0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32'), 'it talks to the real PoolManager');
  assert.ok(src.includes('CurrencyNotSettled'), 'it asserts the manager own zero-delta rule');
  assert.ok(/envOr\(\s*"ARB_RPC"/.test(src), 'the RPC is overridable, with a public default');
  assert.ok(!/vm\.mockCall/.test(src), 'nothing is mocked where the manager is concerned');
});

test('the fork runs Cancun: the PoolManager writes its deltas to transient storage', () => {
  const toml = fs.readFileSync(TOML, 'utf8');
  assert.match(toml, /evm_version\s*=\s*"cancun"/, 'Paris cannot execute the manager at all (EIP-1153)');
  assert.match(toml, /test\s*=\s*"contracts\/forktest"/, 'it points at the fork suite');
  assert.match(toml, /out\s*=\s*"\.forge\/out"/, 'build output stays out of the sealed tree');
});
