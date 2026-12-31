// PURPOSE: Mainnet.test module or file in chronos-console.
'use strict';
// chronos mainnet: the right next step for every state, nothing skipped, nothing repeated, contract v2 offered only
// after its real-protocol checks pass, and the Cloud Shell hand-off printed when the executor is missing.
const test = require('node:test');
const assert = require('node:assert');
const { runMainnet, CLOUD_CMD } = require('../tui/mainnet.cjs');

const A = (n) => '0x' + String(n).repeat(40);
function rig({ env = {}, device = { status: 'approved', code: 'ABCD-EFGH' }, v2probe = 'pass', kinds = {}, onRun = () => 0, onPhone = true } = {}) {
  const e = { ...env }; const calls = []; const out = [];
  const d = {
    version: '2.4.0', onPhone, get: (k) => e[k] || '', log: (s) => out.push(s), device: async () => device,
    realcheck: () => ({ results: [{ id: 'contract-v2-probe', status: v2probe, detail: '' }, { id: 'rpc-is-arbitrum', status: 'pass' }] }),
    contractKind: async (a) => kinds[a] ?? null,
    run: (args) => { calls.push(args.join(' ')); return onRun(args, e, kinds); },
  };
  return { d, e, calls, out };
}
const ALL = { ARB_RPC_URL: 'https://n', ARBITRUM_WSS_URL: 'wss://x', TAX_RESERVE_VAULT: A(1), PAYOUT_WALLET_ADDRESS: A(2) };

test('fresh phone: asks each setting, runs the real checks, deploys v2 on YES, writes the cloud pack, hands off to Cloud Shell', async () => {
  const r = rig({ onRun: (a, e, kinds) => {
    if (a[0] === 'keys') { Object.assign(e, ALL); return 0; } // every wallet and key in one sitting
    if (a[0] === 'deploy') { e.CHRONOS_FLASH_ARB_ADDRESS = A(9); kinds[A(9)] = 2; return 0; }
    if (a[0] === 'set') return 1; // executor not available yet: Esc
    return 0;
  } });
  const o = await runMainnet(r.d);
  assert.deepStrictEqual(r.calls, ['keys', 'phone', 'verify-real', 'deploy --v2', 'cloud-pack', 'set CHRONOS_EXECUTOR_ADDRESS']);
  assert.ok(o.done.includes('contract v2 deployed at ' + A(9)));
  assert.ok(r.out.join('\n').includes(CLOUD_CMD('2.4.0')));
  assert.ok(o.left.some((l) => l.startsWith('Cloud Shell:')));
});

test('back from Cloud Shell: only the executor is pasted, then deploy runs once more to make it an operator and fund gas', async () => {
  const r = rig({ env: { ...ALL, CHRONOS_FLASH_ARB_ADDRESS: A(9) }, kinds: { [A(9)]: 2 }, onRun: (a, e) => {
    if (a[0] === 'set' && a[1] === 'CHRONOS_EXECUTOR_ADDRESS') { e.CHRONOS_EXECUTOR_ADDRESS = A(7); return 0; }
    if (a[0] === 'set' && a[1] === 'CHRONOS_EXECUTOR_KMS_KEY') { e.CHRONOS_EXECUTOR_KMS_KEY = 'projects/p/locations/l/keyRings/k/cryptoKeys/c/cryptoKeyVersions/1'; return 0; }
    return 0;
  } });
  const o = await runMainnet(r.d);
  assert.deepStrictEqual(r.calls, ['phone', 'verify-real', 'cloud-pack', 'set CHRONOS_EXECUTOR_ADDRESS', 'set CHRONOS_EXECUTOR_KMS_KEY', 'deploy --v2']);
  assert.deepStrictEqual(o.left, []);
});

test('everything in place: only the real checks and the idempotent deploy (sends nothing when nothing is missing)', async () => {
  const r = rig({ env: { ...ALL, CHRONOS_FLASH_ARB_ADDRESS: A(9), CHRONOS_EXECUTOR_ADDRESS: A(7), CHRONOS_EXECUTOR_KMS_KEY: 'k' }, kinds: { [A(9)]: 2 } });
  const o = await runMainnet(r.d);
  assert.deepStrictEqual(r.calls, ['phone', 'verify-real', 'deploy --v2']);
  assert.deepStrictEqual(o.left, []);
});

test('contract v2 is not offered when its real-protocol checks did not pass; an unapproved device stops at step 1', async () => {
  const r = rig({ env: ALL, v2probe: 'fail' });
  const o = await runMainnet(r.d);
  assert.ok(!r.calls.some((c) => c.startsWith('deploy')), 'no deploy');
  assert.ok(o.left.includes('contract v2 real-protocol checks must pass'));
  const p = rig({ device: { status: 'pending', code: 'WXYZ-1234' } });
  const q = await runMainnet(p.d);
  assert.deepStrictEqual(p.calls, []); assert.match(p.out.join(' '), /approve pairing code WXYZ-1234/); assert.deepStrictEqual(q.left, ['approve this device']);
});

test('headless plan: nothing is run or sent, and every step that needs you is named in the leftover list', async () => {
  const r = rig({ plan: true });
  Object.assign(r.d, { plan: true });
  const o = await runMainnet(r.d);
  // verify-real is read-only and does run; every step that would ask or send is printed instead
  assert.deepStrictEqual(r.calls, ['verify-real']);
  assert.ok(r.out.some((s) => s.includes('headless plan: nothing below is sent')), 'says what it is');
  assert.ok(r.out.some((s) => s.includes('would run: chronos keys')), 'keys is named, not run');
  assert.ok(r.out.some((s) => s.includes('would run: chronos deploy --v2')), 'deploy is named, not run');
  for (const step of ['deploy contract v2 (chronos deploy --v2)', 'Cloud Shell']) {
    assert.ok(o.left.some((x) => x.includes(step)), 'leftover list must name: ' + step);
  }
  assert.ok(o.done.includes('device approved'));
});

