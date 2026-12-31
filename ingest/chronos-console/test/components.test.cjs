// PURPOSE: Components.test module or file in chronos-console.
'use strict';
// COMPONENTS (lib/components.cjs): one alphabetical index of everything the console talks to outside itself, and the
// call parameters that make each request worth making. The index is generated into COMPONENTS.md, and these tests are
// what stop it from being prose: coverage (a new key, provider, endpoint or venue with no entry fails here) and the
// zero-waste invariants (no page past a service's cap, no block range past what an endpoint measured, no retry on the
// same host, no timeout that never fires). Real counterparts: every endpoint in the call table is probed by
// `chronos verify-real` (public-fallbacks, node-plans, data-apis, blockscout-witness).
const test = require('node:test');
const assert = require('node:assert');
const C = require('../lib/components.cjs');
const N = require('../lib/networks.cjs');

test('every catalog key, provider, measured endpoint and venue has an entry in the index', () => {
  const c = C.coverage();
  assert.deepStrictEqual(c.missingKeys, [], 'catalog keys with no owning component');
  assert.deepStrictEqual(c.missingProviders, [], 'providers with no component');
  assert.deepStrictEqual(c.missingEndpoints, [], 'public endpoints with no component');
  assert.deepStrictEqual(c.missingVenues, [], 'venues with no component');
  assert.deepStrictEqual(c.unknownKeys, [], 'names the index prints must be real keys, not plausible ones');
});

test('the index is alphabetical, and every entry says what it is for and where it is used', () => {
  const names = C.SERVICES.map((s) => s.name);
  assert.deepStrictEqual(names.slice().sort((a, b) => a.localeCompare(b)), names, 'SERVICES is alphabetical');
  for (const s of C.SERVICES) {
    assert.ok(s.what && s.what.length > 10, `${s.name} says what it is for`);
    assert.ok(s.where, `${s.name} says where it is used`);
    assert.ok(s.kind, `${s.name} has a kind`);
  }
  const rendered = C.markdown().split('\n').slice(2).map((l) => l.split('|')[1].replace(/\*/g, '').trim()).filter(Boolean);
  assert.deepStrictEqual(rendered, rendered.slice().sort((a, b) => a.localeCompare(b)), 'the rendered table is alphabetical');
});

test('zero-waste invariants hold for every component (an empty findings list is the claim)', () => {
  assert.deepStrictEqual(C.audit(), []);
});

test('the pacer reads the index\'s gaps: one table, not two', () => {
  const A = require('../lib/apipace.cjs');
  assert.deepStrictEqual(A.DEFAULT_GAPS, C.GAPS, 'the pacer and the index share one gap table');
  assert.strictEqual(A.gapFor('https://arb-mainnet.g.alchemy.com/v2/x'), 250);
  assert.strictEqual(A.gapFor('https://api.etherscan.io/v2/api'), 350);
  assert.strictEqual(A.gapFor('https://example.invalid'), C.GAPS.DEFAULT, 'an unknown host gets the floor, not zero');
});

test('no measured endpoint is asked for a wider range than it answered', () => {
  for (const list of Object.values(N.PUBLIC_RPCS)) {
    for (const ep of list) {
      for (const s of C.SERVICES.filter((x) => (x.endpoints || []).includes(ep.name))) {
        if (s.range === undefined || s.range === null) continue;
        assert.ok(s.range <= ep.logsBlocks, `${s.name} asks for ${s.range}-block logs; ${ep.name} accepts ${ep.logsBlocks}`);
      }
    }
  }
});

test('the database and storage section is read from the file that recreates them', () => {
  const d = C.database();
  assert.ok(d.tables.includes('reports') && d.tables.includes('chain_trades'), 'the tables the engine writes are listed');
  assert.ok(d.views.includes('chain_policies') && d.views.includes('venue_usage'), 'the owner-read views are listed');
  assert.ok(d.funcs.includes('is_owner') && d.funcs.includes('chronos_retention'), 'the SECURITY DEFINER functions are listed');
  assert.ok(d.cron.length >= 1, 'the cron jobs are listed');
  assert.ok(d.buckets.includes('releases'), 'the private Storage bucket is listed');
  const md = C.databaseMarkdown();
  assert.match(md, /PostgREST answers at most \*\*1,000 rows\*\*/, 'the row cap a caller has to respect is stated');
  assert.match(md, /Retention/, 'a database with no retention bound grows without one');
});
