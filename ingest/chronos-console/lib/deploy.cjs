'use strict';
// chronos deploy: puts YOUR ChronosFlashArb on Arbitrum One and sets it up for the engine, from this phone.
//   1. deploy the contract (skipped when the address in .env already holds it, owned by you)
//   2. setOperator(executor)       only if not set yet
//   3. setRouter(router) for every executable venue that passed its on-chain check, only if not allowed yet
//   4. setMaxLoan(asset, cap) for every flash-loanable asset the scanner can trade, only where the cap is still 0;
//      cap = your largest SIZE_LADDER_USD × (1 + MAX_LOAN_HEADROOM_PCT) at the Aave oracle price right now
//   4b. setToken(token, true) on a build with the token allowlist (v3 3.3.0): every capped asset and every token an
//       executable market can output, only where it is not allowed yet (an unlisted token is refused before any loan)
//   5. send the executor the ETH it lacks to reach EXEC_GAS_TOPUP_ETH (only the shortfall)
//   6. write CHRONOS_FLASH_ARB_ADDRESS to .env and restart the engine
// Every number shown comes from the chain at that moment (gas estimates, fee data, balances, oracle prices).
// Nothing is sent without your typed YES. Run it again at any time: it only sends what is still missing.
// chronos deploy --v2 deploys contract v2 (ChronosFlashArbV2: Aave or Balancer loans, direct pool/pair swaps) and also
//   3b. setFactory(factory, true, fee) for every executable venue's factory: V3 factories with fee 0, V2 factories with
//       their swap fee measured on-chain and rounded UP (a fee set too low makes every pair swap revert; too high only
//       keeps a little less). A v1 address in .env is kept as CHRONOS_FLASH_ARB_V1_ADDRESS (withdraw from it any time).
// chronos deploy deploys contract v3 (ChronosFlashArbV3) by default — v1 and v2 only when named with --v1/--v2 —
//   because v3 is the only build that sends a Uniswap V4 leg. v3 is v2's setup steps against the v3 runtime, whose legs also
//   cover Uniswap V4 (hookless pools, the PoolManager) and pools resolved by tick spacing. Its constructor takes the Aave
//   pool, the Balancer vault, Morpho Blue and the Uniswap V4 PoolManager; a lender passed as zero stays unused.
// Your owner key is read from .env (if you keep one there) or typed hidden; it is never written or shown.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('ethers');
const CY = require('./cycles.cjs');

const ROOT = path.join(__dirname, '..');
const ARTIFACT = path.join(ROOT, 'contract', 'ChronosFlashArb.json');
const ARTIFACT_V2 = path.join(ROOT, 'contract', 'ChronosFlashArbV2.json');
const ARTIFACT_V3 = path.join(ROOT, 'contracts', 'v3', 'ChronosFlashArbV3.json');
const IFACE = new ethers.Interface([
  'function owner() view returns (address)', 'function POOL() view returns (address)', 'function MAX_LEGS() view returns (uint8)',
  'function operators(address) view returns (bool)', 'function allowedRouters(address) view returns (bool)', 'function maxLoan(address) view returns (uint256)',
  'function setOperator(address,bool)', 'function setRouter(address,bool)', 'function setMaxLoan(address,uint256)',
  'function VAULT() view returns (address)',   'function allowedFactories(address) view returns (bool)', 'function v2FeeBps(address) view returns (uint16)',
  'function setFactory(address,bool,uint16)', 'function v3Lookup(address) view returns (uint8)',
  'function setV3Lookup(address,uint8)',
  'function allowedCurvePools(address) view returns (bool)', 'function setCurvePool(address,bool)',
  'function allowedTokens(address) view returns (bool)', 'function setToken(address,bool)',
]);
const DEPLOY_POLICY = [
  { key: 'MAX_LOAN_HEADROOM_PCT', def: 20, min: 0, max: 200, what: 'per-asset loan cap above your largest ladder size, so a price move does not block the largest trade' },
  { key: 'EXEC_GAS_TOPUP_ETH', def: 0.005, min: 0.001, max: 0.1, what: 'ETH the executor should hold for gas; only the shortfall is sent' },
];
function readDeployPolicy(get) {
  const p = {}; const problems = [];
  for (const s of DEPLOY_POLICY) {
    const raw = get(s.key);
    if (raw === undefined || raw === null || String(raw).trim() === '') { p[s.key] = s.def; continue; }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < s.min || n > s.max) { p[s.key] = s.def; problems.push(`${s.key}=${raw} outside ${s.min}–${s.max}; using ${s.def}`); } else p[s.key] = n;
  }
  return { policy: p, problems };
}

