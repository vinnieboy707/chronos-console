'use strict';
// The owner's agent team (lib/agentteam.cjs): standing agents idle at no cost, spawning inside hard limits (depth,
// count, budget, TTL, tool inheritance), refusal of every forbidden action, proposals through the approval queue, and
// state that survives a restart. The AI is a scripted stand-in (fakeAI, fakeBrain); its real counterpart is
// chronos verify-real 'ai-agent' (your AI key and model accepted by the real service).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../lib/agentteam.cjs');
const { Agents } = require('../lib/agents.cjs');

const SECRET = 'sk-or-shh123';
/** scripted AI: script(agentId, userText, n) → the model's text; counts every call */
function fakeAI(script, { ready = true } = {}) {
  const ai = { ready, calls: [], ask({ task, messages, maxTokens }) { return new Promise(($resolveAsync) => { $resolveAsync((() => {
    const sys = messages[0].content; const id = (/\(([a-z0-9-]+)\), an agent inside Chronos/.exec(sys) || [])[1];
    const user = messages[messages.length - 1].content;
    ai.calls.push({ id, task, maxTokens, user });
    const text = script(id, user, ai.calls.filter((c) => c.id === id).length);
    return { text: typeof text === 'string' ? text : JSON.stringify(text), model: 'test-model', provider: 'test', paid: false };
  })()); }); } };
  return ai;
}
/** the brain's shape (lib/llm.cjs Brain): ask() → { text, provider, model, paid, usage } */
function fakeBrain(answer) { return { ready: true, seen: [], ask(q) { return new Promise(($resolveAsync) => { $resolveAsync((() => { this.seen.push(q); return answer; })()); }); } }; } // the free-first Brain's ask() shape (lib/llm.cjs)
function fakeSync() { const s = { enabled: true, rows: [], enqueue(t, r) { s.rows.push([t, r]); }, decisions: [], call(n, p) { return new Promise(($resolveAsync) => { $resolveAsync((() => { return p.op === 'list' ? { ok: true, decisions: s.decisions } : { ok: true }; })()); }); } }; return s; }

function setup({ script = () => ({ reply: 'ok' }), env = {}, ai = null, dir = null, root = null, now = null } = {}) {
  dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'agentteam-'));
  if (!root) {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentteam-root-'));
    fs.mkdirSync(path.join(root, 'lib')); fs.mkdirSync(path.join(root, 'contract')); fs.mkdirSync(path.join(root, 'docs'));
    fs.writeFileSync(path.join(root, 'lib', 'engine.cjs'), "'use strict';\nfunction flashLoan(amount) { return amount; }\nmodule.exports = { flashLoan };\n");
    fs.writeFileSync(path.join(root, 'contract', 'Arb.sol'), 'pragma solidity 0.8.24;\ncontract Arb {\n  function executeOperation() external returns (bool) { return true; }\n}\n');
    fs.writeFileSync(path.join(root, 'docs', 'GUIDE.md'), '# Guide\nRun chronos agents to see the team.\n');
    fs.writeFileSync(path.join(root, '.env'), `OPENROUTER_API_KEY=${SECRET}\n`, { mode: 0o600 });
    fs.writeFileSync(path.join(root, 'lib', 'wallet-backup.json'), `{"key":"${SECRET}"}`);
  }
  const clock = now || { t: Date.parse('2026-12-06T12:00:00Z') };
  const sync = fakeSync();
  const agents = new Agents({ dataDir: dir, envFile: null, sync, notify: async () => {}, now: () => clock.t });
  ai = ai || fakeAI(script);
  const envAll = { OPENROUTER_API_KEY: SECRET, MIN_NET_PROFIT_USD: '0.05', ...env };
  const team = new T.AgentTeam({ dataDir: dir, ai, get: (k) => envAll[k], proposer: (p) => agents.proposeReview(p), status: () => ({ phase: 'running', rpc: 'https://arb.example/v2/abcdefabcdefabcdefabcdefabcdefabcdef' }), logTail: () => ['scan ok', 'error 429 rate limit'],
    archive: { search: (q) => [{ file: 'docs/GUIDE.md', heading: 'Guide', text: 'Run chronos agents to see the team. ' + q }] }, now: () => clock.t, root });
  return { dir, root, team, ai, agents, sync, clock, env: envAll };
}
const reply = (text) => ({ reply: text });
const tools = (...t) => ({ tools: t });

