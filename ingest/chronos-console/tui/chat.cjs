'use strict';
// chronos chat: talk to your personal agent from Termux. Through the running engine (lib/chatbridge.cjs, the local
// control-file channel); when the engine is not running, or does not answer in time, the team is opened here
// read-only instead (only the engine writes its file) and you are told so. Commands: /agents /status /thread [name] /help /quit. Lines are
// wrapped to the screen width, so it reads on a narrow phone screen.
const readline = require('readline');
const CB = require('../lib/chatbridge.cjs');
const { redact } = require('../lib/safety.cjs');

const HELP = [
  '/agents          who is on your team',
  '/status          what the engine is doing now',
  '/thread [name]   show or switch the conversation (a-z 0-9 _ -)',
  '/help            this list',
  '/quit            leave (Ctrl-D too)',
  'Anything else goes to your personal agent.',
];

/** word-wraps text to width (long words are cut), keeping blank lines */
function wrap(text, width) {
  const w = Math.max(16, width | 0); const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (let word of para.split(/\s+/).filter(Boolean)) {
      while (word.length > w) { if (line) { out.push(line); line = ''; } out.push(word.slice(0, w)); word = word.slice(w); }
      if (!line) line = word; else if (line.length + 1 + word.length <= w) line += ' ' + word; else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}
const show = (x) => (typeof x === 'string' ? x : x && (x.title || x.id) ? String(x.title || x.id) : JSON.stringify(x));
const ago = (ms) => (ms < 120000 ? Math.round(ms / 1000) + ' s' : ms < 7200000 ? Math.round(ms / 60000) + ' min' : (ms / 3600000).toFixed(1) + ' h');

/** the engine's own signed state, in a few short lines */
function statusLines(ls, now = Date.now()) {
  if (!ls || !ls.ok) return [ls && ls.reason === 'signature' ? 'engine state failed its signature check: chronos assist' : 'no engine state yet: chronos service start'];
  const s = ls.state; const out = [];
  out.push(`engine  ${s.phase || '?'}${s.paused ? ' · paused' : ''} · beat ${s.heartbeat ? ago(now - s.heartbeat) + ' ago' : 'never'}`);
  out.push(`mode    ${(s.mode && s.mode.mode) || '?'}${s.mode && s.mode.heldWhy ? ' · held: ' + s.mode.heldWhy : ''}`);
  if (s.acting || s.role) out.push(`role    ${s.role || 'primary'}${s.acting && s.acting !== s.role ? ' (acting ' + s.acting + ')' : ''}`);
  out.push(`scan    ${s.lastScanAt ? ago(now - s.lastScanAt) + ' ago' : 'none yet'}${s.error ? ' · error: ' + s.error : ''}`);
  if (s.blocked) out.push(`blocked ${s.blocked}`);
  if (Array.isArray(s.problems) && s.problems.length) out.push(`issues  ${s.problems.length}: ${s.problems.slice(0, 3).map((p) => p.id).join(', ')}`);
  if (s.chat) out.push(`portal  ${s.chat.portal}`);
  return out;
}

/**
 * run({ dataDir, input, output }) → exit code. Test seams: engineAlive() → bool, client (the local link), makeTeam()
 * (the in-process team), readState() → livestate.read result, columns() → screen width.
 */
async function run({ dataDir, input = process.stdin, output = process.stdout, engineAlive = null, client = null, makeTeam = null, readState = null, columns = null, timeoutMs = 90000 } = {}) {
  const LS = require('../lib/livestate.cjs');
  readState = readState || (() => LS.read(dataDir));
  engineAlive = engineAlive || (() => { const r = readState(); return !!(r.ok && LS.alive(r.state, 120000) && r.state.phase !== 'stopped'); });
  // only the engine writes the team's file: here the team is opened read-only (it shows, it cannot answer)
  makeTeam = makeTeam || (() => new (require('../lib/agentteam.cjs').AgentTeam)({ dataDir, readOnly: true }));
  client = client || CB.localClient({ dataDir, timeoutMs });
  const width = () => Math.max(20, Math.min(100, (columns ? columns() : output.columns) || 40)) - 2;
  // a label (who speaks) goes on its own line and the text under it, indented: the whole width is for the words
  const say = (text, lead = '', pad = lead ? '  ' : '') => {
    if (lead) output.write(lead.trim() + '\n');
    for (const l of wrap(text, width() - pad.length)) output.write(pad + l + '\n');
  };
  let thread = 'main'; let team = null;
  const local = () => team || (team = makeTeam());
  let viaEngine = engineAlive();
  say(`◆ chronos chat · your personal agent · thread ${thread}`);
  say(viaEngine ? 'through your running engine · /help for commands' : 'the engine is not running: your team is opened here read-only (/agents, /thread history); to ask, start the engine: chronos service start');

  // one call: through the engine when it runs; else, or when it does not answer, here (and you are told)
  async function call(kind, ...args) {
    if (viaEngine) {
      try { return await client[kind](...args); }
      catch (e) {
        if (!/no answer from the engine/.test(e.message)) throw e;
        say(`${e.message}: your team is opened here read-only instead (chronos service status)`); viaEngine = false;
      }
    }
    const t = local();
    if (kind === 'ask') return t.ask(args[0], { from: 'termux', thread: args[1] });
    if (kind === 'list') return CB.agentsOf(t.list());
    return t.history(args[0], args[1]);
  }

  const rl = readline.createInterface({ input, output, terminal: !!input.isTTY });
  const prompt = () => { if (input.isTTY) { rl.setPrompt('you › '); rl.prompt(); } };
  prompt();
  for await (const raw of rl) {
    const line = String(raw).trim();
    if (!line) { prompt(); continue; }
    try {
      if (line === '/quit' || line === '/exit') break;
      else if (line === '/help') for (const h of HELP) say(h);
      else if (line === '/status') { for (const l of statusLines(readState())) say(l); if (!viaEngine && engineAlive()) { viaEngine = true; say('the engine is running again: answers come through it'); } }
      else if (line === '/agents') { const list = await call('list'); if (!list || !list.length) say('no agents on your team yet'); for (const a of list || []) { say(`• ${a.title || a.id} (${a.id})`); if (a.role) say(a.role, '', '  '); } }
      else if (line === '/thread' || line.startsWith('/thread ')) {
        const name = line.slice(7).trim();
        if (!name) say(`thread: ${thread}`);
        else if (!CB.THREAD.test(name)) say('a thread name is 1-40 of a-z 0-9 _ - (example: /thread payouts)');
        else {
          thread = name; say(`thread: ${thread}`);
          const h = await call('history', thread, 5);
          for (const x of h || []) { if (x.role) say(x.text, x.role === 'owner' ? 'you › ' : `${x.agent || 'agent'} › `); else { say(x.text, 'you › '); say(x.reply, `${x.agent || 'agent'} › `); } }
        }
      } else if (line.startsWith('/')) say(`unknown command ${line.split(/\s/)[0]}: /help lists them`);
      else {
        const r = await call('ask', line, thread);
        say(r.reply || '(no answer)', `${r.agent || 'agent'} › `);
        if (r.spawned && r.spawned.length) say(`started: ${r.spawned.map(show).join(', ')}`, '', '  ');
        if (r.proposals && r.proposals.length) say(`waiting for your approval (portal → Approvals): ${r.proposals.map(show).join('; ')}`, '', '  ');
      }
    } catch (e) { say(`✗ ${redact(e.message || String(e))}`); }
    prompt();
  }
  rl.close();
  return 0;
}

module.exports = { run, wrap, statusLines, HELP };