/** The shipped build of your Drive contract; refuses to load if the bytecode does not match its recorded hash. */
function loadArtifact(file = ARTIFACT) {
  const a = require('./strict.cjs').mustReadJson(file, 'contract artifact');
  if (!a || typeof a.bytecode !== 'string' || !a.bytecode.startsWith('0x')) throw new Error(`contract artifact ${file} has no bytecode; reinstall`);
  const sha = crypto.createHash('sha256').update(a.bytecode).digest('hex');
  if (sha !== a.bytecodeSha256) throw new Error('contract artifact bytecode does not match its recorded sha256; reinstall');
  const src = path.join(path.dirname(file), path.basename(a.source || ''));
  if (fs.existsSync(src) && crypto.createHash('sha256').update(fs.readFileSync(src, 'utf8')).digest('hex') !== a.sourceSha256) throw new Error('contract source does not match the artifact; reinstall');
  return a;
}

/**
 * Which build an artifact is, read from the artifact itself: its compiled contract name says which of the three it is,
 * and its ABI says whether it can answer version() at all. No source text is read, so a comment, a docstring or a stray
 * string that looks like a version can never move the answer — only the compiled name and the compiled interface count.
 */
const MAJOR_BY_CONTRACT = { ChronosFlashArb: '1', ChronosFlashArbV2: '2', ChronosFlashArbV3: '3' };
function versionOf(art) {
  const name = String((art && art.contract) || '');
  const answers = (f) => Boolean(f) && f.type === 'function' && f.name === 'version'
    && (f.inputs || []).length === 0 && (f.outputs || []).length === 1 && f.outputs[0].type === 'string';
  return { name, major: MAJOR_BY_CONTRACT[name] || null, answers: ((art && art.abi) || []).some(answers) };
}

/** How the preflight names it: the major its contract name implies, and whether its ABI can answer version(). */
function versionLabel(art) {
  const v = versionOf(art);
  if (!v.major) return 'an unknown build (its contract name is not one of the three)';
  return v.answers ? `${v.major}.x · its ABI answers version()` : `${v.major}.x · its ABI has no version() (this build predates it)`;
}

/**
 * Refuse to send an artifact that is not the version its flag implies. This is the guard against the trap that existed
 * before: a plain `chronos deploy` shipped v1, which cannot send a Uniswap V4 leg, while every doc talked about v3.
 * v1/v2 predate version() and cannot answer the post-deploy check; they are only ever sent when you ask for them by
 * name, and the preflight says out loud that their ABI carries no version().
 */
function assertVersion(art, want) {
  const v = versionOf(art);
  if (!v.major) throw new Error(`${v.name || 'this artifact'} is not one of the shipped builds (${Object.keys(MAJOR_BY_CONTRACT).join(', ')}): its contract name does not say which version it is, so nothing was sent`);
  if (v.major !== String(want)) throw new Error(`${v.name} is ${v.major}.x, not ${want}.x: the artifact and the flag disagree; reinstall (nothing was sent)`);
  if (String(want) === '3' && !v.answers) throw new Error(`${v.name}'s ABI has no version() returning a string, so it cannot answer the check the docs print; reinstall (nothing was sent)`);
  return v;
}

/**
 * The artifact this run sends: v3 by default — the only build that sends a Uniswap V4 leg. v1 is reachable with --v1
 * and v2 with --v2, explicitly, one at a time; each is hash-checked above and version-checked here.
 */
const ARTIFACTS = { 1: () => ARTIFACT, 2: () => ARTIFACT_V2, 3: () => ARTIFACT_V3 };
function artifactFor({ v1 = false, v2 = false, v3 = false } = {}) {
  const asked = [v1 && 1, v2 && 2, v3 && 3].filter(Boolean);
  if (asked.length > 1) throw new Error(`${asked.map((n) => 'v' + n).join(' and ')} ask for different contracts; pass one of them`);
  const want = asked[0] || 3; // no flag is v3: the only build that sends a Uniswap V4 leg
  const art = loadArtifact(ARTIFACTS[want]());
  require('./artifactsrc.cjs').assertBuiltFromSource(art); // an artifact older than its source on disk is not sent
  art.deployVersion = want;
  art.versionAnswers = assertVersion(art, String(want)).answers;
  art.versionText = versionLabel(art);
  return art;
}

