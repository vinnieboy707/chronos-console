#!/usr/bin/env python3
# PURPOSE: Measure a generated PDF: page boxes, text against margins, overlaps, and render PNGs for the eye.
"""Measure a generated PDF: page boxes, text against margins, overlaps, and render PNGs for the eye.

Usage: tools/pdfcheck.py FILE.pdf [--png DIR] [--dpi N]
Exit 1 when text leaves the printable box, two lines collide, or a page is blank.
"""
import sys, os, json
import fitz

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    path = args[0]
    png = None
    dpi = 110
    for i, a in enumerate(sys.argv):
        if a == '--png':
            png = sys.argv[i + 1]
        if a == '--dpi':
            dpi = int(sys.argv[i + 1])
    doc = fitz.open(path)
    problems, pages = [], []
    for pno, page in enumerate(doc, 1):
        W, H = page.rect.width, page.rect.height
        words = page.get_text('words')  # x0,y0,x1,y1,word,block,line,wordno
        lines = {}
        for w in words:
            lines.setdefault((w[5], w[6]), []).append(w)
        info = {'page': pno, 'size': [round(W, 2), round(H, 2)], 'words': len(words), 'lines': []}
        boxes = []
        for (b, l), ws in sorted(lines.items(), key=lambda kv: (round(kv[1][0][1]), kv[1][0][0])):
            x0 = min(w[0] for w in ws); y0 = min(w[1] for w in ws)
            x1 = max(w[2] for w in ws); y1 = max(w[3] for w in ws)
            text = ' '.join(w[4] for w in sorted(ws, key=lambda w: w[7]))
            boxes.append((y0, y1, x0, x1, text))
            info['lines'].append({'y': round(y0, 1), 'x': round(x0, 1), 'right': round(x1, 1), 'text': text[:130]})
            if x1 > W - 24 or x0 < 16:
                problems.append(f'p{pno}: text outside the printable box (x {x0:.0f}..{x1:.0f}) {text[:70]!r}')
            if y1 > H - 16 or y0 < 16:
                problems.append(f'p{pno}: text outside the vertical box (y {y0:.0f}..{y1:.0f}) {text[:70]!r}')
        # collisions: same column, vertical overlap of more than 45% of the smaller line height
        for i in range(len(boxes) - 1):
            a, bb = boxes[i], boxes[i + 1]
            ha, hb = a[1] - a[0], bb[1] - bb[0]
            overlap = min(a[1], bb[1]) - max(a[0], bb[0])
            if overlap > 0.45 * min(ha, hb) and not (a[3] <= bb[2] + 1 or bb[3] <= a[2] + 1):
                problems.append(f'p{pno}: lines collide {a[4][:44]!r} / {bb[4][:44]!r}')
        # horizontal adjacency when a row was drawn in columns: cells must not run into each other
        for i in range(len(boxes) - 1):
            a, bb = boxes[i], boxes[i + 1]
            if abs(a[2] - bb[2]) < 6 and bb[2] < a[3] - 1 and abs(a[1] - bb[1]) < 3:
                problems.append(f'p{pno}: cells overlap {a[4][:40]!r} x={a[2]:.0f}..{a[3]:.0f} / {bb[4][:40]!r} x={bb[2]:.0f}..{bb[3]:.0f} y={a[0]:.0f}')
        if not words:
            problems.append(f'p{pno}: blank page')
        info['bottom'] = round(max((w[3] for w in words), default=0), 1)
        pages.append(info)
        if png:
            os.makedirs(png, exist_ok=True)
            pix = page.get_pixmap(dpi=dpi)
            out = os.path.join(png, f'page-{pno}.png')
            pix.save(out)
            info['png'] = out
    print(json.dumps({'file': path, 'pages': len(doc), 'problems': problems,
                      'summary': [{'page': p['page'], 'size': p['size'], 'words': p['words'],
                                   'lines': len(p['lines']), 'lowest_y': p['bottom'],
                                   'png': p.get('png')} for p in pages]}, indent=2))
    if png:
        with open(os.path.join(png, 'layout.json'), 'w') as fh:
            json.dump(pages, fh, indent=1)
    sys.exit(1 if problems else 0)

main()
