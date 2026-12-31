// PURPOSE: Gcpguard.test module or file in chronos-console.
'use strict';
// cloud/gcp-setup.sh refuses a settings file that carries a credential — a node url, an API key, a webhook secret —
// before it creates a single Google Cloud resource, because a file that trips it is the wrong file (an .env instead of
// chronos-settings.env). Two settings chronos cloud-pack writes on purpose contain the word TOKEN and carry nothing
// secret: CHRONOS_DISCOVER_TOKENS (a count) and SCAN_EXTRA_TOKENS (public token addresses). A guard that refuses its own
// pack stops the install at the door, so these tests run the real script through --check-settings: the whole pack must
// pass, a real secret line must not, and a match late or early in the file must be seen the same way.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'cloud', 'gcp-setup.sh');
const CP = require('../lib/cloudpack.cjs');

/** run only the guard, the way a phone or Cloud Shell would: no project, no archive, no network */
function check(file, extraEnv = {}) {
  const r = cp.spawnSync('bash', [SCRIPT, '--check-settings', file], {
    cwd: os.tmpdir(), encoding: 'utf8', env: { ...process.env, CHRONOS_SETTINGS: '', CHRONOS_TGZ: '/nonexistent/chronos.tgz', ...extraEnv },
  });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}
function fileWith(body, name = 'chronos-settings.env') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-guard-'));
  const f = path.join(dir, name);
  fs.writeFileSync(f, body);
  return f;
}
/** every name the pack can emit, taken from the same lists it reads: no hand-kept copy of the setting names */
function everyPackKey() {
  const C = require('../lib/catalog.cjs');
  const { POLICY } = require('../lib/execpolicy.cjs');
  const { DEPLOY_POLICY } = require('../lib/deploy.cjs');
  const E = require('../lib/envkeys.cjs');
  return [...new Set([
    ...C.SETTINGS.map((s) => s.key), ...C.SECRETS.map((s) => s.key),
    ...POLICY.map((p) => p.key), ...DEPLOY_POLICY.map((p) => p.key), ...E.ENV_KEYS.map((k) => k.key),
  ])];
}

test('the pack chronos cloud-pack writes passes the guard, the two TOKEN settings included', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-pack-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, everyPackKey().map((k) => `${k}=x`).join('\n') + '\n');
  const written = CP.writePack(envFile, dir);
  const body = fs.readFileSync(path.join(dir, 'chronos-settings.env'), 'utf8');
  assert.ok(/^CHRONOS_DISCOVER_TOKENS=/m.test(body), 'the pack really does carry the count setting this guard used to refuse');
  assert.ok(/^SCAN_EXTRA_TOKENS=/m.test(body), 'the pack really does carry the public-address setting this guard used to refuse');
  assert.ok(written.lines.length > 20, 'the pack is the real one, not an empty file');
  const r = check(path.join(dir, 'chronos-settings.env'));
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /settings ok/);
});

test('a real secret-looking line is still refused', () => {
  const secrets = [
    'ARB_RPC_URL=https://arb-mainnet.g.alchemy.com/v2/abc123',
    'ARB_RPC_URL_2=https://example.invalid/key',
    'OPENROUTER_API_KEY=sk-or-v1-0000000000000000',
    'CHRONOS_WEBHOOK_URL=https://example.invalid/hook',
    'ARB_PRIVATE_KEY=0x0000000000000000000000000000000000000000000000000000000000000001',
    'GITHUB_TOKEN=ghp_0000000000000000000000000000000000',
    'CHRONOS_ALERT_WEBHOOK_SECRET=s3cr3t',
    'SOME_PASSWORD=hunter2',
    'WALLET_MNEMONIC=alpha beta gamma',
  ];
  for (const line of secrets) {
    const r = check(fileWith(`${line}\n`));
    assert.strictEqual(r.code, 1, `${line.split('=')[0]} was not refused: ${r.out}`);
    assert.match(r.out, /secret-looking line/);
  }
});

test('a match is seen wherever it sits in the file (early and late)', () => {
  const filler = Array.from({ length: 400 }, (_, i) => `MIN_NET_PROFIT_USD=${i}`);
  const late = check(fileWith([...filler, 'ARB_RPC_URL=https://example.invalid/key'].join('\n') + '\n'));
  assert.strictEqual(late.code, 1, 'a secret on the last line was missed');
  const early = check(fileWith(['ARB_RPC_URL=https://example.invalid/key', ...filler].join('\n') + '\n'));
  assert.strictEqual(early.code, 1, 'a secret on the second line was missed (a reader that quits early closes the pipe)');
});

test('comments and blank lines are prose, not settings', () => {
  const f = fileWith([
    '# chronos cloud-pack 2026-12-02T00:00:00.000Z · settings and public addresses only, no secrets',
    '# ARB_RPC_URL=https://example.invalid/key',
    '',
    '   ',
    'MIN_NET_PROFIT_USD=1.00',
    'CHRONOS_SYNC_URL=https://project.supabase.co/functions/v1/ingest',
  ].join('\n') + '\n');
  const r = check(f);
  assert.strictEqual(r.code, 0, r.out);
});