const call = async (provider, to, fn, args = []) => IFACE.decodeFunctionResult(fn, await provider.call({ to, data: IFACE.encodeFunctionData(fn, args) }))[0];

/** cap in asset units: ceil(maxUsd × (100 + headroom)/100 × 10^decimals / price), price8 = USD × 1e8 */
/** True when the artifact has the 3.3.0 token allowlist (R1): its deploy plan must then allow every token it trades. */
const tokenAllowlist = (art) => !!(art && Array.isArray(art.abi) && art.abi.some((x) => x.type === 'function' && x.name === 'setToken'));

function capFor({ maxUsd, headroomPct, decimals, price8 }) {
  const usdMicros = BigInt(Math.round(maxUsd * (100 + headroomPct) * 1e4)); // USD × 1e6
  const num = usdMicros * 100n * 10n ** BigInt(decimals); // × 1e8 / 1e6 = × 100
  return (num + BigInt(price8) - 1n) / BigInt(price8);
}

/**
 * What is already in place on-chain, and what still has to be sent. Pure reads.
 * a: { provider, owner, ownerPinned (--owner was passed), label (the artifact's name, for the note), aavePool,
 *      contract (or null), executor (or null), routers[], assets[{address,symbol,decimals,price8}], maxLadderUsd,
 *      headroomPct, topUpEth }
 */
