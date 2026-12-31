// PURPOSE: Executoraddr module or file in chronos-console.
'use strict';
// Which address signs a trade. It is the one in .env, or this device's executor keystore (its address is public: it is
// read without the passphrase), or none. Two signers are supported and either one is enough — the Cloud KMS HSM key on a
// cloud engine, and the phone key agent over the executor keystore — so demanding the KMS key from a device that holds a
// keystore was a false "no executor", not a missing key (found 2026-12-05, with the key already on the phone).
const { isAddress } = require('./addr.cjs');

/** → { address, source: 'env'|'keystore'|null, keystore, kms, mismatch } */
function resolve(get = () => undefined, dataDir = undefined) {
  const ks = dataDir ? require('./keystore.cjs').executorAddress(dataDir) : null;
  const env = String(get('CHRONOS_EXECUTOR_ADDRESS') || '').trim();
  const kms = String(get('CHRONOS_EXECUTOR_KMS_KEY') || '').trim();
  const { getAddress } = require('ethers');
  const fromEnv = isAddress(env) ? getAddress(env.toLowerCase()) : null;
  const address = fromEnv || ks;
  return { address, source: fromEnv ? 'env' : ks ? 'keystore' : null, keystore: ks, kms: !!kms, mismatch: !!(fromEnv && ks && fromEnv.toLowerCase() !== ks.toLowerCase()) };
}

/** is there a key behind that address (the KMS key, or the keystore the key agent unlocks) */
function canSign(r) { return !!(r && r.address && (r.kms || r.keystore)); }

module.exports = { resolve, canSign };