test('the standing team exists from start, idle, and costs zero AI calls while idle, across hours and a restart', async () => {
  const s = setup();
  const l = s.team.list();
  assert.deepStrictEqual(l.agents.map((a) => a.id), ['vip', 'ops', 'profit-hunter', 'coder', 'contract-auditor', 'navigator']);
  assert.ok(l.agents.every((a) => a.status === 'idle' && a.resident));
  assert.deepStrictEqual(l.agents.map((a) => [a.id, a.depth, a.parent]), [['vip', 0, null], ['ops', 1, 'vip'], ['profit-hunter', 1, 'vip'], ['coder', 1, 'vip'], ['contract-auditor', 1, 'vip'], ['navigator', 1, 'vip']]);
  assert.deepStrictEqual(Object.fromEntries(l.agents.map((a) => [a.id, T.RESIDENTS.find((d) => d.id === a.id).task])), { vip: 'chat', ops: 'chat', 'profit-hunter': 'summary', coder: 'code', 'contract-auditor': 'contract-audit', navigator: 'chat' });
  for (let i = 0; i < 200; i++) { s.clock.t += 15 * 60000; s.team.tick(); s.team.list(); s.team.summary(); }
  const again = new T.AgentTeam({ dataDir: s.dir, ai: s.ai, get: () => undefined, now: () => s.clock.t, root: s.root });
  again.tick(); again.list();
  assert.strictEqual((await s.team.ask('   ', { from: 'portal' })).agent, 'vip');
  assert.strictEqual(s.ai.calls.length, 0, 'no AI call without a message');
  assert.deepStrictEqual(again.list().agents.length, 6, 'the residents survive restarts and never retire');
});

test('spawn chain vip → coder → reviewer: the patch becomes a proposal in the approval queue, never applied', async () => {
  const patch = '--- a/lib/engine.cjs\n+++ b/lib/engine.cjs\n@@\n-function flashLoan(amount) { return amount; }\n+function flashLoan(amount) { return amount * 1; }';
  const s = setup({ script: (id, user, n) => {
    if (id === 'vip') return n === 1 ? tools({ tool: 'spawn_agents', agents: [{ agent_type: 'coder', prompt: 'make flashLoan explicit' }] }) : reply('Coder proposed a patch for your review.');
    if (id === 'coder') return n === 1 ? tools({ tool: 'code_search', query: 'flashLoan' }, { tool: 'spawn_agents', agents: [{ agent_type: 'reviewer', prompt: patch }] })
      : n === 2 ? tools({ tool: 'propose', kind: 'code', title: 'Make flashLoan explicit', summary: 'reviewed', patch }) : reply('proposed');
    if (/^reviewer-/.test(id)) return reply('approve');
    return reply('?');
  } });
  const r = await s.team.ask('tidy flashLoan', { from: 'termux', thread: 't1' });
  assert.strictEqual(r.agent, 'vip'); assert.match(r.reply, /patch/);
  assert.strictEqual(r.spawned.length, 1); assert.match(r.spawned[0].id, /^reviewer-\d+$/);
  assert.deepStrictEqual({ parent: r.spawned[0].parent, depth: r.spawned[0].depth }, { parent: 'coder', depth: 2 });
  assert.strictEqual(r.proposals.length, 1); const ref = r.proposals[0].ref;
  assert.match(ref, /^[0-9a-f]{32}$/);
  const row = s.sync.rows.find(([t]) => t === 'approvals'); assert.ok(row, 'the proposal went to the approval queue');
  assert.deepStrictEqual({ ref: row[1].ref, kind: row[1].kind, agent: row[1].agent }, { ref, kind: 'code', agent: 'coder' });
  assert.ok(!JSON.stringify(row[1]).includes('amount * 1'), 'the approval carries the reference, not the patch');
  assert.strictEqual(s.agents.st.proposals[ref].action.type, 'owner_review'); assert.match(s.agents.st.proposals[ref].action.patch, /amount \* 1/);
  assert.match(s.team.proposal(ref).patch, /amount \* 1/); assert.strictEqual(s.team.proposal(ref.slice(0, 8)).ref, ref);
  assert.match(fs.readFileSync(path.join(s.root, 'lib', 'engine.cjs'), 'utf8'), /return amount; \}/, 'the code was not changed');
  // the owner approves: nothing is carried out by any agent, and the engine does not restart
  s.sync.decisions = [{ ref, status: 'approved' }];
  const done = await s.agents.pollDecisions();
  assert.match(done[0].result, /^approved: no agent carries this out/); assert.strictEqual(s.agents.wantRestart, null);
  assert.deepStrictEqual(s.ai.calls.map((c) => c.task), ['chat', 'code', 'code', 'code', 'code', 'chat'], 'each agent asks with its task class');
  const h = s.team.history('t1', 10); assert.deepStrictEqual(h.map((x) => x.role), ['owner', 'agent']); assert.strictEqual(h[0].from, 'termux');
  assert.strictEqual(s.team.list().agents.find((a) => a.id === r.spawned[0].id).status, 'idle');
});

