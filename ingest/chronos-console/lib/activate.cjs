// PURPOSE: Activate module or file in chronos-console.
'use strict';
// ACTIVATE — the domino ramp: the ordered activation of the code that already exists, one domino at a time. Each domino
// carries its own trigger (the exact command that turns it on), its preflight (a read-only check, so nothing is switched
// on twice), the failure signatures it can actually meet and the resolution for each, and the evidence it is done.
//
// Three rules hold without exception:
//   * a preflight reads: files, names, paths, and at most an injected probe. Nothing here signs, sends or moves money,
//     so there is no path in this module that could.
//   * a domino that refuses stops the ones behind it (they are marked waiting, never done), and when the caller asks to
//     keep going, a failed domino is skipped together with everything that depends on it — never faked as activated.
//   * a refusal is never swallowed: it is named with its cause and the command that resolves it, written to telemetry,
//     and returned so the caller can exit non-zero.
//
// The visible noun is "domino", not "stage": VOCABULARY.md §20 pins stage to the 7-rung profit ladder and step to the
// 8-milestone road, and a third ladder borrowing either word is a defect. Internally the ids stay stable for callers.
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('./telemetry.cjs');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.CHRONOS_DATA_DIR || path.join(ROOT, 'data');

const stateFile = (dataDir = DATA) => path.join(dataDir, 'activation.json');
const venuesFile = (ctx = {}) => String((ctx.get && ctx.get('CHRONOS_VENUES_FILE')) || process.env.CHRONOS_VENUES_FILE || path.join(ROOT, 'venues.json'));

const good = (detail, extra = {}) => ({ ok: true, detail, ...extra });
const bad = (detail, fix, extra = {}) => ({ ok: false, detail, fix, ...extra });

/** read + parse one file without throwing: a missing file and a broken one are different answers, and both are named */
function readJsonFile(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { return e.code === 'ENOENT' ? { missing: true, why: `no such file: ${file}` } : { error: `cannot read ${file}: ${e.message}` }; }
  try { return { value: JSON.parse(raw) }; }
  catch (e) { return { error: `${file} is not readable JSON: ${e.message}` }; }
}

const isAddress = (v) => /^0x[0-9a-fA-F]{40}$/.test(String(v || '').trim());
const hostOf = (url) => { try { return new URL(String(url)).hostname; } catch (_) { return 'the url set'; } };
const writable = (dir) => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch (_) { return false; } };
// a folder that does not exist yet and a folder that cannot be written are two different answers, and the second one is
// the only one that is a failure: the console creates its data folder on the first run
const dirState = (dir) => {
  try { if (!fs.statSync(dir).isDirectory()) return 'not-a-folder'; }
  catch (e) { return e.code === 'ENOENT' ? 'missing' : 'unreadable'; }
  return writable(dir) ? 'writable' : 'read-only';
};

/**
 * The ramp, in the order a run needs it: what the console can do with no key at all first, then the node, then the
 * things that need a node, and the owner-held credentials last — a credential that is missing must never hold back a
 * domino that does not use it.
 */