async function plan(a) {
  const { provider, owner, aavePool } = a;
  const out = { contract: a.contract || null, deploy: false, steps: [], kept: [], notes: [] };
  if (out.contract) {
    const code = await provider.getCode(out.contract);
    if (!code || code === '0x') throw new Error(`CHRONOS_FLASH_ARB_ADDRESS ${out.contract} has no contract on Arbitrum One. Remove CHRONOS_FLASH_ARB_ADDRESS from .env to deploy a new one (nothing was sent).`);
    let o, p, legs;
    try { [o, p, legs] = await Promise.all([call(provider, out.contract, 'owner'), call(provider, out.contract, 'POOL'), call(provider, out.contract, 'MAX_LEGS')]); }
    catch (_) { throw new Error(`${out.contract} is not a ChronosFlashArb (owner/POOL/MAX_LEGS unreadable). Remove CHRONOS_FLASH_ARB_ADDRESS from .env to deploy yours (nothing was sent).`); }
    if (![4, 5].includes(Number(legs))) throw new Error(`${out.contract} is not this ChronosFlashArb build (MAX_LEGS ${legs})`); // v1/v2: 4 · v2.2: 5
    if (o.toLowerCase() !== owner.toLowerCase()) {
      // the address in .env belongs to another account: it is never configured. Without --owner that is an error (the
      // key does not match); with --owner the pinned owner deploys a new contract and the other one is left as it is.
      if (!a.ownerPinned) throw new Error(`${out.contract} is owned by ${o}, not by the wallet you unlocked (${owner}). Use that wallet's key (or pass --owner ${owner} to deploy a new one from it).`);
      out.notes.push(`${out.contract} is owned by ${o}, not by your owner ${owner} (--owner): it is left exactly as it is, and a new ${a.label || 'contract'} is deployed from ${owner}`);
      out.contract = null; out.deploy = true;
    } else {
      if (p.toLowerCase() !== aavePool.toLowerCase()) throw new Error(`${out.contract} borrows from ${p}, not the Aave V3 pool ${aavePool}.`);
      if (a.v2) {
        let vault = null; try { vault = await call(provider, out.contract, 'VAULT'); } catch (_) { /* no VAULT(): contract v1 */ }
        if (vault === null) { out.notes.push(`${out.contract} is contract v1; a new v2 is deployed and v1 stays yours at CHRONOS_FLASH_ARB_V1_ADDRESS`); out.replaces = out.contract; out.contract = null; out.deploy = true; }
        else if (vault.toLowerCase() !== a.v2.vault.toLowerCase()) throw new Error(`${out.contract} borrows from Balancer vault ${vault}, not ${a.v2.vault}.`);
      }
    }
  } else out.deploy = true;

  const has = !out.deploy;
  const c = out.contract;
  if (a.executor) {
    if (has && await call(provider, c, 'operators', [a.executor])) out.kept.push(`executor ${a.executor} is already an operator`);
    else out.steps.push({ id: 'operator', title: `setOperator(${a.executor}, true)`, why: 'lets your HSM executor call execute()', fn: 'setOperator', args: [a.executor, true] });
  } else out.notes.push('No executor yet (CHRONOS_EXECUTOR_ADDRESS not set): run cloud/gcp-setup.sh, put the address it prints in .env, then run chronos deploy again.');
  for (const r of a.routers) {
    if (has && await call(provider, c, 'allowedRouters', [r.address])) out.kept.push(`${r.id} router already allowed`);
    else out.steps.push({ id: 'router:' + r.id, title: `setRouter(${r.address}, true)`, why: `${r.id} router (passed its on-chain check)`, fn: 'setRouter', args: [r.address, true] });
  }
  for (const f of (a.v2 && a.v2.factories) || []) {
    const [ok, fee] = has ? await Promise.all([call(provider, c, 'allowedFactories', [f.address]), call(provider, c, 'v2FeeBps', [f.address])]) : [false, 0n];
    if (ok && Number(fee) === f.fee) out.kept.push(`${f.id} factory already allowed${f.fee ? ` (fee ${f.fee} bps)` : ''}`);
    else out.steps.push({ id: 'factory:' + f.id, title: `setFactory(${f.address}, true, ${f.fee})`, why: f.fee ? `${f.id} pairs swapped directly; fee ${f.fee} bps (measured on-chain, rounded up)${ok ? `, was ${fee}` : ''}` : `${f.id} pools swapped directly`, fn: 'setFactory', args: [f.address, true, f.fee] });
  }
  // CL factories must ALSO resolve pools by tick spacing (mode 1), or pool-direct legs revert at lookup
  for (const l of (a.v2 && a.v2.lookups) || []) {
    let cur = null; try { cur = has ? Number(await call(provider, c, 'v3Lookup', [l.address])) : null; } catch (_) { cur = null; }
    if (cur === l.mode) out.kept.push(`${l.id} factory lookup already mode ${l.mode}`);
    else out.steps.push({ id: 'lookup:' + l.id, title: `setV3Lookup(${l.address}, ${l.mode})`, why: `${l.id} pools resolve by tick spacing (mode ${l.mode})`, fn: 'setV3Lookup', args: [l.address, l.mode] });
  }
  // v2.3: the Curve stable pools that passed their on-chain check (coins at their indexes) and are in the token universe
  for (const p of (a.v2 && a.v2.curvePools) || []) {
    if (has && await call(provider, c, 'allowedCurvePools', [p.address])) out.kept.push(`${p.id} Curve pool already allowed`);
    else out.steps.push({ id: 'curve:' + p.id, title: `setCurvePool(${p.address}, true)`, why: `${p.id}: a Curve stable pool whose coins were checked on chain`, fn: 'setCurvePool', args: [p.address, true] });
  }
  // contract v3 3.3.0 (R1): the loan asset and every leg's output must be on the token allowlist, or execute() refuses
  // with TokenNotAllowed before any loan. a.tokens is set only for a build whose ABI has setToken (tokenAllowlist()); every
  // capped asset is allowed whether or not the caller listed it, because a cap with no allowlist entry lends nothing.
  if (a.tokens) {
    const want = new Map();
    for (const t of [...a.assets, ...a.tokens]) {
      const addr = ethers.getAddress(String(t.address).toLowerCase());
      if (!want.has(addr)) want.set(addr, t.symbol || addr);
    }
    for (const [addr, sym] of want) {
      let ok = false;
      if (has) {
        try { ok = await call(provider, c, 'allowedTokens', [addr]); }
        catch (e) { throw new Error(`${c} answered no allowedTokens(${addr}) (${e.shortMessage || e.message}): the contract at that address is not a build with the token allowlist, so a plan for one cannot set it up. Deploy this build, or pass the flag of the build at that address (nothing was sent).`); }
      }
      if (ok) out.kept.push(`${sym} already an allowed token`);
      else out.steps.push({ id: 'token:' + addr, title: `setToken(${sym}, true)`, why: `${sym} ${addr}: the loan asset or a leg's output must be allowed (TokenNotAllowed otherwise)`, fn: 'setToken', args: [addr, true] });
    }
  }
  for (const as of a.assets) {
    const cap = capFor({ maxUsd: a.maxLadderUsd, headroomPct: a.headroomPct, decimals: as.decimals, price8: as.price8 });
    const cur = has ? await call(provider, c, 'maxLoan', [as.address]) : 0n;
    if (cur === 0n) out.steps.push({ id: 'cap:' + as.symbol, title: `setMaxLoan(${as.symbol}, ${ethers.formatUnits(cap, as.decimals)})`, why: `$${a.maxLadderUsd.toLocaleString('en-US')} largest size + ${a.headroomPct}% at $${(Number(as.price8) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 6 })}`, fn: 'setMaxLoan', args: [as.address, cap] });
    else if (cur < cap) out.kept.push(`${as.symbol} cap ${ethers.formatUnits(cur, as.decimals)} kept (yours; below the ${ethers.formatUnits(cap, as.decimals)} the largest size needs, so those trades are refused)`);
    else out.kept.push(`${as.symbol} cap ${ethers.formatUnits(cur, as.decimals)} already set`);
  }
  if (a.executor) {
    const bal = await provider.getBalance(a.executor);
    const target = ethers.parseEther(String(a.topUpEth));
    if (bal < target) out.steps.push({ id: 'gas', title: `send ${ethers.formatEther(target - bal)} ETH to the executor`, why: `it holds ${ethers.formatEther(bal)} ETH; target ${a.topUpEth} ETH for gas`, value: target - bal, to: a.executor });
    else out.kept.push(`executor holds ${ethers.formatEther(bal)} ETH (target ${a.topUpEth})`);
  }
  return out;
}

