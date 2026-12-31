// PURPOSE: Inbox.test module or file in chronos-console.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const I = require('../lib/inbox.cjs');

const GH_FAIL = {
  sender: 'vinnieboy707 <notifications@github.com>',
  subject: '[vinnieboy707/chronos-console] Run failed at startup:  - main (ce2a54c)',
  body: '[vinnieboy707/chronos-console] workflow run : No jobs were run View workflow run https://github.com/vinnieboy707/chronos-console/actions/runs/12345',
  messageId: '1a247fd49c9f3b46',
};
const FINANCE = {
  sender: 'Overall Financial <dakota@overallfinancial.com>',
  subject: 'Direct confirmation required on your deposit, Vincent',
  body: 'Your deposit request has been prepared and only needs your confirmation. Click below to confirm your details https://overallfinancial.example/confirm?id=9',
};
const UNKNOWN = {
  sender: 'NewsBreak Crime Radar <crimeradar@localnewsbreak.com>',
  subject: 'Vehicle strikes pedestrian at Airport Park in Ukiah',
  body: 'Read more at https://localnewsbreak.example/story/9 and https://cdn.localnewsbreak.example/img.png',
};

test('the recipe table is complete and unambiguous', () => {
  const ids = I.RECIPES.map((r) => r.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'recipe ids are unique');
  assert.ok(ids.length >= 6);
  for (const r of I.RECIPES) {
    assert.ok(r.title && r.why && typeof r.steps === 'function', `${r.id} describes itself and can build steps`);
    assert.ok(['high', 'medium', 'low', 'critical'].includes(r.urgency));
  }
});

test('a GitHub Actions startup failure is recognised by sender and subject', () => {
  const c = I.classify(GH_FAIL);
  assert.strictEqual(c.recipe, 'github-actions-failed');
  assert.strictEqual(c.confidence, 'high');
  assert.match(c.why, /GitHub Actions|workflow/);
});

test('a GitHub security notice takes the rotation recipe, not the run recipe', () => {
  const c = I.classify({ sender: 'GitHub <notifications@github.com>', subject: 'A personal access token has been revoked' });
  assert.strictEqual(c.recipe, 'github-security');
});

test('Supabase and Firebase notices are recognised', () => {
  assert.strictEqual(I.classify({ sender: 'Supabase <no-reply@supabase.com>', subject: 'Migration applied to project' }).recipe, 'supabase');
  assert.strictEqual(I.classify({ sender: 'Firebase <noreply@firebase.com>', subject: 'Your project is approaching its quota' }).recipe, 'firebase');
});

test('a deposit confirmation email is classified as financial and untrusted', () => {
  const c = I.classify(FINANCE);
  assert.strictEqual(c.recipe, 'financial-untrusted');
  assert.match(c.why, /untrusted|phishing/);
});

test('an unrecognised sender stays unknown and is never called trusted', () => {
  const c = I.classify(UNKNOWN);
  assert.strictEqual(c.recipe, 'unknown');
  assert.strictEqual(c.confidence, 'low');
});

test('a financial card offers no clickable route and drafts no confirmation', () => {
  const card = I.card(FINANCE);
  assert.strictEqual(card.recipe, 'financial-untrusted');
  for (const s of card.steps) assert.strictEqual(s.href, undefined, 'no step links to the mail');
  for (const l of card.links) assert.strictEqual(l.trust, 'never-click');
  for (const q of card.questions) {
    assert.ok(!/^(yes|ok|confirm|approve|proceed)\b/i.test(String(q.answer || '')), 'no answer confirms anything');
    assert.ok(!/confirm(ed)? (your|the) (deposit|payment|details)/i.test(String(q.answer || '')), 'no drafted confirmation');
  }
  assert.match(card.clipboard, /never click/);
});

test('an unknown sender card names the real host of every link', () => {
  const card = I.card(UNKNOWN);
  const hosts = card.links.map((l) => l.host);
  assert.deepStrictEqual(hosts, ['localnewsbreak.example', 'cdn.localnewsbreak.example']);
  assert.ok(card.links.every((l) => l.trust === 'unknown'));
  assert.match(card.steps[0].why, /localnewsbreak\.example/);
});

test('the GitHub run card opens the run and carries the local gate', () => {
  const card = I.card(GH_FAIL);
  assert.strictEqual(card.steps[0].href, 'https://github.com/vinnieboy707/chronos-console/actions/runs/12345');
  assert.match(card.steps[3].command, /triggers\.mjs run push/);
  assert.strictEqual(card.links[0].trust, 'provider');
});