const STAGES = [
  {
    id: 'files',
    title: 'the console can read its own files',
    why: 'the venue registry and the contract ABI are what every quote and every call is built from; a file that does not parse stops the ramp before a chain is touched',
    dependsOn: [],
    trigger: 'chronos doctor',
    async verify(ctx) {
      const v = readJsonFile(venuesFile(ctx));
      if (v.missing) return bad(v.why, 'reinstall: sh go.sh', { ownerOnly: true });
      if (v.error) return bad(v.error, 'reinstall: sh go.sh', { ownerOnly: true });
      const list = v.value && Array.isArray(v.value.venues) ? v.value.venues : null;
      if (!list) return bad('venues.json has no venues array', 'reinstall: sh go.sh', { ownerOnly: true });
      const abi = readJsonFile(path.join(ROOT, 'contract_abi.json'));
      if (abi.missing || abi.error) return bad(abi.why || abi.error, 'reinstall: sh go.sh', { ownerOnly: true });
      return good(`${list.length} venues and the contract ABI parse`);
    },
  },
  {
    id: 'settings',
    title: 'settings on this device are well-formed',
    why: 'a value the registry rejects fails later as a wrong number instead of a wrong setting; this is the preflight that catches it first',
    dependsOn: ['files'],
    trigger: 'chronos env',
    async verify(ctx) {
      const EP = require('./envprofile.cjs');
      const c = EP.check(ctx.get);
      if (c.malformed.length) {
        return bad(`${c.malformed.length} name(s) set to a value the registry rejects: ${c.malformed.map((m) => m.key).join(', ')}`, `chronos set ${c.malformed[0].key}`, { ownerOnly: true });
      }
      if (!ctx.envFile && !String(ctx.get('ARB_RPC_URL') || '').trim() && !String(ctx.get('SUPABASE_URL') || '').trim()) {
        return bad('no .env on this device and no setting in the shell', 'chronos setup', { ownerOnly: true });
      }
      const note = c.missing.length ? `; ${c.missing.length} at a level a send needs (${c.missing.slice(0, 3).map((m) => m.key).join(', ')}${c.missing.length > 3 ? ', ...' : ''})` : '';
      return good(`${c.set} of ${c.total} names set${note}`);
    },
  },
  {
    id: 'node',
    title: 'a node answers for Arbitrum One',
    why: 'every scan, simulation and send goes through this url; a keyless public endpoint is a witness, not a sender',
    dependsOn: ['settings'],
    trigger: 'chronos set ARB_RPC_URL',
    async verify(ctx) {
      const url = String(ctx.get('ARB_RPC_URL') || ctx.get('ARBITRUM_RPC_URL') || '').trim();
      if (!url) return bad('no node is set: ARB_RPC_URL is empty', 'chronos set ARB_RPC_URL', { ownerOnly: true });
      if (!/^https:\/\//.test(url)) return bad('ARB_RPC_URL is not an https url', 'chronos set ARB_RPC_URL', { ownerOnly: true });
      if (typeof ctx.probe === 'function') {
        const p = await ctx.probe('chain', { url });
        if (!p || !p.ok) return bad(`the node refused: ${(p && p.detail) || 'no answer'}`, 'chronos chains --verify', { ownerOnly: false });
        return good(`chain 42161 answered by ${hostOf(url)}`);
      }
      return good(`node url set (${hostOf(url)}); this run did not ask the chain, so the id is unproven here`);
    },
  },
  {
    id: 'venues',
    title: 'the venue registry is executable',
    why: 'a venue with no factory or no router can be quoted and never traded; the count below is what the contract can actually call',
    dependsOn: ['files'],
    trigger: 'chronos audit',
    async verify(ctx) {
      const v = readJsonFile(venuesFile(ctx));
      if (v.missing || v.error) return bad(v.why || v.error, 'reinstall: sh go.sh', { ownerOnly: true });
      const list = (v.value && Array.isArray(v.value.venues)) ? v.value.venues : [];
      const executable = list.filter((x) => x && x.executable && x.router);
      const curve = list.filter((x) => x && x.kind === 'curve' && Array.isArray(x.pools) && x.pools.length);
      if (!executable.length && !curve.length) return bad('no venue in venues.json is executable', 'chronos audit', { ownerOnly: true });
      return good(`${executable.length} executable venue(s)${curve.length ? ` and ${curve.length} Curve venue(s) with pools` : ''} of ${list.length}`);
    },
  },
  {
    id: 'simulation',
    title: 'a scan can run and write its own numbers',
    why: 'the scanner is the first domino that spends a provider request, so it is the first one that needs a node, a venue and a writable data folder',
    dependsOn: ['node', 'venues'],
    trigger: 'chronos scan',
    async verify(ctx) {
      const dir = ctx.dataDir || DATA;
      const state = dirState(dir);
      if (state === 'missing') return bad(`the data folder does not exist yet: ${dir}`, `mkdir -p ${dir}`, { ownerOnly: false });
      if (state === 'not-a-folder') return bad(`the data path is a file, not a folder: ${dir}`, `mv ${dir} ${dir}.bak`, { ownerOnly: true });
      if (state !== 'writable') return bad(`the data folder is not writable: ${dir}`, `chmod u+w ${dir}`, { ownerOnly: true });
      const v = readJsonFile(venuesFile(ctx));
      const list = (v.value && Array.isArray(v.value.venues)) ? v.value.venues : [];
      const executable = list.filter((x) => x && x.executable && x.router).length;
      return good(`a scan can run: ${executable} executable venue(s), data folder writable`);
    },
  },
  {
    id: 'contract',
    title: 'the trading contract has an address',
    why: 'the console simulates every route without it, but no call can be encoded until this address exists',
    dependsOn: ['simulation'],
    trigger: 'chronos deploy --plan',
    async verify(ctx) {
      const addr = String(ctx.get('CHRONOS_FLASH_ARB_ADDRESS') || ctx.get('CONTRACT_ADDRESS') || '').trim();
      if (!addr) return bad('CHRONOS_FLASH_ARB_ADDRESS is not set: nothing can be called or encoded', 'chronos deploy --plan', { ownerOnly: true });
      if (!isAddress(addr)) return bad(`CHRONOS_FLASH_ARB_ADDRESS is not an address: ${addr.slice(0, 12)}...`, 'chronos set CHRONOS_FLASH_ARB_ADDRESS', { ownerOnly: true });
      if (typeof ctx.probe === 'function') {
        const p = await ctx.probe('code', { address: addr });
        if (!p || !p.ok) return bad(`no code at ${addr}: ${(p && p.detail) || 'the node returned 0x'}`, 'chronos deploy --plan', { ownerOnly: true });
        return good(`contract at ${addr} has code (${p.detail || 'probed'})`);
      }
      return good(`contract address set (${addr}); this run did not ask for its code`);
    },
  },
  {
    id: 'executor',
    title: 'the executor that signs is on this device',
    why: 'the engine can only send through an executor it holds; without it every route stops at the last domino',
    dependsOn: ['contract'],
    trigger: 'chronos executor status',
    async verify(ctx) {
      const addr = String(ctx.get('CHRONOS_EXECUTOR_ADDRESS') || '').trim();
      if (addr && isAddress(addr)) return good(`executor address set (${addr})`);
      if (addr) return bad(`CHRONOS_EXECUTOR_ADDRESS is not an address: ${addr.slice(0, 12)}...`, 'chronos executor import', { ownerOnly: true });
      let keystore = null;
      const dir = ctx.dataDir || DATA;
      const state = dirState(dir);
      if (state === 'missing') return bad(`the data folder does not exist yet, so no keystore can be read: ${dir}`, `mkdir -p ${dir}`, { ownerOnly: false });
      if (state !== 'writable') return bad(`the data folder cannot be read: ${dir} (${state})`, `chmod u+w ${dir}`, { ownerOnly: true });
      try { keystore = fs.readdirSync(dir).find((f) => /keystore.*\.json$/i.test(f)) || null; }
      catch (e) { return bad(`cannot list the data folder: ${e.message}`, `chmod u+w ${dir}`, { ownerOnly: true }); }
      if (keystore) return good(`encrypted keystore present (${keystore}); no address is published until it is unlocked`);
      return bad('no executor: CHRONOS_EXECUTOR_ADDRESS is empty and the data folder holds no keystore', 'chronos executor import', { ownerOnly: true });
    },
  },
  {
    id: 'state',
    title: 'the database the cloud reads is connected',
    why: 'the portal, the reports and the monitor read this project; without it the cloud engine has nothing to read',
    dependsOn: ['settings'],
    trigger: 'chronos set SUPABASE_URL',
    async verify(ctx) {
      const url = String(ctx.get('SUPABASE_URL') || '').trim();
      const key = String(ctx.get('SUPABASE_SECRET_KEY') || ctx.get('SUPABASE_SERVICE_KEY') || '').trim();
      if (!url && !key) return bad('SUPABASE_URL and SUPABASE_SERVICE_KEY are both empty', 'chronos set SUPABASE_URL', { ownerOnly: true });
      if (!url) return bad('SUPABASE_URL is empty', 'chronos set SUPABASE_URL', { ownerOnly: true });
      if (!key) return bad('SUPABASE_SERVICE_KEY is empty', 'chronos set SUPABASE_SERVICE_KEY', { ownerOnly: true });
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url.replace(/\/+$/, ''))) return bad('SUPABASE_URL is not a project url', 'chronos set SUPABASE_URL', { ownerOnly: true });
      return good(`project ${hostOf(url)} connected`);
    },
  },
  {
    id: 'monitor',
    title: 'the monitor tables exist',
    why: 'the monitor writes one row per finding and one per approved adjustment; without the tables it monitors nothing',
    dependsOn: ['state'],
    trigger: 'chronos migrate',
    async verify(ctx) {
      if (ctx.monitorApplied === true) return good('the monitor tables answered this run');
      if (ctx.monitorApplied === false) return bad('the migration has not been applied to this project', 'chronos migrate', { ownerOnly: true });
      return bad('not inspected this run: applying the migration needs a database access token, which is not on this device', 'chronos migrate --print', { ownerOnly: true });
    },
  },
  {
    id: 'reports',
    title: 'reports and telemetry can be written',
    why: 'a report that cannot be written is not a report, and telemetry that cannot be written leaves the meters blank',
    dependsOn: ['files'],
    trigger: 'chronos status',
    async verify(ctx) {
      const dir = ctx.dataDir || DATA;
      const state = dirState(dir);
      if (state === 'missing') return bad(`the data folder does not exist yet: ${dir}`, `mkdir -p ${dir}`, { ownerOnly: false });
      if (state !== 'writable') return bad(`the data folder is not writable: ${dir} (${state})`, `chmod u+w ${dir}`, { ownerOnly: true });
      const report = path.join(ROOT, 'lib', 'statusreport.cjs');
      if (!fs.existsSync(report)) return bad(`${report} is missing: no report can be built`, 'reinstall: sh go.sh', { ownerOnly: true });
      try { require(report); require(path.join(ROOT, 'lib', 'pdfdoc.cjs')); }
      catch (e) { return bad(`the report writer does not load: ${e.message}`, 'reinstall: sh go.sh', { ownerOnly: true }); }
      const out = path.join(ROOT, '..', '..', 'org', 'reports');
      const where = fs.existsSync(out) ? out : dir;
      return good(`report writer loads; reports go to ${where}`);
    },
  },
  {
    id: 'service',
    title: 'the engine starts by itself after a reboot',
    why: 'an autostart service is the difference between a scanner that runs and a scanner you restart by hand',
    dependsOn: ['simulation'],
    trigger: 'chronos service install',
    async verify(ctx) {
      const markers = [path.join(os.homedir(), '.termux', 'boot', 'chronos.sh'), path.join(ctx.dataDir || DATA, 'service.json')];
      const found = markers.find((f) => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } });
      if (found) return good(`autostart marker present: ${found}`);
      return bad('no autostart marker: the shell hook and the boot start are both off', 'sh install.sh --autostart', { ownerOnly: true });
    },
  },
];

