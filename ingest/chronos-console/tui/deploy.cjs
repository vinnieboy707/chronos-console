// PURPOSE: Deploy module or file in chronos-console.
'use strict';
// `chronos deploy` screen. All reads are live; every transaction is listed with its gas estimate and worst-case cost
// before you type YES. See lib/deploy.cjs for what each step does and why.
const { isAddress } = require('../lib/addr.cjs');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const D = require('../lib/deploy.cjs');
const live = require('../lib/live.cjs');
const V = require('../lib/venues.cjs');
const ENV = require('../lib/envfile.cjs');
const { loadConfig, parseEnvFile, resolveEnvKey } = require('../lib/config.cjs');
const { SIGNING_KEYS } = require('../lib/catalog.cjs');
const { redact } = require('../lib/safety.cjs');
const integrity = require('../lib/integrity.cjs');

const say = (s = '') => process.stdout.write(s + '\n');
const eth = (wei) => `${Number(ethers.formatEther(wei)).toFixed(6)} ETH`;
const usd = (n) => (n === null ? '' : ` (≈ $${n.toFixed(2)})`);

/** ask: { secret(label,hint), input(label,{check}) } — the terminal prompts by default; tests pass their own. */
async function runDeploy({ planOnly = false, v1 = false, v2 = false, v3 = false, owner = null, ask = null, log = say, svc = null } = {}) {
  const P = ask || require('./prompt.cjs');
  if (!ask && !planOnly && !process.stdin.isTTY) { log('chronos deploy asks for your YES before sending, so it needs a terminal: run it in Termux.'); return 2; }
  const S = svc || require('../lib/service.cjs');
  const envFile = live.findEnvFile();
  if (!envFile) { log('No .env found. Run: chronos setup'); return 2; }
  const get = (k) => resolveEnvKey((name) => (process.env[name] !== undefined ? process.env[name] : parseEnvFile(envFile)[name]), k);
  // --owner pins the account that must own the contract: the key you unlock has to be it, and with --plan no key is
  // asked at all (the plan is priced from that address; nothing is signed).
  if (owner !== null && owner !== undefined && String(owner).trim() !== '' && !isAddress(String(owner).trim())) {
    log(`--owner ${owner} is not an address. Nothing was sent.`); return 2;
  }
  const pinned = owner && String(owner).trim() !== '' ? ethers.getAddress(String(owner).trim().toLowerCase()) : null;
  const v = integrity.verify();
  if (!v.ok) { log(`Code integrity check failed (${v.sealed ? 'code differs from its seal' : 'not sealed'}). Reinstall before deploying.`); return 2; }
  const art = D.artifactFor({ v1, v2, v3 });
  log(`◆ chronos deploy · ${art.contract}${' ' + (art.versionText || D.versionLabel(art))} · ${art.compiler.split('+')[0]} · OpenZeppelin ${art.openzeppelinContracts} · bytecode sha256 ${art.bytecodeSha256.slice(0, 16)}…`);
  log(`  source: ${art.origin}. Not externally audited.`);
  if (pinned) log(`  Owner account (--owner) ${pinned}: the key you unlock must be this account${planOnly ? '; --plan asks for no key' : ''}`);
  const cfg = loadConfig(envFile);
  if (cfg.problems.length) { log(`${cfg.problems.length} setting(s) missing: run chronos setup first.`); return 2; }
  const { policy, problems } = D.readDeployPolicy(get);
  for (const p of problems) log('  ! ' + p);

  log('\nReading Arbitrum One (Aave, venues, pools)…');
  const st = await live.init(cfg, (k, s, d) => { if (s !== 'run') log(`  ${s === 'ok' ? '✓' : '✗'} ${k}${d ? ' · ' + d : ''}`); });
  const provider = st.provider;
  const weth = st.assets.find((a) => a.address === live.WETH);
  const ethPrice8 = weth && weth.price8 ? weth.price8 : null;
  const venues = V.loadList(live.VENUES_FILE);
  // Curve has no router (pools are allowed one by one); a venue whose router the contract cannot call (Camelot: its
  // swap needs a referrer) is pair-direct only, so its router is neither needed nor sent.
  const execVenues = st.venueReport.filter((r) => r.ok && r.executable && (venues.find((x) => x.id === r.id) || {}).kind !== 'curve').map((r) => { const v = venues.find((x) => x.id === r.id) || {}; return { id: r.id, router: v.routerUsable === false ? null : v.router }; });
  for (const v of execVenues.filter((x) => !x.router)) log(`  ! ${v.id}: pair/pool-direct only (its router is not callable by the contract), so no setRouter is sent; its factory or pools are allowlisted instead`);
  const routers = execVenues.filter((x) => x.router).map((x) => ({ id: x.id, address: ethers.getAddress(x.router) }));
  const traded = new Set(st.markets.filter((m) => m.executable).flatMap((m) => m.pair.map((x) => x.toLowerCase())));
  const assets = st.usable.filter((a) => a.flashEnabled && traded.has(a.address)).map((a) => ({ address: ethers.getAddress(a.address), symbol: a.symbol, decimals: a.decimals, price8: a.price8 }));
  // two tokens can share a symbol (Arbitrum has two USDC): the plan must show which address each cap belongs to
  const symCount = assets.reduce((m, a) => m.set(a.symbol, (m.get(a.symbol) || 0) + 1), new Map());
  for (const a of assets) if (symCount.get(a.symbol) > 1) a.symbol = `${a.symbol} ${a.address.slice(0, 6)}…${a.address.slice(-4)}`;
  const maxLadderUsd = Math.max(...cfg.SIZE_LADDER_USD);
  // contract v2: Balancer vault (read on-chain at init) and the factories it may swap through directly
  let v2cfg = null;
  const setupLikeV2 = v2 || v3; // v3 is v2's setup steps against the v3 runtime
  if (setupLikeV2 && (!st.balancer || !st.balancer.vault)) {
    if (v2) { log('Balancer V2 was not found on this chain read; contract v2 needs its vault. Nothing was sent.'); return 1; }
    log('  · Balancer V2 was not found on this chain read: the v3 contract is deployed with its vault unset (Aave loans only) and no factory or pool allowlist is sent');
  } else if (setupLikeV2) {
    const snap = await live.snapshot(cfg, st); // measures each V2 venue's swap fee from a real quote
    const okIds = new Set(st.venueReport.filter((r) => r.ok).map((r) => r.id));
    const fx = D.v2Factories(venues, okIds, snap.v2Fees || {});
    for (const id of fx.skipped) { const v = venues.find((x) => x.id === id) || {}; log(`  · ${id}: swap fee not measurable right now${v.routerUsable === false ? ' and its router is not callable by the contract: it cannot be traded until a fee is measured' : ', so its pairs trade through its router only'}`); }
    // Curve pools: only on a contract that has setCurvePool (v2.3+), only pools discovered and checked this run
    const curveAble = art.abi.some((x) => x.type === 'function' && x.name === 'setCurvePool');
    const curvePools = curveAble ? st.markets.filter((m) => m.kind === 'curve').map((m) => ({ id: m.id, address: ethers.getAddress(m.address) })) : [];
    v2cfg = { vault: ethers.getAddress(String(st.balancer.vault).toLowerCase()), factories: fx.factories, lookups: D.v2Lookups(venues, okIds), curvePools };
  }
  const execRaw = get('CHRONOS_EXECUTOR_ADDRESS');
  const executor = isAddress(execRaw || '') ? ethers.getAddress(execRaw.toLowerCase()) : null;
  const asAddr = (x) => (isAddress(x || '') ? ethers.getAddress(x.toLowerCase()) : null);
  let contract = asAddr(get('CHRONOS_FLASH_ARB_ADDRESS'));
  if (!contract && asAddr(get('CONTRACT_ADDRESS'))) {
    // CONTRACT_ADDRESS may belong to another tool: use it only if it really is a ChronosFlashArb; otherwise leave it
    const other = asAddr(get('CONTRACT_ADDRESS'));
    const looks = await provider.call({ to: other, data: D.IFACE.encodeFunctionData('MAX_LEGS') }).then((r) => Number(D.IFACE.decodeFunctionResult('MAX_LEGS', r)[0]) === 4).catch(() => false);
    if (looks) { contract = other; const d = ENV.load(envFile); ENV.set(d, 'CHRONOS_FLASH_ARB_ADDRESS', other); ENV.save(d); log(`  ✓ CONTRACT_ADDRESS ${other} is your ChronosFlashArb: saved as CHRONOS_FLASH_ARB_ADDRESS`); }
    else log(`  · CONTRACT_ADDRESS ${other} is not a ChronosFlashArb (another tool's contract?). Left as it is; your ChronosFlashArb is deployed and saved as CHRONOS_FLASH_ARB_ADDRESS, which Chronos uses.`);
  }

  // owner key: your encrypted keystore (passphrase), else .env, else typed hidden (lib/keystore.cjs, tui/owner.cjs).
  // With --owner and --plan no key is resolved at all: the plan is priced from that address and nothing is signed.
  let ow = null, wallet = null, from = null;
  if (!(pinned && planOnly)) {
    ow = await require('./owner.cjs').ownerWallet({ P, get, provider, log, dataDir: require('../lib/live.cjs').DATA, signingKeys: ['DEPLOYER_PRIVATE_KEY', ...SIGNING_KEYS.filter((x) => x !== 'DEPLOYER_PRIVATE_KEY')], hint: 'the wallet that will own the contract and pay for these transactions' });
    if (!ow) return 1;
    wallet = ow.wallet; from = ow.from === 'typed' || ow.from === 'keystore' ? null : ow.from;
    const unlocked = await wallet.getAddress();
    if (pinned && unlocked.toLowerCase() !== pinned.toLowerCase()) { log(`The key you unlocked is ${unlocked}, not your pinned owner ${pinned} (--owner). Nothing was sent.`); return 1; }
  }
  const ownerAddr = pinned || await wallet.getAddress();
  const ownerBal = await provider.getBalance(ownerAddr);
  log(`\nOwner wallet ${ownerAddr}${from ? ` (key from ${from} in your .env)` : ''} · balance ${eth(ownerBal)}${usd(ethPrice8 ? Number((ownerBal * ethPrice8) / 10n ** 18n) / 1e8 : null)}`);

  // contract v3 3.3.0 (R1): the loan asset and every leg's output must be allowed; every token an executable market trades
  // is one a leg can output. A build without setToken gets no token steps (tokens stays null).
  const tokens = D.tokenAllowlist(art) ? [...traded].sort().map((t) => ({ address: ethers.getAddress(t), symbol: ((st.tokenInfo && st.tokenInfo.get(t)) || {}).symbol || null })) : null;
  const pl = await D.plan({ provider, owner: ownerAddr, ownerPinned: Boolean(pinned), label: art.contract, aavePool: live.AAVE, contract, executor, routers, assets, tokens, maxLadderUsd, headroomPct: policy.MAX_LOAN_HEADROOM_PCT, topUpEth: policy.EXEC_GAS_TOPUP_ETH, v2: v2cfg });
  for (const k of pl.kept) log('  ✓ ' + k);
  for (const n of pl.notes) log('  ! ' + n);
  const record = (r) => { try { fs.mkdirSync(live.DATA, { recursive: true }); fs.appendFileSync(path.join(live.DATA, 'deployments.jsonl'), JSON.stringify(r) + '\n', { mode: 0o600 }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the receipt is on-chain either way */ } };
  const yes = async (what) => (await P.input(`Type YES to send ${what}`, { check: () => null })) === 'YES';

  // --- preflight: one screen, before any YES, that says what this run would do and whether it would refuse ---
  // The constructor arguments are the ones the deployment will use (lib/deploy.cjs ctorArgs), so the price shown here
  // is the price sent. A fresh deploy's setup calls go to an address that does not exist yet, so they are priced from
  // SETUP_GAS (the shipped artifact's own setters) rather than eth_estimateGas.
  const lenders = setupLikeV2 ? { vault: v2cfg ? v2cfg.vault : null, morpho: live.MORPHO, v4: live.UNI_V4 } : {};
  let ctor = null, c = null, priced = null;
  if (pl.deploy) {
    ctor = D.ctorArgs(art, live.AAVE, lenders);
    const tx = await new ethers.ContractFactory(art.abi, art.bytecode).getDeployTransaction(...ctor);
    c = await D.price(provider, ownerAddr, [tx], ethPrice8);
    if (pl.steps.length) priced = await D.priceFreshSetup(provider, pl.steps, ethPrice8);
  }
  const fee = await provider.getFeeData();
  const baseFee = fee.maxFeePerGas || fee.gasPrice;
  const pf = D.preflight({
    art, owner: ownerAddr, ownerPinned: Boolean(pinned), signer: wallet ? await wallet.getAddress() : null, executor,
    // `from` is the .env variable the key came from (or 'metamask' when the wallet lives on the phone): a key read from
    // .env is a key the engine can read too, so a plain deploy must not make it the owner. --plan sends nothing.
    ownerFromEnv: from && from !== 'metamask' ? from : null, sending: !planOnly,
    chainId: Number((await provider.getNetwork()).chainId), ethPrice8,
    gas: pl.deploy ? {
      baseFee, deployGas: String(c.each[0]), deployWei: c.worstWei,
      setup: priced ? priced.rows.map((r) => ({ title: r.step.title, gas: String(r.gas) })) : [],
      setupWei: priced ? priced.worstWei : 0n, valueWei: priced ? (priced.value || 0n) : 0n,
      totalWei: c.worstWei + (priced ? priced.worstWei + (priced.value || 0n) : 0n),
    } : null,
  });
  log('\n◆ preflight — what this run would do, before any YES:');
  for (const l of pf.lines) log('  ' + l);
  if (pf.refusals.length) {
    for (const r of pf.refusals) log('  ✗ would refuse: ' + r);
    log('\nNothing was sent.');
    return 2;
  }
  // --plan sends nothing, so a refusal only a real run would hit is stated as what that run would do: the first command
  // in the runbook must not say "none apply" while the run it prices would stop before the YES.
  for (const w of pf.warnings || []) log('  ✗ ' + w);
  if ((pf.warnings || []).length) log('  · --plan sends nothing and goes on. Your real run stops here, before the YES, until you pass --owner with the cold key.');
  else log('  ✓ none of the refusals apply');

  let address = pl.contract;
  if (pl.deploy) {
    log(`\n1 transaction: deploy ${art.contract}(${['Aave pool', 'Balancer vault', 'Morpho Blue', 'Uniswap V4 PoolManager'].slice(0, ctor.length).map((n, i) => `${n} ${ctor[i]}`).join(', ')})`);
    log(`  gas limit ${c.each[0]} · max fee ${ethers.formatUnits(c.maxFee, 'gwei')} gwei · at most ${eth(c.worstWei)}${usd(c.worstUsd)}`);
    if (c.worstWei > ownerBal) { log(`Owner balance ${eth(ownerBal)} is below that. Add ETH on Arbitrum One to ${ownerAddr}, then run chronos deploy again.`); return 1; }
    if (planOnly) {
      // A fresh deploy's setup calls go to an address that does not exist yet, so the node cannot estimate them: the
      // plan shows them from SETUP_GAS (the shipped artifact's own setters, measured on the local EVM and pinned by
      // test/setupcost.test.cjs) and gives the deploy + setup total before anything is sent. After the deploy the
      // exact per-call estimate is used instead.
      if (priced) {
        const s = priced;
        log(`\n${pl.steps.length} setup transaction(s) after the deploy, priced from the shipped artifact (no contract to estimate against yet):`);
        s.rows.forEach((r, i) => log(`  ${i + 1}. ${r.step.title}   ${r.step.why}   gas ≤ ${r.gas}`));
        log(`  at most ${eth(s.worstWei + s.value)}${usd(s.worstUsd)}${s.value ? ` including ${eth(s.value)} sent to the executor` : ''}`);
        log(`\n  deploy + setup, at most ${eth(c.worstWei + s.worstWei + s.value)}${usd(ethPrice8 ? Number(((c.worstWei + s.worstWei + s.value) * BigInt(ethPrice8)) / 10n ** 18n) / 1e8 : null)}`);
        if (c.worstWei + s.worstWei + s.value > ownerBal) { log(`Owner balance ${eth(ownerBal)} is below that. Add ETH on Arbitrum One to ${owner}, then run chronos deploy again.`); return 1; }
      }
      // the command center shows the CLI's own last priced plan; writing it here is what makes page 5 truthful
      try {
        fs.mkdirSync(live.DATA, { recursive: true });
        fs.writeFileSync(path.join(live.DATA, 'last_plan.json'), JSON.stringify({
          at: new Date().toISOString(), v3, deploy: pl.deploy, contract: pl.contract || null,
          deployCost: { eth: Number(ethers.formatEther(c.worstWei)), usd: c.worstUsd, gas: String(c.each[0]) },
          setup: priced ? priced.rows.map((r) => ({ id: r.step.id, title: r.step.title, why: r.step.why, gas: String(r.gas) })) : [],
          setupTotal: priced ? { eth: Number(ethers.formatEther(priced.worstWei)), usd: priced.worstUsd, gas: String(priced.gasTotal), valueEth: Number(ethers.formatEther(priced.value || 0n)) } : null,
          walletBalanceEth: Number(ethers.formatEther(ownerBal)),
        }, null, 2), { mode: 0o600 });
      } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the plan is printed either way; the file is for the command center */ }
      log('\n--plan: nothing sent.'); return 0;
    }
    if (!(await yes('the deployment'))) { log('Not sent.'); return 1; }
    const d = await D.deployContract(wallet, art, live.AAVE, c.each[0], record, lenders.vault || null, lenders.morpho || null, lenders.v4 || null);
    address = d.address;
    log(`  ✓ deployed ${address} · block ${d.block} · tx ${d.hash} · paid ${eth(d.gasUsed * d.effectiveGasPrice)}`);
    const doc = ENV.load(envFile); ENV.set(doc, 'CHRONOS_FLASH_ARB_ADDRESS', address);
    if (pl.replaces) { ENV.set(doc, 'CHRONOS_FLASH_ARB_V1_ADDRESS', pl.replaces); log(`  ✓ your v1 contract ${pl.replaces} kept as CHRONOS_FLASH_ARB_V1_ADDRESS (still yours; withdraw from it any time)`); }
    ENV.save(doc);
    log(`  ✓ CHRONOS_FLASH_ARB_ADDRESS=${address} written to ${envFile}`);
  }
  const todo = pl.steps.map((s) => ({ ...s, tx: D.txFor(s, address) }));
  if (todo.length) {
    const c = await D.price(provider, owner, todo.map((t) => t.tx), ethPrice8);
    const value = todo.reduce((s, t) => s + (t.tx.value || 0n), 0n);
    log(`\n${todo.length} setup transaction(s):`);
    todo.forEach((t, i) => log(`  ${i + 1}. ${t.title}   ${t.why}   gas ≤ ${c.each[i]}`));
    log(`  at most ${eth(c.worstWei + value)}${usd(ethPrice8 ? Number(((c.worstWei + value) * ethPrice8) / 10n ** 18n) / 1e8 : null)} including ${eth(value)} sent to the executor`);
    const bal = await provider.getBalance(ownerAddr);
    if (c.worstWei + value > bal) { log(`Owner balance ${eth(bal)} is below that. Add ETH on Arbitrum One to ${ownerAddr}, then run chronos deploy again (finished steps are skipped).`); return 1; }
    if (planOnly) { log('\n--plan: nothing sent.'); return 0; }
    if (!(await yes(`these ${todo.length} transaction(s)`))) { log('Not sent. Run chronos deploy again when ready; finished steps are skipped.'); return 1; }
    const done = await D.sendAll(wallet, todo, c.each, record);
    for (const d of done) log(`  ✓ ${d.title} · block ${d.block} · tx ${d.hash}`);
  } else if (!pl.deploy) log('\nNothing left to send: the contract is deployed and set up.');

  if (planOnly) { log('\n--plan: nothing sent.'); return 0; }

  const restarted = S.restartIfRunning();
  if (ow && ow.bridge) { ow.bridge.finish('Done: every step is confirmed on chain. You can close this page.'); setTimeout(() => ow.bridge.close(), 3000).unref(); }
  log(`\n${restarted ? '✓ engine restarted with your contract' : 'Engine not running as a service; start it: chronos service install'}`);
  if (!executor) log('Next: run cloud/gcp-setup.sh in Google Cloud Shell, put CHRONOS_EXECUTOR_ADDRESS and CHRONOS_EXECUTOR_KMS_KEY in .env (chronos set …), then chronos deploy again to make it an operator and fund its gas.');
  else log('The engine now shadow-tests your contract every scan and switches to live only when your rules are met.');
  return 0;
}

module.exports = { runDeploy, redact };
