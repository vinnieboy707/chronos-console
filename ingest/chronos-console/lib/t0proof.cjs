// PURPOSE: T0proof module or file in chronos-console.
'use strict';
// T0 SWEEP — tooling/lib/tiers.mjs calls its T0 files "money and chain": a defect in one of them can move money, sign
// something, or change what the chain does. A tier is a claim, so each of them carries a proof here:
//
//   · test — a named test that FAILS when the file is cut. `chronos t0 --sweep` copies the console, applies the cut,
//            runs that test and requires the named test to be the one that fails. A test that merely passes with the
//            file removed proves nothing, and the sweep refuses it.
//   · gap  — a named reason the file cannot be proven here, and what would close it. A gap is a debt with an owner,
//            never a waiver: the sweep prints every one with the report.
//
// A cut whose anchor is gone is an error, not a pass: the source moved and the proof went stale.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const SKIP = new Set(['node_modules', '.git', 'data', 'org', 'vendor', 'web', 'docs', 'tools', 'sync']);

const replace = (find, to) => ({ kind: 'replace', find, to });

// Ordered as the tier map lists them (deploy, cloud, contract, lib, server, tui, bin), so the sweep reads like the tier.
const MANIFEST = [
  { file: 'deploy/KIT.md', why: 'the offline deploy kit', test: 'test/packkit.test.cjs', fails: 'the deploy kit names the same seven inputs',
    cut: replace('**INPUT** `site/`, `deploy/worker.js`, `sites.json`, `ingest/chronos-console/{vendor/deps.tgz,SEAL.json,package.json,package-lock.json}`', '**INPUT** `site/`, `deploy/worker.js`') },
  { file: 'deploy/loop-deploy.sh', why: 'the offline deploy kit', test: 'test/loopdeploy.test.cjs', fails: 'loop-deploy never puts the token on a command line or in a file',
    cut: replace('CODE=$(printf \'Authorization: Bearer %s\\n\' "$SUPABASE_ACCESS_TOKEN" | curl -sS -X "$1" -H @- \\', 'CODE=$(curl -sS -X "$1" -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \\') },
  { file: 'deploy/pack.sh', why: 'the offline deploy kit', test: 'test/packkit.test.cjs', fails: 'the deploy kit names the same seven inputs',
    cut: replace('envfile=$(find "$STAGE" -type f -name \'.env*\' ! -name \'*.example\' -print -quit)\n[ -z "$envfile" ] || refuse "credential file staged: ${envfile#"$STAGE"/}"', 'envfile=') },
  { file: 'deploy/worker.js', why: 'the offline deploy kit', test: 'test/packkit.test.cjs', fails: 'the worker the kit ships is the one that serves the assets',
    cut: replace('return env.ASSETS.fetch(request);', 'return null;') },
  { file: 'deploy/centerapp/build.mjs', why: 'the command center page builder (T0 by its folder)', test: 'test/centerapp.test.cjs', fails: 'centerapp: a snapshot that looks like it holds a secret is refused and nothing is written',
    cut: replace("if (/\\b0x[0-9a-fA-F]{64}\\b/.test(compact) || /\\b[0-9a-fA-F]{64}\\b/.test(compact)) refuse('the snapshot holds a 32-byte hex value (a key or seed)');", '') },
  { file: 'deploy/centerapp/README.md', why: 'the command center page deploy note (T0 by its folder)',
    gap: 'a short deploy note held to the T0 tier by its folder; test/packkit.test.cjs proves deploy/KIT.md only, so a drift between this note and build.mjs would not fail a test. Closing is a test that runs the command this note names against a fixture and compares the output with the published folder.' },
  { file: 'ingest/chronos-console/cloud/gcp-setup.sh', why: 'the contract, its artifacts and the cloud signer',
    gap: 'creates an HSM key, a least-privilege service account, Secret Manager versions and a billable VM; proving it would create resources on the owner\'s Google project. Here only `bash -n` and the guard that refuses a credential-bearing settings pack (test/gcpguard.test.cjs) run; closing needs a scratch project and a `--dry-run` that prints every gcloud call it would make.' },
  { file: 'ingest/chronos-console/cloud/mainnet-cloud.sh', why: 'the contract, its artifacts and the cloud signer',
    gap: 'orchestrates gcp-setup.sh and the portal deploy from Cloud Shell; both need a live Google project and an uploaded chronos-console archive. Nothing in it can run in this VM; closing needs the same scratch project and a recorded session asserted against the steps KIT.md names.' },
  { file: 'ingest/chronos-console/contract/ChronosFlashArb.json', why: 'the contract, its artifacts and the cloud signer',
    gap: 'the V1 build is history: no command deploys it, nothing compiles it, and only the seal covers it. Keeping it in a money tier with no proof is the debt; closing is either a compile check like V2\'s (solc 0.8.24, same settings) or deleting the V1 pair and its seal entries.' },
  { file: 'ingest/chronos-console/contract/ChronosFlashArb.sol', why: 'the contract, its artifacts and the cloud signer',
    gap: 'the V1 source is history beside a V1 artifact nothing deploys; it is sealed and never compiled. Closing is a V1 provenance test or removal, the same decision as the V1 artifact.' },
  { file: 'ingest/chronos-console/contract/ChronosFlashArbV2.json', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/provenance.test.cjs', fails: 'the V2 artifact is exactly what its own source compiles to',
    cut: replace('"sourceSha256": "454f70f9', '"sourceSha256": "454f70fa') },
  { file: 'ingest/chronos-console/contract/ChronosFlashArbV2.sol', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/provenance.test.cjs', fails: 'the V2 artifact is exactly what its own source compiles to',
    cut: replace('function execute(', 'function executeV9(') },
  { file: 'ingest/chronos-console/contract/V3-COMPARISON.md', why: 'the contract, its artifacts and the cloud signer',
    gap: 'a decision record comparing V2 and V3. It is documentation held to the contract tier by its folder; the only check that touches it is the seal. Closing is a test that the comparison\'s numbers still match the two artifacts (legs, fee bps, bytecode sizes).' },
  { file: 'ingest/chronos-console/contract_abi.json', why: 'the ABI every call is encoded with',
    test: 'test/realized.test.cjs', fails: 'only confirmed Arbitrage events from your own contract count',
    cut: replace('"name": "Arbitrage", "type": "event"', '"anonymous": true, "name": "Arbitrage", "type": "event"') },
  { file: 'ingest/chronos-console/contracts/v2/ChronosFlashArbV2.json', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/releasegate.test.cjs', fails: 'release gate',
    cut: replace('"bytecode": "0x61010034', '"bytecode": "0x61010035') },
  { file: 'ingest/chronos-console/contracts/v2/ForkProbe.json', why: 'the contract, its artifacts and the cloud signer',
    gap: 'a Foundry fork-probe artifact the real-protocol probe ran once; no test loads it, and the probe needs a fork RPC and `cast`. Closing is a check that its bytecode hash equals the V2 build it names, or removing it from the seal.' },
  { file: 'ingest/chronos-console/contracts/v2/real.json', why: 'the contract, its artifacts and the cloud signer',
    gap: 'a record of what a real-protocol run wrote; its shape is not asserted anywhere, so a wrong address in it would ship silently. Closing is a schema test (address, block, hashes well-formed) and a comparison against the on-chain record.' },
  { file: 'ingest/chronos-console/contracts/liquidator/FlashLiquidatorV2.json', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/liquidatorv2.test.cjs', fails: 'the liquidator fits the EIP-170 limit and its shipped artifact is a build of this source',
    cut: replace('"sourceSha256": "f335b2ec', '"sourceSha256": "f335b2ed') },
  { file: 'ingest/chronos-console/contracts/liquidator/FlashLiquidatorV2.sol', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/liquidatorv2.test.cjs', fails: 'the liquidator fits the EIP-170 limit and its shipped artifact is a build of this source',
    cut: replace('function rescueToken(', 'function rescueTokenV9(') },
  { file: 'ingest/chronos-console/contracts/liquidator/build.cjs', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/liquidatorv2.test.cjs', fails: 'the liquidator fits the EIP-170 limit and its shipped artifact is a build of this source',
    cut: replace("optimizer: { enabled: true, runs: 200 }, viaIR: false", "optimizer: { enabled: true, runs: 201 }, viaIR: false") },
  { file: 'ingest/chronos-console/contracts/v3/ChronosFlashArbV3.json', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/contractv3.test.cjs', fails: 'the artifact is exactly what the shipped source compiles to',
    cut: replace('"sourceSha256": "9d0cc339', '"sourceSha256": "9d0cc338') },
  { file: 'ingest/chronos-console/contracts/forktest/ChronosFlashArbV3Fork.t.sol', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/contractv3fork.test.cjs', fails: 'the fork suite runs each case against a real Arbitrum fork',
    cut: replace('test_fork_paused_refuses_to_borrow', 'test_fork_pausedV9') },
  { file: 'ingest/chronos-console/contracts/v3/ChronosFlashArbV3.sol', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/contractv3.test.cjs', fails: 'the artifact is exactly what the shipped source compiles to',
    cut: replace('function execute(', 'function executeV9(') },
  { file: 'ingest/chronos-console/contracts/v3/build.cjs', why: 'the contract, its artifacts and the cloud signer',
    test: 'test/contractv3.test.cjs', fails: 'the artifact is exactly what the shipped source compiles to',
    cut: replace("optimizer: { enabled: true, runs: 200 }, viaIR: true", "optimizer: { enabled: true, runs: 201 }, viaIR: true") },
  { file: 'ingest/chronos-console/lib/balances.cjs', why: 'the money path',
    test: 'test/execution.test.cjs', fails: 'balances: shown only when a second independent source agrees',
    cut: replace('const ethOk = !!q && eq(p[a].eth, q[a] && q[a].eth);', 'const ethOk = true;') },
  { file: 'ingest/chronos-console/lib/deploy.cjs', why: 'the money path',
    test: 'test/deploy.test.cjs', fails: 'loan cap: largest ladder size plus headroom',
    cut: replace('return (num + BigInt(price8) - 1n) / BigInt(price8);', 'return (num + BigInt(price8)) / BigInt(price8);') },
  { file: 'ingest/chronos-console/lib/execpolicy.cjs', why: 'the money path',
    test: 'test/agents.test.cjs', fails: 'agents may change only execution-policy settings',
    cut: replace("if (!Number.isFinite(n) || n < s.min || n > s.max || (s.int && !Number.isInteger(n)))", 'if (!Number.isFinite(n))') },
  { file: 'ingest/chronos-console/lib/executor.cjs', why: 'the money path',
    test: 'test/execution.test.cjs', fails: 'live executor: KMS-signed, re-simulated',
    cut: replace('if (netBeforeTip < floor)', 'if (false)') },
  { file: 'ingest/chronos-console/lib/keystore.cjs', why: 'the money path',
    test: 'test/keystore.test.cjs', fails: 'the owner key is kept encrypted',
    cut: replace('const MIN_PASS = 10;', 'const MIN_PASS = 1;') },
  { file: 'ingest/chronos-console/lib/kms.cjs', why: 'the money path',
    test: 'test/execution.test.cjs', fails: 'KMS signer: address from the HSM public key',
    cut: replace("if (j.protectionLevel && j.protectionLevel !== 'HSM')", 'if (false)') },
  { file: 'ingest/chronos-console/lib/mode.cjs', why: 'the money path',
    test: 'test/execution.test.cjs', fails: 'mode switch: live only when every condition is met',
    cut: replace('bad: today.consecutiveReverts >= P.MAX_CONSECUTIVE_REVERTS,', 'bad: false,') },
  { file: 'ingest/chronos-console/lib/payout.cjs', why: 'the money path',
    test: 'test/payout.test.cjs', fails: 'T1 split: reserve is bps of (value − gas)',
    cut: replace('const net8 = total8 > gas8 ? total8 - gas8 : 0n;', 'const net8 = total8;') },
  { file: 'ingest/chronos-console/lib/policies.cjs', why: 'the money path',
    test: 'test/console.test.cjs', fails: 'policies: S0 flags a world-readable .env',
    cut: replace("s0 = (mode & 0o077) === 0 ? 'PASS' : 'FAIL';", "s0 = 'PASS';") },
  { file: 'ingest/chronos-console/lib/realized.cjs', why: 'the money path',
    test: 'test/realized.test.cjs', fails: 'only confirmed Arbitrage events from your own contract count',
    cut: replace('if (log.address.toLowerCase() !== contract.toLowerCase() || log.topics[0] !== TOPIC) continue;', '') },
  { file: 'ingest/chronos-console/lib/record.cjs', why: 'the money path',
    test: 'test/console.test.cjs', fails: 'registry parser reads your registry.ts format',
    cut: replace("isTx: /^0x[0-9a-fA-F]{64}$/.test(String(v.txHash || ''))", 'isTx: true') },
  { file: 'ingest/chronos-console/lib/safety.cjs', why: 'the money path',
    test: 'test/console.test.cjs', fails: 'security: node urls, api keys and 32-byte hex never reach the screen',
    cut: replace(".replace(URL_RE, '[rpc-url]')", ".replace(URL_RE, '$&')") },
  { file: 'ingest/chronos-console/lib/spend.cjs', why: 'the money path',
    test: 'test/spend.test.cjs', fails: 'the daily cap: costs add up across kinds',
    cut: replace('if (this.st.total + w <= this.cap + 1e-12) return { ok: true, why: null };', 'return { ok: true, why: null };') },
  { file: 'ingest/chronos-console/server/schema.sql', why: 'the grants that decide what a signed-out visitor can read',
    test: 'test/server.test.cjs', fails: 'server/schema.sql defines every table',
    cut: replace('alter table public.agent_events enable row level security;\n', '') },
  { file: 'ingest/chronos-console/tui/keys.cjs', why: 'the hidden key entry that writes the .env',
    test: 'test/keystore.test.cjs', fails: 'the settings bundle restores every setting with one passphrase',
    cut: replace('const NEVER_PLAIN = /PRIVATE_KEY|MNEMONIC|SEED/;', 'const NEVER_PLAIN = /NEVER_MATCHES_A_NAME/;') },
  { file: 'ingest/chronos-console/bin/chronos.cjs', why: 'every command, including the raw-signing-key refusal',
    test: 'test/t0proof.test.cjs', fails: 'the CLI exposes the strict audit and refuses a raw signing key',
    cut: replace("case 'strict':", "case 'strict-removed':") },
];