/**
 * The failure playbook: every way this app actually refuses, what the console does about it by itself, and what you run
 * when it cannot. `auto: true` means the console resolves it and records that it did; `auto: false` means a person is
 * the only route, and the command is the shortest one that finishes it.
 */
const FAULTS = [
  {
    id: 'no-node', stage: 'node', signature: /ARB_RPC_URL|no node is set|node url/i,
    cause: 'no node is set, so every scan, simulation and send has nowhere to go',
    fix: 'nothing automatic: a node url is a credential', command: 'chronos set ARB_RPC_URL', auto: false,
  },
  {
    id: 'wrong-chain', stage: 'node', signature: /chain id|chainId|reports chain|not Arbitrum|42161/,
    cause: 'the endpoint is serving another chain (a testnet, or a proxy pointing at one)',
    fix: 'the console refuses rather than reading the wrong chain', command: 'chronos chains --verify', auto: false,
  },
  {
    id: 'rate-limit', stage: 'simulation', signature: /429|rate.?limit|too many requests|request.*exceeded/i,
    cause: 'the provider is throttling this device, usually a burst or a spent month',
    fix: 'the pacer cools that host for the delay it published and the next call goes to the next node in the pool', command: 'chronos cadence', auto: true,
  },
  {
    id: 'provider-401', stage: 'node', signature: /\b401\b|unauthori[sz]ed|invalid api key/i,
    cause: 'the key is absent, revoked or for another service',
    fix: 'nothing automatic: only you can issue a key', command: 'chronos env', auto: false,
  },
  {
    id: 'provider-402', stage: 'node', signature: /\b402\b|payment required|insufficient (credit|funds)|quota/i,
    cause: 'the plan behind the key is spent: this is a billing state, not a burst',
    fix: 'the console marks that provider spent and uses the next one in its order', command: 'chronos nodes', auto: true,
  },
  {
    id: 'blockscout-403', stage: 'simulation', signature: /403.*blockscout|blockscout.*403|non-browser/i,
    cause: 'Blockscout answers 403 to non-browser clients by design on some instances',
    fix: 'the reader falls back to Etherscan or to your own node and names the refusal in its output', command: 'chronos connections', auto: true,
  },
  {
    id: 'base-logs-32011', stage: 'node', signature: /-32011/,
    cause: 'base.org refuses eth_getLogs with -32011',
    fix: 'the reader asks BASE_RPC_URL in block-width chunks instead of the public endpoint', command: 'chronos chains --chain base --verify', auto: true,
  },
  {
    id: 'no-contract', stage: 'contract', signature: /CHRONOS_FLASH_ARB_ADDRESS|no contract|nothing can be called/i,
    cause: 'the trading contract has no address on this device',
    fix: 'nothing automatic: a deploy spends gas once', command: 'chronos deploy --plan', auto: false,
  },
  {
    id: 'not-deployed', stage: 'contract', signature: /0x\b|no code at|eth_getCode|no data present/i,
    cause: 'an address is set but the node returns no code there: the deployment is not on this chain',
    fix: 'the console refuses to encode a call against an empty address', command: 'chronos provenance --onchain', auto: false,
  },
  {
    id: 'seal-drift', stage: 'files', signature: /differs from its seal|not sealed|code integrity/i,
    cause: 'a sealed file changed after it was sealed',
    fix: 'the console refuses the run and names the file', command: 'chronos verify', auto: false,
  },
  {
    id: 'no-db-token', stage: 'monitor', signature: /database access token|migration has not been applied/i,
    cause: 'applying the migration needs a token, and a token is deliberately not stored on this device',
    fix: 'the console prints the migration instead of applying it', command: 'chronos migrate --print', auto: true,
  },
  {
    id: 'no-model-key', stage: 'settings', signature: /no model key|OPENROUTER_API_KEY/i,
    cause: 'no model key is set, so drafts and explanations are absent',
    fix: 'the guide says the draft is absent instead of inventing one; every other domino is unaffected', command: 'chronos set OPENROUTER_API_KEY', auto: true,
  },
  {
    id: 'disk-full', stage: 'simulation', signature: /ENOSPC|no space left|EACCES|EROFS|not writable/i,
    cause: 'the data folder cannot be written (permissions or no space)',
    fix: 'the console refuses before a partial write can look like a completed one', command: 'df -h .', auto: false,
  },
  {
    id: 'clock-skew', stage: 'node', signature: /clock|skew|deadline|timestamp/i,
    cause: 'this device clock disagrees with the chain, so a deadline computed here can be stale',
    fix: 'the deadline is recomputed from the node block time, never from this device', command: 'chronos doctor', auto: true,
  },
  {
    id: 'telemetry-unwritable', stage: 'reports', signature: /telemetry: cannot write/i,
    cause: 'the telemetry record cannot be appended, so the meters would read blank',
    fix: 'activation continues, prints the exact path it could not write, and returns the failure', command: 'chmod u+w data', auto: true,
  },
  {
    id: 'venues-empty', stage: 'venues', signature: /no venue|not executable|no venues array/i,
    cause: 'the registry parses but nothing in it can be called: no router, no factory, or no Curve pool list',
    fix: 'nothing automatic: a venue is added from a chain-supplied address, never typed', command: 'chronos audit', auto: false,
  },
  {
    id: 'no-executor', stage: 'executor', signature: /no executor|CHRONOS_EXECUTOR_ADDRESS|keystore/i,
    cause: 'no executor is registered on this device, so the last domino before a send is unset',
    fix: 'nothing automatic: the executor is imported from the key this device holds', command: 'chronos executor import', auto: false,
  },
  {
    id: 'no-db-url', stage: 'state', signature: /SUPABASE_URL|SUPABASE_SERVICE_KEY|project url/i,
    cause: 'the Supabase project is not connected, so the portal and the monitor have nothing to read',
    fix: 'nothing automatic: the project url and key are yours to paste', command: 'chronos set SUPABASE_URL', auto: false,
  },
  {
    id: 'data-dir', stage: 'simulation', signature: /data folder does not exist|data path is a file/i,
    cause: 'the data folder has never been created on this device, so a scan would have nowhere to write its numbers',
    fix: 'the folder is created on the first scan; this preflight reports it instead of creating it, because a preflight only reads', command: 'mkdir -p data', auto: true,
  },
  {
    id: 'no-autostart', stage: 'service', signature: /autostart|boot start|service install/i,
    cause: 'the engine is not registered to start after a reboot',
    fix: 'nothing automatic: the installer writes the boot hook on the device itself', command: 'sh install.sh --autostart', auto: false,
  },
];

