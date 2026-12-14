'use strict';
// chronos publish refuses a release archive that carries anything private (ported from Freebuff 2.9.80's packer rule).
// Their packer named .env and three variants only, and every archive from 2.9.22 to 2.9.79 shipped five
// .env.bak-<time> settings backups with live keys. Here the check sits where every archive must pass before it can reach
// a device: lib/device.cjs publish(), which lists the archive and refuses before anything is uploaded.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const D = require('../lib/device.cjs');

// stand-in for the release service publish() uploads to; its real counterpart is verify-real's device-service check
function fakeReleaseService() { const s = { calls: 0 }; s.fetch = () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { s.calls++; throw new Error('no network in this test'); })()); }); }; return s; }

const P = (x) => 'chronos-console/' + x;
const EXCLUDED = ['.env', '.env.local', '.env.production', '.env.bak-20261130-043752-419', '.env.save', '.env.old', '.env.backup-1',
  'sub/.env', 'sub/.env.bak-20261128-033443', 'data/live/state.json', 'node_modules/ethers/index.js', 'engine.out.log',
  'keystore/owner.json', 'owner.pem', 'agent.sock'];
const SHIPPED = ['.env.scanner.example', '.env.example', 'package.json', 'lib/device.cjs', 'lib/keystore.cjs', 'lib/keyagent.cjs',
  'vendor/deps.tgz', 'contracts/v2/ChronosFlashArbV2.json', 'test/fixtures/v2/MockToken.json', 'docs/SECURITY.md', 'tui/executorkey.cjs'];

test('a settings file of any variant, data/, node_modules/, a log or a key file is refused; templates and code ship', () => {
  assert.deepStrictEqual(D.archiveRefusals(EXCLUDED.map(P)), EXCLUDED.map(P), 'every private entry is named');
  assert.deepStrictEqual(D.archiveRefusals(SHIPPED.map(P)), [], 'the release itself is never refused');
  // the five backup names that actually leaked from Freebuff's archives
  for (const f of ['20261128-033443', '20261128-033751', '20261129-173412-435', '20261129-174315-404', '20261130-043752-419']) {
    assert.deepStrictEqual(D.archiveRefusals([P('.env.bak-' + f)]).length, 1, `.env.bak-${f} must never be published`);
  }
});

test('publish refuses an archive carrying a settings backup before anything is uploaded, and names the fix', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-packguard-'));
  const root = path.join(d, 'chronos-console'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '2.10.1' }));
  fs.writeFileSync(path.join(root, '.env.bak-20261206-101010'), 'ARB_RPC_URL=https://example.invalid/not-a-real-key\n');
  const tgz = path.join(d, 'chronos-console-2.10.1.tgz');
  execFileSync('tar', ['-czf', tgz, '-C', d, 'chronos-console']);
  const realFetch = globalThis.fetch; const svc = fakeReleaseService(); globalThis.fetch = svc.fetch;
  try {
    await assert.rejects(() => D.publish(tgz), (e) => /refusing to publish/.test(e.message) && /\.env\.bak-20261206-101010/.test(e.message) && /Nothing was uploaded/.test(e.message) && /rotate/.test(e.message));
    assert.strictEqual(svc.calls, 0, 'nothing reached the release service');
    assert.ok(!/not-a-real-key/.test(String(D.archiveRefusals([P('.env')]))), 'only names are reported, never contents');
  } finally { globalThis.fetch = realFetch; fs.rmSync(d, { recursive: true, force: true }); }
});