test('every step is numbered n of M with one M for the card', () => {
  for (const input of [GH_FAIL, FINANCE, UNKNOWN]) {
    const card = I.card(input);
    const ms = new Set(card.steps.map((s) => s.of));
    assert.strictEqual(ms.size, 1, 'one total per card');
    assert.deepStrictEqual(card.steps.map((s) => s.n), card.steps.map((_, i) => i + 1));
    assert.strictEqual([...ms][0], card.steps.length);
  }
});

test('a card with no link still builds and says so', () => {
  const card = I.card({ sender: 'x@example.com', subject: 'hello', body: 'no link here' });
  assert.strictEqual(card.links.length, 0);
  assert.ok(card.steps.length >= 1);
  assert.strictEqual(card.steps[0].href, undefined);
});

test('the clipboard carries every step, every answer and the count', () => {
  const card = I.card(GH_FAIL);
  for (const s of card.steps) assert.ok(card.clipboard.includes(`Step ${s.n} of ${s.of} — ${s.title}`), 'step present');
  for (const q of card.questions) assert.ok(card.clipboard.includes(q.answer), 'answer present');
  assert.ok(card.clipboard.startsWith('ACTION — '));
});

test('a key-shaped token in the mail never reaches the clipboard', () => {
  const secret = `ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'}`;
  const card = I.card({ sender: 'x@example.com', subject: `token ${secret}`, body: `value ${secret}` });
  assert.ok(!card.clipboard.includes(secret), 'raw token must not survive');
  assert.match(card.clipboard, /\[redacted\]/);
});

test('copy picks the command each platform has', () => {
  const ok = (cmd) => (c) => ({ status: c === cmd ? 0 : 1, error: c === cmd ? undefined : 'ENOENT' });
  const darwin = I.copy('x', { platform: 'darwin', env: {}, spawn: (cmd) => ({ status: cmd === 'pbcopy' ? 0 : 1, error: cmd === 'pbcopy' ? undefined : 'ENOENT' }) });
  assert.deepStrictEqual([darwin.ok, darwin.via], [true, 'pbcopy']);
  const win = I.copy('x', { platform: 'win32', env: {}, spawn: (cmd) => ({ status: cmd === 'clip.exe' ? 0 : 1, error: cmd === 'clip.exe' ? undefined : 'ENOENT' }) });
  assert.deepStrictEqual([win.ok, win.via], [true, 'clip.exe']);
  const termux = I.copy('x', { platform: 'android', env: { PREFIX: '/data/data/com.termux/files/usr' }, spawn: (cmd) => ({ status: cmd === 'termux-clipboard-set' ? 0 : 1 }) });
  assert.deepStrictEqual([termux.ok, termux.via], [true, 'termux-clipboard-set']);
  const linux = I.copy('x', { platform: 'linux', env: {}, spawn: (cmd) => ({ status: cmd === 'xclip' ? 0 : 1, error: cmd === 'xclip' ? undefined : 'ENOENT' }) });
  assert.deepStrictEqual([linux.ok, linux.via], [true, 'xclip']);
  void ok;
});

test('a missing clipboard command is reported, not thrown', () => {
  const r = I.copy('x', { platform: 'linux', env: {}, spawn: (_cmd) => ({ status: null, error: 'ENOENT' }) });
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /no clipboard command answered/);
  assert.ok(r.tries.every((t) => typeof t === 'string'));
});

test('links are extracted once, trimmed of punctuation and capped', () => {
  assert.deepStrictEqual(I.extractLinks('see https://a.example/x. and https://a.example/x, and https://b.example/y'), ['https://a.example/x', 'https://a.example/x', 'https://b.example/y']);
  const many = Array.from({ length: 12 }, (_, i) => `https://h${i}.example/p`).join(' ');
  const card = I.card({ sender: 'x@example.com', subject: 'many', body: many });
  assert.strictEqual(card.links.length, I.MAX_LINKS);
});

test('a card survives a JSON round trip and lines() renders every step', () => {
  const card = I.card(FINANCE);
  const back = JSON.parse(JSON.stringify(card));
  assert.deepStrictEqual(back, card);
  const text = I.lines(card, { ok: true, via: 'pbcopy', bytes: 10 });
  for (const s of card.steps) assert.ok(text.includes(s.title), 'step rendered');
  assert.match(text, /clipboard: copied with pbcopy/);
  assert.match(I.lines(card), /run with --copy/);
});