// each domino carries the failures it can actually meet: the ones named for it, and a test proves none is left bare
for (const s of STAGES) s.faults = FAULTS.filter((f) => f.stage === s.id);

/** the resolution for a refusal: the matching signature, or a named generic entry — never null */
function resolution(error, stageId) {
  const text = String((error && error.message) || error || '');
  const scored = FAULTS.map((f) => ({ f, hit: f.signature.test(text), own: f.stage === stageId }))
    .filter((x) => x.hit)
    .sort((a, b) => Number(b.own) - Number(a.own));
  if (scored.length) return { ...scored[0].f, matched: true };
  return {
    id: 'unclassified', matched: false, stage: stageId || null,
    cause: `${stageId || 'the ramp'} refused without a signature the playbook knows`,
    fix: 'read the detail it printed, then run the diagnostic below; a refusal with no signature is a gap in the playbook',
    command: `chronos activate --only ${stageId || 'files'}`, auto: false,
  };
}

/** the context a real run uses: the .env this device has, and nothing that could send */
function defaultContext(opts = {}) {
  const live = require('./live.cjs');
  const { parseEnvFile } = require('./config.cjs');
  const envFile = opts.envFile !== undefined ? opts.envFile : live.findEnvFile();
  let fileEnv = {};
  if (envFile) {
    try { fileEnv = parseEnvFile(envFile); }
    catch (e) { throw new Error(`activate: cannot read ${envFile}: ${e.message}`); }
  }
  const get = (k) => (process.env[k] !== undefined ? process.env[k] : fileEnv[k]);
  return {
    get, envFile, env: fileEnv, root: ROOT,
    dataDir: opts.dataDir || DATA,
    now: opts.now || Date.now(),
    probe: opts.probe || null,
    monitorApplied: opts.monitorApplied,
  };
}

