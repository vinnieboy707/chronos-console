// PURPOSE: Pdfdoc module or file in chronos-console.
'use strict';
// PDFDOC — the report layout engine: A4 pages, real Helvetica metrics, a cover, a contents page with real page numbers,
// headings that never split from the text under them, tables that repeat their header across a page break, and vector
// status marks. Every string is measured before it is drawn, so a line cannot run past its column or off the page; the
// page box is the authority, not the average character width this writer used before it could measure.
// No dependency: it writes PDF 1.4 with an xref table, and every string is escaped and encoded to WinAnsi.
const A4 = { w: 595.28, h: 841.89 };
const M = { left: 52, right: 52, top: 78, bottom: 62 };
const CONTENT_W = A4.w - M.left - M.right;

// Helvetica / Helvetica-Bold advance widths (1/1000 em) for codes 32..126, from the base-14 metrics.
const W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
// WinAnsi codes above 126 that this writer uses, with their widths.
const W_EXTRA = { 133: [1000, 1000], 145: [222, 278], 146: [222, 278], 147: [333, 500], 148: [333, 500], 149: [350, 350], 150: [556, 556], 151: [1000, 1000], 176: [400, 400], 183: [278, 278], 215: [584, 584] };
const DEFAULT_W = [556, 611];
// The characters WinAnsi cannot draw. Each becomes something a reader understands, never a silent hole.
const TRANSLIT = {
  '\u2713': 'yes', '\u2714': 'yes', '\u2717': 'no', '\u2718': 'no', '\u25b3': 'part', '\u2192': '->', '\u2190': '<-',
  '\u2265': '>=', '\u2264': '<=', '\u00d7': 'x', '\u2212': '-', '\u00a0': ' ', '\u2022': '\u0095', '\u2013': '\u0096',
  '\u2014': '\u0097', '\u2018': '\u0091', '\u2019': '\u0092', '\u201c': '\u0093', '\u201d': '\u0094', '\u2026': '\u0085',
};

const C = {
  brand: [11, 31, 58], accent: [37, 99, 235], ink: [15, 23, 42], sub: [71, 85, 105], faint: [148, 163, 184],
  line: [226, 232, 240], bg: [241, 245, 249], card: [248, 250, 252], ok: [21, 128, 61], warn: [180, 83, 9], bad: [185, 28, 28],
  white: [255, 255, 255], tint: [238, 242, 255],
};