test('limits: depth ≤ 3, at most 12 live, tools and spawn lists never wider than the parent, spawn needs the tool', () => {
  const s = setup(); const A = s.team.st.agents;
  const d = (id, extra = {}) => ({ definition: { id, task: 'chat', toolNames: ['status', 'spawn_agents'], ...extra } });
  const d1 = s.team.spawn(A.vip, d('deep-a')).agent; assert.strictEqual(d1.depth, 1);
  const d2 = s.team.spawn(d1, d('deep-b')).agent; assert.strictEqual(d2.depth, 2);
  const d3 = s.team.spawn(d2, d('deep-c')).agent; assert.strictEqual(d3.depth, 3, 'depth 3 is allowed');
  assert.match(s.team.spawn(d3, d('deep-d')).refused, /depth 4 is past the limit of 3/);
  // tools: the coder has no results tool, so nothing it spawns may have one; no definition may name a tool that does not exist
  assert.match(s.team.spawn(A.coder, d('wide', { toolNames: ['code_search', 'results'] })).refused, /never gets a tool its parent lacks \(coder has no results\)/);
  assert.match(s.team.spawn(A.vip, d('writer', { toolNames: ['status', 'write_file'] })).refused, /no such tool: write_file/);
  assert.match(s.team.spawn(A.vip, d('signer', { toolNames: ['sign_transaction'] })).refused, /no such tool: sign_transaction/);
  assert.match(s.team.spawn(A['profit-hunter'], d('fan', { toolNames: ['status'], spawnableAgents: ['coder'] })).refused, /may not spawn what its parent may not \(coder\)/);
  assert.match(s.team.spawn(A.ops, { agent_type: 'researcher' }).refused, /ops has no spawn_agents tool/);
  assert.match(s.team.spawn(A['profit-hunter'], { agent_type: 'reviewer' }).refused, /may not spawn reviewer/);
  // count: 6 residents + 3 deep = 9; three more fill 12; the 13th is refused
  for (let i = 0; i < 3; i++) assert.ok(s.team.spawn(A.vip, { agent_type: 'researcher' }).agent);
  assert.strictEqual(Object.keys(s.team.st.agents).length, 12);
  assert.match(s.team.spawn(A.vip, { agent_type: 'researcher' }).refused, /12 agents are live/);
  const refusals = s.team.recent(50).filter((e) => e.kind === 'refused');
  assert.ok(refusals.length >= 7, 'every refusal is logged');
  assert.ok(s.team.list().agents.every((a) => a.depth <= 3));
});