function loadState(dataDir = DATA) {
  try { return JSON.parse(fs.readFileSync(stateFile(dataDir), 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return { results: {}, at: null };
    throw new Error(`activate: cannot read ${stateFile(dataDir)}: ${e.message}`);
  }
}

function saveState(rec, dataDir = DATA) {
  const f = stateFile(dataDir);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, f);
  } catch (e) { throw new Error(`activate: cannot write ${f}: ${e.message}`); }
  return f;
}

/**
 * The live gauge: every domino's preflight is run now, in order, and the first one that refuses becomes the ramp's
 * current position. Nothing is cached here — a gauge that reads a remembered answer is not a gauge.
 */
async function ramp(ctx = defaultContext()) {
  const rows = [];
  const faultsHit = [];
  for (const s of STAGES) {
    let r;
    try { r = await s.verify(ctx); }
    catch (e) { r = bad(`the preflight threw: ${String((e && e.message) || e).slice(0, 200)}`, s.trigger, { ownerOnly: false }); }
    if (!r || typeof r.ok !== 'boolean') r = bad('the preflight returned no verdict', s.trigger, { ownerOnly: false });
    rows.push({ id: s.id, title: s.title, ok: r.ok, detail: r.detail, fix: r.fix || null, ownerOnly: r.ownerOnly === true, trigger: s.trigger });
    if (!r.ok) faultsHit.push(resolution(`${r.detail} ${r.fix || ''}`, s.id));
  }
  const doneIds = new Set(rows.filter((r) => r.ok).map((r) => r.id));
  const firstFail = rows.find((r) => !r.ok) || null;
  const out = rows.map((r) => {
    if (r.ok) return { ...r, state: 'done' };
    const depsMet = STAGES.find((s) => s.id === r.id).dependsOn.every((d) => doneIds.has(d));
    if (!depsMet) return { ...r, state: 'pending' };
    if (r.id === (firstFail && firstFail.id)) return { ...r, state: r.ownerOnly ? 'blocked' : 'active' };
    return { ...r, state: 'pending' };
  });
  const done = out.filter((r) => r.state === 'done').length;
  const blocked = out.filter((r) => r.state === 'blocked');
  const total = out.length;
  return {
    dominoes: out, stages: out, done, total, blocked: blocked.length,
    percent: total ? Math.round((done / total) * 100) : 0,
    next: out.find((r) => r.state !== 'done') || null,
    state: done === total ? 'stable' : blocked.length ? 'error' : done === 0 ? 'idle' : 'ramping',
    faultsHit,
  };
}

