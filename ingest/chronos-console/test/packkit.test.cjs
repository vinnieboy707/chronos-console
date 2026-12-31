// PURPOSE: Packkit.test module or file in chronos-console.
'use strict';
// The deploy kit is T0 (deploy/pack.sh, deploy/worker.js, deploy/KIT.md): it is the material a device is brought up
// from, and a credential that rides along in it is a leak that no test would otherwise catch. These proofs run the
// real packer in a throwaway repository layout, so a broken refusal fails here rather than on a phone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..', '..');
const PACK = path.join(REPO, 'deploy', 'pack.sh');
const HAVE = fs.existsSync(PACK) && fs.existsSync(path.join(REPO, 'site')) && fs.existsSync(path.join(REPO, 'sites.json'));

/** a repository layout good enough for the packer: deploy/ and the console real, site/ and sites.json linked */
function layout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-kit-'));
  fs.cpSync(path.join(REPO, 'deploy'), path.join(root, 'deploy'), { recursive: true });
  fs.cpSync(path.join(REPO, 'site'), path.join(root, 'site'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'sites.json'), path.join(root, 'sites.json'));
  const c = path.join(root, 'ingest', 'chronos-console');
  fs.mkdirSync(path.join(c, 'vendor'), { recursive: true });
  for (const f of ['SEAL.json', 'package.json', 'package-lock.json']) fs.symlinkSync(path.join(REPO, 'ingest', 'chronos-console', f), path.join(c, f));
  fs.symlinkSync(path.join(REPO, 'ingest', 'chronos-console', 'vendor', 'deps.tgz'), path.join(c, 'vendor', 'deps.tgz'));
  fs.mkdirSync(path.join(root, 'out'));
  return root;
}
const pack = (root) => {
  try {
    const out = execFileSync('sh', [path.join(root, 'deploy', 'pack.sh')], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, OUTDIR: path.join(root, 'out'), TMPDIR: root } });
    return { code: 0, out };
  } catch (e) { return { code: e.status === undefined ? 1 : e.status, out: String(e.stdout || '') + String(e.stderr || '') }; }
};

test('the deploy kit names the same seven inputs KIT.md describes, and refuses a credential', { skip: !HAVE && 'no repository checkout: deploy/ and site/ are not here' }, () => {
  const kit = fs.readFileSync(path.join(REPO, 'deploy', 'KIT.md'), 'utf8');
  const script = fs.readFileSync(PACK, 'utf8');
  const named = (kit.match(/\*\*INPUT\*\* (.*)/) || [])[1] || '';
  const inputs = (script.match(/^INPUTS="([^"]+)"/m) || [])[1] || '';
  assert.ok(inputs, 'pack.sh declares its INPUTS');
  const spelled = [...inputs.matchAll(/ingest\/chronos-console\/([A-Za-z0-9_.-]+)/g)].map((m) => m[1]).sort();
  for (const f of ['SEAL.json', 'package.json', 'package-lock.json']) assert.ok(named.includes(f), `KIT.md names ${f}`);
  for (const f of spelled) assert.ok(named.includes(f), `KIT.md names the input pack.sh copies: ${f}`);
  assert.ok(named.includes('`site/`') && named.includes('`deploy/worker.js`') && named.includes('`sites.json`'), 'KIT.md names the website, the worker and the manifest');

  const root = layout();
  try {
    const ok = pack(root);
    assert.strictEqual(ok.code, 0, `the packer succeeds on a clean layout: ${ok.out.slice(-400)}`);
    const archive = fs.readdirSync(path.join(root, 'out')).find((f) => /^chronos-deploy-kit-[0-9a-f]{12}\.tgz$/.test(f));
    assert.ok(archive, 'the archive is named by its own digest');
    const list = execFileSync('tar', ['-tzf', path.join(root, 'out', archive)], { encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const p of ['kit/site/index.html', 'kit/deploy/worker.js', 'kit/sites.json', 'kit/ingest/chronos-console/SEAL.json', 'kit/ingest/chronos-console/package.json', 'kit/ingest/chronos-console/package-lock.json', 'kit/ingest/chronos-console/vendor/deps.tgz']) {
      assert.ok(list.includes(p), `the kit contains ${p}`);
    }
    assert.ok(!list.some((p) => /(^|\/)\.env/.test(p)), 'no .env variant is in the kit');

    // a credential file in the input tree stops the pack: the refusal is the feature
    fs.writeFileSync(path.join(root, 'site', '.env.production'), 'ALCHEMY_API_KEY=0xdeadbeef\n');
    const refused = pack(root);
    assert.notStrictEqual(refused.code, 0, 'a staged .env variant is refused with a non-zero exit');
    assert.match(refused.out, /refused: credential file staged/, 'and the refusal names the file class');
    assert.strictEqual(fs.readdirSync(path.join(root, 'out')).length, 1, 'a refusal writes no second archive');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the worker the kit ships is the one that serves the assets', { skip: !HAVE && 'no repository checkout: deploy/worker.js is not here' }, () => {
  const src = fs.readFileSync(path.join(REPO, 'deploy', 'worker.js'), 'utf8');
  assert.match(src, /export default \{/, 'the worker is an ES module with a default export');
  assert.match(src, /env\.ASSETS\.fetch\(request\)/, 'it answers a request from the asset binding, not a hard-coded response');
  assert.match(src, /if \(!env \|\| !env\.ASSETS/, 'and it refuses when the binding is missing instead of pretending');
});
