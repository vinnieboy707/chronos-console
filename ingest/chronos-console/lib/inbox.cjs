// PURPOSE: Inbox module or file in chronos-console.
'use strict';
// INBOX — a notification email arrives; this turns it into one action card: what it is, why it matters, where each link
// really goes, the steps in order with the command or the field to fill, and the drafted answer, then copies the whole
// walkthrough to the clipboard so the reply is a paste. Two rules hold without exception:
//   * a message that asks for money is never turned into a clickable shortcut or a drafted confirmation. The card says
//     so and gives the route that does not trust the mail (type the address, check the statement, act inside the provider).
//   * an unknown sender's card shows the real host of every link before anything is opened, and never labels it trusted.
// Nothing here reads the network, sends mail or holds a secret: it classifies text, builds text, and writes the clipboard.
const crypto = require('crypto');
const { redact } = require('./safety.cjs');

const PROJECT_REF = 'cgahfflzotplqsanetbb';
const SQL_EDITOR = `https://supabase.com/dashboard/project/${PROJECT_REF}/sql/new`;
const FB_CONSOLE = 'https://console.firebase.google.com/';
const MAX_LINKS = 8;
const TRUSTED_HOSTS = ['github.com', 'supabase.com', 'firebase.google.com', 'console.firebase.google.com', 'mail.google.com', 'chronos.app'];

const hostOf = (u) => { try { return new URL(String(u)).hostname.toLowerCase(); } catch (_) { return ''; } };
const trustOf = (u) => { const h = hostOf(u); return h && TRUSTED_HOSTS.some((t) => h === t || h.endsWith('.' + t)) ? 'provider' : 'unknown'; };
const sha = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');