test('every catalog secret is refused, not only the ones that say so in their name', () => {
  // the words in SECRET_LIKE miss SUPABASE_SERVICE_KEY, VERYFI_CLIENT_ID, five node urls and CHRONOS_FEED_URL; those
  // are named in the script, and this loop is the reason the list cannot quietly fall behind: a secret added to
  // lib/catalog.cjs is refused here or the suite fails.
  const C = require('../lib/catalog.cjs');
  const secrets = C.SECRETS.filter((s) => s.secret).map((s) => s.key);
  assert.ok(secrets.length >= 40, 'the catalog still declares its secrets');
  const accepted = [];
  for (const name of secrets) {
    const r = check(fileWith(`${name}=x\n`));
    if (r.code !== 1) accepted.push(`${name} (exit ${r.code})`);
  }
  assert.deepStrictEqual(accepted, [], 'these catalog secrets would pass the cloud settings guard');
});

test('the names the script spells out are exactly the catalog secrets its pattern misses', () => {
  const C = require('../lib/catalog.cjs');
  const words = /^[A-Z0-9_]*(PRIVATE|SECRET|API_KEY|RPC_URL|WSS_URL|WEBHOOK|TOKEN|PASSWORD|MNEMONIC)[A-Z0-9_]*=/;
  const missed = C.SECRETS.filter((s) => s.secret && !words.test(`${s.key}=`)).map((s) => s.key).sort();
  const line = fs.readFileSync(SCRIPT, 'utf8').split('\n').find((l) => l.startsWith('SECRET_LIKE='));
  assert.ok(line, 'the guard still declares its pattern');
  const named = (/\[A-Z0-9_\]\*\|([A-Z0-9_|]+)\)='/).exec(line);
  assert.ok(named, `the guard names no secret by hand: ${line}`);
  assert.deepStrictEqual(named[1].split('|').sort(), missed,
    'the hand-named secrets and the catalog secrets the words miss have drifted apart (add or remove one in cloud/gcp-setup.sh)');
});

test('a credential pasted into an innocuous setting is refused by the shape of its value', () => {
  // the name of the setting is the first evidence and the value is the second: a key dropped into a count, a list of
  // addresses or a model name is still a key, and nothing chronos cloud-pack writes takes any of these shapes.
  const H = '0123456789abcdef'.repeat(4);
  const pasted = [
    ['a JWT', 'MIN_NET_PROFIT_USD=eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl'],
    ['a 32-byte hex key', `CHRONOS_AGENT_MODEL=0x${H}`],
    ['a seed phrase', 'SCAN_CONCURRENCY=alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima'],
    ['an API key', 'SCAN_EXTRA_TOKENS=sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA'],
    ['a password in a url', 'CONTRACT_ADDRESS=https://user:hunter2@example.invalid/x'],
    ['a vendor key prefix', 'SCREEN_SIZE_USD=xoxb-1234567890-abcdefghij'],
    ['a PEM header', 'OPERATING_TREASURY=-----BEGIN PRIVATE KEY-----'],
    ['a key among public addresses', `SCAN_EXTRA_TOKENS=0xabc,0x${H}`],
  ];
  for (const [what, line] of pasted) {
    const r = check(fileWith(`${line}\n`));
    assert.strictEqual(r.code, 1, `${what} in ${line.split('=')[0]} was accepted: ${r.out}`);
    assert.match(r.out, /value shaped like a credential/);
  }
});

test('an address, a url, a count and a model name are values, not credentials', () => {
  // the other direction: the shapes must not eat the public data the pack carries on purpose, or the real pack is
  // refused and the install cannot start. 40 hex is an address; 64 hex is a key.
  const body = [
    'PAYOUT_WALLET_ADDRESS=0x00000000000000000000000000000000deadbeef',
    'GAS_WALLET_ADDRESS=0x1111111111111111111111111111111111111111',
    'TAX_RESERVE_VAULT=0x2222222222222222222222222222222222222222',
    'CHRONOS_SYNC_URL=https://abcdefghijklmnop.supabase.co/functions/v1/ingest',
    'CHRONOS_BLOCKSCOUT_URL=https://arbitrum.blockscout.com/api',
    'SCAN_EXTRA_TOKENS=0xaaa111,0xbbb222',
    'CHRONOS_DISCOVER_TOKENS=40',
    'MIN_NET_PROFIT_USD=1.00',
    'CHRONOS_AGENT_MODEL=claude-sonnet-4-5',
  ].join('\n') + '\n';
  const r = check(fileWith(body));
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /settings ok/);
});

test('a missing file is reported, not silently accepted', () => {
  const r = check(path.join(os.tmpdir(), 'chronos-guard-does-not-exist.env'));
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no such settings file/);
});

test('the guard runs before any resource is touched', () => {
  // no archive, no project and no gcloud on PATH: the check must still answer, and must not fail for those reasons
  const r = check(fileWith('MIN_NET_PROFIT_USD=1.00\n'), { PATH: '/usr/bin:/bin', CHRONOS_TGZ: '/nonexistent/chronos.tgz', CHRONOS_SETTINGS: '' });
  assert.strictEqual(r.code, 0, r.out);
});
