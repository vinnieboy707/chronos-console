// PURPOSE: Pages module or file in chronos-console.
'use strict';
// PAGES — every page and screen this product has, discovered from the files that define them, plus the enterprise page
// set the product must reach and an audit prompt. The sources are the command center's ten views, the public site, the
// terminal console's six tabs and the generated documents. Nothing here is typed from memory: a page exists
// because a file defines it, its purpose is the heading or lede that file carries, and a requirement is covered only
// when a built page's own sections answer it.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');           // ingest/chronos-console
const REPO = path.join(ROOT, '..', '..');          // the repository root (site/ lives here, not in the console)
const _rel = (abs) => path.relative(REPO, abs).split(path.sep).join('/');
const absOf = (file) => path.join(REPO, file);
const exists = (file) => { try { return fs.statSync(absOf(file)).isFile(); } catch (e) { return false; } };
const readText = (file) => fs.readFileSync(absOf(file), 'utf8');

const clean = (s) => String(s === undefined || s === null ? '' : s)
  .replace(/<[^>]*>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();
const unique = (a) => [...new Set(a.filter(Boolean))];
const STATES = ['built', 'partial', 'missing'];

/** The command center: one section per view in web/center/index.html, rendered only if app.js names it in VIEWS. */
function centerViews() {
  const file = 'ingest/chronos-console/web/center/index.html';
  if (!exists(file)) return [];
  const html = readText(file);
  const appFile = 'ingest/chronos-console/web/center/app.js';
  const app = exists(appFile) ? readText(appFile) : '';
  const list = (app.match(/const VIEWS = \[([^\]]*)\]/) || [])[1] || '';
  const rendered = new Set(list.split(',').map((v) => v.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean));
  const out = [];
  for (const m of html.matchAll(/<section id="view-([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/section>/g)) {
    const id = m[1]; const body = m[2];
    const title = clean((body.match(/<h1>([\s\S]*?)<\/h1>/) || [])[1]) || id;
    const lede = clean((body.match(/<p class="lede">([\s\S]*?)<\/p>/) || [])[1]);
    const sections = unique([...body.matchAll(/<h2>([\s\S]*?)<\/h2>/g)].map((x) => clean(x[1]))
      .concat([...body.matchAll(/<th>([\s\S]*?)<\/th>/g)].map((x) => clean(x[1]))));
    const built = rendered.has(id);
    out.push({
      id: `center:${id}`, kind: 'console-view', title, file,
      purpose: lede || `the ${title} view of the command center`,
      sections, state: built && sections.length ? 'built' : 'partial',
      gap: !built ? 'web/center/index.html defines the section but web/center/app.js does not render it'
        : sections.length ? '' : 'the view draws lists and cards but no section heading: a reader cannot scan it',
    });
  }
  return out;
}

/** The public site: its one page, and the read-only Genie widget hosted inside it. */
function sitePages() {
  const out = [];
  const home = 'site/index.html';
  if (exists(home)) {
    const html = readText(home);
    const title = clean((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1]) || 'site home';
    const lede = clean((html.match(/<p class="lede">([\s\S]*?)<\/p>/) || [])[1]);
    out.push({
      id: 'site:home', kind: 'site', title, file: home,
      purpose: lede || `the public page titled ${title}`,
      sections: unique([...html.matchAll(/<h[12]>([\s\S]*?)<\/h[12]>/g)].map((x) => clean(x[1]))),
      state: 'built', gap: '',
    });
  }
  const genie = 'site/genie.js';
  if (exists(genie)) {
    const src = readText(genie);
    // the widget's own question set is its structure: each key of FACTS is one briefing it can answer
    const keys = [...src.matchAll(/^\s{4}(\w+):/gm)].map((x) => x[1]);
    const lead = src.split('\n').slice(0, 4).map((l) => l.replace(/^\/\/\s?/, '')).filter(Boolean).join(' ');
    out.push({
      id: 'site:genie', kind: 'site', title: 'Genie (read-only briefing)',
      file: genie, purpose: lead || 'a read-only briefing widget inside the public page',
      sections: keys, state: keys.length ? 'built' : 'partial',
      gap: keys.length ? '' : 'the widget answers no fixed set of questions',
    });
  }
  return out;
}

/** The terminal console: one screen per tab in tui/app.cjs, with the panels that screen draws. */
function tuiScreens() {
  const file = 'ingest/chronos-console/tui/app.cjs';
  if (!exists(file)) return [];
  const src = readText(file);
  const tabs = ((src.match(/const TABS = \[([^\]]*)\]/) || [])[1] || '').split(',').map((v) => v.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  // the frame renders one function per tab, in the same order as the tab labels: that array, not a guess at file order,
  // is what maps a screen to the lines it draws
  const views = ((src.match(/const views = \[([^\]]*)\]/) || [])[1] || '').split(',').map((v) => v.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const marks = [...src.matchAll(/^\/\/ -+ (.+)$/gm)].map((m) => ({ name: m[1].trim(), at: m.index }));
  // one function per declaration, so a screen's panels include the ones its own helpers draw
  const decls = new Map();
  for (const m of src.matchAll(/^function (\w+)\(/gm)) {
    const rest = src.slice(m.index + 1);
    const end = rest.search(/^(?:function |\/\/ -+ )/m);
    decls.set(m[1], rest.slice(0, end > 0 ? end : rest.length));
  }
  const bodyOf = (fn) => {
    if (fn) {
      const at = src.search(new RegExp(`^function ${fn}\\(`, 'm'));
      if (at >= 0) {
        const after = src.slice(at + 1);
        const end = after.search(/^(?:function |\/\/ -+ )/m);
        return after.slice(0, end > 0 ? end : after.length);
      }
    }
    // a screen whose function the frame names differently is found by its `// ---- name` marker instead
    const label = String(fn || '').toLowerCase().replace(/[^a-z]/g, '');
    const hit = marks.findIndex((m) => m.name.toLowerCase().replace(/[^a-z]/g, '').includes(label));
    if (hit < 0) return null;
    return src.slice(marks[hit].at, hit + 1 < marks.length ? marks[hit + 1].at : src.length);
  };
  // the panels a screen shows: its own box titles plus the ones the local functions it calls draw, three levels deep
  const withCallees = (text, depth, seen) => {
    if (!text || depth > 3) return text || '';
    let out = text;
    for (const m of text.matchAll(/\b([a-z]\w{2,})\(/g)) {
      const name = m[1];
      if (seen.has(name) || !decls.has(name)) continue;
      seen.add(name);
      out += '\n' + withCallees(decls.get(name), depth + 1, seen);
    }
    return out;
  };
  const titlesOf = (text) => [...(text || '').matchAll(/(?:W\.box|panel)\(\s*['"`]([^'"`]*)/g)]
    .map((m) => clean(m[1].split('${')[0]).replace(/[\\\s·]+$/, '')).filter(Boolean);
  return tabs.map((label, i) => {
    const body = bodyOf(views[i]);
    const sections = unique(titlesOf(withCallees(body, 0, new Set(views[i] ? [views[i]] : []))));
    return {
      id: `tui:${label.toLowerCase()}`, kind: 'tui', title: `${label} tab`,
      file, purpose: `the ${label} screen of the terminal console (tab ${i + 1} of ${tabs.length})`,
      sections, state: sections.length ? 'built' : 'partial',
      gap: sections.length ? '' : `no section marker in tui/app.cjs matches the ${label} tab`,
    };
  });
}

/** The generated documents: the one list is lib/docs.cjs PAGES, so a document cannot be missed or invented here. */
function documents() {
  let pages = [];
  try { pages = require('./docs.cjs').PAGES; } catch (e) { return []; }
  return pages.map(([file, label]) => {
    const abs = `ingest/chronos-console/${file}`;
    const text = exists(abs) ? readText(abs) : '';
    const sections = unique([...text.matchAll(/^## (.+)$/gm)].map((m) => clean(m[1].replace(/[*`]/g, ''))));
    return {
      id: `doc:${file}`, kind: 'document', title: label, file: abs,
      purpose: `the generated ${label.toLowerCase()} document`,
      sections, state: text ? 'built' : 'missing',
      gap: text ? '' : `${file} does not exist`,
    };
  });
}

/** Every page, in one list, in the order a reader would meet them. */
function allPages() { return [...centerViews(), ...sitePages(), ...tuiScreens(), ...documents()]; }

/**
 * The enterprise page set: what an owner needs to run the business from the pages alone. `needs` are the section
 * headings that must be present, `candidates` the page ids that could answer them — named, never guessed at runtime.
 */
const REQUIRED = [
  {
    id: 'exec-overview', title: 'Executive overview',
    purpose: 'the goals of the business, the numbers that matter this week, and the decisions waiting on the owner',
    audience: 'the owner, in the first ten seconds of opening the tool',
    needs: ['goals', 'decisions', 'week'], candidates: ['center:center', 'center:money'], tier: 'T2', estimateMin: 120,
  },
  {
    id: 'business-financials', title: 'Business and financials',
    purpose: 'revenue actually received, costs paid, the tax reserve and how many days the balance buys',
    audience: 'the owner as the business, not as the operator',
    needs: ['revenue', 'cost', 'reserve'], candidates: ['center:money'], tier: 'T2', estimateMin: 120,
  },
  {
    id: 'operations-telemetry', title: 'Operations and telemetry',
    purpose: 'the engine state, the scan cadence, and every credential the console uses with its live call count',
    audience: 'the owner when something looks wrong',
    needs: ['engine', 'cadence', 'credential'], candidates: ['center:operations'], tier: 'T2', estimateMin: 90,
  },
  {
    id: 'activation-ramp', title: 'Activation ramp',
    purpose: 'each stage of activation in order, the trigger that starts it, and the resolution when it fails',
    audience: 'the owner bringing a new device or a new chain online',
    needs: ['stage', 'trigger', 'resolution'], candidates: [], tier: 'T2', estimateMin: 120,
  },
  {
    id: 'incident-console', title: 'Incident console',
    purpose: 'every open incident, the resolution ladder it is on, and the ones whose remedy only the owner can carry out',
    audience: 'the owner on call',
    needs: ['incident', 'resolution', 'owner'], candidates: ['center:readiness'], tier: 'T2', estimateMin: 90,
  },
  {
    id: 'reports-library', title: 'Reports library',
    purpose: 'every generated report by tier and date, with the one-click link that produces the next one',
    audience: 'the owner and anyone they send a report to',
    needs: ['tier', 'report', 'date'], candidates: [], tier: 'T2', estimateMin: 60,
  },
  {
    id: 'settings-keys', title: 'Settings and keys',
    purpose: 'every setting with its range, which credentials are present, and which were accepted by the real service',
    audience: 'the owner setting up or rotating a credential',
    needs: ['setting', 'credential', 'range'], candidates: [], tier: 'T2', estimateMin: 90,
  },
  {
    id: 'audit-decisions', title: 'Audit and decisions',
    purpose: 'who changed what, when, and the reason on record, newest first',
    audience: 'the owner reviewing a change after the fact',
    needs: ['audit', 'decision', 'when'], candidates: ['center:audit'], tier: 'T2', estimateMin: 60,
  },
  {
    id: 'guided-onboarding', title: 'Guided onboarding',
    purpose: 'each setup step with its link, its drafted answer and the record that it was completed',
    audience: 'the owner on a new device',
    needs: ['setup', 'link', 'completed'], candidates: ['site:home', 'doc:docs/CONFIGURATION.md'], tier: 'T2', estimateMin: 90,
  },
  {
    id: 'help-support', title: 'Help and support',
    purpose: 'where to look when a check fails, and the command that fixes the first thing that is not green',
    audience: 'the owner at 3 a.m. with no one to ask',
    needs: ['troubleshoot', 'command', 'fail'], candidates: ['doc:docs/OPERATIONS.md', 'doc:docs/COMMANDS.md'], tier: 'T3', estimateMin: 60,
  },
];

/** How much of one requirement a page answers: 1 when every need is a section on it, 0 when none is. */
function score(page, req) {
  if (!page || !req.needs.length) return 0;
  const text = page.sections.map((s) => String(s).toLowerCase());
  return req.needs.filter((n) => text.some((s) => s.includes(String(n).toLowerCase()))).length / req.needs.length;
}

/** Judge one requirement against a page list. Never assumes: the page must exist, be built, and carry the headings. */
function judge(req, pages) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  let best = null;
  for (const id of req.candidates || []) {
    const p = byId.get(id);
    if (!p) continue;
    const s = p.state === 'built' ? score(p, req) : 0;
    if (!best || s > best.score) best = { page: p, score: s };
  }
  const missingNeeds = req.needs.filter((n) => !best || !best.page.sections.some((s) => String(s).toLowerCase().includes(String(n).toLowerCase())));
  const state = best && best.score >= 1 ? 'covered' : best && best.score > 0 ? 'partial' : 'missing';
  return {
    ...req, satisfiedBy: best ? best.page.id : null, score: best ? Math.round(best.score * 100) : 0,
    state, missingNeeds,
    gap: state === 'covered' ? '' : missingNeeds.length ? `no page carries: ${missingNeeds.join(', ')}` : 'no page in this product serves this requirement',
  };
}

/** Where a page kind comes from. The site lives at the repository root and is absent from an installed console. */
function sourcePresent(id) {
  if (String(id).startsWith('site:')) return exists('site/index.html');
  return true;
}

/** The audit: the inventory, the enterprise set judged against it, and every problem in the model itself. */
function report() {
  const pages = allPages();
  const problems = [];
  const seen = new Set();
  for (const p of pages) {
    if (seen.has(p.id)) problems.push(`duplicate page id: ${p.id}`);
    seen.add(p.id);
    if (!p.purpose) problems.push(`${p.id} has no purpose: a page without one is a gap, not a page`);
    if (!STATES.includes(p.state)) problems.push(`${p.id} has an unknown state: ${p.state}`);
    if (!exists(p.file)) problems.push(`${p.id} names ${p.file}, which does not exist`);
  }
  const required = REQUIRED.map((r) => judge(r, pages));
  const ids = new Set();
  for (const r of REQUIRED) {
    if (ids.has(r.id)) problems.push(`duplicate requirement id: ${r.id}`);
    ids.add(r.id);
    if (!r.needs.length) problems.push(`${r.id} names no section it needs`);
    // the public site is a repository folder, not part of an installed console: a candidate there is only a problem
    // when the site is actually present and still has no page to serve it
    for (const c of r.candidates) if (!seen.has(c) && sourcePresent(c)) problems.push(`${r.id} names candidate ${c}, which is not a page in this product`);
  }
  const count = (k, v) => pages.filter((p) => p[k] === v).length;
  return {
    pages, required,
    totals: {
      pages: pages.length,
      covered: required.filter((r) => r.state === 'covered').length,
      partial: required.filter((r) => r.state === 'partial').length,
      missing: required.filter((r) => r.state === 'missing').length,
      required: required.length,
      byKind: { 'console-view': count('kind', 'console-view'), site: count('kind', 'site'), tui: count('kind', 'tui'), document: count('kind', 'document') },
      built: count('state', 'built'), partialPages: count('state', 'partial'), missingPages: count('state', 'missing'),
    },
    problems,
  };
}

const pad = (s, n) => String(s).padEnd(n).slice(0, n);

/** The terminal view: the counts first, then the requirements that are not covered, then any problem in the model. */
function lines(r) {
  const out = [];
  const t = r.totals;
  out.push(`  PAGE INVENTORY — ${t.pages} pages: ${t.byKind['console-view']} console views · ${t.byKind.site} site · ${t.byKind.tui} terminal screens · ${t.byKind.document} documents`);
  out.push(`  ${t.built} built · ${t.partialPages} partial · ${t.missingPages} missing`);
  out.push('');
  out.push(`  ENTERPRISE COVERAGE — ${t.covered} covered · ${t.partial} partial · ${t.missing} missing of ${t.required}`);
  out.push(`  ${pad('requirement', 26)}${pad('state', 9)}${pad('served by', 24)}gap`);
  for (const q of r.required) {
    out.push(`  ${pad(q.title, 26)}${pad(q.state, 9)}${pad(q.satisfiedBy || 'nothing', 24)}${q.gap || `${q.score}% of its headings`}`);
  }
  const uncovered = r.required.filter((q) => q.state !== 'covered');
  if (uncovered.length) out.push(`\n  ${uncovered.length} requirement(s) are not covered. Each one is a page to build, with its purpose already written down.`);
  if (r.problems.length) {
    out.push(`\n  MODEL PROBLEMS — ${r.problems.length}`);
    for (const p of r.problems) out.push(`    ✗ ${p}`);
  }
  return out;
}

/** The prompt a future agent runs: the objective, the tier, the rules, the output shape, and the commands. */
function prompt(r = report()) {
  const t = r.totals;
  const table = ['| Page | Kind | State | Purpose |', '| --- | --- | --- | --- |',
    ...r.pages.map((p) => `| \`${p.id}\` | ${p.kind} | ${p.state} | ${String(p.purpose).replace(/\|/g, '\\|').slice(0, 160)} |`)];
  const req = ['| Requirement | Purpose | Audience | State | Served by | Gap | Tier | Estimate |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...r.required.map((q) => `| ${q.title} | ${q.purpose} | ${q.audience} | ${q.state} | ${q.satisfiedBy || '—'} | ${q.gap || '—'} | ${q.tier} | ${q.estimateMin} min |`)];
  return [
    '# PAGES AUDIT — the enterprise page set, defined and checked',
    '',
    '**Hand this prompt to a coding agent working in this repository.** It audits every page the product has, judges each',
    'against the enterprise page set, and returns a build plan. The inventory below was generated from the files at the',
    'commit this file was written at; regenerate it before acting (`node bin/chronos.cjs pages`) rather than trusting it.',
    `This text is generated too: \`node bin/chronos.cjs pages --prompt > ${PROMPT_FILE}\` rewrites it from the code.`,
    '',
    '## The objective',
    '',
    'Make this product runnable from its pages by one owner: every requirement in the table below answered by a built page',
    `that names its audience, states its purpose and shows its evidence. Today ${t.covered} of ${t.required} are covered, ${t.partial} are`,
    `${t.missing === 1 ? 'partial' : 'partial'} and ${t.missing} have no page at all.`,
    '',
    '## Read these first, in this order',
    '',
    '- `AGENTS.md` — the per-prompt contract (ledger, plan, seal, gate, push). It outranks this prompt.',
    '- `POLICIES.md` §18, §19, §22 — the moments, the ledger and the blast-radius tiers.',
    '- `VOCABULARY.md` — one word, one meaning. A page that prints a number without its scope is a defect.',
    '- `ingest/chronos-console/lib/pages.cjs` — the page inventory, the enterprise set and this prompt. Change the model',
    '  there, never in a page by hand.',
    '- `ingest/chronos-console/web/center/index.html` and `app.js` — the ten console views and their renderer.',
    '- `site/index.html`, `site/genie.js` — the public page and its read-only widget.',
    '- `ingest/chronos-console/tui/app.cjs` — the six terminal screens.',
    '- `ingest/chronos-console/lib/docs.cjs` — the generated documents (the one list of them).',
    '- `ingest/chronos-console/lib/centerlive.cjs` — where a console view gets its numbers (files the CLI already wrote).',
    '',
    '## What "enterprise grade" means here',
    '',
    'A page is enterprise grade only when every one of these holds. A page that misses one is partial, and says which:',
    '',
    '1. **One audience and one decision.** The page names who opens it and what they decide from it.',
    '2. **A purpose on the record.** The purpose is in `lib/pages.cjs`, not only in the markup, so the audit can read it.',
    '3. **Every number carries its scope and its source.** "block 12345, read at 14:02 UTC" is a fact; a bare number is not.',
    '4. **Unknown is said out loud.** A value that was not measured reads `—` with the reason; it is never a zero and never a tick.',
    '5. **Read-only where it is read.** A page may not carry a key, a wallet, a signature or a send path. The deploy stays a',
    '   handoff: the page shows the command, the owner runs it where the key lives.',
    '6. **A failure has a way out.** Every failing check on the page names the one command that fixes it, or the owner step',
    '   that only a person can take.',
    '7. **It survives an empty state.** With no scan, no key and no contract the page still renders, and says what is missing.',
    '',
    '## The page set as it stands',
    '',
    ...table,
    '',
    '## The page set that must exist',
    '',
    ...req,
    '',
    '## What to produce',
    '',
    'One table, one row per requirement that is not covered, in dependency order, with these columns:',
    '',
    '| Requirement | Page to build or extend | Sections it must carry | Route in the product | Tier | Estimate (min) | Proof it is done |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '',
    'Then, in three sentences each: what the page shows, what it refuses to show, and what a reader can decide after it.',
    '',
    '## The rules',
    '',
    '- Never guess. If a number is not in a file the page can read, the page says so.',
    '- No page without a purpose and an audience, both recorded in `lib/pages.cjs`.',
    '- No secret on a page, ever — not a key, not a token, not a masked value. Presence and verification are the facts shown.',
    '- No money path on a read-only page. `bin/chronos.cjs` states where a send may happen; a page is never one of them.',
    '- One new page, one new test. `test/pages.test.cjs` must fail if the page loses its purpose.',
    '- Follow the tiers: `T0` money and chain, `T1` truth and gates, `T2` data and integrations, `T3` presentation. A console',
    '  view is `T2`; a document is `T3`. Never change two tiers in one change-set without saying why.',
    '- Close the ledger item with `--proof` and the command output, never with an opinion.',
    '',
    '## The commands to run, in this order',
    '',
    '```sh',
    '# from the repository root; an installed device runs the same commands as `chronos …`',
    'node tooling/triggers.mjs run prompt',
    'node tooling/plan.mjs list',
    'node ingest/chronos-console/bin/chronos.cjs pages                     # regenerate the inventory',
    'node ingest/chronos-console/bin/chronos.cjs pages --prompt > PAGES-AUDIT-PROMPT.md',
    'node ingest/chronos-console/bin/chronos.cjs docs --check              # documents match the code',
    'node tooling/lib/tiers.mjs                                            # every file has a tier',
    'node --test ingest/chronos-console/test/pages.test.cjs',
    'node tooling/triggers.mjs run last-edit',
    'node tooling/triggers.mjs run seal',
    'node ingest/chronos-console/bin/chronos.cjs seal --yes',
    'node tooling/triggers.mjs run commit',
    'git commit -m "audit every page against the enterprise set"',
    'node tooling/triggers.mjs run push',
    'node tooling/openwork.mjs done <item-id> --proof "<the command output above>"',
    '```',
    '',
  ].join('\n');
}

const PROMPT_FILE = 'PAGES-AUDIT-PROMPT.md';
const promptPath = () => path.join(REPO, PROMPT_FILE);

module.exports = {
  allPages, centerViews, sitePages, tuiScreens, documents, REQUIRED, judge, score, report, lines, prompt,
  PROMPT_FILE, promptPath, STATES, ROOT, REPO,
};