const KIND = {
  stable: { id: 'activation-stable', title: 'Activation: every domino is on', level: 'info' },
  idle: { id: 'activation-idle', title: 'Activation: nothing is running', level: 'info' },
  error: { id: 'activation-error', title: 'Activation stopped', level: 'error' },
  resolved: { id: 'activation-resolved', title: 'Activation: a failure was resolved', level: 'info' },
};

/** one notification, through the channels the device already has; unconfigured is an answer, not a silent success */
async function notify(kind, payload = {}, deps = {}) {
  const k = KIND[kind];
  if (!k) throw new Error(`activate: notify kind must be one of ${Object.keys(KIND).join(', ')}; got ${String(kind)}`);
  const text = String(payload.text || payload.detail || payload.why || '').slice(0, 300);
  if (typeof deps.notifier === 'function') {
    const r = await deps.notifier({ ...k, text });
    return { sent: !!(r && r.sent !== false), via: (r && r.via) || [], why: (r && r.why) || null };
  }
  const { createNotifier } = require('./notify.cjs');
  const n = createNotifier({ webhook: deps.webhook || null, dataDir: deps.dataDir || DATA });
  if (!n.channels.termux && !n.channels.webhook) {
    return { sent: false, via: [], why: 'no channel is configured: termux-notification is not on this PATH and CHRONOS_WEBHOOK_URL is empty' };
  }
  const r = await n.send({ id: k.id, title: k.title, text, level: k.level });
  if (r && r.skipped) return { sent: false, via: [], why: `rate-limited by the notifier: ${r.skipped}` };
  return { sent: true, via: (r && r.via) || [], why: null };
}

