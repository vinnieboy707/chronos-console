// PURPOSE: Scancost.test module or file in chronos-console.
'use strict';
// `chronos nodes` used to print "one scan every 3161 s at most (236 requests a scan)" from a constant. That number now
// comes from the last scan, and an unmeasured device says so instead of inventing one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SC = require('../lib/scancost.cjs');

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-sc-'));

test('a measured scan cost survives a round trip', () => {
  const d = dir();
  assert.strictEqual(SC.read(d), null, 'nothing measured yet is null, never a guess');
  SC.write(d, { posts: 88, calls: 2103, quotes: 1696 });
  const r = SC.read(d);
  assert.strictEqual(r.posts, 88);
  assert.strictEqual(r.quotes, 1696);
  assert.match(r.at, /^\d{4}-\d{2}-\d{2}T/);
});

test('a corrupt or nonsensical file reads as unmeasured', () => {
  const d = dir();
  fs.mkdirSync(path.join(d, 'live'), { recursive: true });
  fs.writeFileSync(SC.FILE(d), '{not json');
  assert.strictEqual(SC.read(d), null);
  fs.writeFileSync(SC.FILE(d), JSON.stringify({ posts: 0 }));
  assert.strictEqual(SC.read(d), null);
});