function extractLinks(text) {
  const found = String(text || '').match(/https?:\/\/[^\s<>"')\]]+/g) || [];
  return found.map((u) => u.replace(/[.,;]+$/, ''));
}

/** Classify by sender then subject, first match wins. `confidence` is high only when the sender is named. */
function classify({ sender = '', subject = '', body = '' } = {}) {
  const s = String(sender), sub = String(subject), b = String(body);
  const text = `${sub} ${b}`;
  const has = (re) => re.test(s) || re.test(text);
  if (/notifications@github\.com/i.test(s) && /notifications@github\.com/i.test(s) && /(run failed|jobs were not run|no jobs were run|workflow run .*fail)/i.test(text)) {
    return { recipe: 'github-actions-failed', confidence: 'high', why: 'sent by GitHub Actions and the subject reports a run that failed or a workflow that produced no jobs' };
  }
  if (/notifications@github\.com/i.test(s) && /(security|vulnerab|secret scanning|dependabot|token has been revoked|personal access token)/i.test(text)) {
    return { recipe: 'github-security', confidence: 'high', why: 'GitHub is reporting a credential or dependency problem, which is a rotation, not a code change' };
  }
  if (/(supabase|postgres)/i.test(s) || /supabase/i.test(text) && /(migration|database|auth|project)/i.test(text)) {
    return { recipe: 'supabase', confidence: /supabase/i.test(s) ? 'high' : 'medium', why: 'a database or auth notice for the project the portal and the reports read' };
  }
  if (/(firebase|google-cloud)/i.test(s) || /firebase/i.test(text)) {
    return { recipe: 'firebase', confidence: /firebase/i.test(s) ? 'high' : 'medium', why: 'a hosting or billing notice from Firebase' };
  }
  if (has(/(deposit|wire|transfer|refund|payout|invoice|confirm your (deposit|payment|details)|account (is )?(suspended|limited|on hold)|direct confirmation)/i)) {
    return { recipe: 'financial-untrusted', confidence: 'medium', why: 'the message asks you to move or confirm money, which is exactly the shape a phishing mail takes; it is handled as untrusted whatever the sender claims' };
  }
  return { recipe: 'unknown', confidence: 'low', why: 'no known sender or subject pattern matched, so the card shows every host and claims nothing about trust' };
}

/** The recipes. `steps(ctx)` returns titles, reasons, a link and a command; numbering is added once, in card(). */
const RECIPES = [
  {
    id: 'github-actions-failed', urgency: 'high', trustAll: null,
    title: 'A workflow run failed before any job started',
    why: 'a startup failure is GitHub rejecting the workflow file, not a failing test: the annotation names a file and a line, and no job log exists to read',
    steps: (c) => [
      { title: 'Open the failed run', why: 'the annotation GitHub wrote before any job started is on this page, not in a log', href: c.links[0] && c.links[0].url },
      { title: 'Read the startup annotation', why: '“No jobs were run” means the file was refused, so the line it names is the whole finding', command: 'sed -n "1,60p" .github/workflows/gate.yml' },
      { title: 'Fix the workflow, not the code', why: 'nothing in the code is implicated until the file parses; changing code first hides the real cause' },
      { title: 'Re-gate locally before pushing again', why: 'the local push gate is what the workflow is meant to mirror; a run that fails it would fail again', command: 'node tooling/triggers.mjs run push' },
    ],
    questions: () => [{ q: 'What is the likely cause?', answer: 'The workflow file itself: a run that fails at startup was refused by GitHub before any job ran, so the annotation’s file and line are the cause, not a test or a build step.' }],
  },
  {
    id: 'github-security', urgency: 'critical', trustAll: null,
    title: 'GitHub is reporting a credential or dependency problem',
    why: 'a leaked or revoked token is a rotation, and the longer it waits the more it can read; a Dependabot alert is a dependency change with its own commit',
    steps: (c) => [
      { title: 'Open the alert', why: 'the alert names the token, the repository and whether it is still valid', href: c.links[0] && c.links[0].url },
      { title: 'List what this console holds', why: 'you cannot rotate what you have not seen: this prints the keys by name, never their values', command: 'chronos keys' },
      { title: 'Rotate at the provider, then set the new value', why: 'a rotation that is only in the dashboard leaves the old value in .env working', command: 'chronos set' },
      { title: 'Close the ledger item with proof', why: 'the item stays open until a timestamp or a command output proves the new value is live', command: 'node tooling/openwork.mjs done credential-rotation --proof "<rotation time + the check that passed>"' },
    ],
    questions: () => [{ q: 'Which credential is affected?', answer: 'Read the alert: it names the token type and repository. Rotate that one at the provider, set the new value with chronos set, then close credential-rotation with the proof.' }],
  },
  {
    id: 'supabase', urgency: 'medium', trustAll: null,
    title: 'A database or auth notice for the Supabase project',
    why: 'the portal, the reports and the monitor read this project; a migration that was pasted but not run looks identical in the dashboard',
    steps: () => [
      { title: 'Open the SQL editor', why: 'migrations here are idempotent, so running one twice is harmless and running none is the failure', href: SQL_EDITOR },
      { title: 'Print every migration in order', why: 'the files are numbered and must be applied in that order; printing them keeps the copy exact', command: 'chronos migrate --print' },
      { title: 'Run each file once in the editor', why: 'the editor is the only place a paste becomes a schema change on this host without a database token' },
      { title: 'Confirm from this side', why: 'a table the console cannot read is a migration that did not land', command: 'chronos migrate' },
    ],
    questions: () => [{ q: 'Was the migration applied?', answer: 'Run chronos migrate: with a database token it reports what it applied; without one it prints the SQL to paste. A migration that was pasted but not run leaves the dashboard unchanged.' }],
  },
  {
    id: 'firebase', urgency: 'medium', trustAll: null,
    title: 'A Firebase hosting or billing notice',
    why: 'this repository holds no firebase.json, no .firebaserc and no project id, so a Firebase notice cannot be about a deploy from here until one exists',
    steps: () => [
      { title: 'Open the Firebase console', why: 'the project name and the billing state are on the overview page', href: FB_CONSOLE },
      { title: 'Check whether this tool owns that project', why: 'nothing in this repository deploys to Firebase; an unexpected notice is either another project of yours or a mail worth ignoring', command: 'ls firebase.json .firebaserc 2>/dev/null || echo "no Firebase project in this repository"' },
      { title: 'Decide before acting', why: 'a billing change made to the wrong project is not reversible in this console' },
    ],
    questions: () => [{ q: 'Is this project mine, and should Chronos own it?', answer: 'This repository has no Firebase config, so nothing here deploys to it. If the project is yours, add firebase.json and the project id in a commit; if it is not, ignore the notice.' }],
  },
  {
    id: 'financial-untrusted', urgency: 'high', trustAll: 'never-click',
    title: 'A message asking you to move or confirm money — handled as untrusted',
    why: 'a deposit or confirmation request is the exact shape of a phishing mail; the sender name, the logo and the link text prove nothing, and Chronos never confirms money from an email',
    steps: () => [
      { title: 'Do not use the link in this email', why: 'the link text and the real destination are different strings; the card lists the real host and marks it never-click for that reason' },
      { title: 'Open the provider yourself', why: 'type the address you already use into the browser, or open the app you already have; a page reached by typing cannot be a look-alike' },
      { title: 'Check the statement, not the message', why: 'a real deposit appears in the provider’s own record; an email that is only in your inbox is not evidence of one' },
      { title: 'If it is real, act inside the provider', why: 'confirming from inside the signed-in app is the only route where the request and the record are the same system' },
      { title: 'Keep the message until you have checked', why: 'if it is not real, the headers are what a report needs; deleting it first removes the evidence' },
    ],
    questions: () => [
      { q: 'Does this email ask me to move or confirm money?', answer: 'Treat it as untrusted. Chronos does not confirm money from an email and did not draft a confirmation for this message.' },
      { q: 'What is the safe next step?', answer: 'Open the provider by typing its address, check the record there, and act inside the signed-in app. Do not click the link in the mail.' },
    ],
  },
  {
    id: 'unknown', urgency: 'low', trustAll: null,
    title: 'An unrecognised notification',
    why: 'no sender or subject pattern matched, so nothing here calls it trusted; the card shows where each link really goes and stops',
    steps: (c) => [
      { title: 'Read where every link actually goes', why: c.hosts.length ? `the real hosts are: ${c.hosts.join(', ')}` : 'this message carries no link, so there is nothing to open' },
      { title: 'Open only a host you recognise', why: 'a display name can say anything; only the host after the scheme is the destination' },
      { title: 'Decide what this class of mail should become', why: 'a sender that recurs deserves a recipe here, so the next one is one step instead of a judgement call' },
    ],
    questions: () => [{ q: 'What is this message?', answer: 'No known sender matched. Read the hosts above before opening anything; if this sender recurs, add a recipe to lib/inbox.cjs so the next card is prepared.' }],
  },
];

const recipeOf = (id) => RECIPES.find((r) => r.id === id) || RECIPES[RECIPES.length - 1];

function uniq(list) { return list.filter((u, i) => list.indexOf(u) === i); }

/** One email → one card. Every string in the result is redacted: a key-shaped token never reaches the clipboard. */
function card(input = {}) {
  const sender = String(input.sender || '').trim();
  const subject = String(input.subject || '').trim();
  const body = String(input.body || input.text || '');
  const cls = classify({ sender, subject, body });
  const recipe = recipeOf(cls.recipe);
  const raw = Array.isArray(input.links) && input.links.length ? input.links : extractLinks(body);
  const urls = uniq(raw.map((u) => String(u).trim()).filter(Boolean)).slice(0, MAX_LINKS);
  const links = urls.map((u) => ({
    url: u,
    host: hostOf(u) || 'unparseable',
    why: recipe.trustAll === 'never-click' ? 'listed so you can see the host, and marked never-click: a payment route does not arrive by email' : trustOf(u) === 'provider' ? 'a host this tool already uses' : 'not a host this tool uses',
    trust: recipe.trustAll === 'never-click' ? 'never-click' : trustOf(u),
  }));
  const hosts = uniq(links.map((l) => l.host)).filter((h) => h !== 'unparseable');
  const ctx = { links, hosts, subject, sender, body };
  const built = recipe.steps(ctx);
  const steps = built.map((s, i) => {
    const step = { n: i + 1, of: built.length, title: redact(s.title), why: redact(s.why) };
    if (s.href) step.href = s.href;
    if (s.command) step.command = redact(s.command);
    if (s.answer) step.answer = redact(s.answer);
    return step;
  });
  const questions = (recipe.questions ? recipe.questions(ctx) : []).map((q) => ({ q: redact(q.q), answer: (q.answer === null || q.answer === undefined) ? null : redact(q.answer) }));
  const out = {
    id: sha(`${input.messageId || ''}|${sender}|${subject}`).slice(0, 12),
    recipe: recipe.id,
    confidence: cls.confidence,
    matched: cls.why,
    title: redact(recipe.title),
    why: redact(recipe.why),
    urgency: recipe.urgency,
    sender: redact(sender),
    subject: redact(subject),
    steps, links, questions,
  };
  out.clipboard = clipboardText(out);
  return out;
}

/** The whole card as one paste: every step, the link to open, the command to run and the drafted answer. */
function clipboardText(c) {
  const out = [`ACTION — ${c.title}`, `why: ${c.why}`, `urgency: ${c.urgency}${c.sender ? ` · from: ${c.sender}` : ''}`];
  if (c.subject) out.push(`subject: ${c.subject}`);
  out.push('');
  if (c.links.length) {
    out.push('links');
    c.links.forEach((l, i) => out.push(`  ${i + 1}. ${l.host} — ${l.url}${l.trust === 'never-click' ? '   (never click)' : l.trust === 'unknown' ? '   (unverified host)' : ''}`));
    out.push('');
  }
  out.push(`steps (${c.steps.length})`);
  for (const s of c.steps) {
    out.push(`  Step ${s.n} of ${s.of} — ${s.title}`);
    out.push(`    why: ${s.why}`);
    if (s.href) out.push(`    open: ${s.href}`);
    if (s.command) out.push(`    run:  ${s.command}`);
    if (s.answer) out.push(`    say:  ${s.answer}`);
  }
  if (c.questions.length) {
    out.push('', 'answers');
    for (const q of c.questions) out.push(`  Q: ${q.q}`, `  A: ${(q.answer === null || q.answer === undefined) ? '(no drafted answer on purpose)' : q.answer}`);
  }
  return out.join('\n');
}

const CLIP = ({ platform, env }) => {
  if (/com\.termux/i.test(env.PREFIX || '')) return [['termux-clipboard-set', []]];
  if (platform === 'darwin') return [['pbcopy', []]];
  if (platform === 'win32') return [['clip.exe', []], ['clip', []]];
  return [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]];
};

/**
 * Write text to the clipboard with the command this platform has. `spawn(cmd, args)` is injected by the test, so no test
 * touches a real clipboard; a missing command returns {ok:false, why} and never throws.
 */
function copy(text, { platform = process.platform, env = process.env, spawn } = {}) {
  const payload = String((text === null || text === undefined) ? '' : text);
  const run = spawn || ((cmd, args) => { const r = require('child_process').spawnSync(cmd, args, { input: payload, timeout: 5000 }); return { status: r.status, error: r.error && r.error.code }; });
  const tries = [];
  for (const [cmd, args] of CLIP({ platform, env })) {
    try {
      const r = run(cmd, args) || {};
      if (r.status === 0) return { ok: true, via: cmd, bytes: Buffer.byteLength(payload), tries: tries.concat(cmd) };
      tries.push(`${cmd}:${r.error || (r.status === null ? 'timeout' : r.status)}`);
    } catch (e) { tries.push(`${cmd}:${e.code || e.message}`); }
  }
  return { ok: false, why: `no clipboard command answered (${tries.join(', ')}); the card is on screen instead`, tries };
}

/** Terminal rendering: the steps, then where each link really goes, then whether the clipboard took it. */
function lines(c, clip = null) {
  const out = [`  ${c.title}`, `  recipe: ${c.recipe} (${c.confidence}) · ${c.urgency}${c.sender ? ` · from ${c.sender}` : ''}`, `  why: ${c.why}`, ''];
  for (const s of c.steps) {
    out.push(`  Step ${s.n} of ${s.of} — ${s.title}`);
    out.push(`    why: ${s.why}`);
    if (s.href) out.push(`    open: ${s.href}`);
    if (s.command) out.push(`    run:  ${s.command}`);
  }
  if (c.links.length) {
    out.push('', '  links (host first)');
    for (const l of c.links) out.push(`    ${l.trust === 'never-click' ? '✗' : l.trust === 'unknown' ? '?' : '✓'} ${l.host} — ${l.url}`);
  }
  if (c.questions.length) {
    out.push('', '  answers');
    for (const q of c.questions) out.push(`    Q: ${q.q}`, `    A: ${(q.answer === null || q.answer === undefined) ? '(none on purpose)' : q.answer}`);
  }
  out.push('', clip ? `  clipboard: ${clip.ok ? `copied with ${clip.via} (${clip.bytes} bytes)` : clip.why}` : '  clipboard: run with --copy to put this card on the clipboard');
  return out.join('\n');
}

module.exports = { RECIPES, classify, card, copy, lines, extractLinks, PROJECT_REF, SQL_EDITOR, MAX_LINKS };