/**
 * Walks the ramp. A domino already recorded done is reused (that is what resuming means) unless `fresh` is set; a
 * refused domino is named with its resolution, written to telemetry, and stops the ramp unless `keepGoing`, in which
 * case only the dominoes that do not depend on it are skipped. A refusal never throws out of here: it is returned.
 */
async function run(opts = {}) {
  const ctx = opts.ctx || defaultContext();
  const out = opts.out || ((s) => console.log(s));
  const dataDir = ctx.dataDir || DATA;
  const keepGoing = opts.keepGoing === true;
  const dry = opts.dry === true;
  const fresh = opts.fresh === true || dry || opts.resume === false;
  const only = opts.only ? (Array.isArray(opts.only) ? opts.only : [opts.only]) : null;
  for (const id of only || []) {
    if (!STAGES.some((s) => s.id === id)) throw new Error(`activate: no such domino: ${id} (known: ${STAGES.map((s) => s.id).join(', ')})`);
  }
  const list = STAGES.filter((s) => !only || only.includes(s.id));
  const prior = fresh ? { results: {} } : loadState(dataDir);
  const results = {};
  const failed = new Set();
  const skipped = new Map();
  const blocked = [];
  let notified = false;

  for (const s of list) {
    const upstream = s.dependsOn.filter((d) => failed.has(d) || skipped.has(d));
    if (upstream.length) {
      skipped.set(s.id, upstream);
      results[s.id] = { ok: null, state: 'pending', detail: `waiting on ${upstream.join(', ')}`, at: new Date().toISOString() };
      out(`  · ${s.id.padEnd(10)} waiting on ${upstream.join(', ')}`);
      continue;
    }
    const recorded = prior.results && prior.results[s.id];
    if (!fresh && recorded && recorded.ok === true) {
      results[s.id] = { ok: true, state: 'done', detail: `${recorded.detail} (recorded ${recorded.at})`, at: recorded.at, cached: true };
      out(`  ✓ ${s.id.padEnd(10)} ${recorded.detail} (already done)`);
      continue;
    }
    let r;
    try { r = await s.verify(ctx); }
    catch (e) { r = bad(`the preflight threw: ${String((e && e.message) || e).slice(0, 200)}`, s.trigger, { ownerOnly: false }); }
    if (!r || typeof r.ok !== 'boolean') r = bad('the preflight returned no verdict', s.trigger, { ownerOnly: false });
    if (r.ok) {
      results[s.id] = { ok: true, state: 'done', detail: r.detail, at: new Date().toISOString() };
      out(`  ✓ ${s.id.padEnd(10)} ${r.detail}`);
      try { T.note({ kind: 'stage', stage: s.id, ok: true, note: r.detail }, { dataDir }); }
      catch (e) { out(`  ! telemetry: ${e.message} (the ramp continues; the meter will read blank until it is fixed)`); }
      continue;
    }
    const res = resolution(`${r.detail} ${r.fix || ''}`, s.id);
    failed.add(s.id);
    blocked.push({ id: s.id, detail: r.detail, fix: r.fix || res.command, command: res.command, cause: res.cause, auto: res.auto, fault: res.id, matched: res.matched });
    results[s.id] = { ok: false, state: 'blocked', detail: r.detail, fix: r.fix || res.command, at: new Date().toISOString() };
    out(`  ✗ ${s.id.padEnd(10)} ${r.detail}`);
    out(`      cause: ${res.cause}`);
    out(`      run:   ${res.command}${res.auto ? '  (the console resolves this itself where it can)' : '  (only you can)'}`);
    try {
      T.note({ kind: 'stage', stage: s.id, ok: false, note: r.detail }, { dataDir });
      T.note({ kind: 'error', stage: s.id, ok: false, note: `${res.id}: ${r.detail}` }, { dataDir });
    } catch (e) { out(`  ! telemetry: ${e.message} (the refusal stands; it is printed above and returned)`); }
    if (!notified) {
      notified = true;
      const n = await notify('error', { text: `${s.id}: ${r.detail} — ${res.command}` }, { notifier: opts.notifier, dataDir });
      if (!n.sent) out(`  · alert not sent: ${n.why}`);
    }
    if (!keepGoing) break;
  }

  const total = list.length;
  const done = Object.values(results).filter((r) => r.ok === true).length;
  const percent = total ? Math.round((done / total) * 100) : 0;
  const state = done === total ? 'stable' : blocked.length ? 'error' : 'ramping';
  // every domino is in the answer, including the ones the ramp never reached: a run that stops at the first refusal
  // must still be able to show the whole line and name what waits behind it
  const rows = list.map((s) => {
    const r = results[s.id] || { state: 'pending', detail: blocked.length ? `not reached: the ramp stopped at ${blocked[0].id}` : 'not reached' };
    return { id: s.id, title: s.title, state: r.state, detail: r.detail || '', fix: r.fix || s.trigger, trigger: s.trigger };
  });
  const summary = {
    ok: blocked.length === 0 && skipped.size === 0, done, total, percent, state,
    dominoes: rows, stages: rows, next: rows.find((r) => r.state !== 'done') || null,
    results, blocked, skipped: [...skipped.entries()].map(([id, on]) => ({ id, on })), dataDir, dry,
  };
  if (!dry) {
    try {
      saveState({ at: new Date().toISOString(), results: { ...(prior.results || {}), ...results } }, dataDir);
    } catch (e) {
      summary.state = 'error';
      summary.saveError = e.message;
      out(`  ✗ ${e.message}`);
    }
  }
  if (!opts.quiet) {
    const tail = state === 'stable' ? await notify('stable', { text: `${done} of ${total} dominoes are on` }, { notifier: opts.notifier, dataDir })
      : state === 'error' ? null : await notify('idle', { text: `${done} of ${total} dominoes are on` }, { notifier: opts.notifier, dataDir });
    if (tail && !tail.sent) out(`  · note not sent: ${tail.why}`);
  }
  return summary;
}

