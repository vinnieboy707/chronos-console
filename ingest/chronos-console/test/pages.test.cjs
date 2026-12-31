// PURPOSE: Pages.test module or file in chronos-console.
'use strict';
// The page inventory and the enterprise page audit: every page must be defined by a real file, every requirement must
// be judged from the page's own headings, and the audit prompt must carry the commands a future agent has to run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const P = require('../lib/pages.cjs');

const report = P.report();
const byId = new Map(report.pages.map((p) => [p.id, p]));

test('every page in the inventory is defined by a file that exists, with a purpose', () => {
  assert.ok(report.pages.length >= 20, `a product this size has more than ${report.pages.length} pages`);
  const kind = new Set(['console-view', 'site', 'tui', 'document']);
  for (const p of report.pages) {
    assert.ok(kind.has(p.kind), `${p.id} has a known kind`);
    assert.ok(P.STATES.includes(p.state), `${p.id} has a known state: ${p.state}`);
    assert.ok(p.title && p.title.trim(), `${p.id} has a title`);
    assert.ok(p.purpose && p.purpose.trim(), `${p.id} has a purpose: a page without one is a gap`);
    assert.ok(Array.isArray(p.sections), `${p.id} lists its sections`);
    assert.ok(fs.existsSync(path.join(P.REPO, p.file)), `${p.id} names ${p.file}, which exists`);
  }
  assert.deepStrictEqual(report.pages.map((p) => p.id), [...new Set(report.pages.map((p) => p.id))], 'no page twice');
});

