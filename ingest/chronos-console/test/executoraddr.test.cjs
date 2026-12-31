// PURPOSE: Executoraddr.test module or file in chronos-console.
'use strict';
// The signing address comes from .env or from this device's executor keystore (addresses are public: read without the
// passphrase). Two signers exist — the Cloud KMS HSM key and the phone key agent over the keystore — and either one is
// enough. Real counterpart: the phone's own data/keystore/executor.json, written by chronos executor import.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const KS = require('../lib/keystore.cjs');
const EX = require('../lib/executoraddr.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'execaddr-'));

test('no address and no keystore is named as missing, and an address alone is not a signer', () => {
  const d = tmp();
  const none = EX.resolve(() => undefined, d);
  assert.deepStrictEqual(none, { address: null, source: null, keystore: null, kms: false, mismatch: false });
  assert.strictEqual(EX.canSign(none), false);
  const bare = EX.resolve((k) => (k === 'CHRONOS_EXECUTOR_ADDRESS' ? '0x' + '33'.repeat(20) : undefined), d);
  assert.strictEqual(bare.address, '0x' + '33'.repeat(20)); assert.strictEqual(bare.source, 'env');
  assert.strictEqual(EX.canSign(bare), false, 'an address with no key behind it is not an executor');
});

test('an executor keystore is a signer by itself: no KMS key and no .env value needed', async () => {
  const d = tmp();
  const addr = await KS.saveKey(d, 'executor', '0x' + '11'.repeat(32), 'a long enough passphrase', { scryptN: 1024 });
  const r = EX.resolve(() => undefined, d);
  assert.strictEqual(r.address, addr, 'the address is read from the keystore without unlocking it');
  assert.strictEqual(r.source, 'keystore'); assert.strictEqual(r.kms, false);
  assert.ok(EX.canSign(r), 'the key agent unlocks this keystore: it can sign');
});

test('a .env address that differs from the keystore is a mismatch, not a silent choice', async () => {
  const d = tmp();
  await KS.saveKey(d, 'executor', '0x' + '11'.repeat(32), 'a long enough passphrase', { scryptN: 1024 });
  const r = EX.resolve((k) => (k === 'CHRONOS_EXECUTOR_ADDRESS' ? '0x' + '22'.repeat(20) : undefined), d);
  assert.strictEqual(r.source, 'env'); assert.strictEqual(r.mismatch, true);
  const kms = EX.resolve((k) => (k === 'CHRONOS_EXECUTOR_KMS_KEY' ? 'projects/p/locations/l/keyRings/r/cryptoKeys/k' : undefined), d);
  assert.strictEqual(kms.source, 'keystore'); assert.ok(EX.canSign(kms), 'the KMS key plus the keystore address is a signer');
});