/** the bar and the ramp, as text: what is on, what is next, and the command for whatever is holding the line */
function lines(result, opts = {}) {
  const cells = Math.max(4, Number(opts.cells) || 10);
  const pct = Math.max(0, Math.min(100, Number(result.percent) || 0));
  const filled = Math.round((pct / 100) * cells);
  const bar = `[${'█'.repeat(filled)}${'░'.repeat(cells - filled)}] ${String(pct).padStart(3)}% · ${result.done} of ${result.total} dominoes`;
  const out = [`${bar} · ${result.state}`];
  const rows = result.dominoes || result.stages || [];
  const mark = { done: '✓', active: '▶', blocked: '✗', pending: '·' };
  for (const r of (opts.rows === false ? [] : rows)) {
    out.push(`  ${mark[r.state] || '·'} ${String(r.id).padEnd(10)} ${r.detail || ''}`);
    if (r.state === 'blocked' || r.state === 'active') out.push(`      run: ${r.fix || r.trigger}`);
  }
  const next = rows.find((r) => r.state !== 'done');
  out.push(next ? `  next: ${next.id} — ${next.fix || next.trigger}` : '  next: nothing — every domino is on');
  return out;
}

module.exports = {
  STAGES, FAULTS, resolution, ramp, run, notify, lines, defaultContext, stateFile, KIND};