test('every command center view the html defines is in the inventory', () => {
  const html = fs.readFileSync(path.join(P.ROOT, 'web', 'center', 'index.html'), 'utf8');
  const ids = [...html.matchAll(/<section id="view-([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 10, 'the command center keeps its ten views');
  for (const id of ids) assert.ok(byId.has(`center:${id}`), `view ${id} is in the inventory`);
  for (const id of ids) {
    const page = byId.get(`center:${id}`);
    assert.ok(page.title && page.purpose, `view ${id} takes its heading and lede from the page itself`);
  }
});

test('the site and the terminal screens are inventoried from their own files', () => {
  const site = report.pages.filter((p) => p.kind === 'site');
  assert.ok(site.some((p) => p.id === 'site:home'), 'the public page is in the inventory when the site exists');
  const tui = report.pages.filter((p) => p.kind === 'tui');
  const src = fs.readFileSync(path.join(P.ROOT, 'tui', 'app.cjs'), 'utf8');
  const tabs = ((src.match(/const TABS = \[([^\]]*)\]/) || [])[1] || '').split(',').filter(Boolean);
  assert.strictEqual(tui.length, tabs.length, 'one screen per tab');
  for (const p of tui) assert.ok(p.sections.length, `${p.id} names the panels it draws`);
});

test('the documents are exactly the list docs.cjs generates', () => {
  const docs = require('../lib/docs.cjs').PAGES;
  const got = report.pages.filter((p) => p.kind === 'document');
  assert.strictEqual(got.length, docs.length, 'a document cannot be missing from the inventory or invented in it');
  for (const [file] of docs) assert.ok(byId.has(`doc:${file}`), `${file} is inventoried`);
});

test('the enterprise set is defined once, with a purpose, an audience, its headings and a tier', () => {
  const ids = P.REQUIRED.map((r) => r.id);
  assert.deepStrictEqual(ids, [...new Set(ids)], 'no requirement twice');
  assert.ok(ids.length >= 10, `an enterprise page set has at least ten pages, this one has ${ids.length}`);
  for (const r of P.REQUIRED) {
    assert.ok(r.purpose && r.purpose.length > 20, `${r.id} says what the page is for`);
    assert.ok(r.audience && r.audience.length > 5, `${r.id} names who opens it`);
    assert.ok(Array.isArray(r.needs) && r.needs.length >= 2, `${r.id} names the headings it needs`);
    assert.ok(['T0', 'T1', 'T2', 'T3'].includes(r.tier), `${r.id} carries a blast-radius tier`);
    assert.ok(Number(r.estimateMin) > 0, `${r.id} has an estimate in whole minutes`);
    for (const c of r.candidates) assert.ok(byId.has(c), `${r.id} names candidate ${c}, which is a page in this product`);
  }
});

test('a requirement is covered only when a built page carries every heading it needs', () => {
  const page = { id: 'x:one', kind: 'console-view', title: 'X', file: 'x', purpose: 'x', sections: ['Goals', 'Decisions this week'], state: 'built', gap: '' };
  const req = { id: 'r', title: 'R', purpose: 'p', audience: 'a', needs: ['goals', 'decisions'], candidates: ['x:one'], tier: 'T2', estimateMin: 1 };
  const full = P.judge(req, [page]);
  assert.strictEqual(full.state, 'covered');
  assert.strictEqual(full.satisfiedBy, 'x:one');
  const half = P.judge({ ...req, needs: ['goals', 'revenue'] }, [page]);
  assert.strictEqual(half.state, 'partial');
  assert.deepStrictEqual(half.missingNeeds, ['revenue'], 'the gap names the heading that is missing');
  const none = P.judge(req, [{ ...page, state: 'partial' }]);
  assert.strictEqual(none.state, 'missing', 'a page that is not built cannot satisfy a requirement');
  const absent = P.judge(req, []);
  assert.strictEqual(absent.state, 'missing');
  assert.strictEqual(absent.satisfiedBy, null);
  assert.ok(absent.gap.includes('no page'), 'a missing candidate is named, not guessed around');
});

test('the audit totals add up and every requirement is judged exactly once', () => {
  const t = report.totals;
  assert.strictEqual(t.required, P.REQUIRED.length);
  assert.strictEqual(report.required.length, t.required);
  assert.strictEqual(t.covered + t.partial + t.missing, t.required);
  assert.strictEqual(t.pages, report.pages.length);
  assert.strictEqual(Object.values(t.byKind).reduce((a, b) => a + b, 0), report.pages.length, 'every page is counted under one kind');
  const covered = report.required.filter((r) => r.state === 'covered').length;
  assert.strictEqual(covered, t.covered);
});

test('the audit names a model problem instead of hiding one', () => {
  assert.ok(Array.isArray(report.problems));
  for (const p of report.problems) assert.ok(typeof p === 'string' && p.length > 10, 'a problem is a sentence');
});

test('the terminal view prints the counts, the table and every gap', () => {
  const out = P.lines(report);
  assert.ok(out.length > 12);
  const text = out.join('\n');
  assert.match(text, /PAGE INVENTORY/);
  assert.match(text, new RegExp(`ENTERPRISE COVERAGE — ${report.totals.covered} covered`));
  for (const r of report.required) assert.ok(text.includes(r.title), `${r.id} is printed`);
  if (report.problems.length) assert.match(text, /MODEL PROBLEMS/);
});

test('the audit prompt carries the rules, the output shape and the exact commands', () => {
  const p = P.prompt(report);
  assert.match(p, /^# PAGES AUDIT/);
  assert.match(p, /## The objective/);
  assert.match(p, /## The page set as it stands/);
  assert.match(p, /## The page set that must exist/);
  assert.match(p, /## What to produce/);
  assert.match(p, /## The rules/);
  assert.match(p, /## The commands to run, in this order/);
  for (const cmd of [
    'node tooling/triggers.mjs run prompt',
    'node tooling/plan.mjs list',
    'ingest/chronos-console/bin/chronos.cjs pages',
    'ingest/chronos-console/bin/chronos.cjs docs --check',
    'node tooling/lib/tiers.mjs',
    'node --test ingest/chronos-console/test/pages.test.cjs',
    'node tooling/triggers.mjs run last-edit',
    'node tooling/triggers.mjs run seal',
    'ingest/chronos-console/bin/chronos.cjs seal --yes',
    'node tooling/triggers.mjs run commit',
    'node tooling/triggers.mjs run push',
    'node tooling/openwork.mjs done',
  ]) assert.ok(p.includes(cmd), `the prompt names: ${cmd}`);
  assert.ok(p.includes(P.PROMPT_FILE), 'the prompt names the file it is written to');
  assert.ok(p.trimEnd().endsWith('```'), 'the prompt ends with the commands, not with prose');
  for (const r of report.required) assert.ok(p.includes(r.title), `${r.title} is in the prompt`);
});

test('the prompt carries no credential and no secret-shaped string', () => {
  const p = P.prompt(report);
  assert.ok(!/0x[a-fA-F0-9]{64}/.test(p), 'no private key shape');
  assert.ok(!/\bsk-[A-Za-z0-9]{8,}/.test(p), 'no provider key shape');
  assert.ok(!/SUPABASE_SERVICE_KEY\s*=/.test(p), 'no value assignment for a secret');
});

test('the inventory is deterministic: the same files produce the same audit', () => {
  const a = P.report();
  const b = P.report();
  assert.deepStrictEqual(a, b);
});

test('the prompt file path sits at the repository root', () => {
  assert.strictEqual(P.PROMPT_FILE, 'PAGES-AUDIT-PROMPT.md');
  assert.strictEqual(P.promptPath(), path.join(P.REPO, 'PAGES-AUDIT-PROMPT.md'));
});
