// PURPOSE: Bundle functions module or file in chronos-console.
'use strict';
// Bundle server/functions/*/index.ts into one file per function, inlining its ./auth.ts.
//
// The Supabase deploy API takes a single file. Doing that by hand is how a placeholder once shipped over `vault`, so
// the bundling happens here, deterministically, from the repository — and each bundle is hashed and checkable.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const FUNCS = path.join(ROOT, 'server', 'functions');

/** drop the `export` keywords so the helpers become plain declarations in the same module */
function inline(src) {
  return src.replace(/^export\s+/gm, '');
}

/** the imports a bundle must not keep: anything relative, because nothing else is uploaded */
function relativeImports(text) {
  return [...text.matchAll(/^\s*import[^\n]*from\s+'(\.[^']+)'/gm)].map((m) => m[1]);
}

function bundle(slug) {
  const dir = path.join(FUNCS, slug);
  const entry = path.join(dir, 'index.ts');
  if (!fs.existsSync(entry)) throw new Error(`no ${path.relative(ROOT, entry)}`);
  let text = fs.readFileSync(entry, 'utf8');
  const auth = path.join(dir, 'auth.ts');
  if (fs.existsSync(auth) && /from\s+'\.\/auth\.ts'/.test(text)) {
    text = text.replace(/^\s*import\s*\{[^}]*\}\s*from\s+'\.\/auth\.ts';?\s*$/m, inline(fs.readFileSync(auth, 'utf8')).trimEnd());
  }
  const left = relativeImports(text);
  if (left.length) throw new Error(`${slug}: unresolved relative import ${left.join(', ')} — inline it first`);
  return { slug, text, bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex') };
}

function bundleAll({ out = path.join(ROOT, 'dist', 'functions') } = {}) {
  const slugs = fs.readdirSync(FUNCS).filter((d) => fs.existsSync(path.join(FUNCS, d, 'index.ts'))).sort();
  const out2 = [];
  for (const slug of slugs) {
    const b = bundle(slug);
    const dir = path.join(out, slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.ts'), b.text);
    out2.push({ ...b, file: path.join(dir, 'index.ts') });
  }
  return out2;
}

module.exports = { bundle, bundleAll, relativeImports, inline };

if (require.main === module) {
  const outArg = process.argv.indexOf('--out');
  const out = outArg > -1 ? process.argv[outArg + 1] : undefined;
  try {
    const list = bundleAll({ out });
    for (const b of list) console.log(`  ${b.slug.padEnd(10)} ${String(b.bytes).padStart(6)} bytes  ${b.sha256.slice(0, 16)}  ${path.relative(ROOT, b.file)}`);
    console.log(`\n${list.length} bundle(s) in ${path.relative(ROOT, out || path.join(ROOT, 'dist', 'functions'))} — deploy each with: supabase functions deploy <slug> --project-ref <ref>`);
  } catch (e) {
    console.log('✗ ' + e.message);
    process.exit(1);
  }
}
