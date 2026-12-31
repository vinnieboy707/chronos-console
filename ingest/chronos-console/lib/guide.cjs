// PURPOSE: Guide module or file in chronos-console.
'use strict';
// GUIDE — the step-by-step walkthrough. Every step is derived from the same state the gates read (the env profile, the
// open ledger, the release gate), carries a clickable link to the page where the step happens, and offers one drafted
// answer when a model key is set. Two rules hold without exception:
//   * a step that moves money is never executed here. The guide prints the exact command and stops; running it is your
//     decision, made in the console that verifies it.
//   * when no model key is set the draft is absent and the guide says so out loud; it never invents an answer.
const fs = require('fs');
const path = require('path');
const _EP = require('./envprofile.cjs');

const DATA = process.env.CHRONOS_DATA_DIR || path.join(__dirname, '..', 'data');
const progressFile = (dataDir = DATA) => path.join(dataDir, 'guide.json');

const LINK = (url, text) => `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;

const URLS = {
  nodes: 'https://dashboard.alchemy.com/apps',
  etherscan: 'https://etherscan.io/myapikey',
  supabase: 'https://supabase.com/dashboard/project/_/sql/new',
  openrouter: 'https://openrouter.ai/keys',
  arbiscan: 'https://arbiscan.io/address/',
  deploy: 'https://github.com/vinnieboy707/chronos-console/blob/main/org/RELEASE-RUNBOOK.md',
  portal: 'https://supabase.com/dashboard/project/_/editor',
};

/**
 * The walkthrough, in the order a mainnet run needs it. `done(state)` is what makes a step skippable: the guide asks the
 * code, not you, whether a step is behind us.
 */
function steps(state = {}) {
  const v = state.value || (() => '');
  const has = (k) => !!String(v(k) || '').trim();
  const open = state.open || [];
  const arr = [
    {
      id: 'node', title: 'Point the console at a node you control',
      why: 'every scan, simulation and send goes through this url; a keyless public endpoint is a witness, not a sender',
      href: URLS.nodes, env: 'ARB_RPC_URL', command: 'chronos set ARB_RPC_URL',
      question: 'Paste the Arbitrum One https url from your provider dashboard.',
      done: () => has('ARB_RPC_URL') && has('ARB_PRIVATE_RPC'),
      draft: 'Use the Alchemy Arbitrum One HTTPS url from the app page linked above; it is the same url for scans and sends, so one node covers both.',
    },
    {
      id: 'state', title: 'Connect the Supabase project the cloud reads',
      why: 'the portal, the reports and the AI monitor read this database; without it the cloud engine has nothing to read',
      href: URLS.supabase, env: 'SUPABASE_SECRET_KEY', command: 'chronos set SUPABASE_URL',
      question: 'Paste the project url, then the secret key (two prompts).',
      done: () => has('SUPABASE_URL') && (has('SUPABASE_SECRET_KEY') || has('SUPABASE_SERVICE_KEY')),
      draft: 'Project Settings → API Keys → Secret keys: copy the Project URL and the secret key (it starts with sb_secret_). Then run `chronos set SUPABASE_SECRET_KEY`. The key stays on this device and in the cloud engine only.',
    },
    {
      id: 'witness', title: 'Give the console a second opinion',
      why: 'an indexer that disagrees with your node is how a wrong read gets caught before it becomes a wrong trade',
      href: URLS.etherscan, env: 'ETHERSCAN_API_KEY', command: 'chronos set ETHERSCAN_API_KEY',
      question: 'Paste a free Etherscan key (v2 covers Arbitrum).',
      done: () => has('ETHERSCAN_API_KEY'),
      draft: 'Create one free key; the console uses it for receipts and the liquidation measurement, never for sending.',
    },
    {
      id: 'ai', title: 'Turn on the analyst and the action agent',
      why: 'the walkthrough drafts answers, the diagnosis agent explains new errors, and the tuner proposes fee changes',
      href: URLS.openrouter, env: 'OPENROUTER_API_KEY', command: 'chronos set OPENROUTER_API_KEY',
      question: 'Paste an OpenRouter key (up to five are rotated).',
      done: () => has('OPENROUTER_API_KEY'),
      draft: 'One key is enough to start; the console rotates up to five and stops on a spent balance instead of failing a run.',
    },
    {
      id: 'monitor', title: 'Create the AI monitor tables',
      why: 'the monitor writes one row per finding and one row per approved adjustment, so every change has a reason on record',
      href: URLS.supabase, command: 'chronos migrate',
      question: 'Run the migration in the SQL editor linked above (or run `chronos migrate` when an access token is set).',
      done: () => (has('SUPABASE_SECRET_KEY') || has('SUPABASE_SERVICE_KEY')) && state.monitorApplied === true,
      draft: 'Open the SQL editor, paste server/migrations/2026-12-05-ai-monitor.sql, and run it once. It is idempotent, so running it twice is harmless.',
    },
    {
      id: 'deploy', title: 'Deploy the trading contract',
      why: 'the console can simulate every route without it, but nothing can be sent until the contract exists on Arbitrum One',
      href: URLS.deploy, command: 'chronos deploy --plan', money: true,
      question: 'Run the plan first, read the cost it prints, then run it again without --plan and type YES twice.',
      done: () => state.deployed === true,
      draft: 'Run `chronos deploy --plan` first: it prints the exact cost and changes nothing. The second run is the one that spends, and it asks you to type YES twice.',
    },
    {
      id: 'device', title: 'Make the device survive a reboot',
      why: 'an autostart service is the difference between a scanner that runs and a scanner you restart by hand',
      href: 'https://github.com/vinnieboy707/chronos-console#install', command: 'sh install.sh --autostart', money: false,
      question: 'Run the two install commands on the device, then `chronos doctor`.',
      done: () => state.autostart === true,
      draft: 'On the device: `sh install.sh --autostart`, then `chronos service install`. `chronos doctor` prints both states; it is the only proof either one is on.',
    },
  ];
  return arr.map((s, i) => ({
    ...s, n: i + 1, of: arr.length,
    blockedBy: open.filter((o) => o.route && o.route.includes(s.id)).map((o) => o.id),
  }));
}

/** OSC-8 hyperlink that degrades to the plain url when the terminal cannot show links */
function link(url, text, on = true) { return on ? LINK(url, text) : `${text} (${url})`; }

function render(step, opts = {}) {
  const out = [];
  out.push(`\n  Step ${step.n} of ${step.of} — ${step.title}`);
  if (opts.completed) out.push(`  state: confirmed ${opts.completed.at}${opts.completed.proof ? ` · proof: ${opts.completed.proof}` : ''}`);
  out.push(`  why: ${step.why}`);
  if (step.href) out.push(`  open: ${link(step.href, step.href.replace(/^https?:\/\//, ''), opts.links !== false)}`);
  if (step.command) out.push(`  run:  ${step.command}${step.money ? '   (moves money: the guide will not run this)' : ''}`);
  if (step.question) out.push(`  ask:  ${step.question}`);
  return out.join('\n');
}

/**
 * Runs the walkthrough. `deps` is injected so a test can drive it without a terminal or a model:
 *   ask(prompt) -> string      reads one line
 *   draft(step) -> string|null the model's answer, null when no key is set
 *   out(line)                  where the text goes
 *   tty                        false ends the walkthrough with the reason instead of hanging
 */
async function run(deps = {}) {
  const out = deps.out || ((s) => process.stdout.write(s + '\n'));
  const ask = deps.ask || (() => { throw new Error('no input source supplied'); });
  const draft = deps.draft || (async () => null);
  if (deps.tty === false) {
    const err = new Error('the walkthrough needs a terminal: run `chronos guide` in an interactive shell');
    err.guide = true; throw err;
  }
  const state = deps.state || {};
  const list = steps(state);
  const confirmed = load(deps.dataDir).done || {};
  const todo = list.filter((s) => !s.done() && !confirmed[s.id]);
  out(`\n  CHRONOS GUIDED SETUP — ${todo.length} of ${list.length} steps left. Nothing is sent without you.`);
  const answers = [];
  for (const s of todo) {
    out(render(s, { links: deps.links }));
    let text = await draft(s);
    if (text) out(`  draft: ${text}`);
    else out('  draft: none — no model key is set, so this step has no AI answer (set OPENROUTER_API_KEY)');
    const reply = await ask(`  [Enter keeps the draft, "s" skips] > `);
    const answer = String(reply || '').trim();
    if (answer === 's') { out('  skipped'); continue; }
    answers.push({ id: s.id, answer: answer || text || '', accepted: !answer && !!text });
    if (s.money) out(`  next: ${s.command} — run it yourself; the guide does not spend`);
    // the confirmation: the walkthrough records what you say is done, with the proof you paste, so the next run does
    // not ask again and the report can show it as finished rather than pending
    if (deps.confirm) {
      const verdict = await deps.confirm(s);
      if (verdict === 'done' || (verdict && verdict.done)) {
        const proof = verdict && verdict.proof ? verdict.proof : '';
        complete(s.id, { proof, dataDir: deps.dataDir });
        out(`  ✓ recorded as done${proof ? ` · ${proof}` : ''}`);
      }
    }
  }
  return { done: todo.length - answers.length, remaining: list.length - answers.length, answers, confirmed: load(deps.dataDir).done || {} };
}

/** what this device has recorded as done, keyed by step id */
function load(dataDir = DATA) {
  try { return JSON.parse(fs.readFileSync(progressFile(dataDir), 'utf8')) || { done: {} }; }
  catch (e) {
    if (e.code === 'ENOENT') return { done: {} };
    throw new Error(`guide: ${progressFile(dataDir)} is not readable JSON: ${e.message}`);
  }
}

function save(state, dataDir = DATA) {
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = progressFile(dataDir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, progressFile(dataDir));
}

/** record one step as confirmed by the owner, with the proof they pasted; an unknown id is refused, not stored */
function complete(id, { proof = '', at = new Date().toISOString(), dataDir = DATA } = {}) {
  const known = steps({});
  if (!known.some((s) => s.id === id)) throw new Error(`guide: no such step: ${String(id)} (known: ${known.map((s) => s.id).join(', ')})`);
  const state = load(dataDir);
  state.done = { ...(state.done || {}), [id]: { at, proof: String(proof || '').slice(0, 400) } };
  save(state, dataDir);
  return state.done[id];
}

/** the walkthrough as a progress record: every step, where it stands, and what is left */
function status(state = {}, opts = {}) {
  const list = steps(state);
  const done = load(opts.dataDir).done || {};
  const rows = list.map((s) => ({
    id: s.id, n: s.n, of: s.of, title: s.title, href: s.href || '', command: s.command || '', money: !!s.money,
    confirmedAt: done[s.id] ? done[s.id].at : null, proof: done[s.id] ? done[s.id].proof : '',
    done: !!done[s.id] || !!s.done(),
  }));
  const finished = rows.filter((r) => r.done).length;
  return { steps: rows.length, done: finished, remaining: rows.length - finished, percent: rows.length ? Math.round((finished / rows.length) * 100) : 0, rows };
}

module.exports = { steps, render, run, link, URLS, load, save, complete, status, progressFile };