function entries() { return MANIFEST.map((e) => ({ ...e })); }
function tests() { return MANIFEST.filter((e) => e.test); }
function gaps() { return MANIFEST.filter((e) => e.gap); }

/** Copy the console (minus node_modules, data and things no proof reads) into dest; node_modules is shared, read-only. */
function copyInto(dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (SKIP.has(ent.name)) continue;
    fs.cpSync(path.join(ROOT, ent.name), path.join(dest, ent.name), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dest, 'node_modules'), 'dir');
}

/** The repository layout the deploy-kit proofs need: deploy/, site/, sites.json, and a console copy. */
function copyRepoInto(dest) {
  fs.mkdirSync(path.join(dest, 'ingest'), { recursive: true });
  fs.cpSync(path.join(REPO, 'deploy'), path.join(dest, 'deploy'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'site'), path.join(dest, 'site'), 'dir');
  fs.symlinkSync(path.join(REPO, 'sites.json'), path.join(dest, 'sites.json'));
  copyInto(path.join(dest, 'ingest', 'chronos-console'));
}

/** Apply the cut. A missing anchor is a stale proof and throws; the file is made writable first (sealed copies are 0444). */
function applyCut(root, entry) {
  const abs = path.join(root, entry.file);
  const text = fs.readFileSync(abs, 'utf8');
  if (!text.includes(entry.cut.find)) throw new Error(`${entry.file}: the cut anchor is not in the file — the proof went stale, update lib/t0proof.cjs`);
  fs.chmodSync(abs, 0o644);
  // a function replacer: a cut that inserts `$&` or `$1` must land as written, not as a replacement pattern
  fs.writeFileSync(abs, text.replace(entry.cut.find, () => entry.cut.to));
}

