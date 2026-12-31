#!/usr/bin/env node
// PURPOSE: INPUT : ingest/chronos-console/web/center/{index.html,app.js,style.css} and a telemetry snapshot written by.
// FILE CONTRACT
// INPUT  : ingest/chronos-console/web/center/{index.html,app.js,style.css} and a telemetry snapshot written by
//          `node ingest/chronos-console/bin/chronos.cjs center --json`
// OUTPUT : a static folder holding the read-only command center for a plain static host: index.html, app.js,
//          style.css and api/telemetry
// OWNER  : ops        REVIEWER: risk
//
// The command center is local-only: its Node server answers GET /api/telemetry from files on the device. To put the
// same ten read-only views on a public page, this script copies the three served files and writes the snapshot as
// api/telemetry. It changes only the three root paths so the page also works under a repository sub-path:
// /style.css → style.css, /app.js → app.js, /api/telemetry → api/telemetry. There is no key, no POST route and no
// signing here; the page can only read, and the snapshot is refused if it looks like it holds a secret.
//
// usage: node deploy/centerapp/build.mjs --telemetry <snapshot.json> --out <folder>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CENTER = join(ROOT, 'ingest', 'chronos-console', 'web', 'center');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
}
function refuse(why) {
  console.error(`✗ refused: ${why}`);
  process.exit(1);
}
function swap(text, from, to, what) {
  if (!text.includes(from)) refuse(`${what} no longer contains ${from}; the page changed and this copy would be wrong`);
  return text.split(from).join(to);
}

const telemetryFile = arg('--telemetry');
const outDir = arg('--out');
if (!telemetryFile || !outDir) {
  console.error('usage: node deploy/centerapp/build.mjs --telemetry <snapshot.json> --out <folder>');
  process.exit(2);
}

const rawTelemetry = readFileSync(resolve(telemetryFile), 'utf8');
let snapshot;
try {
  snapshot = JSON.parse(rawTelemetry);
} catch (e) {
  refuse(`the telemetry snapshot is not valid JSON: ${e.message}`);
}
if (!snapshot || snapshot.app !== 'chronos' || typeof snapshot.at !== 'number') {
  refuse('the telemetry snapshot is not a `chronos center --json` document (no app=chronos, no at)');
}

// 1. A snapshot is public: refuse one that carries a secret-looking value. Names of settings are allowed; values
//    are not (the center itself only renders presence, and this is the second lock).
const compact = JSON.stringify(snapshot);
if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(compact)) refuse('the snapshot holds a private key block');
if (/\b0x[0-9a-fA-F]{64}\b/.test(compact) || /\b[0-9a-fA-F]{64}\b/.test(compact)) refuse('the snapshot holds a 32-byte hex value (a key or seed)');
if (/"[A-Z0-9_]*(PRIVATE_KEY|SECRET|API_KEY|PASSWORD|PASSPHRASE|TOKEN)"\s*:\s*"[^"]+/.test(compact)) {
  refuse('the snapshot holds a value under a secret setting name');
}

// 2. The page: only the three root paths change.
const html = swap(readFileSync(join(CENTER, 'index.html'), 'utf8'), 'href="/style.css"', 'href="style.css"', 'web/center/index.html');
const indexHtml = swap(html, 'src="/app.js"', 'src="app.js"', 'web/center/index.html');
const appJs = swap(readFileSync(join(CENTER, 'app.js'), 'utf8'), "fetch('/api/telemetry'", "fetch('api/telemetry'", 'web/center/app.js');
const styleCss = readFileSync(join(CENTER, 'style.css'), 'utf8');

// 3. Write the four files. api/telemetry is the file a static host answers at /api/telemetry.
const out = resolve(outDir);
mkdirSync(join(out, 'api'), { recursive: true });
writeFileSync(join(out, 'index.html'), indexHtml);
writeFileSync(join(out, 'app.js'), appJs);
writeFileSync(join(out, 'style.css'), styleCss);
writeFileSync(join(out, 'api', 'telemetry'), `${compact}\n`);

const at = new Date(snapshot.at * 1000).toISOString();
console.log(`✓ centerapp: 4 files → ${out}`);
console.log(`  snapshot at ${at} · version ${snapshot.version || '?'} · chain ${snapshot.chainId || '?'} · ${compact.length} bytes of telemetry`);
