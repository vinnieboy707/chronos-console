// PURPOSE: Docs.test module or file in chronos-console.
'use strict';
// Documentation matches the code: every generated section is current, every module says what it is for, the changelog
// covers this version, and every test file is run. A stale doc fails the suite (and packaging).
const test = require('node:test');
const assert = require('node:assert');
const D = require('../lib/docs.cjs');

test('documentation is current with the code', () => {
  const problems = D.check();
  assert.deepStrictEqual(problems, [], 'run  chronos docs  and update CHANGELOG.md / module headers:\n' + problems.join('\n'));
});

test('generated sections reflect the code they come from', () => {
  const C = require('../lib/catalog.cjs');
  const s = D.blocks.settings();
  for (const x of C.SETTINGS) assert.ok(s.includes('`' + x.key + '`'), `${x.key} documented`);
  const k = D.blocks.secrets();
  for (const x of C.SECRETS) assert.ok(k.includes('`' + x.key + '`'), `${x.key} documented`);
  const p = D.blocks.policy();
  for (const x of require('../lib/execpolicy.cjs').POLICY) assert.ok(p.includes('`' + x.key + '`'), `${x.key} documented`);
  const c = D.blocks.commands();
  for (const cmd of ['chronos deploy', 'chronos payout', 'chronos research [h]', 'chronos docs']) assert.ok(c.includes('`' + cmd + '`'), `${cmd} documented`);
  assert.ok(D.blocks.tests().includes(`${D.mutants()} planted bugs`));
  // a doc whose generated part no longer matches the code is stale; a current one is not
  const fake = '<!-- GENERATED:version -->\nVersion **0.0.0**.\n<!-- /GENERATED:version -->';
  assert.strictEqual(D.stale('docs/README.md', fake), true);
  assert.strictEqual(D.stale('docs/README.md', D.render(fake, 'docs/README.md')), false);
});

test('a run that reports fewer tests than the tree declares is a failure, not a smaller number', () => {
  const declared = D.tests().reduce((n, x) => n + x.tests, 0);
  const tap = (v) => ['TAP version 13', `# tests ${v.tests ?? declared}`, '# suites 0', `# pass ${v.pass ?? declared}`, '# fail 0', `# cancelled ${v.cancelled ?? 0}`, '# skipped 0', '# todo 0'].join('\n');
  const full = D.testRunCheck(tap({}));
  assert.strictEqual(full.ok, true, full.why);
  assert.strictEqual(full.short, 0);
  // one file hung, was cancelled at the timeout, and the rest of its tests never reported: the count is short
  const short = D.testRunCheck(tap({ tests: declared - 5, cancelled: 1 }));
  assert.strictEqual(short.ok, false);
  assert.strictEqual(short.short, 5);
  assert.match(short.why, /5 of \d+ declared test\(s\) never reported/);
  assert.match(short.why, /cancelled/);
  // a run that says nothing at all is not a pass either
  const none = D.testRunCheck('');
  assert.strictEqual(none.ok, false);
  assert.match(none.why, /no summary/);
});

test('dead links, missing sections and insecure links are caught; every page leads home', () => {
  const bad = D.links('docs/README.md', '[a](NOPE.md) [b](OPERATIONS.md#no-such-section) [c](http://example.com) [d](OPERATIONS.md#rollback) [e](https://example.com)');
  assert.ok(bad.some((x) => /dead link NOPE\.md/.test(x)));
  assert.ok(bad.some((x) => /no section #no-such-section/.test(x)));
  assert.ok(bad.some((x) => /insecure link http:/.test(x)));
  assert.strictEqual(bad.length, 3, 'valid links pass: ' + bad.join('; '));
  for (const [f] of D.PAGES) { const n = D.nav(f); assert.ok(/\[(Project home|Docs home)\]/.test(n), `${f} links home`); }
  assert.ok(D.anchors('## First-time setup, in order').has('first-time-setup-in-order'));
});
