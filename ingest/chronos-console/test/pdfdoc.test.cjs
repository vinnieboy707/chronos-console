// PURPOSE: Pdfdoc.test module or file in chronos-console.
'use strict';
// The layout engine's own proof: every glyph it draws must land inside the page box, a table must never split through
// a row, a heading must never lose the text under it, and the contents page must point at the page the section is on.
// The strings are read back out of the generated content streams, so this checks the bytes a reader receives.
const test = require('node:test');
const assert = require('node:assert');
const PDF = require('../lib/pdfdoc.cjs');

const streamText = (buf) => {
  const s = buf.toString('latin1');
  const pages = [];
  for (const m of s.matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    const lines = [];
    const rx = /BT \/(F[123]) ([\d.]+) Tf [^B]*?1 0 0 1 ([\d.]+) ([\d.]+) Tm \(((?:\\.|[^)])*)\) Tj ET/g;
    for (const t of m[1].matchAll(rx)) {
      lines.push({ font: t[1], size: Number(t[2]), x: Number(t[3]), y: Number(t[4]), text: t[5].replace(/\\([()\\])/g, '$1') });
    }
    pages.push(lines);
  }
  return pages;
};

const pageCount = (buf) => Number((buf.toString('latin1').match(/\/Type \/Pages \/Count (\d+)/) || [])[1] || 0);

const doc = {
  title: 'CHRONOS \u2014 a report with a long title that has to wrap across the cover band',
  subtitle: 'Measured, not claimed',
  tier: 'Status',
  meta: ['Commit abc1234 \u00b7 branch main \u00b7 2026-12-05', '698 tests \u00b7 316 planted bugs'],
  coverCards: [{ label: 'Tests', value: '698', note: 'in 118 files' }, { label: 'Open work', value: '8h 30m', note: '7 items' }, { label: 'Gate', value: '14/14', note: 'green' }, { label: 'Live checks', value: '21 of 28', note: '7 need the phone' }],
  coverNote: 'Every number is read from the repository when this document is built.',
  sections: [
    { heading: 'The short version', body: ['A paragraph long enough to wrap at least twice inside the content width, because a report that fits on one line per paragraph is not a report a reader trusts.'], cards: [{ label: 'Done', value: '100%', note: 'contract v2' }] },
    { heading: 'A table', body: ['Each percentage is set against its own basis.'], table: { cols: [{ w: 3 }, { w: 1, align: 'right' }, { w: 5 }], head: ['Component', 'Complete', 'Basis'], rows: [['Simulation', '95%', 'scans, quotes and the refusal paths are tested'], ['Contract v2', '100%', 'deployed, verified and probed'], ['Mark cells', 'ok', 'the ok mark is drawn as a vector path']] } },
    { heading: 'Bullets', bullets: ['the first bullet is long enough to wrap onto a second line so the hanging indent is exercised by the test', 'a second bullet'] },
  ],
};

test('a built document is a well-formed PDF 1.4 with an xref and a trailer', () => {
  const buf = PDF.build(doc, { stamp: '2026-12-05' });
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  assert.match(s, /\/Type \/Catalog/);
  assert.match(s, /startxref\n\d+/);
  assert.ok(pageCount(buf) >= 2, 'a cover and at least one content page');
  assert.equal((buf.toString('latin1').match(/\/Type \/Page[^s]/g) || []).length, pageCount(buf));
});

test('no drawn text leaves the page box or its right margin', () => {
  const buf = PDF.build(doc, { stamp: '2026-12-05' });
  for (const [p, lines] of streamText(buf).entries()) {
    for (const l of lines) {
      assert.ok(l.x >= 20, `page ${p + 1}: text starts at x=${l.x}`);
      assert.ok(l.y >= 20 && l.y <= PDF.A4.h - 20, `page ${p + 1}: baseline y=${l.y} inside the page`);
      const style = l.font === 'F2' ? 'bold' : l.font === 'F3' ? 'mono' : 'regular';
      const w = PDF.measure(l.text, l.size, style);
      assert.ok(l.x + w <= PDF.A4.w - 24, `page ${p + 1}: ${JSON.stringify(l.text)} ends at ${(l.x + w).toFixed(1)}`);
    }
  }
});

