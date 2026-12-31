// PURPOSE: Github.test module or file in chronos-console.
'use strict';
// The GitHub settings and the Firebase ingestion are claims, so they are checked like every other claim: the workflow
// must keep the least-privilege token, the per-ref concurrency and the manual trigger it says it has, Dependabot must
// name directories that exist, and the Firebase section of the provider doc must agree with the one piece of code that
// speaks about Firebase (the inbox recipe) and with the repository itself (no config, no deploy path).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const read = (p) => fs.readFileSync(p, 'utf8');
const gate = read(path.join(REPO, '.github', 'workflows', 'gate.yml')).replace(/\r\n/g, '\n');
const dependabot = read(path.join(REPO, '.github', 'dependabot.yml')).replace(/\r\n/g, '\n');
const ingested = read(path.join(ROOT, 'docs', 'providers', 'INGESTED.md')).replace(/\r\n/g, '\n');
const inbox = read(path.join(ROOT, 'lib', 'inbox.cjs'));

test('the workflow keeps the least-privilege token and one run per ref', () => {
  assert.match(gate, /^permissions:\n(?:  .*\n)*?  contents: read$/m, 'gate.yml must grant contents: read as the whole token');
  assert.doesNotMatch(gate, /^\s+contents: write$/m, 'the gate never writes, so it must not ask for contents: write');
  assert.match(gate, /^concurrency:\n(?:  .*\n)*?  cancel-in-progress: true$/m, 'gate.yml must cancel a superseded run');
  assert.match(gate, /group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/, 'concurrency is per workflow and ref');
  assert.match(gate, /^  workflow_dispatch:$/m, 'the run must be askable by hand while pushes cannot start it');
  assert.match(gate, /timeout-minutes: 25/, 'a hung job must not hold a runner for six hours');
  assert.match(gate, /persist-credentials: false/, 'nothing pushes, so the checkout token must not be stored');
  assert.match(gate, /fetch-depth: 0/, 'the default-branch check needs origin/main');
});

test('every Dependabot entry points at a tree that exists and covers the actions', () => {
  assert.match(dependabot, /^version: 2$/m);
  const dirs = [...dependabot.matchAll(/directory: (\S+)/g)].map((m) => m[1]);
  assert.deepStrictEqual(dirs.sort(), ['/', '/ingest/chronos-console', '/tooling'], 'one entry per tree, and no invented one');
  for (const d of dirs) assert.ok(fs.existsSync(path.join(REPO, d)), `Dependabot watches ${d}, which does not exist`);
  for (const d of ['/ingest/chronos-console', '/tooling']) {
    assert.ok(fs.existsSync(path.join(REPO, d, 'package.json')), `${d} must hold the package.json Dependabot updates`);
  }
  assert.match(dependabot, /package-ecosystem: github-actions/);
  assert.strictEqual((dependabot.match(/interval: weekly/g) || []).length, 3, 'three weekly schedules, one per entry');
});

test('the Firebase ingestion records the hosting facts and matches the inbox recipe', () => {
  // the repository holds no Firebase project, and that absence is what the inbox recipe tells the reader
  assert.ok(!fs.existsSync(path.join(ROOT, 'firebase.json')), 'a firebase.json would falsify the note below');
  assert.ok(!fs.existsSync(path.join(ROOT, '.firebaserc')), 'a .firebaserc would falsify the note below');
  assert.match(inbox, /holds no firebase\.json/, 'the inbox recipe states the absence, so the doc may repeat it');

  const section = ingested.split('### Firebase Hosting')[1] || '';
  assert.ok(section.length > 200, 'INGESTED.md must carry the Firebase Hosting section');
  for (const fact of ['10 GB', '10 GB/month', '2 GB', '$0.026', '$0.15', 'Blaze']) {
    assert.ok(section.includes(fact), `the Firebase section must record ${fact}`);
  }
  assert.match(section, /budget\s+alerts[\s\S]{0,160}?do not cap/i, 'a budget alert is not a cap, and the doc must say so');
  assert.match(section, /no `firebase\.json`, no `\.firebaserc`/, 'the doc repeats the absence the recipe relies on');
});

test('the Firebase web SDK setup is recorded, not assumed', () => {
  const section = ingested.split('### Firebase Hosting')[1].split(/\n## /)[0];
  for (const fact of ['initializeApp', 'firebaseConfig', 'npm install firebase', 'firebase/app', 'FirebaseServerApp', 'tree-shaken']) {
    assert.ok(section.includes(fact), `the Firebase section must record ${fact}`);
  }
  assert.match(section, /ships\s+to the browser|written into client code/, 'the config reaches the browser, and the doc must say so');
  assert.match(section, /bundler/, 'the production path is a bundler, not the CDN module build');
  // and the console still holds no Firebase project of its own
  assert.ok(!fs.existsSync(path.join(ROOT, 'firebase.json')) && !fs.existsSync(path.join(ROOT, '.firebaserc')));
});

test('the Firebase section names only hosts the console already knows', () => {
  // the provider test would fail on a host no code calls; the same rule is stated here so the reason travels with it
  const section = ingested.split('### Firebase Hosting')[1].split(/\n## /)[0];
  const hosts = [...new Set([...section.matchAll(/`([^`\n]+)`/g)]
    .flatMap((m) => [...m[1].matchAll(/\b((?:[a-z0-9-]+\.)+(?:com|org|io|net|dev|co|app|xyz|so|gov|ai))\b/gi)])
    .map((m) => m[1].toLowerCase()))];
  for (const h of hosts) assert.ok(inbox.includes(h), `the Firebase section names ${h}, which the console does not carry`);
});