const CHAIN_ID = 42161;
/**
 * What `chronos deploy` states before it asks for YES, in one screen: which contract, the owner and operator it will be
 * born with, the gas bill at the current base fee, and the conditions it refuses (six, counting a .env key named as
 * owner without --owner, and an owner or operator that looks like a known wallet without being it: lib/lookalike.cjs,
 * READINESS R-SEC-5). Pure: no chain, no key.
 * It returns two lists: `refusals` stop this run before the YES; `warnings` are the refusals a real run would stop on
 * but this one cannot, because it sends nothing (`--plan`) — so the plan and the run it prices never say different things.
 * a: { art, owner, ownerPinned, signer, executor, chainId, ethPrice8, ownerFromEnv, sending, known: [{ name, address }] (lookalike.knownWallets), gas: { baseFee, deployWei, deployGas, setup[{title,gas}], setupWei, totalWei, valueWei } }
 */
function preflight(a) {
  const { art, owner, executor, signer = null, chainId = CHAIN_ID, gas = null, ownerFromEnv = null, sending = true, known = [] } = a || {};
  const lines = [];
  const refusals = [];
  const warnings = [];
  lines.push(`contract   ${art.contract} ${art.versionText || versionLabel(art)} · bytecode sha256 ${art.bytecodeSha256}`);
  lines.push(`owner      ${owner || '(none)'}${a.ownerPinned ? ' (pinned with --owner)' : ' — the key you unlock; pass --owner 0x… to keep the cold owner'}`);
  lines.push(`operator   ${executor || '(none yet: run cloud/gcp-setup.sh, then chronos deploy again)'}`);
  lines.push(`chain      ${chainId === CHAIN_ID ? 'Arbitrum One (42161)' : `chain ${chainId}`}`);
  if (gas) {
    const gwei = (w) => Number(ethers.formatUnits(w, 'gwei')).toFixed(4);
    const each = (gas.setup || []).map((x) => `${x.title} ${x.gas}`).join(' · ');
    lines.push(`gas        base fee ${gwei(gas.baseFee)} gwei · deploy ${gas.deployGas} · setup ${(gas.setup || []).length} call(s)${each ? `: ${each}` : ''}`);
    lines.push(`cost       deploy ≤ ${Number(ethers.formatEther(gas.deployWei)).toFixed(6)} ETH · setup ≤ ${Number(ethers.formatEther(gas.setupWei)).toFixed(6)} ETH${gas.valueWei ? ` · top-up ${Number(ethers.formatEther(gas.valueWei)).toFixed(6)} ETH` : ''} · total ≤ ${Number(ethers.formatEther(gas.totalWei)).toFixed(6)} ETH${a.ethPrice8 ? ` (≈ $${(Number((gas.totalWei * BigInt(a.ethPrice8)) / 10n ** 18n) / 1e8).toFixed(2)})` : ''}`);
  }
  const low = (x) => String(x || '').toLowerCase();
  const ops = (a.operators || []).map(low);
  if (!owner || low(owner) === ethers.ZeroAddress) refusals.push('zero owner: the contract would be born with no one able to configure or withdraw from it');
  if (owner && ops.includes(low(owner))) refusals.push(`owner == operator: ${owner} is already allowed to call execute(), so one key would be both the cold owner and a trading operator`);
  if (owner && executor && low(owner) === low(executor)) refusals.push(`hot key named as owner: ${owner} is the engine's own signing key (CHRONOS_EXECUTOR_ADDRESS); the owner must be a cold key that never sits in the engine`);
  // A key read from .env becomes the owner when a real run has no --owner, and that run refuses. --plan resolves the
  // same key but sends nothing, so it says the same refusal as a warning: it must never print that none apply while
  // the run it prices would stop on one.
  const envOwner = `without --owner the owner would be ${owner}, the key in ${ownerFromEnv} in your .env — a file the engine reads. Unlock your cold key and pass --owner <cold address> (the constructor sets owner = msg.sender, so that key must sign), so the owner is chosen, not inherited`;
  if (!a.ownerPinned && ownerFromEnv) {
    if (sending) refusals.push(`hot key named as owner: ${envOwner}`);
    else warnings.push(`a plain real run would refuse the .env key as owner: ${envOwner}`);
  }
  if (chainId !== CHAIN_ID) refusals.push(`wrong chain: this deploys on Arbitrum One (${CHAIN_ID}), the node answered ${chainId}`);
  if (a.ownerPinned && signer && low(owner) !== low(signer)) refusals.push(`--owner ${owner} is not the key you unlocked (${signer}): the constructor sets the owner to whoever deploys, so pin the key that signs`);
  // address poisoning: an owner or operator that shares its ends with a known wallet without being it (R-SEC-5)
  for (const r of require('./lookalike.cjs').refusals([{ role: 'owner', address: owner }, { role: 'operator', address: executor }, ...(a.operators || []).map((x) => ({ role: 'operator', address: x }))], known)) refusals.push('look-alike address: ' + r);
  lines.push('refuses    owner == operator · zero owner · any chain but 42161 · the engine key (executor) named as owner · a .env key as owner without --owner · an owner or operator that is a look-alike of a known wallet');
  return { lines, refusals, warnings };
}