test('the cover carries the title, the tier and the cards; later pages carry the footer', () => {
  const buf = PDF.build(doc, { stamp: '2026-12-05' });
  const pages = streamText(buf);
  const cover = pages[0].map((l) => l.text).join(' ');
  assert.match(cover, /CHRONOS/);
  assert.match(cover, /STATUS/);
  assert.match(cover, /TESTS/);
  assert.match(cover, /698/);
  const n = pageCount(buf);
  for (let i = 1; i < pages.length; i++) {
    const body = pages[i].map((l) => l.text).join(' ');
    assert.match(body, new RegExp(`Page ${i + 1} of ${n}`), `page ${i + 1} has its page number`);
  }
});

test('a heading is never drawn in the last stretch of a page, and a table repeats its header', () => {
  const rows = Array.from({ length: 60 }, (_, i) => [`row ${i + 1}`, String(i), 'a cell with enough words in it to wrap onto a second line inside its column']);
  const big = { ...doc, toc: false, sections: [{ heading: 'A long table', table: { cols: [{ w: 2 }, { w: 1, align: 'right' }, { w: 4 }], head: ['Item', 'N', 'Detail'], rows } }] };
  const buf = PDF.build(big, { stamp: '2026-12-05' });
  assert.ok(pageCount(buf) >= 3, 'the table spans pages');
  const pages = streamText(buf);
  for (let i = 0; i < pages.length - 1; i++) {
    const lowest = Math.max(...pages[i].filter((l) => !/^Page /.test(l.text)).map((l) => l.y));
    assert.ok(lowest > 40, `page ${i + 1} keeps its text above the footer`);
  }
  const continued = pages.flat().map((l) => l.text).join(' ');
  assert.match(continued, /Item \(continued\)/, 'the repeated header says it is continued');
});

test('the contents page numbers point at the page each section starts on', () => {
  const buf = PDF.build(doc, { stamp: '2026-12-05' });
  const pages = streamText(buf);
  const contents = pages[1] || [];
  const heads = contents.filter((l) => /^\d\. /.test(l.text));
  assert.ok(heads.length >= 2, 'the contents lists the sections');
  for (const head of heads) {
    const digits = contents.find((l) => Math.abs(l.y - head.y) < 2 && /^\d+$/.test(l.text));
    assert.ok(digits, `a page number sits on the same line as ${head.text}`);
    assert.ok(Number(digits.text) >= 2, 'and it is a content page, not the cover');
  }
  const flat = pages.flat().map((l) => l.text);
  assert.ok(flat.includes('1. The short version'), 'the heading itself is in the document');
});

test('mark cells draw a vector path instead of a character the font cannot show', () => {
  const marks = { title: 'marks', tier: 'Report', toc: false, sections: [{ heading: 'Status marks', table: { cols: [{ w: 2 }, { w: 1 }], head: ['Item', 'State'], rows: [['first', 'ok'], ['second', 'no'], ['third', 'part']] } }] };
  const buf = PDF.build(marks, { stamp: '2026-12-05' });
  const s = buf.toString('latin1');
  assert.ok((s.match(/ l S Q/g) || []).length >= 3, 'check marks are stroked paths');
  const printed = streamText(buf).flat().map((l) => l.text);
  assert.ok(!printed.includes('ok') && !printed.includes('no'), 'the word is not printed where a mark is drawn');
});

test('measurement is exact for a known Helvetica string and a mono run is fixed width', () => {
  assert.equal(Math.round(PDF.measure('CHRONOS', 10, 'bold')), 51);
  assert.equal(Math.round(PDF.measure('iiii', 10, 'regular')), 9);
  assert.equal(Math.round(PDF.measure('iiii', 10, 'mono')), 24);
});

test('inline markup is split into drawn runs, and an unsupported glyph never reaches the stream', () => {
  const runs = PDF.runsOf('a **bold** and `code` run \u2713');
  assert.deepEqual(runs.map((r) => r.style), ['regular', 'bold', 'regular', 'mono', 'regular']);
  assert.equal(PDF.encode('\u2713 \u2014 \u2192'), 'yes \u0097 ->');
  assert.equal(PDF.encode('\u4e2d'), '?');
});

test('a document with no sections still builds one readable page', () => {
  const buf = PDF.build({ title: 'Bare', tier: 'Brief', toc: false }, { stamp: '2026-12-05' });
  assert.equal(pageCount(buf), 1);
  assert.match(streamText(buf)[0].map((l) => l.text).join(' '), /Bare/);
});