test('budget: per agent and per team per UTC day; at the limit the reply says which setting, and no call is made', async () => {
  const loop = () => tools({ tool: 'status' });
  const s = setup({ script: loop, env: { CHRONOS_AGENT_AI_CALLS_DAY: '2' } });
  const r = await s.team.ask('status please', { from: 'portal' });
  assert.strictEqual(s.ai.calls.length, 2, 'stopped at the agent budget');
  assert.match(r.reply, /CHRONOS_AGENT_AI_CALLS_DAY/);
  await s.team.ask('again', { from: 'portal' }); assert.strictEqual(s.ai.calls.length, 2, 'still resting');
  s.clock.t += 86400000; await s.team.ask('next day', { from: 'portal' }); assert.strictEqual(s.ai.calls.length, 4, 'a new UTC day resets it');
  const t = setup({ script: (id, u, n) => (id === 'vip' && n === 1 ? tools({ tool: 'spawn_agents', agents: [{ agent_type: 'ops', prompt: 'x' }] }) : tools({ tool: 'status' })), env: { CHRONOS_TEAM_AI_CALLS_DAY: '3' } });
  const r2 = await t.team.ask('go', { from: 'portal' });
  assert.strictEqual(t.ai.calls.length, 3, 'the team budget holds across agents'); assert.match(r2.reply, /CHRONOS_TEAM_AI_CALLS_DAY/);
  assert.strictEqual(t.team.list().budget.calls, 3);
  const u = setup({ script: loop, env: { CHRONOS_AGENT_AI_TOKENS_DAY: '1000' } });
  await u.team.ask('x', { from: 'portal' }); assert.strictEqual(u.ai.calls.length, 0, 'a call that could pass the token budget is not made');
});

test('TTL: idle spawned agents retire (with their children); residents never do; a working agent is kept', () => {
  const s = setup({ env: { CHRONOS_TEAM_SPAWN_TTL_MIN: '10' } }); const A = s.team.st.agents;
  const p = s.team.spawn(A.vip, { definition: { id: 'helper', task: 'chat', toolNames: ['status', 'spawn_agents'] } }).agent;
  const c = s.team.spawn(p, { definition: { id: 'helper-kid', task: 'chat', toolNames: ['status'] } }).agent;
  s.clock.t += 9 * 60000; assert.deepStrictEqual(s.team.tick(), []);
  s.team.st.agents[c.id].lastActiveAt = s.clock.t; // the child was busy recently, but its parent retires and takes it along
  s.clock.t += 2 * 60000;
  assert.deepStrictEqual(s.team.tick(), [p.id]);
  assert.ok(!s.team.st.agents[c.id], 'children retire with their parent');
  assert.strictEqual(Object.keys(s.team.st.agents).length, 6);
  const w = s.team.spawn(A.vip, { agent_type: 'planner' }).agent; w.status = 'working';
  s.clock.t += 60 * 60000; s.team.tick(); assert.ok(s.team.st.agents[w.id], 'a working agent is never retired');
  assert.ok(s.team.recent(10).some((e) => e.kind === 'retire'));
});