/** Transaction request for one step (contract address known). */
function txFor(step, contract) {
  if (step.to) return { to: step.to, value: step.value };
  return { to: contract, data: IFACE.encodeFunctionData(step.fn, step.args) };
}

/**
 * Gas one setup call of a FRESH deploy takes, in gas units, measured by running the shipped artifact's own setters on the
 * local EVM (test/setupcost.test.cjs re-measures all seven and fails if any number here has drifted). `--plan` needs a
 * table because a fresh deploy has no contract address yet: every one of these calls goes to an address that does not
 * exist, so eth_estimateGas would price an empty account at 21,000 and understate the bill by an order of magnitude.
 * setFactory is the expensive one: it writes three slots (allowed, fee, and the code check), the others two.
 */
const SETUP_GAS = { setOperator: 48096n, setRouter: 48454n, setFactory: 71300n, setV3Lookup: 48598n, setCurvePool: 47722n, setMaxLoan: 47898n, setToken: 47898n };

/**
 * Cost of the setup steps for a fresh deploy: SETUP_GAS × 1.2 (the same 20 % the live price adds over the node's
 * estimate) at the chain's maxFeePerGas right now, plus any real ETH a step sends (the executor top-up). Nothing is
 * sent, and once the contract exists the exact per-call estimate replaces this table.
 */
