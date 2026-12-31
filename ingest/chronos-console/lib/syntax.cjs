// PURPOSE: Syntax module or file in chronos-console.
'use strict';
// SYNTAX — one implementation of "every shipped file parses". The release gate, the trigger script and the shipReady
// check all ask this module; three copies of the same loop is how one of them quietly stops checking shell scripts.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const JS_DIRS = ['bin', 'lib', 'tui', 'test'];
const SHELL = ['install.sh', 'go.sh', 'sync/workspace-sync.sh', 'sync/laptop-setup.sh', 'cloud/gcp-setup.sh', 'cloud/mainnet-cloud.sh'];

function jsFiles(root = ROOT) {
  const out = [];
  for (const d of JS_DIRS) {
    const abs = path.join(root, d);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs).filter((x) => x.endsWith('.cjs'))) out.push(`${d}/${f}`);
  }
  return out;
}

/** → files that do not parse. Uses the same parser as `node --check`, in this process. */
function js(root = ROOT) {
  const bad = [];
  for (const f of jsFiles(root)) {
    try {
      const src = fs.readFileSync(path.join(root, f), 'utf8').replace(/^#![^\n]*\n/, ''); // a shebang is not JavaScript
      new vm.Script(src, { filename: f });
    } catch (_) { bad.push(f); }
  }
  return bad;
}

/** → shell scripts that fail `sh -n`. A file that is not shipped in this copy is skipped, never guessed. */
function shell(root = ROOT) {
  const bad = [];
  for (const f of SHELL) {
    if (!fs.existsSync(path.join(root, f))) continue;
    if (spawnSync('sh', ['-n', f], { cwd: root, encoding: 'utf8' }).status !== 0) bad.push(f);
  }
  return bad;
}

module.exports = { js, jsFiles, shell };
