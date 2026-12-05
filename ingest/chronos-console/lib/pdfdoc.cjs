'use strict';
// PDFDOC — a small, dependency-free PDF writer: A4 pages, two base-14 fonts, wrapped text, tables and page numbers.
// It exists because the machine that builds the status report has no LaTeX, no headless browser and no PDF library, and
// a report that cannot be produced there is not a report. It writes PDF 1.4 with an xref table; every string is escaped.
const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 48;
const ASCII = { '—': '-', '–': '-', '“': '"', '”': '"', '‘': "'", '’': "'", '·': '*', '✓': '[x]', '✗': '[ ]', '→': '->', '≥': '>=', '≤': '<=', '×': 'x', '…': '...' };

function ascii(s) {
  return String(s == null ? '' : s)
    .replace(/[—–“”‘’·✓✗→≥≤×…]/g, (c) => ASCII[c])
    .replace(/[^\x20-\x7E]/g, '');
}
const esc = (s) => ascii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

// Helvetica advance widths are proportional; 0.52 of the size is a safe average for wrapping body text.
const wrap = (text, size, width) => {
  const per = Math.max(8, Math.floor(width / (size * 0.52)));
  const lines = [];
  for (const para of ascii(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line.length) { line = word; continue; }
      if (line.length + 1 + word.length <= per) line += ' ' + word;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
};

/**
 * sections: [{ heading, body: [paragraph], bullets: [string], table: { cols: [number], head: [string], rows: [[string]] },
 *              note }]
 */
function build({ title, subtitle, meta = [], sections = [] }, opts = {}) {
  const pages = [];
  let cur = null; let y = 0;
  const W = A4.w - MARGIN * 2;
  const newPage = () => { cur = []; pages.push(cur); y = A4.h - MARGIN; };
  const room = (need) => { if (y - need < MARGIN + 24) newPage(); };
  const line = (text, { size = 9.5, bold = false, gap = 0, indent = 0 } = {}) => {
    for (const l of wrap(text, size, W - indent)) {
      room(size + 2 + gap);
      cur.push({ t: l, size, bold, x: MARGIN + indent, y });
      y -= size * 1.32;
    }
    y -= gap;
  };

  newPage();
  line(title, { size: 21, bold: true, gap: 2 });
  if (subtitle) line(subtitle, { size: 11, gap: 6 });
  for (const m of meta) line(m, { size: 8.5 });
  y -= 8;

  for (const s of sections) {
    room(40);
    y -= 6;
    line(s.heading, { size: 13, bold: true, gap: 3 });
    for (const p of s.body || []) line(p, { gap: 2 });
    for (const b of s.bullets || []) line('- ' + b, { indent: 10 });
    if (s.table) {
      const { cols, head, rows } = s.table;
      /* the header and each row are measured before drawing so a page break never splits a row */
      const drawRow = (cells, bold) => {
        const partsList = cells.map((c, i) => wrap(c, 8.2, cols[i] - 6));
        const h = Math.max(...partsList.map((p) => p.length)) * 10.2 + 2;
        if (y - h < MARGIN + 24) { newPage(); if (head) drawRow(head, true); }
        let x = MARGIN;
        partsList.forEach((parts, i) => {
          parts.forEach((p, k) => cur.push({ t: p, size: 8.2, bold, x: x + 3, y: y - 9 - k * 10.2 }));
          x += cols[i];
        });
        y -= h;
        cur.push({ rule: true, y: y + 2, x1: MARGIN, x2: MARGIN + cols.reduce((a, b) => a + b, 0) });
      };
      if (head) drawRow(head, true);
      for (const r of rows) drawRow(r, false);
    }
    if (s.note) { y -= 2; line(s.note, { size: 8.2, gap: 2 }); }
  }

  // ---- serialise ----
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const fontR = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontB = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pageIds = [];
  const body = [];
  pages.forEach((lines, idx) => {
    const ops = [];
    for (const l of lines) {
      if (l.rule) { ops.push(`0.8 w 0.75 G ${l.x1.toFixed(2)} ${l.y.toFixed(2)} m ${l.x2.toFixed(2)} ${l.y.toFixed(2)} l S 0 G`); continue; }
      ops.push(`BT /${l.bold ? 'F2' : 'F1'} ${l.size} Tf 1 0 0 1 ${l.x.toFixed(2)} ${l.y.toFixed(2)} Tm (${esc(l.t)}) Tj ET`);
    }
    ops.push(`BT /F1 7.5 Tf 0.4 G 1 0 0 1 ${MARGIN} ${MARGIN - 18} Tm (CHRONOS status report - ${esc(opts.stamp || '')} - page ${idx + 1} of ${pages.length}) Tj ET`);
    const content = ops.join('\n');
    const streamId = objs.length + 2 + idx * 2;
    add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
    pageIds.push(objs.length + 1);
    add(`<< /Type /Page /Parent ${pageIds.length ? '' : ''}PLACEHOLDER >>`);
  });
  // second pass: page objects need the pages id, so they are written now with the real parent
  const firstPageObj = objs.length - pages.length * 2 + 1;
  const pagesObjNum = objs.length + 1;
  pages.forEach((_, i) => {
    const num = firstPageObj + i * 2 + 1;
    const cont = num - 1;
    objs[num - 1] = `<< /Type /Page /Parent ${pagesObjNum} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 ${fontR} 0 R /F2 ${fontB} 0 R >> >> /Contents ${cont} 0 R >>`;
  });
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${firstPageObj + i * 2 + 1} 0 R`).join(' ')}] >>`);
  const pagesIdReal = objs.length;
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesIdReal} 0 R >>`);

  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

module.exports = { build, wrap, ascii, A4 };