async function priceFreshSetup(provider, steps, ethPrice8) {
  const fee = await provider.getFeeData();
  const maxFee = fee.maxFeePerGas || fee.gasPrice;
  if (!maxFee) throw new Error('the node returned no fee data; not sending');
  const usd = (wei) => (ethPrice8 ? Number((wei * BigInt(ethPrice8)) / 10n ** 18n) / 1e8 : null);
  let gasTotal = 0n, value = 0n; const each = [], rows = [];
  for (const s of steps) {
    if (s.to) { const g = 21000n; each.push(g); gasTotal += g; value += s.value || 0n; rows.push({ step: s, gas: g }); continue; }
    if (!SETUP_GAS[s.fn]) throw new Error(`no measured gas for ${s.fn}: refusing to show a total that cannot be stood behind`);
    const limit = (SETUP_GAS[s.fn] * 120n) / 100n;
    each.push(limit); gasTotal += limit; rows.push({ step: s, gas: limit });
  }
  const worstWei = gasTotal * maxFee;
  return { each, rows, gasTotal, maxFee, value, worstWei, worstUsd: usd(worstWei + value) };
}

/** Gas and cost for a list of tx requests, from the chain right now. ethUsd from the Aave oracle (USD × 1e8). */
async function price(provider, from, txs, ethPrice8) {
  const fee = await provider.getFeeData();
  const maxFee = fee.maxFeePerGas || fee.gasPrice;
  if (!maxFee) throw new Error('the node returned no fee data; not sending');
  let gasTotal = 0n; const each = [];
  for (const tx of txs) {
    const g = await provider.estimateGas({ ...tx, from });
    const limit = (g * 120n) / 100n; // 20% above the node's estimate; unused gas is not charged
    each.push(limit); gasTotal += limit;
  }
  const worstWei = gasTotal * maxFee;
  const usd = (wei) => (ethPrice8 ? Number((wei * BigInt(ethPrice8)) / 10n ** 18n) / 1e8 : null);
  return { each, gasTotal, maxFee, worstWei, worstUsd: usd(worstWei) };
}

// the node's pending nonce, read directly (ethers reuses identical requests for 250 ms, which would hand back a stale one)
async function freshNonce(wallet) { return Number(BigInt(await wallet.provider.send('eth_getTransactionCount', [await wallet.getAddress(), 'pending']))); }

async function sendAll(wallet, txs, limits, record) {
  const done = [];
  for (let i = 0; i < txs.length; i++) {
    const t = txs[i];
    if (typeof wallet.label === 'function') wallet.label(t.title, t.why); // MetaMask shows what you are approving and why
    const sent = await wallet.sendTransaction({ ...t.tx, gasLimit: limits[i], nonce: await freshNonce(wallet) });
    record({ step: t.id, txHash: sent.hash, at: new Date().toISOString(), state: 'sent' });
    const r = await sent.wait();
    record({ step: t.id, txHash: sent.hash, block: r.blockNumber, gasUsed: r.gasUsed.toString(), status: r.status, at: new Date().toISOString(), state: 'confirmed' });
    if (r.status !== 1) throw new Error(`${t.title} reverted (tx ${sent.hash}); stopped here. Nothing after it was sent.`);
    done.push({ ...t, hash: sent.hash, block: r.blockNumber, gasUsed: r.gasUsed, effectiveGasPrice: r.gasPrice });
  }
  return done;
}

/** Deploy the artifact; verify owner and pool on-chain afterwards. */
/**
 * The constructor arguments for this artifact, decided by the artifact's own constructor: v1 (pool), v2 (pool, vault),
 * v2.2 (pool, vault, morpho), v2.3 (pool, vault, morpho, Uniswap V4 PoolManager). A lender left unset is the zero
 * address, which the contract treats as "not used". The price shown before YES and the deployment use this same list.
 */
function ctorArgs(art, aavePool, { vault = null, morpho = null, v4 = null } = {}) {
  const n = ((art.abi.find((x) => x.type === 'constructor') || {}).inputs || []).length;
  const Z = ethers.ZeroAddress;
  if (n > 4) throw new Error(`this contract's constructor takes ${n} arguments; this engine knows up to 4 (update Chronos)`);
  return n === 4 ? [aavePool, vault || Z, morpho || Z, v4 || Z] : n === 3 ? [aavePool, vault || Z, morpho || Z] : n === 2 ? [aavePool, vault || Z] : [aavePool];
}

