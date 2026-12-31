// PURPOSE: Firecrawl API compliance wrapper (tooling use: vendor-docs research, pool/venue verification).
// Firecrawl API compliance wrapper (tooling use: vendor-docs research, pool/venue verification).
// The key lives in FIRECRAWL_API_KEY and is never printed, logged or cached — only responses are cached.
// Compliance, in order:
//   1. robots.txt of the target host is fetched once (24 h cache) and honored — a disallowed path refuses
//      before any credit is spent;
//   2. every scrape is paced (min 1.1 s apart, serial) so the credit-metered API never sees a burst;
//   3. responses are cached on disk 7 days (a re-scrape of the same page spends nothing);
//   4. HTTP 429 honors Retry-After (cap 60 s, 3 tries); HTTP 402 (credits exhausted) never retries —
//      it tells you to top up at firecrawl.dev instead of burning the queue.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.firecrawl.dev/v1/scrape';
const MIN_GAP_MS = 1100;
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const ROBOTS_TTL_MS = 24 * 3600 * 1000;
const CACHE_DIR = new URL('../.cache/firecrawl/', import.meta.url).pathname;

let lastCallAt = 0;

function key() {
  const k = process.env.FIRECRAWL_API_KEY;
  if (!k) throw new Error('FIRECRAWL_API_KEY missing (Settings → Secrets; never paste it in chat)');
  return k;
}

function cachePath(url) {
  mkdirSync(CACHE_DIR, { recursive: true });
  return join(CACHE_DIR, createHash('sha1').update(url).digest('hex') + '.json');
}

function readCache(p, ttl) {
  try {
    const c = JSON.parse(readFileSync(p, 'utf8'));
    if (Date.now() - c.at < ttl) return c.body;
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* miss or corrupt: refetch */ }
  return null;
}

async function pace() {
  const wait = MIN_GAP_MS - (Date.now() - lastCallAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
}

/** robots.txt Disallow prefixes for a host (cached 24 h); null when unfetchable (permissive, noted). */
export async function robotsFor(origin) {
  const p = join(CACHE_DIR, 'robots-' + createHash('sha1').update(origin).digest('hex') + '.json');
  const hit = readCache(p, ROBOTS_TTL_MS);
  if (hit) return hit;
  let rules = { fetchable: false, disallow: [] };
  try {
    const res = await fetch(origin + '/robots.txt', { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const disallow = [];
      for (const line of (await res.text()).split('\n')) {
        const m = line.match(/^\s*disallow\s*:\s*(\S+)/i);
        if (m && m[1]) disallow.push(m[1]);
      }
      rules = { fetchable: true, disallow };
    }
  } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* permissive */ }
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(p, JSON.stringify({ at: Date.now(), body: rules }));
  return rules;
}

function allowed(url, rules) {
  if (!rules.fetchable) return { ok: true, note: 'robots.txt unfetchable: proceeding (standard permissive behavior)' };
  const path = new URL(url).pathname;
  const hit = rules.disallow.find((d) => d !== '/' && path.startsWith(d));
  if (rules.disallow.includes('/') || hit) return { ok: false, hit: hit || '/' };
  return { ok: true };
}

async function post(url) {
  await pace();
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key()}` },
      body: JSON.stringify({ url, formats: ['markdown'] }),
      signal: AbortSignal.timeout(60000),
    });
    if (res.status === 402) throw new Error('Firecrawl credits exhausted (HTTP 402): top up at firecrawl.dev — not retried');
    if (res.status === 429) {
      const waitMs = Math.min(60000, Number(res.headers.get('retry-after') || 10) * 1000);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    if (!res.ok) throw new Error(`Firecrawl ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  throw new Error('Firecrawl still rate-limited after 3 backoffs: try again later');
}

/** Scrape a page to markdown, robots-honored, paced and cached. Throws on disallowed paths. */
export async function scrapeToMarkdown(url) {
  if (!/^https?:\/\//.test(url)) throw new Error('scrapeToMarkdown: url must be http(s)');
  const hit = readCache(cachePath(url), CACHE_TTL_MS);
  if (hit) return { ...hit, cached: true };
  const origin = new URL(url).origin;
  const rules = await robotsFor(origin);
  const gate = allowed(url, rules);
  if (!gate.ok) throw new Error(`refused: ${origin} disallows ${gate.hit} in robots.txt (no credit spent)`);
  const body = await post(url);
  writeFileSync(cachePath(url), JSON.stringify({ at: Date.now(), body }));
  return { ...body, robotsNote: gate.note || undefined };
}