const failing = (tap) => tap.split('\n').filter((l) => /^not ok \d+ - /.test(l)).map((l) => l.replace(/^not ok \d+ - /, '').trim());

/** Run one entry: copy, cut, run the named test; → { file, ok, why, failing, ms }. Never throws for a failing test. */
function sweepOne(entry) {
  const started = Date.now();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-t0-'));
  // the manifest is repository-relative; a console file is cut inside the console copy, a deploy-kit file in the repo copy
  const inside = entry.file.startsWith('ingest/chronos-console/');
  const local = inside ? entry.file.slice('ingest/chronos-console/'.length) : entry.file;
  try {
    let dir;
    if (inside) { dir = path.join(tmp, 'console'); copyInto(dir); applyCut(dir, { file: local, cut: entry.cut }); }
    else { copyRepoInto(tmp); dir = path.join(tmp, 'ingest', 'chronos-console'); applyCut(tmp, { file: entry.file, cut: entry.cut }); }
    // NODE_TEST_CONTEXT is set inside a test runner and would make the child report over IPC instead of TAP
    const env = { ...process.env, CHRONOS_T0_CHILD: '1', CHRONOS_NO_RESTART: '1' };
    delete env.NODE_TEST_CONTEXT;
    let tap = '';
    try {
      tap = execFileSync(process.execPath, ['--test', '--test-reporter=tap', entry.test], {
        cwd: dir, encoding: 'utf8', timeout: 240000, stdio: ['ignore', 'pipe', 'pipe'], env,
      });
    } catch (e) { tap = String(e.stdout || '') + String(e.stderr || ''); }
    const bad = failing(tap);
    const hit = bad.find((t) => t.includes(entry.fails));
    return { file: entry.file, kind: 'test', ok: !!hit, ms: Date.now() - started, failing: bad,
      why: hit ? `cut → "${hit}" fails` : `cut did not fail "${entry.fails}"${bad.length ? ` (other failures: ${bad.slice(0, 3).join(' · ')})` : ' — no test failed, so the file is not proven load-bearing'}` };
  } catch (e) {
    return { file: entry.file, kind: 'test', ok: false, ms: Date.now() - started, failing: [], why: String(e.message || e).slice(0, 300) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function sweep({ only = null } = {}) {
  const list = tests().filter((e) => !only || e.file.includes(only));
  const results = list.map(sweepOne);
  return { results, ok: results.every((r) => r.ok), gaps: gaps().length, proved: results.filter((r) => r.ok).length };
}

/** The manifest against the tier map: every T0 file once, and nothing that is not T0. Skipped without a checkout. */
function audit() {
  const p = path.join(REPO, 'tooling', 'lib', 'tiers.mjs');
  if (!fs.existsSync(p)) return { checked: false, missing: [], extra: [], duplicates: [] };
  const out = execFileSync(process.execPath, [p, '--tier', 'T0'], { encoding: 'utf8' });
  const tier = out.split('\n').filter(Boolean).sort();
  const mine = MANIFEST.map((e) => e.file).sort();
  const count = (list) => list.reduce((m, f) => m.set(f, (m.get(f) || 0) + 1), new Map());
  const c = count(mine);
  return {
    checked: true,
    missing: tier.filter((f) => !c.has(f)),
    extra: mine.filter((f) => !tier.includes(f)),
    duplicates: [...c].filter(([, n]) => n > 1).map(([f]) => f),
    tier: tier.length,
    proved: tests().length,
    gaps: gaps().length,
  };
}

function lines({ results = null, a = audit() } = {}) {
  const out = [];
  out.push(`T0 sweep · ${MANIFEST.length} files in the money tier · ${tests().length} with a test that fails when the file is cut · ${gaps().length} named gap(s)`);
  if (a.checked) {
    if (a.missing.length) out.push(`✗ not in the manifest: ${a.missing.join(', ')}`);
    if (a.extra.length) out.push(`✗ not T0 in the tier map: ${a.extra.join(', ')}`);
    if (a.duplicates.length) out.push(`✗ listed twice: ${a.duplicates.join(', ')}`);
    if (!a.missing.length && !a.extra.length && !a.duplicates.length) out.push(`✓ the manifest is the tier map's ${a.tier} T0 files, exactly`);
  } else out.push('· no repository checkout: the tier map is not here, so this list is not compared with it');
  for (const e of MANIFEST) {
    if (e.gap) { out.push(`  gap  ${e.file}`); out.push(`       ${e.gap}`); }
    else out.push(`  test ${e.file}  · ${e.test} → "${e.fails}"`);
  }
  if (results) {
    for (const r of results) out.push(`  ${r.ok ? '✓' : '✗'} ${r.file} · ${r.ms} ms · ${r.why}`);
    out.push(`${results.every((r) => r.ok) ? '✓' : '✗'} cut sweep: ${results.filter((r) => r.ok).length}/${results.length} T0 files fail their named test when cut; ${gaps().length} gap(s) named above`);
  }
  return out;
}

module.exports = { MANIFEST, entries, tests, gaps, sweep, sweepOne, audit, lines, copyInto, copyRepoInto, applyCut };