async function deployContract(wallet, art, aavePool, gasLimit, record, vault = null, morpho = null, v4 = null) {
  const f = new ethers.ContractFactory(art.abi, art.bytecode, wallet);
  const args = ctorArgs(art, aavePool, { vault, morpho, v4 });
  if (typeof wallet.label === 'function') wallet.label(`Deploy ${art.contract}`, 'your flash-loan contract; you become its owner');
  const c = await f.deploy(...args, { gasLimit, nonce: await freshNonce(wallet) });
  const tx = c.deploymentTransaction();
  record({ step: 'deploy', txHash: tx.hash, at: new Date().toISOString(), state: 'sent' });
  const r = await tx.wait();
  if (r.status !== 1) throw new Error(`deployment reverted (tx ${tx.hash})`);
  const address = r.contractAddress;
  record({ step: 'deploy', txHash: tx.hash, contract: address, block: r.blockNumber, gasUsed: r.gasUsed.toString(), status: r.status, at: new Date().toISOString(), state: 'confirmed' });
  const p = wallet.provider;
  const [o, pool] = await Promise.all([call(p, address, 'owner'), call(p, address, 'POOL')]);
  if (o.toLowerCase() !== (await wallet.getAddress()).toLowerCase() || pool.toLowerCase() !== aavePool.toLowerCase()) throw new Error(`deployed ${address} but owner/pool read back wrong (owner ${o}, pool ${pool}); do not use it`);
  if (vault) { const v = await call(p, address, 'VAULT'); if (v.toLowerCase() !== vault.toLowerCase()) throw new Error(`deployed ${address} but its Balancer vault reads back as ${v}; do not use it`); }
  return { address, hash: tx.hash, block: r.blockNumber, gasUsed: r.gasUsed, effectiveGasPrice: r.gasPrice };
}

/**
 * contract v2 factory settings from the venues that passed their on-chain check: V3 factories fee 0; V2 factories their
 * swap fee measured from a real quote, stored as cycles.contractFee (the measurement floors, so the stored fee is one
 * bps high: the contract then asks slightly less than the pair owes rather than more, which would revert). The engine
 * simulates pair-direct legs at that same stored fee, so its output and the contract's are one number. A V2 venue
 * whose fee could not be measured is left out (its pairs still trade through its router).
 */
function v2Factories(venues, okIds, v2Fees) {
  const out = [], skipped = [];
  for (const v of venues.filter((x) => okIds.has(x.id) && x.executable && x.factory)) {
    if (v.kind === 'v3') out.push({ id: v.id, address: ethers.getAddress(v.factory.toLowerCase()), fee: 0 });
    // CL venues (dromos/ramses) trade pool-direct: fee 0 like V3, plus a v3Lookup mode 1 step (see v2Lookups)
    else if (v.kind === 'dromos' || v.kind === 'ramses') out.push({ id: v.id, address: ethers.getAddress(v.factory.toLowerCase()), fee: 0 });
    else if (Number.isFinite(v2Fees[v.id])) out.push({ id: v.id, address: ethers.getAddress(v.factory.toLowerCase()), fee: CY.contractFee(v2Fees[v.id]) });
    else skipped.push(v.id);
  }
  return { factories: out, skipped };
}
/** V3 lookup modes for executable CL venues: the contract finds pools by tick spacing (mode 1). */
function v2Lookups(venues, okIds) {
  const out = [];
  for (const v of venues.filter((x) => okIds.has(x.id) && x.executable && x.factory)) {
    if (v.kind === 'dromos' || v.kind === 'ramses') out.push({ id: v.id, address: ethers.getAddress(v.factory.toLowerCase()), mode: 1 });
  }
  return out;
}

module.exports = { plan, tokenAllowlist, preflight, versionOf, versionLabel, assertVersion, txFor, price, priceFreshSetup, SETUP_GAS, sendAll, deployContract, ctorArgs, loadArtifact, artifactFor, capFor, readDeployPolicy, v2Factories, v2Lookups, DEPLOY_POLICY, IFACE, ARTIFACT, ARTIFACT_V2, ARTIFACT_V3 };