/** a JS string as WinAnsi bytes: transliterated where the encoding has no glyph, '?' when even that fails */
function encode(s) {
  let out = '';
  for (const ch of String((s === null || s === undefined) ? '' : s)) out += TRANSLIT[ch] !== undefined ? TRANSLIT[ch] : ch;
  const bytes = [];
  for (const ch of out) {
    const code = ch.codePointAt(0);
    if (code === 10) { bytes.push(32); continue; }
    bytes.push(code <= 255 ? code : 63);
  }
  return String.fromCharCode(...bytes);
}
const esc = (s) => encode(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** exact advance width in points of a string at a size, for the weight it will be drawn in */
function measure(text, size, style = 'regular') {
  if (style === 'mono') return encode(text).length * size * 0.6;
  const table = style === 'bold' ? W_BOLD : W_REG;
  let w = 0;
  for (const ch of encode(text)) {
    const code = ch.charCodeAt(0);
    if (code >= 32 && code <= 126) w += table[code - 32];
    else if (W_EXTRA[code]) w += W_EXTRA[code][style === 'bold' ? 1 : 0];
    else w += DEFAULT_W[style === 'bold' ? 1 : 0];
  }
  return (w * size) / 1000;
}

/** inline markup: **bold** and `mono`; anything else is body text */
function runsOf(text, style = 'regular') {
  const parts = String((text === null || text === undefined) ? '' : text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter((x) => x !== '');
  const out = [];
  for (const p of parts) {
    if (/^\*\*.+\*\*$/.test(p)) out.push({ text: p.slice(2, -2), style: 'bold' });
    else if (/^`.+`$/.test(p)) out.push({ text: p.slice(1, -1), style: 'mono' });
    else out.push({ text: p, style });
  }
  return out;
}

/** greedy wrap over runs, with a hard break for a single word wider than the column */
function wrapRuns(runs, size, width) {
  const words = [];
  for (const r of runs) {
    for (const w of r.text.split(/(\s+)/)) {
      if (!w) continue;
      if (/^\s+$/.test(w)) { if (words.length) words.push({ space: true, text: ' ', style: r.style }); continue; }
      words.push({ text: w, style: r.style });
    }
  }
  const lines = [];
  let line = []; let used = 0;
  // adjacent runs of one style become one string: a paragraph is one text draw per style, not one per word
  const merge = (runs) => {
    const out = [];
    for (const r of runs) {
      const last = out[out.length - 1];
      if (last && last.style === r.style) last.text += r.text;
      else out.push({ text: r.text, style: r.style });
    }
    return out;
  };
  const push = () => { lines.push(merge(line)); line = []; used = 0; };
  for (const w of words) {
    if (w.space) { if (!line.length) continue; w.width = measure(' ', size, w.style); }
    else w.width = measure(w.text, size, w.style);
    if (w.width > width) {
      if (line.length) push();
      let chunk = '';
      for (const ch of w.text) {
        if (measure(chunk + ch, size, w.style) > width) { lines.push([{ text: chunk, style: w.style }]); chunk = ch; }
        else chunk += ch;
      }
      if (chunk) { line.push({ text: chunk, style: w.style }); used = measure(chunk, size, w.style); }
      continue;
    }
    if (used + w.width > width && line.length) push();
    if (!line.length && w.space) continue;
    line.push(w); used += w.width;
  }
  if (line.length) push();
  return lines.length ? lines : [[]];
}

/** the plain text of a line of runs, for tests and for the header check */
const _textOf = (line) => line.map((r) => r.text).join('');

function build(doc = {}, opts = {}) {
  const stamp = opts.stamp || new Date().toISOString().slice(0, 10);
  const tier = doc.tier || 'Report';
  const confidential = doc.confidential || 'Single owner. Not investment advice.';
  const sections = doc.sections || [];
  const pages = [];
  let y = 0;

  const newPage = () => { pages.push({ ops: [] }); y = A4.h - M.top; return pages[pages.length - 1]; };
  const op = (s) => { pages[pages.length - 1].ops.push(s); };
  const rgb = (c, stroke = false) => `${(c[0] / 255).toFixed(3)} ${(c[1] / 255).toFixed(3)} ${(c[2] / 255).toFixed(3)} ${stroke ? 'RG' : 'rg'}`;
  const rect = (x, yb, w, h, color) => op(`q ${rgb(color)} ${x.toFixed(2)} ${yb.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`);
  const rule = (x1, x2, yy, color = C.line, width = 0.6) => op(`q ${rgb(color, true)} ${width} w ${x1.toFixed(2)} ${yy.toFixed(2)} m ${x2.toFixed(2)} ${yy.toFixed(2)} l S Q`);
  const vrule = (xx, y1, y2, color = C.line, width = 0.6) => op(`q ${rgb(color, true)} ${width} w ${xx.toFixed(2)} ${y1.toFixed(2)} m ${xx.toFixed(2)} ${y2.toFixed(2)} l S Q`);

  const ensure = (need) => { if (y - need < M.bottom) newPage(); };

  /** draw one wrapped line of runs at its baseline */
  const drawLine = (line, x, baseline, size, color = C.ink) => {
    let cx = x;
    for (const r of line) {
      if (!r.text) continue;
      const st = r.style === 'mono' ? 'mono' : r.style === 'bold' ? 'bold' : 'regular';
      const sz = st === 'mono' ? size - 0.9 : size;
      const font = st === 'mono' ? 'F3' : st === 'bold' ? 'F2' : 'F1';
      op(`BT /${font} ${sz} Tf ${rgb(color)} 1 0 0 1 ${cx.toFixed(2)} ${baseline.toFixed(2)} Tm (${esc(r.text)}) Tj ET`);
      cx += measure(r.text, sz, st);
    }
    return cx;
  };

  const paragraph = (text, { size = 9.6, color = C.ink, gap = 6.5, indent = 0, x = M.left, width = CONTENT_W } = {}) => {
    const leading = size * 1.4;
    for (const line of wrapRuns(runsOf(text), size, width - indent)) {
      ensure(leading);
      drawLine(line, x + indent, y - size, size, color);
      y -= leading;
    }
    y -= gap;
  };

  const bullets = (items, { size = 9.5 } = {}) => {
    const leading = size * 1.4;
    for (const item of items) {
      const lines = wrapRuns(runsOf(item), size, CONTENT_W - 16);
      ensure(leading * lines.length);
      drawLine([{ text: '\u0095', style: 'regular' }], M.left + 2, y - size, size, C.accent);
      lines.forEach((line, i) => {
        if (i) y -= leading;
        drawLine(line, M.left + 16, y - size, size, C.ink);
      });
      y -= leading + 2.2;
    }
    y -= 3;
  };

  const cards = (items, { perRow = 4, height = 52 } = {}) => {
    if (!items.length) return;
    for (let i = 0; i < items.length; i += perRow) {
      const row = items.slice(i, i + perRow);
      const gap = 7;
      const w = (CONTENT_W - gap * (row.length - 1)) / row.length;
      ensure(height + 10);
      row.forEach((c, k) => {
        const x = M.left + k * (w + gap);
        rect(x, y - height + 4, w, height, C.card);
        rect(x, y - height + 4, 2.4, height, c.tone === 'bad' ? C.bad : c.tone === 'warn' ? C.warn : c.tone === 'ok' ? C.ok : C.accent);
        const label = String(c.label || '').toUpperCase();
        drawLine([{ text: label, style: 'bold' }], x + 9, y - 8, 6.6, C.sub);
        const valueRuns = wrapRuns(runsOf(String((c.value === null || c.value === undefined) ? '-' : c.value)), 14, w - 18);
        drawLine(valueRuns[0], x + 9, y - 24, 14, C.ink);
        if (c.note) {
          const nr = wrapRuns(runsOf(String(c.note)), 6.8, w - 18);
          drawLine(nr[0], x + 9, y - 36, 6.8, C.faint);
        }
      });
      y -= height + 10;
    }
    y -= 2;
  };

  const callout = ({ title, lines = [], tone = 'info' }) => {
    y -= 4;
    const accent = tone === 'bad' ? C.bad : tone === 'warn' ? C.warn : tone === 'ok' ? C.ok : C.accent;
    const bg = tone === 'bad' ? [254, 242, 242] : tone === 'warn' ? [255, 251, 235] : tone === 'ok' ? [240, 253, 244] : C.tint;
    const size = 8.8;
    const wrapped = [wrapRuns(runsOf(String(title || '')), size, CONTENT_W - 24), ...lines.map((l) => wrapRuns(runsOf(l), size, CONTENT_W - 24))].flat();
    const height = wrapped.length * (size * 1.45) + 14;
    ensure(height + 4);
    rect(M.left, y - height + 6, CONTENT_W, height, bg);
    rect(M.left, y - height + 6, 2.6, height, accent);
    let cy = y - 7;
    for (const line of wrapped) {
      drawLine(Array.isArray(line[0]) ? line[0] : line, M.left + 11, cy - size, size, C.ink);
      cy -= size * 1.45;
    }
    y -= height + 6;
  };

  const table = (t) => {
    const cols = t.cols || [];
    const weights = cols.map((c) => Number(c.w) || 1);
    const total = weights.reduce((a, b) => a + b, 0);
    const pad = 5;
    const widths = weights.map((w) => (w / total) * CONTENT_W);
    const size = 8.3;

    const MARKS = new Set(['ok', 'no', 'part']);
    const layoutRow = (cells, style) => {
      const parts = cells.map((cell, i) => {
        const raw = String((cell === null || cell === undefined) ? '' : cell);
        // a status column draws a mark, never the word: the word is for the terminal, the mark is for the page
        if (style !== 'head' && MARKS.has(raw)) return { mark: raw };
        return { lines: wrapRuns(runsOf(raw, style === 'head' ? 'bold' : 'regular'), style === 'head' ? 7.9 : size, widths[i] - pad * 2) };
      });
      const heights = parts.map((p) => (p.mark ? 11 : p.lines.length * 11));
      return { parts, height: Math.max(...heights, 11) + 8 };
    };

    const drawMark = (x, baseline, kind) => {
      const color = kind === 'ok' ? C.ok : kind === 'no' ? C.bad : C.warn;
      op(`q ${rgb(color, true)} 1.5 w ${(x + 1).toFixed(2)} ${(baseline + 3).toFixed(2)} m ${(x + 3.4).toFixed(2)} ${(baseline + 0.6).toFixed(2)} l ${(x + 8).toFixed(2)} ${(baseline + 7).toFixed(2)} l S Q`);
      if (kind !== 'ok') {
        op(`q ${rgb(color, true)} 1.2 w ${(x + 1).toFixed(2)} ${(baseline + 1).toFixed(2)} m ${(x + 7).toFixed(2)} ${(baseline + 7).toFixed(2)} l S Q`);
      }
    };

    // a short table is never split: three rows on this page and one orphan on the next reads as a mistake, so the
    // whole block moves instead. A long table still flows, with its header repeated.
    if (t.keepTogether !== false) {
      const rowsAll = (t.head ? [layoutRow(t.head, 'head')] : []).concat(t.rows.map((r) => layoutRow(r, 'body')));
      const total = rowsAll.reduce((a, r) => a + r.height, 0);
      if (total < 300 && y - total < M.bottom) newPage();
    }

    const draw = (cells, style) => {
      const row = layoutRow(cells, style);
      if (y - row.height < M.bottom) {
        newPage();
        if (style !== 'head') draw((t.head || []).map((h, i) => (i === 0 ? `${h} (continued)` : h)), 'head');
      }
      let x = M.left;
      if (style === 'head') {
        rect(M.left, y - row.height + 6, CONTENT_W, row.height, C.brand);
        vrule(M.left, y - row.height + 6, y + 6, C.line, 0.4);
      } else if (t.zebra !== false) {
        rect(M.left, y - row.height + 6, CONTENT_W, row.height, C.card);
      }
      row.parts.forEach((p, i) => {
        const align = (t.cols[i] && t.cols[i].align) || 'left';
        if (p.mark) {
          const kind = p.mark === 'ok' ? 'ok' : p.mark === 'no' ? 'no' : 'part';
          drawMark(x + pad, y - 12, kind);
        } else {
          p.lines.forEach((line, k) => {
            const wLine = line.reduce((a, r) => a + measure(r.text, size, r.style), 0);
            const lx = align === 'right' ? x + widths[i] - pad - wLine : align === 'center' ? x + (widths[i] - wLine) / 2 : x + pad;
            drawLine(line, lx, y - 12 - k * 11, style === 'head' ? 7.9 : size, style === 'head' ? C.white : C.ink);
          });
        }
        x += widths[i];
        if (i < row.parts.length - 1) vrule(x, y - row.height + 6, y + 6, style === 'head' ? [40, 60, 90] : C.line, 0.4);
      });
      y -= row.height;
      rule(M.left, M.left + CONTENT_W, y + 6, C.line, 0.5);
    };

    if (t.head) draw(t.head, 'head');
    for (const r of t.rows) draw(r, 'body');
    y -= 6;
    if (t.note) paragraph(t.note, { size: 7.6, color: C.sub, gap: 4 });
  };

  // ---- cover ----
  newPage();
  {
    const bandH = 322;
    rect(0, A4.h - bandH, A4.w, bandH, C.brand);
    rect(0, A4.h - bandH, A4.w, 4, C.accent);
    drawLine([{ text: (doc.brand || 'CHRONOS').toUpperCase(), style: 'bold' }], M.left, A4.h - 62, 9, [147, 197, 253]);
    const tierW = measure(tier.toUpperCase(), 7.4, 'bold');
    drawLine([{ text: tier.toUpperCase(), style: 'bold' }], A4.w - M.right - tierW, A4.h - 62, 7.4, [147, 197, 253]);
    let ty = A4.h - 118;
    for (const line of wrapRuns(runsOf(doc.title || ''), 25, CONTENT_W - 10)) {
      drawLine(line, M.left, ty, 25, C.white);
      ty -= 31;
    }
    ty -= 4;
    if (doc.subtitle) {
      for (const line of wrapRuns(runsOf(doc.subtitle), 11, CONTENT_W - 30)) {
        drawLine(line, M.left, ty, 11, [199, 210, 254]);
        ty -= 15;
      }
    }
    // the meta lines live in the band, so the cover does not end in a block of empty navy
    ty -= 12;
    for (const m of doc.meta || []) {
      for (const line of wrapRuns(runsOf(m), 8.4, CONTENT_W - 20)) {
        drawLine(line, M.left, ty, 8.4, [166, 178, 204]);
        ty -= 12;
      }
    }
    // the foot of the band says who the document is for, so the block does not end in empty navy
    if (doc.preparedFor) drawLine([{ text: doc.preparedFor, style: 'regular' }], M.left, A4.h - bandH + 34, 8.2, [147, 197, 253]);
    y = A4.h - bandH - 24;
    y -= 6;
    if (doc.coverCards) cards(doc.coverCards, { perRow: 4, height: 58 });
    if (doc.coverNote) paragraph(doc.coverNote, { size: 8.2, color: C.sub, gap: 4 });
    rect(M.left, M.bottom - 8, CONTENT_W, 0.7, C.line);
    drawLine([{ text: confidential, style: 'regular' }], M.left, M.bottom - 20, 7.4, C.faint);
  }

  // ---- contents: reserved here, filled after the first pass knows the pages ----
  const tocEntries = [];
  const tocPages = doc.toc === false ? 0 : Math.max(1, Math.ceil(sections.length / 26));
  for (let i = 0; i < tocPages; i++) {
    newPage();
    if (i === 0) {
      drawLine([{ text: 'CONTENTS', style: 'bold' }], M.left, y - 10, 10, C.faint);
      y -= 34;
      rule(M.left, M.left + CONTENT_W, y + 12, C.line, 0.8);
    }
  }
  // the placeholder entries keep the contents pages the same length on both passes, so the numbers cannot move
  const tocSlots = [];
  if (tocPages) {
    const perPage = 26;
    const pagesForToc = pages.slice(1, 1 + tocPages);
    sections.forEach((s, i) => {
      const slot = { title: `${i + 1}. ${s.heading || ''}`, page: 0, y: 0, pageIndex: Math.floor(i / perPage) };
      tocEntries.push(slot);
    });
    // draw them once with a blank number; the second pass writes the real one at the same place
    tocEntries.forEach((e) => {
      const pg = pagesForToc[e.pageIndex];
      if (!pg) return;
      const target = pages[1 + e.pageIndex];
      y = A4.h - M.top - 34 - (tocEntries.filter((x) => x.pageIndex === e.pageIndex).indexOf(e)) * 19;
      e.y = y;
      drawIn(pg, [{ text: e.title, style: 'regular' }], M.left, y - 9, 9.2, C.ink);
      const w = measure(e.title, 9.2, 'regular');
      pg.ops.push(`q ${rgb(C.line, true)} 0.4 w ${(M.left + w + 6).toFixed(2)} ${(y - 7).toFixed(2)} m ${(A4.w - M.right - 22).toFixed(2)} ${(y - 7).toFixed(2)} l S Q`);
      tocSlots.push({ entry: e, page: target });
    });
  }

  // ---- sections ----
  sections.forEach((s, i) => {
    // keep-with-next: a heading is never left at the foot of a page with the table or the callout it introduces on
    // the next one. The space it reserves is the heading plus the first block under it.
    const need = (s.small ? 42 : 68) + (s.table ? 78 : s.callout ? 62 : s.cards ? 58 : s.bullets ? 44 : 0);
    // a section may ask for its own page: a closing page reads as deliberate, a closing fragment does not
    if (s.pageBreak && y < A4.h - M.top - 2) newPage();
    if (y - need < M.bottom || i === 0) newPage();
    y -= i === 0 ? 2 : 12;
    const startPage = pages.length;
    if (s.kicker) {
      drawLine([{ text: String(s.kicker).toUpperCase(), style: 'bold' }], M.left, y - 7, 7, C.accent);
      y -= 13;
    }
    const headRuns = wrapRuns(runsOf(`${i + 1}. ${s.heading || ''}`), 15, CONTENT_W);
    for (const line of headRuns) {
      ensure(20);
      drawLine(line, M.left, y - 13, 15, C.brand);
      y -= 19;
    }
    // the rule sits below the descenders, not through them: 15 pt type descends about 4 pt under its baseline
    rule(M.left, M.left + CONTENT_W, y - 3, C.line, 0.7);
    rule(M.left, M.left + 42, y - 3, C.accent, 2);
    y -= 13;
    if (s.body) for (const p of s.body) paragraph(p);
    if (s.cards) cards(s.cards);
    if (s.bullets) bullets(s.bullets);
    // a table comes before the box that comments on it: the reader sees the evidence, then the note about it
    if (s.table) table(s.table);
    if (s.callout) callout(s.callout);
    if (s.note) paragraph(s.note, { size: 7.8, color: C.sub, gap: 6 });
    if (s.after) for (const p of s.after) paragraph(p);
    const entry = tocEntries[i];
    if (entry) entry.page = startPage;
  });

  // ---- write the contents numbers the second pass learned ----
  if (tocPages) {
    for (const { entry } of tocSlots) {
      const label = entry.page ? String(entry.page) : '-';
      const w = measure(label, 9.2, 'regular');
      const pg = pages[1 + entry.pageIndex];
      if (!pg) continue;
      drawIn(pg, [{ text: label, style: 'regular' }], A4.w - M.right - w, entry.y - 9, 9.2, C.ink);
    }
  }

  function drawIn(page, line, x, baseline, size, color) {
    let cx = x;
    for (const r of line) {
      if (!r.text) continue;
      const st = r.style === 'mono' ? 'mono' : r.style === 'bold' ? 'bold' : 'regular';
      const sz = st === 'mono' ? size - 0.9 : size;
      page.ops.push(`BT /${st === 'mono' ? 'F3' : st === 'bold' ? 'F2' : 'F1'} ${sz} Tf ${rgb(color)} 1 0 0 1 ${cx.toFixed(2)} ${baseline.toFixed(2)} Tm (${esc(r.text)}) Tj ET`);
      cx += measure(r.text, sz, st);
    }
  }

  // ---- furniture on every page after the cover ----
  const total = pages.length;
  pages.forEach((p, i) => {
    if (i === 0) return;
    const ty = A4.h - 44;
    drawIn(p, [{ text: (doc.brand || 'CHRONOS').toUpperCase(), style: 'bold' }], M.left, ty, 7.2, C.faint);
    const right = `${tier} \u00b7 ${stamp}`;
    drawIn(p, [{ text: right, style: 'regular' }], A4.w - M.right - measure(right, 7.2, 'regular'), ty, 7.2, C.faint);
    p.ops.push(`q ${rgb(C.line, true)} 0.6 w ${M.left} ${A4.h - 54} m ${A4.w - M.right} ${A4.h - 54} l S Q`);
    p.ops.push(`q ${rgb(C.line, true)} 0.6 w ${M.left} ${M.bottom - 22} m ${A4.w - M.right} ${M.bottom - 22} l S Q`);
    drawIn(p, [{ text: confidential, style: 'regular' }], M.left, M.bottom - 34, 6.8, C.faint);
    const label = `Page ${i + 1} of ${total}`;
    drawIn(p, [{ text: label, style: 'regular' }], A4.w - M.right - measure(label, 6.8, 'regular'), M.bottom - 34, 6.8, C.faint);
  });

  return serialise(pages, doc, opts);
}

/** PDF 1.4: fonts, then a content stream and a page object per page, then the page tree and the catalog */
function serialise(pages, doc, _opts) {
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const firstContent = objs.length + 1;
  pages.forEach((p) => {
    const content = p.ops.join('\n');
    add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
    add('PLACEHOLDER');
  });
  const pagesId = objs.length + 1;
  pages.forEach((_, i) => {
    const pageId = firstContent + i * 2 + 1;
    const cont = pageId - 1;
    objs[pageId - 1] = `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> /Contents ${cont} 0 R >>`;
  });
  const pagesObj = add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${firstContent + i * 2 + 1} 0 R`).join(' ')}] >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  const info = add(`<< /Title (${esc(doc.title || 'CHRONOS report')}) /Author (${esc(doc.author || 'CHRONOS')}) /Subject (${esc(doc.tier || 'report')}) /Creator (chronos report) /Producer (lib/pdfdoc.cjs) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);

  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

module.exports = { build, measure, runsOf, encode, esc, A4, M, CONTENT_W, C, W_REG, W_BOLD };