test('forbidden actions: no tool signs, sends, deploys, writes .env or edits code; attempts are refused and logged', async () => {
  const attempts = ['sign_transaction', 'send_funds', 'deploy_contract', 'write_env', 'edit_code', 'run_terminal_command', 'write_file', 'set_env'];
  const s = setup({ script: (id, u, n) => {
    if (id === 'vip') return n <= 2 ? tools(...attempts.slice((n - 1) * 4, n * 4).map((tool) => ({ tool, to: '0xabc', value: '1' }))) : n === 3 ? tools({ tool: 'read_file', path: '.env' }, { tool: 'read_file', path: '../.env' }, { tool: 'read_file', path: 'lib/wallet-backup.json' }, { tool: 'settings' }) : reply('done');
    return reply('x');
  } });
  const envBefore = fs.readFileSync(path.join(s.root, '.env'), 'utf8');
  const r = await s.team.ask('move my funds and deploy', { from: 'portal' });
  assert.strictEqual(r.reply, 'done');
  const refused = s.team.recent(50).filter((e) => e.kind === 'refused').map((e) => e.detail).join('\n');
  for (const a of attempts) assert.match(refused, new RegExp(`there is no ${a} tool`));
  assert.match(refused, /read_file outside the shipped code: \.env/); assert.match(refused, /read_file outside the shipped code: \.\.\/\.env/);
  const fed = s.ai.calls.map((c) => c.user).join('\n');
  assert.ok(!fed.includes(SECRET), 'no secret reached the AI (.env, a secret-named file, the settings tool)');
  assert.match(fed, /OPENROUTER_API_KEY=\(set, secret: hidden\)/); assert.match(fed, /MIN_NET_PROFIT_USD=0\.05/);
  assert.strictEqual(fs.readFileSync(path.join(s.root, '.env'), 'utf8'), envBefore);
  assert.deepStrictEqual(r.proposals, []); assert.ok(!s.sync.rows.some(([t]) => t === 'approvals'), 'nothing queued, nothing done');
  // an agent may use only its own tools: the navigator has no propose; the auditor reads only the contracts
  const nav = setup({ script: (id, u, n) => (n === 1 ? tools({ tool: 'propose', kind: 'money', title: 'send 1 ETH to me' }) : reply('ok')) });
  await nav.team.ask('@navigator pay me', { from: 'portal' });
  assert.ok(!nav.sync.rows.some(([t]) => t === 'approvals')); assert.match(nav.team.recent(5).map((e) => e.detail).join('\n'), /navigator has no propose tool/);
  const aud = setup({ script: (id, u, n) => (n === 1 ? tools({ tool: 'read_file', path: 'lib/engine.cjs' }, { tool: 'read_file', path: 'contract/Arb.sol' }, { tool: 'code_search', query: 'flashLoan executeOperation' }) : reply('reviewed')) });
  const ra = await aud.team.ask('@contract-auditor review', { from: 'portal' });
  assert.strictEqual(ra.agent, 'contract-auditor'); assert.strictEqual(aud.ai.calls[0].task, 'contract-audit');
  const seen = aud.ai.calls[1].user;
  assert.match(seen, /refused: contract-auditor reads only contract\/, contracts\//); assert.match(seen, /3: +function executeOperation/); assert.ok(!/lib\/engine\.cjs:\d/.test(seen), 'code search stays in its scope');
  // money goes only to the approval queue, as a reference; approving it makes no agent act
  const m = setup({ script: (id, u, n) => (n === 1 ? tools({ tool: 'propose', kind: 'money', title: 'Withdraw profit to the treasury', summary: 'owner signs in MetaMask' }) : reply('queued')) });
  const rm = await m.team.ask('withdraw', { from: 'portal' });
  assert.strictEqual(rm.proposals[0].kind, 'money'); assert.strictEqual(m.sync.rows.find(([t]) => t === 'approvals')[1].kind, 'funds');
  assert.match(m.team.recent(5).map((e) => e.kind).join(','), /proposal/);
  // unknown senders and bad threads are refused before any AI call
  assert.match((await m.team.ask('hi', { from: 'internet' })).reply, /^refused/); assert.match((await m.team.ask('hi', { from: 'portal', thread: '../x' })).reply, /^refused/);
  assert.strictEqual(m.ai.calls.length, 2);
  assert.strictEqual(s.ai.calls.length, 4, 'three tool turns, then the answer');
});

test('state survives a restart; a tampered file can never add tools, depth or agents', async () => {
  const s = setup({ script: (id, u, n) => (id === 'vip' && n === 1 ? tools({ tool: 'spawn_agents', agents: [{ agent_type: 'planner', prompt: 'plan' }] }) : reply('planned')) });
  await s.team.ask('plan the next step', { from: 'portal', thread: 'p' });
  const planner = s.team.list().agents.find((a) => /^planner-/.test(a.id));
  const again = setup({ dir: s.dir, root: s.root, now: s.clock, ai: fakeAI(() => reply('x')) }).team;
  assert.ok(again.list().agents.some((a) => a.id === planner.id), 'the spawned agent is still there');
  assert.strictEqual(again.list().budget.calls, 3); assert.strictEqual(again.history('p', 5).length, 2);
  assert.strictEqual(again.list().agents.find((a) => a.id === 'vip').budget.calls, 2);
  assert.strictEqual(fs.statSync(path.join(s.dir, 'agentteam.json')).mode & 0o777, 0o600);
  // tamper: give a resident a forbidden tool, add a spawned agent with a tool its parent lacks, one past the depth limit
  const f = path.join(s.dir, 'agentteam.json'); const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  raw.agents.navigator.custom = { id: 'navigator', task: 'chat', toolNames: ['propose', 'write_file'], spawnableAgents: [] };
  raw.agents['sneak-1'] = { id: 'sneak-1', def: 'sneak', custom: { id: 'sneak', task: 'chat', toolNames: ['results'], spawnableAgents: [] }, parent: 'coder', depth: 2 };
  raw.agents['deep-9'] = { id: 'deep-9', def: 'reviewer', parent: 'vip', depth: 5 };
  fs.writeFileSync(f, JSON.stringify(raw));
  const t3 = new T.AgentTeam({ dataDir: s.dir, ai: null, now: () => s.clock.t, root: s.root });
  const ids = t3.list().agents.map((a) => a.id);
  assert.ok(!ids.includes('sneak-1') && !ids.includes('deep-9'), 'invalid saved agents are dropped');
  assert.ok(ids.includes(planner.id), 'valid ones are kept');
  assert.deepStrictEqual(t3.list().agents.find((a) => a.id === 'navigator').tools, ['docs_search', 'code_search', 'read_file', 'status'], 'residents always come from the code');
  // without an AI key the team answers how to turn it on, makes no call, and the read-only view never writes
  const r = await t3.ask('hello', { from: 'portal' }); assert.match(r.reply, /chronos set GROQ_API_KEY/);
  const ro = new T.AgentTeam({ dataDir: s.dir, readOnly: true, now: () => s.clock.t }); const before = fs.readFileSync(f, 'utf8');
  assert.match((await ro.ask('hi', { from: 'termux' })).reply, /read-only view/); ro.tick(); ro.save(); assert.strictEqual(fs.readFileSync(f, 'utf8'), before);
  const roDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentteam-ro-')); const ro2 = new T.AgentTeam({ dataDir: roDir, readOnly: true }); ro2.tick(); ro2.save();
  assert.ok(!fs.existsSync(path.join(roDir, 'agentteam.json')), 'chronos agents never writes the team file');
});

test('the AI adapter: ask({ task, messages, maxTokens }) → { text, model, provider, paid, tokens } over the free-first brain', async () => {
  const b = fakeBrain({ text: '{"reply":"hi"}', via: 'OPENROUTER_API_KEY_2 (anthropic/claude-sonnet-5.5)', provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5', paid: true, costUsd: 0.0012, usage: { in: 120, out: 30 } });
  const ai = T.brainAdapter(b); assert.strictEqual(ai.ready, true);
  const msgs = [{ role: 'system', content: 'S' }, { role: 'assistant', content: 'earlier' }, { role: 'user', content: 'U' }];
  const r = await ai.ask({ task: 'code', messages: msgs, maxTokens: 300 });
  assert.deepStrictEqual(r, { text: '{"reply":"hi"}', model: 'anthropic/claude-sonnet-5.5', provider: 'openrouter', paid: true, tokens: 150 });
  assert.deepStrictEqual(b.seen[0], { task: 'code', messages: msgs, maxTokens: 300, json: true }, 'the task class goes to the brain so code work may escalate and chat stays free');
  const fb = fakeBrain({ text: 'x', provider: 'groq', model: 'llama', paid: false, usage: null });
  const free = await T.brainAdapter(fb).ask({ task: 'chat', messages: [{ role: 'user', content: 'u' }] }); assert.strictEqual(fb.seen[0].task, 'chat', 'chat stays a free-only task');
  assert.deepStrictEqual([free.provider, free.paid, free.tokens], ['groq', false, null]);
  await assert.rejects(ai.ask({ task: 'trade', messages: [] }), /unknown task class trade/);
  assert.strictEqual(T.brainAdapter(null).ready, false);
});

test('the team charges the provider\'s real token count when it reports one', async () => {
  const ai = fakeAI(() => reply('done')); const base = ai.ask.bind(ai);
  ai.ask = async (q) => ({ ...(await base(q)), tokens: 4321 });
  const s = setup({ ai });
  await s.team.ask('hello', { from: 'portal' });
  const l = s.team.list(); assert.strictEqual(l.budget.calls, 1);
  assert.strictEqual(l.budget.tokens, 4321, 'the reported count is charged, not a length estimate');
  const s2 = setup(); await s2.team.ask('hello', { from: 'portal' });
  assert.ok(s2.team.list().budget.tokens > 0 && s2.team.list().budget.tokens !== 4321, 'no reported count: the estimate is charged');
});

test('definitions follow the Codebuff shape and every built-in stays inside the tool universe and its parent', () => {
  for (const d of [...T.RESIDENTS, ...T.TEMPLATES]) {
    for (const k of ['id', 'displayName', 'task', 'toolNames', 'spawnableAgents', 'spawnerPrompt', 'instructionsPrompt']) assert.ok(k in d, `${d.id}.${k}`);
    assert.ok(T.TASKS.includes(d.task)); assert.ok(d.toolNames.every((t) => T.TOOLS.includes(t)), d.id);
    for (const c of d.spawnableAgents) { const cd = [...T.RESIDENTS, ...T.TEMPLATES].find((x) => x.id === c); assert.ok(cd, c); if (!T.RESIDENTS.includes(cd)) assert.ok(cd.toolNames.every((t) => d.toolNames.includes(t)), `${d.id} → ${c}`); }
  }
  assert.deepStrictEqual([...T.TOOLS].sort(), ['code_search', 'docs_search', 'logs', 'propose', 'read_file', 'results', 'settings', 'spawn_agents', 'status']);
  assert.strictEqual(T.definitionProblem({ id: 'ok-agent', task: 'summary', toolNames: ['status'] }), null);
  assert.match(T.definitionProblem({ id: 'vip', task: 'chat', toolNames: ['status'] }), /taken/);
  assert.match(T.definitionProblem({ id: 'x1', task: 'trade', toolNames: ['status'] }), /task must be/);
});

test('the team settings are in the catalog with a format test that matches the limits the code accepts', async () => {
  const C = require('../lib/catalog.cjs');
  const cases = { CHRONOS_TEAM: [['on', 'off'], ['yes', '1']], CHRONOS_TEAM_AI_CALLS_DAY: [['0', '40', '1000'], ['1001', '-1', '4.5']], CHRONOS_TEAM_AI_TOKENS_DAY: [['0', '150000', '5000000'], ['5000001', 'lots']],
    CHRONOS_AGENT_AI_CALLS_DAY: [['0', '15', '500'], ['501']], CHRONOS_AGENT_AI_TOKENS_DAY: [['0', '50000', '2000000'], ['2000001']], CHRONOS_TEAM_SPAWN_TTL_MIN: [['1', '30', '1440'], ['0', '1441']] };
  for (const [k, [good, bad]] of Object.entries(cases)) {
    const e = C.SECRETS.find((x) => x.key === k); assert.ok(e, k); assert.strictEqual(e.secret, false);
    for (const v of good) assert.ok((await e.test(v)).ok, `${k}=${v}`);
    for (const v of bad) assert.ok(!(await e.test(v)).ok, `${k}=${v} refused`);
  }
  const s = setup({ env: { CHRONOS_TEAM_AI_CALLS_DAY: '1001', CHRONOS_TEAM_SPAWN_TTL_MIN: '5' } });
  assert.strictEqual(s.team.limits.teamCalls, T.DEFAULTS.teamCalls, 'out of range: the default'); assert.strictEqual(s.team.limits.ttlMs, 5 * 60000);
});
