// PURPOSE: Session.test module or file in chronos-console.
'use strict';
// chronos session: the every-session hygiene pass is read-only and reports seal, docs, env and tree.
// No stand-ins: it calls the real checks and only asserts the report's shape.
const test = require('node:test');
const assert = require('node:assert');
const S = require('../lib/sessioncmd.cjs');

test('session reports all four sections and a boolean verdict', () => {
  const r = S.run([]);
  assert.strictEqual(typeof r.ok, 'boolean');
  const t = r.lines.join('\n');
  assert.match(t, /CHRONOS session/);
  assert.match(t, /^  seal: /m);
  assert.match(t, /^  docs: /m);
  assert.match(t, /^  env: /m);
  assert.match(t, /^  tree: /m);
  assert.match(t, /chronos session close at the end/);
});

test('session close adds the checklist, green or blocked', () => {
  const r = S.run(['close']);
  const t = r.lines.join('\n');
  assert.match(t, r.ok ? /all green — append the session/ : /close: blocked/);
});
