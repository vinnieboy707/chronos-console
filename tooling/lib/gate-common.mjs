// PURPOSE: Shared helpers for the keeper-parity gates: root flag, safe file reads, reporting and whitespace normalization.
// Shared helpers for the keeper-parity gates: root flag, safe file reads, reporting and whitespace normalization.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function rootArg(argv = process.argv.slice(2), fallback = process.cwd()) {
  const i = argv.indexOf('--root');
  if (i !== -1 && argv[i + 1]) return resolve(argv[i + 1]);
  const inline = argv.find((a) => a.startsWith('--root='));
  return inline ? resolve(inline.slice('--root='.length)) : fallback;
}

export function isMain(metaUrl) {
  return Boolean(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === metaUrl;
}

export function fileText(root, rel) {
  const p = join(root, rel);
  if (!existsSync(p)) return { ok: false, why: `missing ${rel}` };
  try {
    if (!statSync(p).isFile()) return { ok: false, why: `not a file: ${rel}` };
    return { ok: true, text: readFileSync(p, 'utf8') };
  } catch (e) {
    return { ok: false, why: `cannot read ${rel}: ${e.message}` };
  }
}

export function report(label, failures, okMessage) {
  if (failures.length) {
    console.error(`✗ ${label}: ${failures.length} problem(s)`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
    return false;
  }
  console.log(okMessage);
  return true;
}

export function norm(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}

export const PT_TIME = /\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}(?::\d{2})?\s*(?:PST|PDT|PT)\b/;
