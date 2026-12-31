#!/usr/bin/env node
// PURPOSE: Chronos module or file in chronos-console.
'use strict';
// chronos — one command for the whole console.
const path = require('path');
const ROOT = path.join(__dirname, '..');
const [cmd = 'console', ...rest] = process.argv.slice(2);
const run = (file, args = []) => { process.argv = [process.argv[0], path.join(ROOT, file), ...args]; require(path.join(ROOT, file)); };

const HELP = `
  ◆ CHRONOS — flash-loan arbitrage engine for Arbitrum One (shadow test first; live only when your rules are met)

  chronos version       which build this is (also --version)
  chronos               open the live dashboard
  chronos autopilot     do everything that does not need you, then list what does
  chronos setup         import keys from this phone, paste missing ones, settings, action checklist
  chronos env           every variable grouped by what it buys, what is missing, and the order to set it
                        (add --mainnet and it refuses to continue while a required name is unresolved)
  chronos guide         the walkthrough: clickable links, one drafted answer per step, nothing sent for you
  chronos migrate       apply the tracked AI-monitor migration, or print it when no access token is set
  chronos status        write the status report PDF (commit, tests, percentages, remaining work, disclosure)
  chronos report        the report library: brief (daily), weekly, board (CEO pack) and status; due says what is owed, schedule prints the crontab lines; --json prints one live status shot: heartbeat age, open positions, gas, mirror tag, gate status (exit 1 when not alive or a read FAILED)
  chronos journal       the receipts: every scan, quoted candidate and trade, hash-chained; verify names the exact line if one was edited (summary default, verify, tail N, import [file], --json)
  chronos calls         external calls per provider host in the last hour and the last 24 h, as the engine and the dashboard counted them (RPC posts and calls, Supabase, explorers, AI, mail; hosts only, never a path or a key; --json)
  chronos telemetry     which credential is being spent, how much of its published allowance, and whether the engine is idle, working, failing or back (--follow, --json, --reset)
  chronos activate      the domino ramp: each domino's preflight, its trigger, the remedy for every failure it can meet, and a progress gauge (--keep-going, --dry, --json)
  chronos pages         every page and screen, the ten pages an enterprise owner needs, and the audit prompt that closes the gaps (--json, --prompt, --check)
  chronos accuracy      R8: the retry ladder every fact read follows (attempts, methods, waits, timeouts, budget), read from docs/skills/retry-ladder.json (--json)
  chronos liq           the contested-liquidation policy: every parameter and its bounds, the bid arithmetic (needs --eth-usd) and the measured ceiling (--bid, --json)
  chronos loops         every closed loop in this repository, what is stale, and which modules sit outside any loop (--check, --json)
  chronos sources       the sources ingested here, each claim's anchor and status, and the generated note (--write, --json)
  chronos login         the device-only sign-in policy: who may log in, from which device, and how to enrol it (--steps, --json)
  chronos timeline      the order of a change-set and of a day, each job's next run, and any phase that fires out of order (--check, --json)
  chronos inbox         one notification as an ordered walkthrough with its drafted answers, saved to the clipboard (--from-json, --copy, --json)
  chronos sentinel      the idle review: what happened since the last one, proposed for approval and never applied (--idle, --apply, --json)
  chronos monitor       read the engine's rows into findings; --apply runs only the rows you approved
  chronos set KEY       change one setting or key (checked; secrets are typed hidden)
  chronos release-check  run the release gate (default branch, docs, syntax, settings, contract, server deployed, counterparts, planted bugs, the archive installs, tests)
  chronos role R        this device's role: primary (your laptop: does the heavy work, the only sender) or standby
  chronos vault set N   save resend_api_key or alert_email in your Supabase Vault, typed hidden (for alert emails)
  chronos ask "…"       ask the VP's analyst (docs, logs, mind-state, Blockscout, allowlisted web; read-only)
  chronos archive       the VP's documentation archive: search <words> · sync (copies your Drive documents, never secrets)
  chronos nodes         every node and websocket: provider, plan limits (from their docs), its turn in the scans (alias: providers)
  chronos latency       round trips from this device to your nodes, Arbitrum's public RPC and its sequencer endpoint, and the sequencer feed's open time and frame gap (read-only: sends nothing; [N] [--feed-sec S] [--no-feed] [--json])
  chronos caps          what the V3 contract supports against what this console can do with it (sources, DEX kinds, legs, encoder, gaps)
  chronos encode        build the V3 execute(...) call for a route and a lender: --route <file> (or -), then --simulate (eth_call, nothing sent) or --send (owner key, typed YES)
  chronos burst         100 flash-loan attempts on the best cloud route, each simulated by eth_call: no signature, no gas; prints the hit rate and writes a JSON report (--attempts N up to 100, --route a>b, --size USD, --json, --out FILE)
  chronos markets       dYdX v4 perpetuals from the public indexer (read-only, no key) — --limit N, --symbol BTC-USD
  chronos basis         dYdX v4 perp against Arbitrum spot: basis in bps, funding per day, open interest, largest dislocation first (read-only, no key; it ranks where to look, it cannot size or send)
  chronos sol scan|watch|policy   Solana, read-only: SOL/USDC and SOL/USDT round trips across two venues, ranked by net after fees, with the fee line apart from the price gap. watch repeats the same scan for a time budget (--minutes 10) and names every moment a route cleared its fees; policy prints the thresholds with the run behind each (Jupiter's free quote API and a keyless RPC; sends nothing; --size USD, --venues A,B, --json)
  chronos chains        every chain in the registry (Ethereum, Arbitrum One, Base, OP Mainnet): config rows, or --verify reads each chain, quotes 0.01 WETH→USDC and reads the attached arbitrage contract; FAILED exits 1 (--json)
  chronos attach        read the attached arbitrage contract from its chain: code size, owner, paused, key settings; read-only, never sends (--json)
  chronos history       what old blocks teach: study | anomalies | contracts (measured lessons, live bytecode comparison of the winners)
  chronos study --sizes  offline, from your receipts journal and last scan: netExpected and netRealized by trade size, and a what-if for a ladder and screen ([--ladder 25,50,…] [--screen-sizes 200,500,1000]; default your settings)
  chronos center        the read-only command center on http://127.0.0.1:8787 (ten views; --json prints the snapshot, --port changes the port, --host 0.0.0.0 binds every interface for a cloud preview)
  chronos deploy        deploy ChronosFlashArbV3 and set it up: V3 and V4 legs, Morpho and the Uniswap V4 PoolManager (asks YES before each send; a preflight screen states the contract, its version and hash, its owner and operator, the gas at the current base fee and the refusals (including a .env key as owner without --owner) before it asks; --plan shows costs only; --v1 deploys the old v1 contract, --v2 the v2 one, only if you name them; --owner 0x… pins the owner account: the key you unlock must be it, and --plan then asks for no key)
  chronos payout        move your contract's confirmed profit: T1 reserve to TAX_RESERVE_VAULT, rest to PAYOUT_WALLET_ADDRESS
  chronos research [h]  what flash-loan arbitrage actually landed on Arbitrum in the last h hours (default 2): contracts, legs, venues, gas, kept
  chronos explorers [chain] [--probe]  read-only: every block explorer per chain (Arbitrum One, Ethereum, Base, OP Mainnet, Solana), which are asked and why not; --probe asks each one for the chain head once and checks two agree
  chronos oneinch      the slow loop, run now: 1inch's routable sources against venues.json (a family we lack is flagged) and its fee-on-transfer tokens (the full list is in data/live/oneinch.json); never called by a scan, a quote or a send
  chronos service …     background engine: install | status | start | stop | restart | logs | uninstall
  chronos logs [n]      every log this device writes in one view (engine out/err, crash, errors, notifications, update, key agent, Drive), newest last; exit 1 when a tail holds an error
  chronos cloud-pack    write chronos-settings.env (your settings, no secrets) for the Google Cloud engine
  chronos keys          every wallet address and key in one sitting, in order (websocket derived from your node when it can be)
  chronos keys export   seal every setting and your owner keystore into chronos-keys.enc (passphrase) for another device
  chronos keys import   restore them on a new phone or computer from chronos-keys.enc
  chronos keys inject   save every key already in this shell (Settings → Secrets) into the .env, tested, values never shown
  chronos owner save    keep your owner private key encrypted here: deploy and payouts then ask only its passphrase
  chronos progress      the road to cash: each milestone, verified from the chain, receipts and your checks
  chronos executor      save the HSM executor your cloud engine offered (address + KMS key name; nothing to copy)
  chronos tune small-trades | undo   smaller trade sizes ($25 up) and a gas-based floor ($0.05, 1.5× gas): shows before → after, asks YES
  chronos liquidations [days] [--arbitrum|--base]   read-only: every Aave liquidation on Arbitrum and Base, what winners kept, the auction's share, build or not (Etherscan key)
  chronos balances      read-only: ETH and main tokens of your owner, executor, contract (payout, tax vault) on Arbitrum One, Base, Ethereum; marks EIP-7702 smart accounts
  chronos upgrade-notes  read-only: one line for each setting in your .env whose meaning changed since the version you upgraded from (install.sh prints it; nothing is changed)
  chronos study --winners  read-only, through your Etherscan key: the top arbitrage contracts of recent days on Arbitrum, the share of winners our own pools could reach, GO / NO-GO; saved as it goes ([--days 30] [--windows 24] [--window-blocks 240] [--budget 20000] [--resume])
  chronos uniswapx      read-only: are UniswapX orders on Arbitrum One worth filling? open orders (your UNISWAP_API_KEY) priced on our own pools after gas and fees, the reactor's fills and its fillers (your ETHERSCAN_API_KEY), GO / NO-GO; nothing is signed or sent ([--days 7] [--pages 5] [--history-only])
  chronos narrate       the engine explains what it is doing, out loud, live (space pause/resume · n next · r repeat · q quit; your place is kept) · --voices · --from-start
  chronos executor import | unlock | lock | status   your own operator key signs trades on this phone (encrypted keystore + key agent)
  chronos bundle-functions  one deployable file per edge function, auth.ts inlined (--out DIR)
  chronos update        get the newest private release for this device, install it, then open the dashboard
  chronos build         pack the release archive from the sealed code (+ POLICIES.md) and prove it installs
  chronos rehearse [A [B]]  install and upgrade the shipped archives the way a device does: unpack, install.sh, doctor, verify; this release passes the whole gate on a fresh install and again after the upgrade, which must keep .env and data/ (no chain, no phone)
  chronos publish [F]   publish a release (newest chronos-console*.tgz in Downloads) to your approved devices; refuses an archive chronos rehearse has not signed off on
  chronos device        this device's approval status and pairing code
  chronos scan          one scan, printed as text (sends nothing)
  chronos cadence       the real gap between scans and, for a long one, the waits and errors logged between them (read-only; alias: gaps)
  chronos genie         the whole brain in one read-only briefing: six sections, the next real commands (--open opens the portal)
  chronos genie ask|chat  talk to him: ask "…" once, or chat; he remembers the thread and answers from engine facts
  chronos genie hive    the honeycomb: fifteen cells read from the console's own state, unmeasured counted apart from failing, one ask for you
  chronos genie money   the money policy, every profitability model, and what is untapped right now
  chronos genie memory  what he remembers (push: sync to genie_threads/genie_messages · --new: a new thread)
  chronos genie recall  photographic memory: every record this device holds, verbatim with its file and sha256, plus the public indexes it can reach; says what it does not hold (--offline skips them)
  chronos genie voice   the speaker: --sex female|male|neutral --accent en-GB (saved in .env, used by narrate)
  chronos genie learn   index your own files into the archive (secrets skipped, every text scrubbed)
  chronos genie email   the letter: an enterprise-formatted email through your project and Resend (--dry prints it)
  chronos genie cells   the roster: every cell and agent, its purpose, capabilities and its own idle/active/dormant state; Genie alone delegates (assign|submit|accept|reject|wake|learn on any cell or agent, --prepare locks the idle state, --json)
  chronos frontier      read-only: the pools priced outside Aave's universe, valued from their own contracts (sends nothing)
  chronos autoseal      staggered change-set publisher: seal → gate (cached) → commit tracked files (dry run without --commit)
  chronos handoff [F]   file this handoff in your Supabase reports (default HANDOFF.md; refused when it holds a secret)
  chronos measure       timed measurement run with GO / NO-GO (sends nothing)
  chronos registry-fix   (registry_fix.cjs) repair what the audit flags, chain-supplied addresses only, after a backup (--yes writes)
  chronos audit         check src/registry.ts pools on-chain
  chronos gas 0xTX…     measured gas from your real transactions
  chronos connections   probe every connection and integration live (read-only; names only)
  chronos watch-allow   read-only diff: what your contract allows vs what executable venues need (exit 1 while anything is missing; --paper adds the factories the old-block reports cannot name, and a seconds argument re-checks on that pause, 30 s at the least, e.g. --paper 100)
  chronos session [close]  every-session hygiene: seal, docs, env names, tree (close: the session-close checklist); read-only
  chronos doctor        check settings, policies, nodes and services
  chronos assist [Q]    help agent: finds every problem, says what is fixed automatically and what needs you; answers Q (--fix: run the safe fixes, each verified)
  chronos test          run the test suite
  chronos strict        scrutinise every file in strict mode: the directive first, every relative require resolved to one exact file inside the console, no bare catch or error listener, no generated code (--json; exits 1 on any finding)
  chronos t0 [--sweep]  the money tier (every T0 file) file by file: the test that fails when the file is cut, or the named gap and what would close it (--sweep runs every cut)
  chronos phone         keep the engine running on this phone: starts it, restarts it whenever Termux opens, wake lock, boot start, battery setting, checks it reaches your portal
  chronos beat          the newest heartbeat row in your portal, its age in minutes; exits 1 when it is older than --stale-min (default 5 minutes). The engine writes that row on every change of mode, status or pause, and at least once a minute. Needs SUPABASE_URL and SUPABASE_SECRET_KEY (the sb_secret_ key; the legacy SUPABASE_SERVICE_KEY still works)
  chronos watch-logs    one review of the logs and the portal: incidents, heartbeat, stuck queue, error lines, stale narration; §15 says every 30 min (—loop)
  chronos mainnet       every remaining step to trade on Arbitrum One, in order (settings, real checks, contract v2, executor); safe to run again. --yes (or any shell without a terminal) prints the plan: read-only checks run, nothing is asked or sent
  chronos verify-real   run every test stand-in's real counterpart: your RPC, Multicall3, Aave, venues, a real quote, websocket feed, deployed contract, contract v2 against the real protocols (one eth_call), KMS, release service and its database's grants, phone notification, webhook, AI agent. Sends nothing on chain
  chronos provenance    compile the shipped contract artifact from its own source and compare it with the deployment (--onchain reads eth_getCode). Sends nothing
  chronos docs          regenerate the reference sections of the docs from the code (--check: report stale docs)
  chronos verify        check the code against its integrity seal
  chronos unlock        make the code editable (for a deliberate change)
  chronos lock          make the code read-only again (chronos seal also does this)
  chronos seal          record the current code as trusted and lock it again
  chronos help          this text

  Sends happen only in three places: the engine in LIVE mode (signed by your Google Cloud HSM key), and chronos deploy
  and chronos payout (signed by your owner key, after you type YES).
`;

require(path.join(ROOT, 'lib', 'strict.cjs')).installGlobalGuards({});
// Raw signing keys must never exist as environment variables: warn loudly, refuse to inject or deploy with them.
try {
  const bad = require(path.join(ROOT, 'lib', 'strict.cjs')).findRawKeys(process.env).filter((k) => /WALLET_PRIVATE_KEY|MNEMONIC|SEED_PHRASE|^SEED$/.test(k));
  if (bad.length) throw new Error(`refusing to run: raw signing key in Settings → Secrets / shell: ${bad.join(', ')} — delete it, use the encrypted keystore (chronos owner save / chronos executor import), never a raw key`);
} catch (e) { if (['deploy', 'payout', 'executor', 'owner'].includes(cmd)) { console.log('✗ ' + String(e.message).slice(0, 220) + ' (nothing was sent)'); process.exit(78); } }
// the call meter counts every external call of a long-running process by host (data/live/calls.json; chronos calls reads it)
if (['daemon', 'console', 'ui', 'dash'].includes(cmd)) require(path.join(ROOT, 'lib', 'callmeter.cjs')).install({ name: cmd === 'daemon' ? 'engine' : 'console' });

(async () => {
  // --chain selects which network the read-only commands look at, and is refused on anything that could send, sign or
  // spend: a registry entry is not permission to move money on a chain with no contract (lib/networks.guard).
  const ci = rest.indexOf('--chain');
  const chainArg = ci >= 0 ? (rest[ci + 1] || '') : null;
  if (chainArg !== null) {
    const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
    const envF = liveM.findEnvFile(); const env = { ...(envF ? parseEnvFile(envF) : {}), ...process.env };
    const g = require('../lib/networks.cjs').guard({ command: cmd, chain: chainArg, env });
    if (!g.ok) { console.log(`✗ ${g.why}\n  ${g.fix}`); process.exit(2); }
    if (g.readOnly) console.log(`◆ ${g.net.name} (${g.net.id}): read-only — this install has no contract deployed there.`);
  }
  switch (cmd) {
    case 'console': case 'ui': case 'dash': return require(path.join(ROOT, 'tui', 'app.cjs')).main();
    case 'setup': { const ctx = await require('../tui/setup.cjs').runSetup(); if (ctx.summary.length) { console.log('◆ Came online during this setup:'); for (const n of ctx.summary) console.log('  ✓ ' + n); } console.log('Next: chronos'); process.exit(0);  return; }
    case 'center': {
      // Read-only command center: one telemetry endpoint, four views (readiness, heartbeat, deploy plan, receipt) over
      // files the CLI already wrote. It binds loopback only and answers GET only, so the deploy stays a
      // prepare-and-authorise handoff: page 5 hands the owner the command to run where the key lives.
      const C = require('../lib/centerlive.cjs'); const CS = require('../lib/centerserver.cjs');
      const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
      const envF = liveM.findEnvFile(); const env = envF ? parseEnvFile(envF) : {};
      const pkg = require(path.join(ROOT, 'package.json'));
      const snap = () => C.snapshot({ root: ROOT, env, version: pkg.version, nowSec: Math.floor(Date.now() / 1000) });
      if (rest.includes('--json')) { console.log(JSON.stringify(snap(), null, 2)); process.exit(0); }
      const pi = rest.indexOf('--port'); const port = pi >= 0 && rest[pi + 1] ? Number(rest[pi + 1]) : 8787;
      if (!Number.isInteger(port) || port < 1024 || port > 65535) { console.log('✗ --port must be an integer between 1024 and 65535'); process.exit(1); }
      const hi = rest.indexOf('--host'); const host = hi >= 0 && rest[hi + 1] ? String(rest[hi + 1]) : '127.0.0.1';
      if (!['127.0.0.1', '0.0.0.0', 'localhost', '::1'].includes(host)) { console.log(`✗ --host ${host} is not one of 127.0.0.1, 0.0.0.0, localhost, ::1`); process.exit(1); }
      const server = CS.createCenterServer({ dir: path.join(ROOT, 'web', 'center'), snapshot: snap });
      const info = await CS.listen(server, { port, host });
      console.log(`◆ command center: ${info.url}`);
      // 0.0.0.0 is how a cloud preview reaches it. The page is read-only and carries no key, so the exposure is a read
      // of numbers the CLI already wrote — never a signing surface.
      if (host === '0.0.0.0') console.log('  bound to every interface: anyone who can reach this port can read the telemetry; it holds no key and cannot send.');
      console.log('  read-only: GET only, no key, no wallet, no send. The deploy is a prepare-and-authorise handoff — page 5 gives you the command to run where the owner key lives.');
      return;
    }
    case 'caps': {
      // what the shipped contract supports versus what this console can actually do with it: measured, with the gaps named.
      const CAP = require('../lib/capability.cjs');
      for (const l of CAP.lines(CAP.audit())) console.log('  ' + l);
      return;
    }
    case 'markets': {
      // dYdX v4 perpetuals from the public indexer: market context only, no key, no signature, never executable liquidity.
      const DYDX = require('../lib/dydx.cjs');
      const li = rest.indexOf('--limit'); const limit = li >= 0 && rest[li + 1] ? Number(rest[li + 1]) : 15;
      const si = rest.indexOf('--symbol'); const sym = si >= 0 ? rest[si + 1] : null;
      const rows = sym ? [await DYDX.market(sym)] : await DYDX.markets({ limit: Number.isInteger(limit) && limit > 0 ? limit : 15 });
      console.log('  dYdX v4 perpetuals · public indexer · read-only');
      console.log('  ' + 'market'.padEnd(12) + 'price'.padStart(12) + '24h volume'.padStart(14) + 'open interest'.padStart(14) + 'next funding'.padStart(14));
      for (const m of rows) {
        const f = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d }) : '—');
        console.log('  ' + m.ticker.padEnd(12) + f(m.price).padStart(12) + f(m.volume24hUsd, 0).padStart(14) + f(m.openInterestUsd, 0).padStart(14) + (Number.isFinite(m.nextFundingRate) ? (m.nextFundingRate * 100).toFixed(4) + '%' : '—').padStart(14));
      }
      return;
    }
    case 'basis': {
      // Cross-system and read-only: what a dYdX v4 perpetual is priced at against Arbitrum spot, from the Aave oracle
      // the scanner already trusts. Two systems that share no infrastructure: a Cosmos chain's public indexer on one
      // side, the EVM oracle on the other. It ranks where to look first (lib/basis.cjs); it cannot size, approve or send.
      const B = require('../lib/basis.cjs');
      const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
      const envF = liveM.findEnvFile(); const fileEnv = envF ? parseEnvFile(envF) : {};
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : fileEnv[k]);
      const url = get('ARB_RPC_URL') || get('ARBITRUM_RPC_URL') || 'https://arb1.arbitrum.io/rpc';
      const provider = new (require('ethers').JsonRpcProvider)(url, 42161, { staticNetwork: true });
      let t;
      try { t = await B.table({ provider }); }
      catch (e) { console.log(`✗ ${String(e.message).split('\n')[0].slice(0, 180)}\n  nothing was sent: this command only reads.`); process.exit(1); }
      if (rest.includes('--json')) { console.log(JSON.stringify({ ...t, prior: [...t.prior] }, null, 2)); return; }
      for (const l of B.lines(t)) console.log(l);
      return;
    }
    case 'sol': {
      // Solana, read-only (lib/solana.cjs): buy the quote token on one venue and sell it back on another, then keep what
      // the fees leave. Every quote is pinned to one venue by Jupiter's free API, so two venues are compared at the same
      // block; the priority fee comes from a keyless RPC. Nothing here signs, sends, builds a transaction or reads a
      // wallet, and a call that fails is printed as failed instead of being filled in.
      const S = require('../lib/solana.cjs');
      const sub = rest[0] || 'scan';
      if (!['scan', 'watch', 'policy'].includes(sub)) { console.log('usage: chronos sol scan|watch|policy [--size USD] [--venues A,B] [--minutes N] [--json]'); process.exit(2); }
      if (sub === 'policy') { for (const l of require('../lib/solpolicy.cjs').explain()) console.log('  ' + l); process.exit(0); }
      const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
      const envF = liveM.findEnvFile(); const fileEnv = envF ? parseEnvFile(envF) : {};
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : fileEnv[k]);
      const argOf = (name) => { const i = rest.indexOf(name); return i >= 0 && rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : null; };
      const listOf = (raw) => String(raw || '').split(',').map((x) => x.trim()).filter(Boolean);
      const venues = listOf(argOf('--venues') || get('SOL_SCAN_VENUES'));
      const size = Number(argOf('--size') || get('SOL_SCAN_SIZE_USD') || S.DEFAULTS.sizeUsd);
      const common = {
        rpcUrl: get('SOL_RPC_URL') || S.DEFAULTS.rpcUrl,
        quoteUrl: get('SOL_QUOTE_URL') || S.DEFAULTS.quoteUrl,
        sizeUsd: size, venues: venues.length ? venues : S.DEFAULTS.venues,
      };
      if (sub === 'watch') {
        // The same scan, repeated until the budget is spent. Progress goes to the terminal, one line a round.
        const minutes = Number(argOf('--minutes') || S.DEFAULTS.watchMinutes);
        let wrep;
        try {
          wrep = await S.watch({ ...common, minutes, onRound: (r, i) => console.log(`  round ${i}: ${r.status} · ${r.tested || 0} tested · ${r.cleared || 0} cleared · ${r.actionable || 0} actionable`) });
        } catch (e) { console.log(`✗ ${String(e.message).split('\n')[0].slice(0, 180)}\n  nothing was sent: this command only reads.`); process.exit(1); }
        if (rest.includes('--json')) console.log(JSON.stringify(wrep, null, 2));
        else for (const l of S.watchLines(wrep)) console.log(l);
        if (!rest.includes('--json')) {
          try { const w = S.watchWrite(wrep); console.log(`  wrote ${path.relative(ROOT, w.json)}, ${path.relative(ROOT, w.md)} and ${path.relative(ROOT, w.rounds)}`); }
          catch (e) { console.log(`  ! the report could not be written: ${String(e.message).split('\n')[0].slice(0, 120)}`); }
        }
        process.exit(wrep.status === 'FAILED' ? 1 : 0);
      }
      let rep;
      try { rep = await S.scan(common); }
      catch (e) { console.log(`✗ ${String(e.message).split('\n')[0].slice(0, 180)}\n  nothing was sent: this command only reads.`); process.exit(1); }
      if (rest.includes('--json')) console.log(JSON.stringify(rep, null, 2));
      else for (const l of S.lines(rep)) console.log(l);
      if (!rest.includes('--json')) {
        try { const w = S.write(rep); console.log(`  wrote ${path.relative(ROOT, w.json)} and ${path.relative(ROOT, w.md)}`); }
        catch (e) { console.log(`  ! the report could not be written: ${String(e.message).split('\n')[0].slice(0, 120)}`); }
      }
      process.exit(rep.status === 'FAILED' ? 1 : 0);
      return;
    }
    case 'chains': {
      // Every chain in the registry: config rows by default; --verify reads each chain from its own entry and quotes
      // WETH→USDC through that entry's QuoterV2, then reads the attached arbitrage contract. A failed read is printed
      // as FAILED and exits 1 — never a zero.
      const N = require('../lib/networks.cjs');
      const MC = require('../lib/multichain.cjs');
      const AT = require('../lib/attach.cjs');
      const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
      const envF = liveM.findEnvFile(); const env = { ...(envF ? parseEnvFile(envF) : {}), ...process.env };
      const only = chainArg !== null ? N.resolve(chainArg) : null;
      const keys = only ? [Object.keys(N.NETWORKS).find((k) => N.NETWORKS[k] === only)] : Object.keys(N.NETWORKS);
      const jsonOut = rest.includes('--json');
      if (!rest.includes('--verify')) {
        const rows = N.list(env).filter((r) => !only || r.chainId === only.id);
        if (jsonOut) { console.log(JSON.stringify({ chains: rows, attachments: AT.ATTACHMENTS, refused: AT.REFUSED }, null, 2)); return; }
        for (const r of rows) console.log(`  ${r.key.padEnd(9)} ${String(r.chainId).padStart(6)}  ${r.name.padEnd(13)} ${r.deployed ? 'tradeable' : 'view only '}  ${r.rpcFromEnv ? 'rpc: your own' : 'rpc: public'}  quote WETH→USDC 0.05%`);
        console.log('\n  chains --verify reads every chain (id, code at every registered contract, WETH→USDC quote) and the attached arbitrage contract; a failed read says FAILED and exits 1.');
        console.log('  chronos attach reads the attached arbitrage contract on its own (read-only, never sends).');
        return;
      }
      const get = (k) => env[k];
      const res = await MC.readAll({ chains: keys, get });
      const att = await AT.readAll({ chains: keys, get });
      if (jsonOut) {
        console.log(JSON.stringify({ ...res, attachments: att.attachments, refused: att.refused }, null, 2));
        if (!res.ok || !att.ok) process.exit(1);
        return;
      }
      for (const r of res.chains) {
        console.log(`\n${r.name} (${r.chainId}): ${r.ok ? 'OK' : 'FAILED'}`);
        if (!r.ok) for (const f of r.failed || []) console.log(`  ✗ FAILED ${f}`);
        for (const c of (r.verify && r.verify.checks) || []) console.log(`  ${c.absent ? '·' : c.ok ? '✓' : '✗'} ${c.what.padEnd(20)} ${c.detail}`);
        if (r.quote && r.quote.ok) console.log(`  ✓ quote 0.01 WETH → ${r.quote.amountOut} USDC (raw, fee 0.05%, block ${r.quote.block})`);
        else console.log(`  ✗ quote FAILED ${r.quote && r.quote.why}`);
        if (!r.ok && r.tried && r.tried.length) for (const t of r.tried) console.log(`  · tried ${t}`);
      }
      for (const a of att.attachments) {
        console.log(`\nattached ${a.role} ${a.name} ${a.address} on ${a.chain}: ${a.ok ? 'OK' : 'FAILED'}`);
        if (!a.ok) { console.log(`  ✗ FAILED ${a.why}`); for (const t of a.tried || []) console.log(`  · tried ${t}`); continue; }
        console.log(`  ✓ code ${a.codeSize} bytes · block ${a.block} · owner ${a.owner} · paused ${a.paused} · MAX_LEGS ${a.maxLegs}`);
      }
      for (const r of att.refused || []) if (keys.includes(r.chain)) console.log(`\nnot attached: ${r.address} on ${r.chain} — ${r.why}`);
      if (!res.ok || !att.ok) process.exit(1);
      return;
    }
    case 'attach': {
      // The attached arbitrage contract only: real chain state, read-only. Never signs, sends or changes a contract.
      const AT = require('../lib/attach.cjs');
      const N = require('../lib/networks.cjs');
      const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
      const envF = liveM.findEnvFile(); const env = { ...(envF ? parseEnvFile(envF) : {}), ...process.env };
      const only = chainArg !== null ? N.resolve(chainArg) : null;
      const keys = only ? [Object.keys(N.NETWORKS).find((k) => N.NETWORKS[k] === only)] : null;
      const res = await AT.readAll({ chains: keys, get: (k) => env[k] });
      if (rest.includes('--json')) { console.log(JSON.stringify(res, null, 2)); if (!res.ok) process.exit(1); return; }
      for (const a of res.attachments) {
        console.log(`\n◆ attached ${a.role}: ${a.label} · ${a.address} · ${a.chain} (${a.chainId}) · read-only`);
        if (!a.ok) { console.log(`  ✗ FAILED ${a.why}`); for (const t of a.tried || []) console.log(`  · tried ${t}`); continue; }
        const s = a.settings;
        console.log(`  ✓ code          ${a.codeSize} bytes at block ${a.block}`);
        console.log(`  ✓ owner         ${a.owner}`);
        console.log(`  ✓ paused        ${a.paused}`);
        console.log(`  · pendingOwner  ${a.pendingOwner}`);
        console.log(`  · version       ${a.version || 'no version() getter (V2 build)'}`);
        console.log(`  · MAX_LEGS      ${a.maxLegs}`);
        console.log(`  · maxLoan       WETH ${s.maxLoan.weth} wei · USDC ${s.maxLoan.usdc} wei`);
        console.log(`  · lenders       Aave ${s.lenders.aavePool} · Balancer ${s.lenders.balancerVault} · Morpho ${s.lenders.morphoBlue} · Uniswap V4 ${s.lenders.uniswapV4PoolManager}`);
        console.log(`  · allowlist     Uniswap V3 factory ${s.allowlist.uniswapV3Factory.address} allowed=${s.allowlist.uniswapV3Factory.allowed} v2FeeBps=${s.allowlist.uniswapV3Factory.v2FeeBps} v3Lookup=${s.allowlist.uniswapV3Factory.v3Lookup}; router ${s.allowlist.uniswapV3Router.address} allowed=${s.allowlist.uniswapV3Router.allowed}`);
      }
      for (const r of res.refused || []) console.log(`\n✗ not attached: ${r.address} on ${r.chain} — ${r.why}`);
      if (!res.ok) process.exit(1);
      return;
    }
    case 'history': {
      // What old blocks teach: measured lessons from studied arbitrage rows (tooling/chain-history/audit.cjs), and a
      // live bytecode comparison of the winners' own contracts. Read-only: reads report files, calls eth_getCode only.
      const OB = require('../lib/oldblocks.cjs'); const fs2 = require('fs'); const { ethers: E } = require('ethers');
      const sub = rest[0] && !rest[0].startsWith('--') ? rest[0] : 'study';
      const given = rest.slice(1).filter((a) => !a.startsWith('--'));
      const defaults = ['report-A.json', 'report-B.json'].map((f) => path.join(ROOT, '..', '..', 'tooling', 'chain-history', f)).filter((f) => fs2.existsSync(f));
      const files = given.length ? given : defaults;
      if (!files.length) { console.log('✗ no old-block report found. Mine one first:\n  node tooling/chain-history/audit.cjs collect <fromBlock> <toBlock> events.json\n  node tooling/chain-history/audit.cjs analyze events.json report.json'); process.exit(1); }
      const reports = files.map((f) => JSON.parse(fs2.readFileSync(f, 'utf8')));
      const rows = reports.flatMap((r) => r.rows || []);
      const paper = [...new Set(reports.flatMap((r) => (r.venuesYouLack || []).map((v) => v.factory)))];
      if (sub === 'contracts') {
        // compare the winners' runtime code: size, capabilities, bot family, bottleneck — from eth_getCode only
        const top = OB.study(rows).byContract.slice(0, Number((rest.find((a) => a.startsWith('--top=')) || '--top=10').split('=')[1]) || 10);
        const url = process.env.ARB_RPC_URL || process.env.ARBITRUM_RPC_URL || 'https://arb1.arbitrum.io/rpc';
        const p = new E.JsonRpcProvider(url, 42161, { staticNetwork: E.Network.from(42161) });
        const cid = BigInt(await p.send('eth_chainId', []));
        if (cid !== 42161n) { console.log(`✗ RPC reports chain ${cid}, not Arbitrum One`); process.exit(1); }
        const codes = {};
        await Promise.all(top.map(async (c) => { try { codes[c.contract] = await p.getCode(c.contract); } catch (_) { codes[c.contract] = '0x'; } }));
        const cmp = OB.compareContracts(rows, codes);
        console.log(`◆ winners' contracts · ${top.length} addresses · built ${new Date().toISOString().slice(0, 10)}`);
        for (const c of cmp.table) console.log(`\n  ${c.contract}\n    ${c.size} bytes · family ${c.family || 'unique'} · ${c.txs} txs · ${c.wins} won · kept $${c.keptUsd} · gas $${c.medianGasUsd}/tx\n    has: ${c.capabilities.join(', ') || 'none of the known capabilities'}\n    bottleneck: ${c.bottleneck || 'none detected'}`);
        if (cmp.families.length) console.log(`\n  bot families: ${cmp.families.map((f) => `${f.family} ×${f.count}`).join(' · ')}`);
        return;
      }
      if (sub === 'anomalies') {
        for (const a of OB.anomalies(rows, { paperVenues: paper })) console.log(`  ${a.kind}: ${a.count}${a.of ? '/' + a.of : ''} — ${a.detail}\n    → ${a.action}`);
        return;
      }
      const res = OB.lessons({ rows, paperVenues: paper });
      const st = OB.study(rows);
      console.log(`◆ old blocks · ${st.trades} studied trades · ${st.wins} won (${st.winPct}%) · ${reports.length} window(s)`);
      console.log(`  median winner kept $${st.medianKeptUsd} against $${st.medianGasUsd} gas · gas is ${st.gasSharePct}% of the take`);
      for (const l of res.lessons) console.log(`\n  ${l.id}\n    ${l.claim}\n    → ${l.action}\n    check: ${l.check}`);
      for (const s of res.skipped) console.log(`  (no lesson on ${s.what}: ${s.samples} samples, needs ${s.need})`);
      const DATA = require('../lib/live.cjs').DATA;
      fs2.mkdirSync(DATA, { recursive: true });
      fs2.writeFileSync(path.join(DATA, 'lessons.json'), JSON.stringify({ ...OB.digest(res), study: { trades: st.trades, wins: st.wins, winPct: st.winPct, gasSharePct: st.gasSharePct, byShape: st.byShape.slice(0, 8), byVenue: st.byVenue.slice(0, 8) }, windows: reports.map((r) => r.window) }, null, 2), { mode: 0o600 });
      console.log(`\n  written to ${path.join(DATA, 'lessons.json')}`);
      return;
    }
    case 'study': {
      // chronos study --winners: read-only, through your Etherscan key (lib/study.cjs, ported from 2.10.x in 2.15.0)
      if (rest.includes('--winners')) {
        const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
        const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      try { const venues = require('../lib/venues.cjs').loadList(live.VENUES_FILE); process.exit(await require('../tui/study.cjs').main({ args: rest.filter((a) => a !== '--winners'), get, dataDir: live.DATA, venues })); } catch (e) { console.log('✗ ' + require('../lib/safety.cjs').redact(e.message) + ' (read-only: nothing was sent; progress is saved: chronos study --winners --resume)'); process.exit(1); }
        return;
      }
      // chronos study --sizes: offline, from this device's receipts journal and last scan (lib/sizes.cjs). Read-only.
      if (!rest.includes('--sizes')) { console.log('chronos study --sizes [--ladder 25,50,…] [--screen-sizes 200,500,1000]: where netExpected and netRealized sit by trade size (offline). The studied trades of old blocks: chronos history study'); process.exit(2); }
      const SZ = require('../lib/sizes.cjs'); const fs2 = require('fs'); const live = require('../lib/live.cjs');
      const flag = (n) => { const i = rest.indexOf(n); return i >= 0 && rest[i + 1] ? rest[i + 1].split(',').map(Number).filter((x) => Number.isFinite(x) && x > 0) : null; };
      const f = live.findEnvFile(); const cfg = f ? require('../lib/config.cjs').loadConfig(f) : {};
      let lastScan = null; try { lastScan = JSON.parse(fs2.readFileSync(path.join(live.DATA, 'last_scan.json'), 'utf8')); } catch (_) { lastScan = null; } // no scan yet: the report says so
      const a = SZ.assess({ records: require('../lib/journal.cjs').read(live.DATA).records, lastScan, ladder: flag('--ladder') || cfg.SIZE_LADDER_USD || [], screenSizeUsd: cfg.SCREEN_SIZE_USD, screenSizesUsd: flag('--screen-sizes') || cfg.SCREEN_SIZES_USD || null });
      for (const l of SZ.lines(a)) console.log(l);
      const dir = path.join(live.DATA, 'study'); fs2.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, `sizes-${new Date().toISOString().slice(0, 10)}.json`); fs2.writeFileSync(out, JSON.stringify(a, null, 2), { mode: 0o600 });
      console.log(`\n  written to ${out}`);
      return;
    }
    case 'burst': {
      // Simulation-only flash-loan burst: N flash-loan attempts, each simulated by one eth_call of execute(...) on the
      // best cloud route. No signature, no gas, no key; prints the hit rate and writes a JSON report (lib/burst.cjs).
      let code;
      try { code = await require('../lib/burst.cjs').cli(rest); } catch (e) { console.log('\n✗ ' + require('../lib/safety.cjs').redact(String((e && e.message) || e)) + ' (simulation-only: nothing was signed or sent)'); code = 1; }
      process.exit(code);
      return;
    }
    case 'encode': {
      // The execution call itself, built from the shipped artifact (lib/encode.cjs): a route and a lender become the
      // contract's (Source, Leg[]) and then the exact execute(...) calldata. Building is pure — no chain, no key.
      // --simulate is an eth_call (nothing sent). --send is the only path here that signs: it needs a terminal, the
      // sealed code and your typed YES, and it refuses rather than continuing on any error.
      const ENC = require('../lib/encode.cjs'); const fs2 = require('fs');
      const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
      const envF = liveM.findEnvFile(); const fileEnv = envF ? parseEnvFile(envF) : {};
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : fileEnv[k]);
      const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? (rest[i + 1] !== undefined ? rest[i + 1] : '') : null; };
      const routeArg = flag('--route');
      if (!routeArg) {
        console.log('✗ no route to encode. Pass one with --route <file> (or --route - to read stdin). A route is:');
        for (const l of [
          '{ "asset": "0x…", "amount": 1000000000, "minProfit": 100000, "lender": "aave_v3",',
          '  "path": ["0x…the borrowed asset", "0x…token", "0x…the borrowed asset"],',
          '  "markets": [ { "id": "uniswap_v3", "kind": "v3", "router": "0x…", "fee": 500 },',
          '               { "id": "sushi_v2", "kind": "v2", "router": "0x…" } ],',
          '  "contract": { "kind": 3, "v4": null, "factories": {}, "curvePools": {} } }',
          'one market per hop; path one token longer than markets; it must start and end at the borrowed asset.',
        ]) console.log('  ' + l);
        process.exit(2);
      }
      let route;
      try { route = JSON.parse(fs2.readFileSync(routeArg === '-' ? 0 : routeArg, 'utf8')); }
      catch (e) { console.log(`✗ ${routeArg === '-' ? 'stdin' : routeArg}: ${e.code === 'ENOENT' ? 'no such file' : 'not readable JSON (' + String(e.message).split('\n')[0] + ')'}`); process.exit(1); }
      const nowSec = Math.floor(Date.now() / 1000);
      const ds = flag('--deadline-secs');
      let params;
      try {
        params = ENC.build({
          route, contract: route.contract || null,
          lender: flag('--lender') || route.lender || 'aave_v3',
          asset: flag('--asset') || route.asset,
          amount: flag('--amount') || route.amount,
          minProfit: flag('--min-profit') || route.minProfit,
          deadline: ds !== null ? nowSec + Number(ds) : (route.deadline || nowSec + 120),
          nowSec,
        });
      } catch (e) { console.log('✗ ' + e.message + '\n  nothing was built or sent.'); process.exit(1); }
      const art = ENC.artifact();
      console.log(`◆ ${art.contract} · bytecode sha256 ${art.bytecodeSha256.slice(0, 16)}… · ${art.deployedSizeBytes} bytes deployed · the call below is encoded with this artifact's own ABI`);
      if (rest.includes('--json')) { console.log(JSON.stringify(params, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2)); return; }
      for (const l of ENC.describe(params)) console.log('  ' + l);
      const needsChain = rest.includes('--simulate') || rest.includes('--send');
      if (!needsChain) { console.log('\n  built only: nothing was called or sent. --simulate runs it as an eth_call; --send signs it (owner key, typed YES).'); return; }
      const { ethers: E } = require('ethers');
      const url = get('ARB_RPC_URL') || get('ARBITRUM_RPC_URL') || 'https://arb1.arbitrum.io/rpc';
      const provider = new E.JsonRpcProvider(url, 42161, { staticNetwork: true, cacheTimeout: -1 });
      const cid = Number(BigInt(await provider.send('eth_chainId', [])));
      if (cid !== 42161) { console.log(`✗ the RPC reports chain ${cid}, not Arbitrum One (42161): nothing was called or sent`); process.exit(1); }
      const address = flag('--contract') || get('CHRONOS_FLASH_ARB_ADDRESS');
      if (!address) { console.log('✗ no contract to call: pass --contract 0x… or set CHRONOS_FLASH_ARB_ADDRESS (chronos deploy --v3 writes it). Nothing was sent.'); process.exit(2); }
      if (rest.includes('--simulate')) {
        const sim = await ENC.simulate({ provider, contract: address, params, from: flag('--from') || get('CHRONOS_EXECUTOR_ADDRESS') || undefined });
        if (!sim.ok) {
          console.log(`\n✗ the contract refuses this call: ${sim.error}`);
          if (/no data present|execution reverted/i.test(sim.error)) console.log('  it answered without one of ChronosFlashArbV3\'s own errors (NotOperator, BadLegs, ZeroMinProfit, Unprofitable…): is this address the V3 build?');
          console.log(`  eth_call against ${address} · nothing was sent`);
          process.exit(1);
        }
        console.log(`\n  simulated (eth_call against ${address}, nothing sent): the contract's own profit ${sim.profit} · gas ${sim.gas}`);
        return;
      }
      if (!process.stdin.isTTY) { console.log('\n✗ --send asks for your typed YES, so it needs a terminal: run it in Termux. Nothing was sent.'); process.exit(2); }
      const iv = require('../lib/integrity.cjs').verify();
      if (!iv.ok) { console.log(`✗ code integrity: ${iv.sealed ? 'the code differs from its seal' : 'not sealed'}; reinstall or seal before sending. Nothing was sent.`); process.exit(2); }
      const P = require('../tui/prompt.cjs'); const log = (s) => console.log(s);
      const { SIGNING_KEYS } = require('../lib/catalog.cjs');
      const ow = await require('../tui/owner.cjs').ownerWallet({ P, get, provider, log, dataDir: liveM.DATA, signingKeys: ['DEPLOYER_PRIVATE_KEY', ...SIGNING_KEYS.filter((x) => x !== 'DEPLOYER_PRIVATE_KEY')], hint: 'the wallet that owns the contract and sends this call' });
      if (!ow) { console.log('Nothing was sent.'); process.exit(1); }
      try {
        const owner = await ow.wallet.getAddress();
        const gas = await provider.estimateGas({ from: owner, to: address, data: params.data });
        const fee = await provider.getFeeData(); const maxFee = fee.maxFeePerGas || fee.gasPrice;
        const limit = (gas * 120n) / 100n;
        console.log(`\n  to ${address} from ${owner}`);
        console.log(`  gas ${gas} (limit ${limit}) · max fee ${E.formatUnits(maxFee, 'gwei')} gwei · at most ${E.formatEther(limit * maxFee)} ETH`);
        if ((await P.input('Type YES to send this call', { check: () => null })) !== 'YES') { console.log('Not sent.'); process.exit(1); }
        const r = await ENC.send({ wallet: ow.wallet, contract: address, params });
        console.log(`  ✓ ${r.hash} · block ${r.block} · gas ${r.gasUsed} · profit ${r.profit === null ? '—' : r.profit}`);
        console.log(`  routeHash ${r.routeHash || '—'}${r.matchesRoute === true ? ' (matches the call that was built)' : r.matchesRoute === false ? ' (DOES NOT MATCH the call that was built)' : ''}`);
        if (ow.bridge) { ow.bridge.finish('Done: the call is confirmed on chain.'); setTimeout(() => ow.bridge.close(), 3000).unref(); }
        if (r.matchesRoute === false) process.exit(1);
      } catch (e) { console.log('✗ ' + e.message + '\n  nothing further was sent.'); process.exit(1); }
      return;
    }
    case 'scan': return run('scan.cjs', rest);
    case 'journal': {
      // the receipts: summary (default), verify, tail N, import [file] (the executor's executions.jsonl), --json, or a date as the window floor.
      const live = require('../lib/live.cjs');
      process.exitCode = require('../lib/journal.cjs').cli(live.DATA, rest);
      return;
    }
    case 'cadence': case 'gaps': {
      // read-only: the timestamps the engine itself wrote, one per successful scan, and the log lines between a long gap
      // that say why it was long (plan pace, a rate limit, a scan error, a restart). Nothing here sends or estimates.
      const live = require('../lib/live.cjs'); const C = require('../lib/cadence.cjs'); const os = require('os');
      const i = rest.indexOf('--min');
      const minMs = i >= 0 ? Math.max(0, Number(rest[i + 1]) || 0) * 1000 : undefined;
      const r = C.read(live.DATA, { minMs }); const s = r.stats; const rel = String(r.file).replace(os.homedir(), '~');
      const sec = (ms) => (ms >= 10000 ? Math.round(ms / 1000) : (ms / 1000).toFixed(1));
      const when = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
      const label = (k) => C.LABEL[k].padEnd(11);
      console.log('\n◆ chronos cadence — the real gap between scans (read-only)\n');
      if (!s.n) {
        console.log(`  no scan lines in ${rel} yet.`);
        console.log('  the engine writes one per successful scan: start it (chronos service start), then run this again.');
        console.log('  nothing was sent.\n');
        return;
      }
      console.log(`  scans logged: ${r.at.length} · gaps measured: ${s.n}`);
      console.log(`  median gap ${sec(s.medianMs)} s · mean ${sec(s.meanMs)} s · min ${sec(s.minMs)} s · max ${sec(s.maxMs)} s · ~${s.perHour} scans/hour`);
      console.log(`  last ${Math.min(12, r.gaps.length)} gaps: ${r.gaps.slice(-12).map((x) => sec(x) + ' s').join(' · ')}`);
      const G = r.long;
      console.log(`\n  long gaps (over ${sec(G.minMs)} s: 3 × the median, never under 60 s; --min SECONDS moves it): ${G.long.length}`);
      for (const g of G.long.slice(-5)) {
        const why = C.KINDS.filter((k) => g.kinds[k]).map((k) => `${C.LABEL[k]} ×${g.kinds[k]}`);
        console.log(`    ${sec(g.ms)} s · ${when(g.from)} → ${g.open ? `now (${when(g.to)})` : when(g.to)} · ${why.length ? why.join(' · ') : 'nothing logged in between'}`);
        if (!g.total) console.log('      no wait or error was written between these two scans: the engine was stopped, or the log was rotated.');
        for (const l of g.lines) console.log(`      ${label(l.kind)}${l.text}`);
        if (g.total > g.lines.length) console.log(`      … ${g.total - g.lines.length} more line(s) like these`);
        if (g.others) console.log(`      (${g.others} other engine line(s) in this gap, none of them a wait or an error)`);
      }
      if (G.long.length > 5) console.log(`    … ${G.long.length - 5} earlier long gap(s) not shown`);
      if (G.unexplained) console.log(`  ${G.unexplained} long gap(s) have nothing logged in them.`);
      console.log(`  source: ${rel} · nothing was sent.\n`);
      return;
    }
    case 'genie': {
      // read-only: the signed engine state, the company's own decisions and the engine log, as one briefing. It writes
      // the plan it shows (brief.json + next.md) so the next login starts from the same real steps. Nothing is sent;
      // --open opens your portal (https only) and never a key or a signed transaction.
      const live = require('../lib/live.cjs'); const G = require('../lib/genie.cjs'); const os = require('os');
      const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      const b = G.brief(G.collect({ dataDir: live.DATA, env: get }));
      const sub = rest[0] && !rest[0].startsWith('--') ? rest[0] : null;
      if (sub === 'ask' || sub === 'chat') {
        // the conversation: the same facts as the briefing, the troubleshooting guide, and the AI brain when a key is set.
        // It never runs, signs, deploys or sends; when every key is resting it still answers, from the engine's own state.
        const A = require('../lib/assist.cjs'); const CH = require('../lib/geniechat.cjs'); const LLM = require('../lib/llm.cjs');
        const q = rest.slice(1).filter((x) => !x.startsWith('--')).join(' ');
        if (sub === 'ask' && !q) { console.log('usage: chronos genie ask "your question"'); process.exit(2); }
        const facts = await A.gather();
        let findings = []; try { findings = A.explain(A.diagnose(facts)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the guide is optional */ }
        const search = (text) => { try { return require('../lib/knowledge.cjs').archive().search(text, 3); } catch (_) { return []; } };
        const HIST = require('../lib/geniehistory.cjs'); const HV = require('../lib/hive.cjs'); const MP = require('../lib/moneypolicy.cjs');
        const workspace = envFile ? require('path').dirname(envFile) : null;
        const REC = require('../lib/recall.cjs'); const rIndex = REC.load(live.DATA);
        const recallFor = (text) => { try { return rIndex ? REC.answer(rIndex, text, { k: 3 }) : null; } catch (_) { return null; } };
        // the roster as one block of facts: every cell's purpose and idle state, so he can name the cell he would wake —
        // he is the only delegator, and a cell is dormant once its report is accepted
        const RO = require('../lib/roster.cjs'); const roster = new RO.Roster({ dataDir: live.DATA });
        const rosterFor = () => { try {
          const s = roster.summary();
          return [`${s.cells} cells (${s.engine} engine + ${s.specialty} specialty) · ${s.agents} agents · cells: ${s.reportReady} report-ready, ${s.active} active, ${s.submitted} waiting, ${s.dormant} dormant · agents: ${s.agentsAvailable} available, ${s.agentActive} active, ${s.agentSubmitted} waiting, ${s.agentDormant} dormant · ${s.learned} shared fact(s)`,
            ...roster.list().map((c) => `${c.id} ${c.name}: ${c.state}${c.objective ? ` — ${c.objective}` : ''}${c.built === 'planned' ? ' (planned: nothing built yet)' : ''}`),
            ...roster.roster().map((a) => `${a.id} ${a.title}: ${a.state}${a.objective ? ` — ${a.objective}` : ''}`)];
        } catch (_) { return null; } };
        const remember = (text, r) => { try { HIST.append(live.DATA, { role: 'owner', text }); HIST.append(live.DATA, { role: 'genie', text: r.text, intent: r.intent, via: r.via, q: text }); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* memory is best effort, never in the way */ } };
        // every fact the honeycomb and the money audit read comes from what this console already holds: the signed
        // engine state (nodes, markets, the last quote round, the executor), the keys, the journal and the archive
        const hiveFacts = (brief) => HV.collect({ dataDir: live.DATA, get, brief, facts, workspace });
        const _state = (brief = b) => ({ brief, findings, facts: hiveFacts(brief) });
        const anyKey = LLM.OR_KEYS.some((k) => get(k)) || ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'].some((k) => get(k));
        const model = anyKey ? await require('../lib/agentmodel.cjs').resolve(get, live.DATA).catch(() => null) : null;
        const brain = anyKey ? new LLM.Brain({ get, orModel: model }) : null;
        const show = (r) => {
          console.log('');
          console.log('◈ Genie');
          console.log('');
          for (const line of CH.wrap(r.text, 92)) console.log(line ? '  ' + line : '');
          if (r.note) console.log('\n  note: ' + r.note);
          console.log(`\n  via ${r.via}${r.followups && r.followups.length ? ' · ask next: ' + r.followups.map((x) => `"${x}"`).join(' · ') : ''}`);
          console.log('');
        };
        if (sub === 'ask') {
          const mem = HIST.recall(live.DATA, q);
          const factsAll = hiveFacts(b);
          const r = await CH.answer(q, { brief: b, findings, docs: search(q), brain, memory: mem, hive: HV.status({ brief: b, findings, facts: factsAll }), policy: MP.audit({ facts: factsAll }), recall: recallFor(q), roster: rosterFor(), shared: roster.learned() });
          remember(q, r); show(r); return;
        }
        if (!process.stdin.isTTY) { console.log('chronos genie chat needs an interactive terminal; use: chronos genie ask "…"'); process.exit(2); }
        const m0 = HIST.summary(live.DATA);
        console.log('\n◈ Genie · ask anything · exit to leave');
        if (m0.turns) console.log(`  (I remember ${m0.turns} earlier turn(s)${m0.topics.length ? ` — you keep coming back to ${m0.topics.slice(0, 3).map((t) => t.word).join(', ')}` : ''})`);
        const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, prompt: 'you › ' });
        let seq = 0; rl.prompt();
        rl.on('line', async (line) => {
          const t = line.trim();
          if (/^(exit|quit|bye)$/i.test(t)) { rl.close(); return; }
          if (!t) { rl.prompt(); return; }
          try {
            const fresh = G.brief(G.collect({ dataDir: live.DATA, env: get })); const mem = HIST.recall(live.DATA, t);
            const factsNow = hiveFacts(fresh);
            const r = await CH.answer(t, { brief: fresh, findings, docs: search(t), brain, seq: seq++, memory: mem, hive: HV.status({ brief: fresh, findings, facts: factsNow }), policy: MP.audit({ facts: factsNow }), recall: recallFor(t), roster: rosterFor(), shared: roster.learned() });
            remember(t, r); show(r);
          }
          catch (e) { console.log('  ✗ ' + require('../lib/safety.cjs').redact(e.message) + '\n'); }
          rl.prompt();
        });
        rl.on('close', () => { console.log(''); process.exit(0); });
        return;
      }
      if (sub === 'email') {
        // the letter: built here, filed as one signed report row; Supabase's trigger calls Resend with the key in Vault
        const E = require('../lib/genieemail.cjs'); const host = require('os').hostname();
        let memory = null; try { memory = require('../lib/geniehistory.cjs').digest(live.DATA); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no history */ }
        const L = E.build(b, { host, memory });
        if (rest.includes('--dry')) { console.log(L.text); console.log('\n  (dry run: nothing was sent; drop --dry to email it)'); return; }
        const r = await E.send({ url: get('SUPABASE_URL'), key: get('SUPABASE_SECRET_KEY') || get('SUPABASE_SERVICE_KEY'), row: E.row(b, L, { host }) });
        console.log(r.ok ? `✓ emailed "${L.subject}" through your project (Resend; the key stays in Vault)` : `✗ ${r.why}\n  needs SUPABASE_URL and SUPABASE_SERVICE_KEY in .env, and resend_api_key + alert_email in Supabase Vault (chronos vault set …)`);
        process.exit(r.ok ? 0 : 1);
      }
      if (sub === 'memory') {
        const HIST = require('../lib/geniehistory.cjs');
        if (rest.includes('--new')) { HIST.thread(live.DATA, { fresh: true }); console.log('✓ new thread started · the old one stays in the journal'); return; }
        const s = HIST.summary(live.DATA); const v = HIST.verify(live.DATA); const rs = HIST.read(live.DATA, 6);
        if (!s.turns) { console.log('\n  No conversation recorded yet. Start one: chronos genie chat\n'); return; }
        console.log(''); console.log(`◈ Memory · ${s.turns} turn(s) · thread ${s.id.slice(0, 8)} · ${v.ok ? 'journal intact' : `journal broken at turn ${v.brokenAt}`}`);
        console.log(`  last ${new Date(s.lastAt).toLocaleString()} · ${s.lastRole === 'owner' ? 'you asked' : 'I said'}: ${String(s.lastText).replace(/\s+/g, ' ').slice(0, 140)}`);
        if (s.topics.length) console.log('  you keep coming back to: ' + s.topics.map((t) => `${t.word} (${t.n})`).join(', '));
        console.log(''); for (const r of rs) console.log(`  ${r.role === 'owner' ? 'you  ›' : 'genie‹'} ${String(r.text).replace(/\s+/g, ' ').slice(0, 160)}`);
        console.log('\n  copy it to your project: chronos genie push · start a new thread: chronos genie memory --new\n');
        return;
      }
      if (sub === 'recall') {
        // photographic memory: every record this device holds, verbatim with its provenance, plus the public indexes it
        // can reach; a question is answered with a quote and its source, or with the gap and the read that fills it.
        // Nothing here is guessed, signed, deployed or sent.
        const R = require('../lib/recall.cjs');
        const q = rest.slice(1).filter((x) => !x.startsWith('--')).join(' ').trim();
        const idx = await R.ingest({ dataDir: live.DATA, get, workspace: envFile ? require('path').dirname(envFile) : null, online: !rest.includes('--offline') });
        R.write(live.DATA, idx);
        console.log(''); for (const line of R.render(idx, { q })) console.log(line); console.log('');
        return;
      }
      if (sub === 'push') {
        const HIST = require('../lib/geniehistory.cjs');
        const r = await HIST.push({ dataDir: live.DATA, url: get('SUPABASE_URL'), key: get('SUPABASE_SECRET_KEY') || get('SUPABASE_SERVICE_KEY') });
        console.log(r.ok ? `✓ ${r.turns} turn(s) copied to genie_threads + genie_messages (thread ${r.thread.slice(0, 8)})` : `✗ ${r.why}\n  needs SUPABASE_URL and SUPABASE_SERVICE_KEY, and the two tables: chronos genie tables prints the sql`);
        process.exit(r.ok ? 0 : 1);
      }
      if (sub === 'tables') {
        const sql = require('fs').readFileSync(require('path').join(__dirname, '..', 'server', 'schema.sql'), 'utf8');
        const start = sql.indexOf('-- GENIE-TABLES-START'), end = sql.indexOf('-- GENIE-TABLES-END');
        if (start < 0 || end < 0) { console.log('✗ server/schema.sql has no genie table block'); process.exit(1); }
        console.log('Apply this once in your Supabase project (SQL editor), then the history syncs:\n'); console.log(sql.slice(start, end)); return;
      }
      if (sub === 'cells') {
        // the roster: every cell and every agent, what each is for, what it may do, and its standard idle state. Only
        // Genie assigns, wakes, accepts or rejects; a cell submits a report and goes dormant when it is accepted.
        const RO = require('../lib/roster.cjs'); const HV3 = require('../lib/hive.cjs'); const roster = new RO.Roster({ dataDir: live.DATA });
        const args = rest.slice(1);
        // one action, one target, one body: only the first cell/agent-shaped word after the action is the target, so a
        // report that itself opens with HEX-… (or names genie, team:sre) keeps every word of its body
        const { action, id, text, opt, words } = RO.parseCellsArgs(args);
        const factsNow = () => HV3.collect({ dataDir: live.DATA, get, brief: b, workspace: envFile ? require('path').dirname(envFile) : null });
        const say = (r) => console.log((r.ok === false ? '✗ ' : '✓ ') + (r.why || `${r.id} → ${r.state}${r.sha256 ? ` · sha256 ${String(r.sha256).slice(0, 12)}…` : ''}`));
        if (action === 'assign') { say(id ? roster.assign(id, text(1), { by: 'genie' }) : { ok: false, why: 'name a cell or an agent: chronos genie cells assign HEX-16-ERRORS "objective" (or team:sre, dept:risk, specialist:auditor)' }); console.log(''); }
        else if (action === 'wake') { say(id ? roster.wake(id, { by: 'genie' }) : { ok: false, why: 'name a cell or an agent to wake' }); console.log(''); }
        else if (action === 'accept') { say(id ? roster.accept(id, text(1) || 'accepted', { by: 'genie' }) : { ok: false, why: 'name the cell or agent whose report you accept' }); console.log(''); }
        else if (action === 'reject') { say(id ? roster.reject(id, text(1) || 'not accepted', { by: 'genie' }) : { ok: false, why: 'name the cell or agent whose report you reject' }); console.log(''); }
        else if (action === 'submit') {
          if (!id) say({ ok: false, why: 'name the cell or agent that is submitting' });
          else { const rep = text(1); say(roster.submit(id, rep, { selfCheck: roster.selfCheck(id, rep) })); }
          console.log('');
        } else if (action === 'learn') {
          // one cell learns one fact: it is written to the shared store every cell reads, hash-chained
          const fact = words.slice(1).join(' ').trim(); const from = opt('from'); const source = opt('source');
          const r = roster.learn({ cell: from || 'genie', fact, source });
          console.log(r.ok ? `✓ shared with every cell (${r.shared} fact(s); ${r.learned.cell} learned it)` : `✗ ${r.why}`); console.log('');
        }
        if (args.includes('--prepare')) {
          const r = roster.prepare({ facts: factsNow(), get });
          console.log(`✓ ${r.prepared} cell(s) prepared from the console's own state and locked to their standard idle state`); console.log('');
        }
        if (args.includes('--json')) {
          const s = roster.summary(); console.log(JSON.stringify({ summary: s, cells: roster.list(), agents: roster.roster(), shared: { resources: RO.RESOURCES, policies: RO.POLICIES, learned: roster.learned(), verify: roster.verify() } }, null, 2)); return;
        }
        if (action) { const e = id ? roster.entry(id) : null; if (e) console.log(`  ${e.id} ${e.name || e.title} · ${e.state || e.idleLabel}${e.objective ? ` — ${e.objective}` : ''}\n`); return; }
        const lines = roster.render({ facts: factsNow(), get }); console.log(''); for (const line of lines) console.log(line); console.log('');
        return;
      }
      if (sub === 'hive' || sub === 'money') {
        const A2 = require('../lib/assist.cjs'); const HV = require('../lib/hive.cjs'); const MP = require('../lib/moneypolicy.cjs');
        const facts = await A2.gather(); let f = []; try { f = A2.explain(A2.diagnose(facts)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the guide is optional */ }
        // the cells read the console's own truth (signed state, keys, journal, archive), never a fact a caller forgot
        const all = HV.collect({ dataDir: live.DATA, get, brief: b, facts, workspace: envFile ? require('path').dirname(envFile) : null });
        const lines = sub === 'hive' ? HV.render({ brief: b, findings: f, facts: all }) : MP.render({ facts: all });
        console.log(''); for (const line of lines) console.log(line); console.log('');
        return;
      }
      if (sub === 'voice') {
        const V = require('../lib/genievoice.cjs');
        const arg = (name) => { const eq = rest.find((x) => x.startsWith(`--${name}=`)); if (eq) return eq.split('=')[1]; const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : null; };
        const sex = arg('sex'), accent = arg('accent');
        if (sex || accent) {
          const r = V.save({ sex: sex || get('CHRONOS_GENIE_VOICE_SEX'), accent: accent || get('CHRONOS_GENIE_ACCENT'), envFile });
          if (!r.ok) { console.log('✗ ' + r.why); process.exit(1); }
          console.log(`✓ voice saved: ${r.wrote.accentName} English, ${r.wrote.sex} (${r.wrote.lang})`);
        }
        console.log(''); for (const line of V.render(get)) console.log('  ' + line); console.log('');
        return;
      }
      if (sub === 'learn') {
        const K = require('../lib/knowledge.cjs'); const paths = rest.slice(1).filter((x) => !x.startsWith('--'));
        if (!paths.length) { console.log('usage: chronos genie learn <file-or-folder> [more…]\n  text files are copied into ~/.chronos/archive and indexed: secrets are skipped by name and every text is scrubbed'); process.exit(2); }
        const r = K.learn({ paths });
        const a = K.archive(get, { refresh: true, workspace: envFile ? require('path').dirname(envFile) : null }); const st = K.stats(a);
        console.log(`✓ learned ${r.copied.length} file(s) into ${r.target.replace(require('os').homedir(), '~')}`);
        for (const s of r.skipped.slice(0, 5)) console.log(`  skipped ${s.file}: ${s.why}`);
        console.log(`  archive now ${st.sections} section(s), ${st.ownSections} from your own systems`);
        return;
      }
      if (rest.includes('--json')) { console.log(JSON.stringify(b, null, 2)); return; }
      console.log('');
      console.log(G.render(b).join('\n'));
      if (!rest.includes('--no-write')) { const files = G.write(live.DATA, b); console.log('  created: ' + files.map((f) => String(f).replace(os.homedir(), '~')).join(' · ')); }
      if (rest.includes('--open')) {
        if (!b.open) console.log('  no portal to open: set an https CHRONOS_PORTAL_URL (chronos set CHRONOS_PORTAL_URL …)');
        else { require('../lib/walletbridge.cjs').openBrowser(b.open); console.log('  opened your portal'); }
      }
      console.log('');
      return;
    }
    case 'autoseal': {
      // staggered and opt-in: dry run unless --seal / --commit; tracked files only; never pushes without a token
      const live = require('../lib/live.cjs');
      const mode = rest.includes('--commit') ? 'commit' : rest.includes('--seal') ? 'seal' : 'dry-run';
      const r = require('../lib/autoseal.cjs').once({ mode, root: ROOT, dataDir: live.DATA, log: (l) => console.log('  ' + l) });
      console.log(r.ok ? `✓ autoseal: ${r.why}` : `✗ autoseal: ${r.why}`);
      process.exit(r.ok ? 0 : 1);
      return;
    }
    case 'frontier': {
      // the pools the scan cannot value (assets Aave does not quote), valued from their own contracts; nothing is sent
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      console.log('\n◆ CHRONOS frontier — outside the Aave-priced universe, read-only (nothing is sent)\n');
      try { await require('../lib/frontier.cjs').run({ dataDir: live.DATA, rpcUrl: get('ARB_RPC_URL'), log: (s) => console.log('  ' + s) }); }
      catch (e) { console.log('\n  ✗ ' + require('../lib/safety.cjs').redact(e.message) + ' (nothing was sent)'); process.exit(1); }
      process.exit(0); // a report, not a pass/fail: an empty frontier is a finding, not an error
      return;
    }
    case 'handoff': {
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      let code; try { code = await require('../lib/handoffreport.cjs').run({ file: rest[0], get, log: (s) => console.log(s) }); }
      catch (e) { console.log('✗ ' + require('../lib/safety.cjs').redact(e.message) + ' (nothing was sent)'); code = 1; } process.exit(code);
      return;
    }
    case 'measure': return run('measure.cjs', rest);
    case 'registry-fix': return run('registry_fix.cjs', rest);
    case 'audit': return run('registry_audit.cjs', rest);
    case 'gas': return run('calibrate_gas.cjs', rest);
    case 'latency': { let code; try { code = await require('../lib/latency.cjs').main(rest); } catch (e) { console.log('✗ ' + require('../lib/safety.cjs').redact(e.message || String(e)) + ' (read-only: nothing was sent)'); code = 1; } process.exit(code);  return; }
    case 'test': {
      // @openzeppelin/contracts is Solidity only (no JS entry to resolve): the provenance test reads its package.json
      // and its .sol files straight off disk, so the presence of the package is the check.
      let tooling = true;
      try { require.resolve('@nomicfoundation/edr', { paths: [ROOT] }); require.resolve('solc', { paths: [ROOT] }); } catch (_) { tooling = false; }
      if (!require('fs').existsSync(require('path').join(ROOT, 'node_modules', '@openzeppelin', 'contracts', 'package.json'))) tooling = false;
      if (!tooling) {
        console.log('The tests need the test tools (@nomicfoundation/edr, solc, @openzeppelin/contracts: downloaded by npm ci, not installed on purpose).\nRun:  chronos unlock && npm ci && chronos test && chronos seal --yes');
        process.exit(2);
      }
      // Files are isolated per process, so running several at once is safe and roughly halves the suite on a
      // 2-core phone or VM (default node --test concurrency is cores - 1 = 1 here). CHRONOS_TEST_CONCURRENCY overrides.
      const cores = Number(process.env.CHRONOS_TEST_CONCURRENCY) || require('os').availableParallelism();
      const conc = Math.min(4, Math.max(2, cores));
      // 600 s per test: the anvil + solc tests (execution, contracts) finish on their own inside a few minutes, but four
      // files at once share one compile and one node, and at 180 s the cap cancelled two of them while they were still
      // working. Slow is not the same as stuck: ten minutes is the bound on stuck, and a slow test now ends with its result.
      // Two reports: the one you read, and TAP in a file this command checks against the declared count. A file that
      // hangs is cancelled at the per-test timeout and the rest of its tests never report, so the suite would print a
      // smaller number and nothing would say a test was lost. A short run is a failure, never a quieter number.
      const tap = require('path').join(require('os').tmpdir(), `chronos-test-${process.pid}.tap`);
      const r = require('child_process').spawnSync(process.execPath, ['--require', './test/isolate.cjs', '--test', `--test-concurrency=${conc}`, '--test-timeout=600000', '--test-force-exit', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${tap}`, ...require('../test/manifest.cjs').files], { cwd: ROOT, stdio: 'inherit' });
      let tapText = '';
      try { tapText = require('fs').readFileSync(tap, 'utf8'); } catch (_) { tapText = ''; }
      try { require('fs').unlinkSync(tap); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* nothing to clean up: the run wrote no file */ }
      const full = require('../lib/docs.cjs').testRunCheck(tapText);
      if (!full.ok) console.log(`\n✗ the suite is incomplete: ${full.why}\n  declared ${full.declared} · reported ${full.ran === null ? '—' : full.ran} · ${full.failed || 0} failed · ${full.cancelled || 0} cancelled · ${full.skipped || 0} skipped`);
      process.exit(full.ok && r.status !== null ? r.status : 1);
      return;
    }
    case 'sync-key': { console.log('Not needed any more: the engine signs portal data with this device\'s approved key. Nothing to copy. Status: chronos device'); return; }
    case 'set': return setCmd(rest[0], rest[1]);
    case 'release-check': {
      // the release gate: every check, none skipped (chronos build refuses to pack code that differs from its seal)
      const G = require('../lib/releasegate.cjs');
      if (rest[0] === '--record-deployed') { const f = G.recordDeployed(); console.log(`✓ recorded what is deployed: schema + ${Object.keys(f.functions).length} functions (server/DEPLOYED.json)`); return; }
      console.log('◆ release gate: every check must pass before this version can be packaged');
      const fresh = rest.includes('--fresh');
      const only = rest.filter((x) => x !== '--fresh');
      const r = G.check({ only: only.length ? only : null, fresh, log: (l) => console.log('  ' + l) });
      if (r.unknown.length) console.log(`  ✗ no such check: ${r.unknown.join(', ')} · the checks are ${G.STEPS.map(([id]) => id).join(', ')}`);
      console.log(r.ok ? '✓ release gate passed' : r.unknown.length || !r.results.length ? '✗ release gate: not run as asked; name only real checks, or none for every check' : `✗ release gate: ${r.results.filter((x) => !x.ok).length} check(s) failed; nothing can be packaged until each is fixed`);
      process.exit(r.ok ? 0 : 1);
      return;
    }
    case 'build': {
      const r = require('../lib/build.cjs').build({ out: rest.find((x) => !x.startsWith('--')) });
      if (!r.ok) { console.log('✗ ' + r.why); process.exit(1); }
      console.log(`✓ ${path.basename(r.file)} · ${(r.bytes / 1024).toFixed(0)} KB · ${r.files} files · ${r.version} · sha256 ${r.sha256.slice(0, 16)}… · ${r.ms} ms`);
      if (r.check) console.log(r.check.ok ? '  ✓ the archive extracts, matches its seal and is ready to publish' : '  ✗ ' + r.check.why);
      process.exit(r.check && !r.check.ok ? 1 : 0);
      return;
    }
    case 'rehearse': {
      // release checklist step 7 without a chain or a phone: each archive is installed the way a device does, then
      // doctor, verify and the whole gate run on the installed copy; then the upgrade between the two releases
      const R = require('../lib/rehearse.cjs');
      const r = R.run({ files: rest.filter((x) => !x.startsWith('--')), log: (l) => console.log('  ' + l) });
      const failed = r.results.filter((x) => !x.ok);
      console.log(r.ok ? '\n✓ rehearse: every archive installs and verifies like a device, this release passes the gate on a fresh install and after the upgrade, and .env and data/ came through'
        : `\n✗ rehearse: ${failed.length} step(s) failed${r.work ? ` · the tree is kept: ${r.work}` : ''}`);
      process.exit(r.ok ? 0 : 1);
      return;
    }
    case 'role': {
      // chronos role [primary | standby]: this device's role (kept in ~/.chronos/role, never synced)
      const RO = require('../lib/roles.cjs');
      if (rest[0]) { try { RO.write(rest[0]); } catch (e) { console.log('usage: chronos role primary | standby'); process.exit(2); } }
      const r = RO.read();
      console.log(`this device: ${r}${rest[0] ? ' (set)' : ''} · ${r === 'primary' ? 'full scanning, the VP and its AI brain, research, and the only device that sends' : 'warm backup: scans every 4th interval, no AI calls, no research, never sends; takes over if the primary is silent for 10 minutes'}`);
      if (rest[0]) { const SV = require('../lib/service.cjs'); const x = SV.restartSoon(); if (x === 'requested') console.log('  the engine restarts with its new role'); }
      return;
    }
    case 'vault': {
      // chronos vault set resend_api_key | alert_email: into your Supabase Vault from this approved device, typed hidden
      const name = rest[1];
      if (rest[0] !== 'set' || !['resend_api_key', 'alert_email'].includes(name)) { console.log('usage: chronos vault set resend_api_key | alert_email'); process.exit(2); }
      if (!process.stdin.isTTY) { console.log('chronos vault asks at a hidden prompt: run it in a terminal.'); process.exit(2); }
      const P = require('../tui/prompt.cjs');
      const v = name === 'alert_email' ? await P.input('Email for alerts') : await P.secret('Resend API key (re_…)', 'hidden · paste or type · enter to save · esc to cancel');
      if (!v) { console.log('nothing saved'); process.exit(1); }
      try { const j = await require('../lib/sync.cjs').createSync({}).call('vault', { name, secret: v }); console.log(`✓ saved in your Supabase Vault: ${j.name} (alerts by email use it from now on)`); }
      catch (e) { console.log('✗ ' + e.message); process.exit(1); }
      return;
    }
    case 'ask': { // the VP's analyst from your terminal: read-only tools (docs, log, mind, Blockscout, allowlisted web)
      const q = rest.filter((x) => !x.startsWith('--')).join(' ').trim(); if (!q) { console.log('usage: chronos ask "your question"'); process.exit(2); }
      const live = require('../lib/live.cjs'); const f = live.findEnvFile(); const env = f ? require('../lib/config.cjs').parseEnvFile(f) : {};
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : env[k]); const LLM = require('../lib/llm.cjs');
      const m = await require('../lib/agentmodel.cjs').resolve(get, live.DATA).catch(() => null);
      const brain = new LLM.Brain({ get, orModel: m && m.model }); if (!brain.brainReady) { console.log('No AI key set: chronos set OPENROUTER_API_KEY (or _2…_5, or ANTHROPIC_API_KEY)'); process.exit(2); }
      const BS = require('../lib/blockscout.cjs'); const base = BS.baseUrl(get);
      const fs = require('fs');
      const logs = require('../lib/logs.cjs').tail(live.DATA, { lines: 100 });
      const lines = logs.files.flatMap((f) => f.lines.map((l) => `[${f.id}] ${l}`));
      const audit = (() => { try { return JSON.parse(fs.readFileSync(path.join(live.DATA, 'audit.json'), 'utf8')); } catch (_) { return null; } })();
      const a = require('../lib/vpagent.cjs').createAnalyst({ brain, archive: require('../lib/knowledge.cjs').archive(get, { workspace: f ? live.workspaceDir(f) : null }), mind: new (require('../lib/mind.cjs').Mind)({ dataDir: live.DATA }), logTail: () => lines, lastAudit: () => audit, bs: base ? new BS.Blockscout(base) : null,
        checks: [], runCheck: async () => null, actions: [], act: async () => 'not from the terminal', propose: () => 'proposals come from the engine\'s VP, not the terminal' });
      console.log('◆ asking the analyst (docs, log, mind-state, Blockscout, allowlisted web; read-only)…');
      const r = await a(q);
      if (!r.answer) { console.log('no answer: ' + (r.why || 'unknown')); process.exit(1); }
      console.log(`\nCAUSE: ${r.answer.cause}\n${r.answer.evidence.map((e) => '  evidence: ' + e).join('\n')}\n${r.answer.next.map((n, i) => `NEXT ${i + 1} (${n.owner === 'you' ? 'yours' : 'Chronos'}): ${n.step}${n.profitEffect ? ' · profit: ' + n.profitEffect : ''}`).join('\n')}\nconfidence ${r.answer.confidence} · via ${r.via} · tools ${r.used.join(', ') || 'none'}`);
      return;
    }
    case 'archive': { // the VP's documentation archive: search it, or copy your Drive documents into it
      const live = require('../lib/live.cjs'); const f = live.findEnvFile(); const env = f ? require('../lib/config.cjs').parseEnvFile(f) : {}; const get = (k) => (process.env[k] !== undefined ? process.env[k] : env[k]);
      if (rest[0] === 'sync') { const r = await require('../lib/drivepull.cjs').pullArchive(); console.log(r.skipped ? r.why : `${r.files.length} Drive document(s) in ${r.dir}${r.why ? ' · ' + r.why : ''} (env, secret, password, wallet and key files are never copied)`); }
      const K = require('../lib/knowledge.cjs'); const a = K.archive(get, { workspace: f ? live.workspaceDir(f) : null });
      const q = rest.filter((x) => x !== 'sync' && x !== 'search').join(' ').trim();
      if (q) for (const r of a.search(q, 5)) console.log(`\n${r.file} § ${r.heading} (score ${r.score.toFixed(1)})\n${r.text.slice(0, 400)}`);
      else console.log(`archive: ${a.size} sections (Chronos docs, references, your workspace, ~/.chronos/archive, MCP configs) · chronos archive search <words> · chronos archive sync (Drive)`);
      return;
    }
    case 'nodes': case 'providers': { // each node's provider, plan and limits (from the providers' docs), and its role
      const live = require('../lib/live.cjs'); const f = live.findEnvFile(); const env = f ? require('../lib/config.cjs').parseEnvFile(f) : {};
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : env[k]); const PR = require('../lib/providers.cjs');
      const http = PR.nodeEntries(get); const wss = require('../lib/blockfeed.cjs').WSS_KEYS.map((key) => ({ key, url: get(key) })).filter((e) => /^wss:\/\//.test(e.url || ''));
      // the last scan's measured cost, not a constant: an invented 236 read as "one scan every 3161 s at most"
      const measured = require('../lib/scancost.cjs').read(live.DATA);
      const explicit = Number(rest.find((x) => /^\d+$/.test(x))) || 0;
      const per = explicit || (measured && measured.posts) || 236;
      const perWhy = explicit ? 'given' : measured ? `measured: your last scan used ${measured.posts} RPC requests` : 'no scan measured yet on this device, estimate';
      console.log(`◆ chronos nodes — what each provider's plan allows (their docs; sources: docs/PROVIDERS.md)\n`);
      for (const l of PR.lines([...http, ...wss], get, per)) console.log('  ' + l);
      console.log(`\n  requests a scan: ${per} (${perWhy}) · from your last scan`);
      const ranked = PR.rankForScanning(http, get);
      if (ranked.length) console.log(`\n  scanning node: ${get('CHRONOS_PRIMARY_NODE') || ranked[0].key} · backups (failover, balance checks, second broadcast): ${ranked.slice(1).map((x) => x.key).join(', ') || 'none: add ARB_RPC_URL_2 from another provider'}`);
      console.log(`  plans are read from INFURA_PLAN / SWIFTNODES_PLAN (default free): chronos set INFURA_PLAN developer`);
      return;
    }
    case 'keys': {
      if (rest[0] === 'inject') {
        const live = require('../lib/live.cjs'); const E = require('../lib/envfile.cjs'); const C = require('../lib/catalog.cjs');
        const f = live.findEnvFile() || live.defaultEnvFile(); const doc = E.load(f);
        const code = await require('../tui/keys.cjs').injectFromEnv({
          get: (k) => process.env[k], has: (k) => !!E.get(doc, k),
          save: (k, v) => { E.set(doc, k, v); E.save(doc); },
          test: async (k, v) => { const s = C.SECRETS.find((x) => x.key === k); return s ? s.test(v) : null; },
          log: (s) => console.log(s),
        });
        try { require('fs').chmodSync(f, 0o600); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* S0 is checked by doctor */ }
        require('../tui/keys.cjs').pruneBackups(require('path').dirname(f), require('path').basename(f));
        process.exit(code);
      }
      if (!process.stdin.isTTY) { console.log('chronos keys asks for each key at a hidden prompt: run it in a terminal.'); process.exit(2); }
      const KY = require('../tui/keys.cjs'); const live = require('../lib/live.cjs'); const P = require('../tui/prompt.cjs'); const os = require('os');
      const dl = require('fs').existsSync('/sdcard/Download') ? '/sdcard/Download' : path.join(os.homedir(), 'Downloads');
      const base = { envFile: live.findEnvFile() || live.defaultEnvFile(), dataDir: live.DATA, P, log: (s) => console.log(s) };
      if (rest[0] === 'export') process.exit(await KY.exportBundle({ ...base, out: rest[1] || path.join(dl, 'chronos-keys.enc') }));
      if (rest[0] === 'import') {
        const C = require('../lib/catalog.cjs');
        process.exit(await KY.importBundle({ ...base, file: rest[1] || path.join(dl, 'chronos-keys.enc'), test: async (k, v) => { const s = C.SECRETS.find((x) => x.key === k); return s ? s.test(v) : null; } }));
      }
      const r = await KY.runKeys(KY.realDeps()); process.exit(r.missing.length ? 1 : 0);
      return;
    }
    case 'owner': {
      if (!process.stdin.isTTY) { console.log('chronos owner asks at a hidden prompt: run it in a terminal.'); process.exit(2); }
      process.exit(await require('../tui/keys.cjs').ownerCmd({ sub: rest[0], dataDir: require('../lib/live.cjs').DATA, P: require('../tui/prompt.cjs'), log: (s) => console.log(s) }));
      return;
    }
    case 'progress': {
      let st = null; try { st = JSON.parse(require('fs').readFileSync(path.join(require('../lib/live.cjs').DATA, 'live', 'state.json'), 'utf8')); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* no engine yet */ }
      if (!st || !Array.isArray(st.road)) { console.log('The engine has not checked the road to cash yet: start it (chronos phone) and run chronos progress in a minute.'); process.exit(1); }
      console.log(require('../lib/milestones.cjs').lines(st.road).join('\n'));
      { const M = require('../lib/milestones.cjs'); const net = st.realized && Number.isFinite(st.realized.totalNetUsd) ? st.realized.totalNetUsd : 0; const sl = M.stepsLeft(st.road, net);
        console.log('\n' + M.ladderLines(net).join('\n') + `\n\nFrom today to $100,000: ${sl.done} of ${sl.total} steps done, ${sl.left} left.`); }
      console.log(`\n(checked ${st.heartbeat ? new Date(st.heartbeat).toLocaleString() : 'by the running engine'}; reminders for your steps every ${process.env.CHRONOS_VP_NUDGE_HOURS || 3} h outside quiet hours)`);
      process.exit(0);
      return;
    }
    case 'tune': {
      if (rest[0] === 'small-trades' && !process.stdin.isTTY) { console.log('chronos tune small-trades asks for YES: run it in a terminal.'); process.exit(2); }
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile(); const E = require('../lib/envfile.cjs');
      const get = (k) => (envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      process.exit(await require('../tui/tune.cjs').run({ sub: rest[0], get, dataDir: live.DATA, P: require('../tui/prompt.cjs'), log: (x) => console.log(x),
        setEnv: (k, v) => { if (!envFile) return; const d = E.load(envFile); if (v === '' && typeof E.unset === 'function') E.unset(d, k); else E.set(d, k, v); E.save(d); } }));
      return;
    }
    case 'upgrade-notes': { // printed by install.sh after an install: settings whose meaning changed (nothing is changed)
      const live = require('../lib/live.cjs'); const f = live.findEnvFile(); const env = f ? require('../lib/config.cjs').parseEnvFile(f) : {};
      for (const n of require('../lib/upgradenotes.cjs').notes({ env, from: process.env.CHRONOS_FROM_VERSION || '' })) console.log(n);
      return;
    }
    case 'balances': { // read-only: nothing signed or sent, no prices (lib/walletbalances.cjs)
      const live = require('../lib/live.cjs'); const f = live.findEnvFile(); const env = f ? require('../lib/config.cjs').parseEnvFile(f) : {};
      process.exit(await require('../lib/walletbalances.cjs').main({ get: (k) => (process.env[k] !== undefined ? process.env[k] : env[k]), dataDir: live.DATA }));
      return; // process.exit above never returns; this makes the end of the case explicit
    }
    case 'liquidations': {
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      try { process.exit(await require('../tui/liquidations.cjs').main({ args: rest, get, dataDir: live.DATA })); } catch (e) { console.log('✗ ' + require('../lib/safety.cjs').redact(e.message) + ' (read-only: nothing was sent)'); process.exit(1); }
      return;
    }
    case 'uniswapx': {
      // read-only UniswapX fill measurement (lib/uniswapx.cjs): GET requests and eth_calls only, never a signature or a send
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      try { const venues = require('../lib/venues.cjs').loadList(live.VENUES_FILE); process.exit(await require('../tui/uniswapx.cjs').main({ args: rest, get, dataDir: live.DATA, venues })); } catch (e) { console.log('✗ ' + require('../lib/safety.cjs').redact(e.shortMessage || e.message) + ' (read-only: nothing was sent; run chronos uniswapx again, or chronos assist)'); process.exit(1); }
      return;
    }
    case 'narrate': {
      // the engine's live commentary, read aloud (lib/narrate.cjs, lib/voice.cjs)
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      if (rest[0] === '--voices') { const e = require('../lib/voice.cjs').engines(); const b = require('../lib/voice.cjs').backend(get); console.log(b ? `speaking with: ${b.name}` : 'no speech engine found (phone: Termux:API app + pkg install termux-api)'); if (e) for (const x of e) console.log(`  ${x.name}${x.default ? '  (default)' : ''}  ${x.label || ''}  → chronos set CHRONOS_VOICE_ENGINE ${x.name}`); process.exit(0); }
      if (rest[0] === '--from-start') require('../lib/narrate.cjs').writeCursor(live.DATA, 0);
      process.exit(await require('../tui/narrate.cjs').run({ dataDir: live.DATA, get }));
      return;
    }
    case 'executor': {
      if (!['import', 'unlock', 'lock', 'status', 'address'].includes(rest[0])) process.exit(await require('../lib/handoff.cjs').run({ envFile: require('../lib/live.cjs').findEnvFile(), executors: () => require('../lib/device.cjs').executors() }));
      if (['import', 'unlock'].includes(rest[0]) && !process.stdin.isTTY) { console.log(`chronos executor ${rest[0]} asks at a hidden prompt: run it in a terminal.`); process.exit(2); }
      if (rest[0] === 'address') {
        // the address is public (read from the keystore without its passphrase), so it is safe to print and to save:
        // it is not a key, and the console's own checks read it to know who signs
        const live0 = require('../lib/live.cjs'); const envFile0 = live0.findEnvFile(); const E0 = require('../lib/envfile.cjs');
        const d0 = envFile0 ? E0.load(envFile0) : {};
        const get0 = (k) => (process.env[k] !== undefined ? process.env[k] : d0[k]);
        const R = require('../lib/executoraddr.cjs'); const r0 = R.resolve(get0, live0.DATA);
        if (!r0.address) { console.log('no executor address: chronos executor import (this device) or cloud/gcp-setup.sh (Cloud KMS)'); process.exit(1); }
        console.log(`${r0.address} · from ${r0.source === 'env' ? '.env' : 'this device\'s executor keystore'}${r0.mismatch ? ` (the keystore here is ${r0.keystore})` : ''}${R.canSign(r0) ? '' : ' · no key behind it yet'}`);
        if (rest.includes('--save') && envFile0 && r0.source === 'keystore') { E0.set(d0, 'CHRONOS_EXECUTOR_ADDRESS', r0.address); E0.save(d0); console.log('saved CHRONOS_EXECUTOR_ADDRESS to .env (an address, never a key)'); }
        process.exit(0);
      }
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile(); const E = require('../lib/envfile.cjs');
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      const contractOwner = async () => { const { ethers } = require('ethers'); const a = get('CHRONOS_FLASH_ARB_ADDRESS'); if (!ethers.isAddress(a || '')) return null; const p = await require('../lib/chain.cjs').connect(require('../lib/config.cjs').loadConfig(envFile)); return new ethers.Contract(a, ['function owner() view returns (address)'], p).owner(); };
      process.exit(await require('../tui/executorkey.cjs').run({ sub: rest[0], dataDir: live.DATA, envFile, get, P: require('../tui/prompt.cjs'), log: (x) => console.log(x), contractOwner,
        setEnv: (k, v) => { if (!envFile) return; const d = E.load(envFile); E.set(d, k, v); E.save(d); },
        verify: () => require('../lib/realcheck.cjs').verifyReal({ envFile, dataDir: live.DATA, only: ['executor-agent'] }) }));
      return;
    }
    case 'payout': { if (rest.includes('--metamask')) process.env.CHRONOS_OWNER_SIGNER = 'metamask'; const live = require('../lib/live.cjs'); const f = live.findEnvFile(); const get = (k) => (process.env[k] !== undefined ? process.env[k] : f ? require('../lib/config.cjs').parseEnvFile(f)[k] : undefined);
      const sync = require('../lib/sync.cjs').createSync({ url: get('CHRONOS_SYNC_URL'), dataDir: live.DATA });
      let code; try { code = await require('../tui/payout.cjs').runPayout({ planOnly: rest.includes('--plan'), sync }); } catch (e) { if (sync.enabled) await sync.flush().catch((x) => require('../lib/strict.cjs').noteSuppressed('payout:sync-flush', x)); // confirmed transfers still reach the portal
        console.log('\n✗ ' + require('../lib/safety.cjs').redact(e.message || String(e)) + '\nStopped. data/payouts.jsonl shows anything already sent; run chronos payout again to finish.'); code = 1; } process.exit(code);  return; }
    case 'assist': case 'help-me': { const q = rest.filter((x) => !x.startsWith('--')).join(' '); let code; try { code = await require('../tui/assist.cjs').runAssist({ question: q, doFix: rest.includes('--fix') }); } catch (e) { console.log('\n✗ ' + require('../lib/safety.cjs').redact(e.message) + ' (read-only: nothing was changed)'); code = 1; } process.exit(code);  return; }
    case 'beat': {
      // Read-only: the newest row in public.heartbeats and its age in minutes; exit 1 when it is older than the
      // threshold. The engine writes that row on every change and at least once a minute (lib/beat.cjs), so a stale row means the engine
      // is not running, or it cannot reach the project. The key name is tried in order there; a 401 prints the one line
      // that names it, says which header carried it, and never prints the value.
      const B = require('../lib/beat.cjs');
      const { parseEnvFile } = require('../lib/config.cjs'); const liveM = require('../lib/live.cjs');
      const envF = liveM.findEnvFile(); const env = { ...(envF ? parseEnvFile(envF) : {}), ...process.env };
      const mi = rest.indexOf('--stale-min'); const raw = mi >= 0 ? rest[mi + 1] : null;
      const min = raw === null || raw === undefined ? B.DEFAULT_STALE_MIN : Number(raw);
      if (!Number.isFinite(min) || min <= 0) { console.log('✗ --stale-min must be a positive number of minutes, for example --stale-min 5'); process.exit(2); }
      const r = await B.readNewest({ get: (k) => env[k] });
      if (!r.ok) { console.log(`✗ cannot read public.heartbeats: ${r.why}`); process.exit(2); }
      if (!r.row) { console.log(`✗ ${r.why}: the engine writes one at the top of every pass · start it: chronos phone`); process.exit(1); }
      const v = B.judge({ ageMin: r.ageMin, thresholdMin: min, row: r.row });
      console.log((v.stale ? '✗ ' : '✓ ') + v.line);
      process.exit(v.stale ? 1 : 0);
      return;
    }
    case 'phone': {
      const P = require('../tui/prompt.cjs'); const PH = require('../lib/phone.cjs');
      console.log('\n◆ CHRONOS phone — keeping the engine running on this phone\n');
      const tty = !!process.stdin.isTTY;
      const checks = await PH.checkPhone(PH.realDeps({ ask: (q) => (tty ? P.confirm(q, true) : false) }));
      const left = checks.filter((c) => !c.ok);
      console.log(left.length ? `\n${left.length} thing(s) only you can do, listed above with !.` : '\nEverything that keeps the engine running is in place.');
      process.exit(left.some((c) => c.name === 'engine running' || c.name === 'engine supervisor (PM2)') ? 1 : 0);
      return;
    }
    case 'watch-logs': {
      // §15: one finding per pass, "nothing to report" included; --loop repeats every 30 minutes
      const LW = require('../lib/logwatch.cjs'); const liveD = require('../lib/live.cjs').DATA;
      const fsx = require('fs'); const px = require('path');
      const lines = (f) => { try { return fsx.readFileSync(f, 'utf8').trim().split('\n').slice(-200); } catch (_) { return []; } };
      const json = (f, d) => { try { return JSON.parse(fsx.readFileSync(f, 'utf8')); } catch (_) { return d; } };
      const w = new LW.LogWatch({ file: px.join(liveD, 'live', 'logwatch.json'), log: (m) => console.log(new Date().toISOString() + ' ' + m) });
      const pass = () => w.run({ narration: lines(px.join(liveD, 'live', 'narration.jsonl')).slice(-50), incidents: (json(px.join(liveD, 'live', 'incidents.json'), {})).items || [], ring: lines(px.join(liveD, 'live', 'engine.log')), portal: json(px.join(liveD, 'live', 'portal.json'), null) });
      pass();
      if (rest.includes('--loop')) setInterval(pass, LW.RUN_MS); else process.exit(0);
      break;
    }
    case 'mainnet': {
      if (rest.includes('--metamask')) process.env.CHRONOS_OWNER_SIGNER = 'metamask'; // every owner step (deploy, setup) is approved in MetaMask
      // --yes, or any shell without a terminal (cron, a service, ssh without a pty): run the plan. Read-only checks run;
      // every command that would ask a question or send a transaction is printed instead of run, so headless use can
      // never sign anything.
      const headless = rest.includes('--yes') || !process.stdin.isTTY;
      const M = require('../tui/mainnet.cjs'); let r;
      const deps = M.realDeps(); if (headless) deps.plan = true;
      try { r = await M.runMainnet(deps); } catch (e) { console.log('\n✗ ' + require('../lib/safety.cjs').redact(e.message) + ' (nothing further was sent; run chronos mainnet again)'); process.exit(1); }
      if (headless && r.left.length) console.log('\nheadless plan: ' + r.left.length + ' step(s) left, listed above. Nothing was sent.');
      process.exit(r.left.length ? 1 : 0);
      return;
    }
    case 'connections': case 'conns': {
      // live, read-only probe of every connection; names only, values never printed
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      const F = require('../lib/foresight.cjs');
      console.log('\n◆ CHRONOS connections — one read-only request each, paced; values are never printed\n');
      const snap = await F.probeConnections({ get });
      F.writeProbeCache(snap, live.DATA);
      const sw = F.sweep(get, { probe: snap });
      const mark = { ok: '✓', unverified: '~', invalid: '?', refused: '✗', 'no-key': '·', unreachable: '!', timeout: '!', 'not-probeable': '·', 'not-run': '·' };
      for (const c of sw.connections) {
        const kind = c.kind === 'tool' ? 'tool' : 'engine';
        console.log(`  ${(mark[c.probe] || '·').padEnd(2)} ${c.id.padEnd(14)} ${kind.padEnd(7)} ${c.state.padEnd(9)} ${c.probe.padEnd(14)} ${c.probeDetail || ''}${(c.probeMs !== null && c.probeMs !== undefined) ? ` (${c.probeMs} ms)` : ''}`);
      }
      const t = (s) => sw.connections.filter((c) => c.probe === s).length;
      console.log(`\n  engine-env: ${sw.engineEnv.join(', ')}`);
      console.log(`  tool-only (assistant OAuth, never reaches the engine): ${sw.toolOnly.join(', ')}`);
      console.log(`  ${t('ok')} ok · ${t('unverified')} format-only · ${t('invalid')} malformed · ${t('refused')} refused · ${t('no-key')} no key · ${t('unreachable') + t('timeout')} unreachable · ${t('not-probeable')} not probeable`);
      console.log(`\n  saved: data/${F.PROBE_CACHE} (names and status words only)\n`);
      process.exit(t('refused') + t('unreachable') + t('timeout') ? 1 : 0);
      return;
    }
    case 'explorers': {
      // read-only: the explorer catalog per chain from lib/explorers.cjs; --probe sends one head read to each usable explorer
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      const X = require('../lib/explorers.cjs');
      const want = rest.find((a) => !a.startsWith('--'));
      const names = { arbitrum: 42161, ethereum: 1, eth: 1, base: 8453, op: 10, optimism: 10, solana: X.SOLANA };
      const chains = want ? [names[String(want).toLowerCase()] ?? (want === X.SOLANA ? X.SOLANA : Number(want))] : [42161, 1, 8453, 10, X.SOLANA];
      console.log('\n◆ CHRONOS explorers — every block explorer per chain, best first (keys by name only)\n');
      if (!rest.includes('--probe')) { console.log(X.describe(get) + '\n\n  --probe asks each usable explorer for the chain head once (one call each, counted by the day cap)\n'); process.exit(0); }
      let bad = 0;
      for (const chain of chains) {
        let ex; try { ex = new X.Explorers({ chain, get }); } catch (e) { console.log(`  ✗ ${e.message}`); bad++; continue; }
        console.log(`  ${chain === X.SOLANA ? 'Solana' : `${X.CHAINS[chain]} (${chain})`}`);
        const rows = await ex.probe(); const up = rows.filter((r) => r.ok);
        for (const r of rows) console.log(`    ${r.ok ? '✓' : r.asked ? '✗' : '·'} ${r.name.padEnd(20)} ${r.ok ? `${chain === X.SOLANA ? 'slot' : 'block'} ${r.head} in ${r.ms} ms` : r.asked ? require('../lib/safety.cjs').redact(r.why || '') : `not asked: ${r.why}`}`);
        const spread = up.length > 1 ? Math.max(...up.map((r) => r.head)) - Math.min(...up.map((r) => r.head)) : null;
        console.log(`    → ${up.length} answered${spread === null ? (up.length ? ': one answer, nothing confirms it' : '') : spread <= 240 ? `, agreeing within ${spread}` : `, DISAGREEING by ${spread}`}\n`);
        if (up.length < 2 || spread > 240) bad++;
      }
      process.exit(bad ? 1 : 0);
      return;
    }
    case 'oneinch': {
      // read-only slow loop, run on demand: two requests, then the diff against venues.json and the blacklist
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile(); const V = require('../lib/venues.cjs');
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      const O = require('../lib/oneinch.cjs');
      console.log('\n◆ CHRONOS oneinch — the slow loop: routable sources against venues.json, and the fee-on-transfer list\n');
      const r = await O.run({ get, dataDir: live.DATA, venues: V.loadList(live.VENUES_FILE) });
      if (r.status !== 'ok' && r.status !== 'not-saved') { console.log(`  ${r.status}: ${r.detail}\n`); process.exit(r.status === 'no-key' ? 0 : 1); }
      console.log(`  ${r.sources} routable sources · ${r.matched} answer a venue you have · ${r.missing.length} do not`);
      if (r.missing.length) console.log(`    no venue here: ${r.missing.slice(0, 12).join(', ')}${r.missing.length > 12 ? ` (+${r.missing.length - 12} more)` : ''}`);
      console.log(`  new since the last run: ${r.newFamilies.length ? r.newFamilies.join(', ') : 'none'}`);
      console.log(`  ${r.foT} fee-on-transfer tokens of ${r.tokens}: a leg through one repays less than it borrowed`);
      console.log(`\n  saved: data/live/oneinch.json (protocol ids and token addresses only)\n`);
      process.exit(r.status === 'ok' ? 0 : 1);
      return;
    }
    case 'provenance': {
      try {
        const r = await require('../lib/provenance.cjs').main(rest);
        const ok = r.matches['artifact == compiled'] && (!('compiled == deployed' in r.matches) || r.matches['compiled == deployed']);
        process.exit(ok ? 0 : 1);
      } catch (e) { console.log('✗ ' + require('../lib/safety.cjs').redact(e.message)); process.exit(1); }
      return;
    }
    case 'verify-real': {
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const mark = { pass: '✓', fail: '✗', 'not run': '·' };
      console.log('\n◆ CHRONOS verify-real — each test stand-in checked against the real system it stands in for\n');
      let r;
      try { r = await require('../lib/realcheck.cjs').verifyReal({ envFile, dataDir: live.DATA, log: (x) => console.log(`  ${mark[x.status]} ${x.title}\n      ${x.detail}`) }); }
      catch (e) { console.log('\n✗ ' + require('../lib/safety.cjs').redact(e.message) + ' (nothing was sent)'); process.exit(1); }
      if (r.v2) { console.log('\n  contract v2 against the real protocols:'); for (const c of r.v2) console.log(`    ${c.ok ? '✓' : '✗'} ${c.name} [${c.values.join(', ')}]${c.err ? ' ' + c.err : ''}`); console.log('    (the profit checks make their own price gap inside the call: they prove the machinery, not a market opportunity)'); }
      const n = (s) => r.results.filter((x) => x.status === s).length;
      console.log(`\n  ${n('pass')} pass · ${n('fail')} fail · ${n('not run')} not run (not run is never counted as a pass)\n`);
      process.exit(n('fail') ? 1 : 0);
      return;
    }
    case 'docs': { const D = require('../lib/docs.cjs'); if (rest.includes('--check')) { const p = D.check(); for (const x of p) console.log('✗ ' + x); console.log(p.length ? `${p.length} documentation problem(s)` : '✓ documentation matches the code'); process.exit(p.length ? 1 : 0); } const ch = D.write(); console.log(ch.length ? '✓ updated ' + ch.join(', ') : '✓ already up to date'); const p = D.check(); for (const x of p) console.log('✗ ' + x); process.exit(p.length ? 1 : 0);  return; }
    case 'research': { const h = Number(rest.find((x) => /^\d+(\.\d+)?$/.test(x)) || 2); let code; try { code = await require('../tui/research.cjs').runResearch({ hours: Math.min(Math.max(h, 0.1), 48) }); } catch (e) { console.log('\n✗ ' + require('../lib/safety.cjs').redact(e.shortMessage || e.message) + ' (read-only: nothing was sent)'); code = 1; } process.exit(code);  return; }
    case 'deploy': { if (rest.includes('--metamask')) process.env.CHRONOS_OWNER_SIGNER = 'metamask'; const oi = rest.findIndex((x) => x === '--owner' || x.startsWith('--owner=')); const owner = oi > -1 ? (rest[oi] === '--owner' ? rest[oi + 1] : rest[oi].slice('--owner='.length)) : null; let code; try { code = await require('../tui/deploy.cjs').runDeploy({ planOnly: rest.includes('--plan'), v1: rest.includes('--v1'), v2: rest.includes('--v2'), v3: rest.includes('--v3'), owner }); } catch (e) { console.log('\n✗ ' + require('../lib/safety.cjs').redact(e.message || String(e)) + '\nNothing was sent.'); code = 1; } process.exit(code);  return; }
    case 'cloud-pack': { const live = require('../lib/live.cjs'); const f = live.findEnvFile(); if (!f) { console.log('No .env found. Run: chronos setup'); process.exit(2); } const r = require('../lib/cloudpack.cjs').writePack(f); for (const l of r.lines) console.log('  ' + l); if (r.missing.length) console.log(`  ! not set (the cloud engine will use the suggested starting values): ${r.missing.join(', ')}`); console.log(`\nwrote ${r.file}\nIt holds no secrets. Upload it to Google Cloud Shell next to chronos-console.tgz, then run gcp-setup.sh.`); return; }
    case 'update': {
      const DV = require('../lib/device.cjs');
      const base = DV.releaseBase();
      console.log('  release base: ' + base);
      const why = DV.behindReason({ mine: require('../package.json').version, base });
      if (why) console.log('  ' + why);
      if (!DV.isCanonical(base) && !rest.includes('--force-base')) {
        console.log('  ✗ that is not the canonical release project (' + DV.CANONICAL_BASE + '). Nothing was downloaded.');
        console.log('    a stale SUPABASE_URL or CHRONOS_RELEASE_BASE makes this ask the wrong project for the newest release,');
        console.log('    which looks exactly like "nothing to download". Fix it, or pass --force-base to use your own service:');
        console.log('    chronos set CHRONOS_RELEASE_BASE ' + DV.CANONICAL_BASE);
        process.exit(2);
      }
      const r = require('child_process').spawnSync('sh', [require('../lib/autoupdate.cjs').runnableCopy(ROOT, require('../lib/live.cjs').DATA)], { stdio: 'inherit' });
      process.exit(r.status === null ? 1 : r.status);
      return;
    }
    case 'bundle-functions': case 'bundles': {
      const B = require('../tools/bundle_functions.cjs');
      const outArg = rest.indexOf('--out');
      try {
        const list = B.bundleAll(outArg > -1 ? { out: rest[outArg + 1] } : {});
        for (const b of list) console.log('  ' + b.slug.padEnd(10) + ' ' + String(b.bytes).padStart(6) + ' bytes  ' + b.sha256.slice(0, 16) + '  ' + path.relative(ROOT, b.file));
        console.log("bundles: " + list.length + " written - deploy each with: supabase functions deploy <slug> --project-ref <ref>");
      } catch (e) { console.log('✗ ' + e.message); process.exit(1); }
      return;
    }
    case 'publish': {
      const DV = require('../lib/device.cjs'); const RV = require('../lib/rehearse.cjs'); const fs = require('fs'); const os = require('os');
      const f = rest[0] || [path.join('/sdcard', 'Download'), path.join(os.homedir(), 'storage', 'downloads'), path.join(os.homedir(), 'Downloads')].flatMap((d) => { try { return fs.readdirSync(d).filter((x) => /^chronos-console.*\.tgz$/.test(x)).map((x) => path.join(d, x)); } catch (_) { return []; } }).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
      if (!f) { console.log('usage: chronos publish [chronos-console.tgz]   (default: the newest one in Downloads)'); process.exit(2); }
      // step 7 is not a suggestion: what ships is the exact archive a rehearsal signed off on, byte for byte
      const okd = RV.approval(f);
      if (!okd.ok) { console.log('✗ ' + okd.detail); if (okd.fix) console.log('  ' + okd.fix); console.log('  nothing was published.'); process.exit(1); }
      try { const r = await DV.publish(f, rest.slice(1).join(' ')); console.log(`✓ published v${r.version} from ${f}: your approved devices will be offered it`); console.log(`  rehearsed: sha256 ${okd.sha256} (${okd.detail})`); } catch (e) { console.log('✗ ' + e.message); process.exit(1); }
      return;
    }
    case 'device': {
      const DV = require('../lib/device.cjs');
      const mine = require('../package.json').version;
      const auto = (() => { try { const f = require('../lib/live.cjs').findEnvFile(); const e = f ? require('../lib/config.cjs').parseEnvFile(f) : {}; return e.CHRONOS_AUTO_UPDATE || process.env.CHRONOS_AUTO_UPDATE || 'on'; } catch (_) { return 'on'; } })();
      try {
        const s = await DV.enroll();
        console.log(`this device: ${s.status} · pairing code ${s.code}${s.status === 'pending' ? ' · approve it in your portal → Devices' : ''}`);
        const l = s.status === 'approved' ? await DV.latest(mine) : null;
        if (l) console.log(`newest release v${l.version} (you have v${mine})`);
        const why = DV.behindReason({ mine, latest: l, base: DV.releaseBase(), approved: s.status === 'approved', autoUpdate: auto });
        if (why) console.log('  ' + why);
      } catch (e) { console.log('✗ ' + e.message); process.exit(1); }
      return;
    }
    case 'session': {
      const r = require('../lib/sessioncmd.cjs').run(rest);
      for (const l of r.lines) console.log(l);
      process.exit(r.ok ? 0 : 1);
      return;
    }
    case 'watch-allow': { // read-only allowlist diff for the next flip (exit 1 while anything is missing)
      const live = require('../lib/live.cjs'); const envFile = live.findEnvFile();
      const get = (k) => (process.env[k] !== undefined ? process.env[k] : envFile ? require('../lib/config.cjs').parseEnvFile(envFile)[k] : undefined);
      const loop = Number((rest.find((x) => /^\d+$/.test(x)) || '0'));
      const W = require('../lib/allowwatch.cjs'); const { ethers } = require('ethers');
      const cfg = require('../lib/config.cjs').loadConfig(envFile);
      if (!cfg.rpcUrl || !get('CHRONOS_FLASH_ARB_ADDRESS')) { console.log('watch-allow needs an RPC url and CHRONOS_FLASH_ARB_ADDRESS'); process.exit(2); }
      const venues = require('../lib/venues.cjs').loadList(live.VENUES_FILE).filter((v) => v.executable && v.factory);
      // --paper: the factories the old-block reports cannot name, each as one allowlist read. Read-only, and the
      // reports are the same two files `chronos history` studies, so the list is the measured one, not a copy.
      const paper = rest.includes('--paper') ? W.paperWants((() => {
        const fs2 = require('fs');
        const files = ['report-A.json', 'report-B.json'].map((f) => path.join(ROOT, '..', '..', 'tooling', 'chain-history', f)).filter((f) => fs2.existsSync(f));
        return files.flatMap((f) => (JSON.parse(fs2.readFileSync(f, 'utf8')).venuesYouLack || []));
      })()) : [];
      const wants = [...venues.flatMap(W.wantsFor), ...paper];
      if (paper.length) console.log(`  ${paper.length} unnamed factor${paper.length === 1 ? 'y' : 'ies'} from the old-block reports: the allowlist bit of each, and no fee (the kind is unknown)`);
      const once = async () => {
        const p = new ethers.JsonRpcProvider(cfg.rpcUrl, 42161, { staticNetwork: ethers.Network.from(42161) });
        // lowercase: a pasted address with a wrong EIP-55 checksum would otherwise throw on every call
        const c = new ethers.Contract(ethers.getAddress(String(get('CHRONOS_FLASH_ARB_ADDRESS')).toLowerCase()), W.READ_ABI, p);
        const r = await W.check(c, wants);
        console.log(r.ok ? '✓ every executable venue is allowlisted' : `✗ ${r.detail}`);
        for (const m of r.missing) console.log(`  · ${m.kind}:${m.id} ${m.address} (have: ${JSON.stringify(m.have)})`);
        for (const m of r.unreadable) console.log(`  · ${m.kind}:${m.id} ${m.address} (unreadable: your node did not answer; this is not a "false")`);
        return r;
      };
      // exit 2 whenever any read was unreadable: a partial read must never be reported as a settled "missing"
      if (!loop) { const r = await once(); process.exit(r.ok ? 0 : r.unreadable.length ? 2 : 1); }
      for (;;) { const r = await once(); if (r.ok) process.exit(0); await new Promise((res) => setTimeout(res, W.loopDelaySec(loop) * 1000)); }
    }
    case 'env': {
      const EP = require('../lib/envprofile.cjs'); const LIVE = require('../lib/live.cjs');
      const EF = require('../lib/envfile.cjs'); const FS = require('fs');
      const f = LIVE.findEnvFile();
      if (!f) { console.log('  ✗ no .env found, so there is nothing to profile yet. Run: chronos setup\n    Then: chronos env'); process.exit(2); }
      const doc = EF.load(FS.readFileSync(f, 'utf8'));
      const read = (k) => EF.get(doc, k);
      const r = EP.check(read);
      for (const g of EP.score(read)) console.log(`  ${String(g.pct).padStart(3)}%  ${g.title}  (${g.set}/${g.total})`);
      console.log(`\n  set ${r.set} of ${r.total}. Missing at a level that matters:`);
      if (!r.missing.length) console.log('    nothing: every required and reliability name is set');
      for (const m of r.missing) console.log(`    ${m.level.padEnd(11)} ${m.key.padEnd(28)} ${m.what}`);
      if (r.malformed.length) { console.log('  a value the writer would refuse:'); for (const m of r.malformed) console.log(`    ${m.key}: ${m.why}`); }
      if (rest.includes('--mainnet')) { try { EP.assertMainnet(read); console.log('\n  ✓ mainnet profile complete: every required name is set and well-formed'); } catch (e) { console.log(`\n  ✗ ${e.message}`); process.exit(2); } }
      else console.log('\n  the order to set them in: ' + EP.order().filter((e) => e.level !== 'edge').map((e) => e.key).join(' → '));
      return;
    }
    case 'guide': {
      const G = require('../lib/guide.cjs'); const LIVE = require('../lib/live.cjs');
      const EF = require('../lib/envfile.cjs'); const FS = require('fs'); const RL = require('readline');
      const f = LIVE.findEnvFile(); const doc = f ? EF.load(FS.readFileSync(f, 'utf8')) : null;
      const read = (k) => (doc ? EF.get(doc, k) : '');
      if (rest[0] === 'status') {
        // what this device has already confirmed, so a walkthrough is not restarted from the top every time
        const s = G.status({ value: read });
        for (const row of s.rows) console.log(`  ${row.done ? '✓' : '·'} ${String(row.n).padStart(2)} of ${row.of}  ${row.title}${row.confirmedAt ? `  · confirmed ${row.confirmedAt.slice(0, 10)}${row.proof ? ` · ${row.proof}` : ''}` : ''}`);
        console.log(`\n  ${s.done} of ${s.steps} done (${s.percent}%). ${s.remaining} left; \`chronos guide\` walks the rest with a link and a drafted answer.`);
        return;
      }
      let LLM = null; try { LLM = require('../lib/agentllm.cjs').createDiagnoser({}); } catch (_) { LLM = null; }
      const rl = RL.createInterface({ input: process.stdin, output: process.stdout });
      const draft = async (s) => {
        if (!LLM) return null;
        try {
          const t = await LLM(`${s.title}. ${s.why}. ${s.question || s.command || ''} Answer in one or two sentences with the exact value to use.`);
          return t ? String(t).trim().slice(0, 500) : null;
        } catch (e) { console.log(`  ! the model call failed, so this step has no draft: ${require('../lib/safety.cjs').redact(String(e.message || e)).slice(0, 120)}`); return null; }
      };
      // the confirmation: the guide records what you say worked, with the proof you paste, and never records a step
      // it was told did not work. Without a terminal there is nothing to confirm, so the confirm hook is absent.
      const confirm = process.stdin.isTTY ? async (s) => {
        const a = String(await new Promise((res) => rl.question(`  did step ${s.n} of ${s.of} work? [Enter = yes, n = not yet, or paste the proof] > `, res))).trim();
        if (/^n(o)?$/i.test(a)) return 'skip';
        return { done: true, proof: a };
      } : undefined;
      try {
        const r = await G.run({ tty: process.stdin.isTTY, links: process.stdout.isTTY, state: { value: read }, draft, confirm,
          ask: (q) => new Promise((res) => rl.question(q, res)), out: (l) => console.log(l) });
        rl.close();
        console.log(`\n  ${r.remaining} step(s) still open. Every step is also a line in OPEN-WORK.json with its own route.`);
        console.log('  `chronos guide status` shows what this device has confirmed so far.');
        return;
      } catch (e) { rl.close(); console.log(`  ✗ ${e.message}`); process.exit(2); }
      return;
    }
    case 'migrate': {
      // every tracked migration, in filename order, is what a project needs; naming one file here is how the second one
      // gets forgotten. Nothing is claimed to be applied: this device has no database token and says so.
      const FS = require('fs'); const P = require('path');
      const dir = P.join(__dirname, '..', 'server', 'migrations');
      const files = FS.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
      if (!files.length) { console.log('  ✗ no migration in ' + P.relative(P.join(__dirname, '..'), dir)); process.exit(2); }
      for (const f of files) {
        const sql = FS.readFileSync(P.join(dir, f), 'utf8');
        console.log(`  migration: server/migrations/${f} (${sql.split('\n').length} lines, idempotent)`);
      }
      if (rest.includes('--print')) {
        for (const f of files) { console.log(`\n-- ===== ${f} =====\n`); console.log(FS.readFileSync(P.join(dir, f), 'utf8')); }
        return;
      }
      console.log('  ✗ no database access token is set on this device, so this command will not pretend to apply them.');
      console.log('    Do one of these, then re-run `chronos monitor`:');
      console.log('      1. Supabase → SQL Editor → paste `chronos migrate --print` → Run (each file once)');
      console.log('      2. set SUPABASE_ACCESS_TOKEN and re-run this command');
      process.exit(2);
      return;
    }
    case 'accuracy': {
      // R8 has one parameter file; this prints it, so the ladder in force is never restated from memory
      const A = require('../lib/accuracy.cjs');
      let params;
      try { params = A.loadParams(); } catch (e) { console.log(`  ✗ ${e.message}`); process.exit(2); }
      if (rest.includes('--json')) { console.log(JSON.stringify(params, null, 2)); return; }
      console.log(`  R8 retry ladder · ${A.PARAMS}`);
      for (const [k, v] of Object.entries(params)) console.log(`  ${k.padEnd(22)} ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : v}`);
      return;
    }
    case 'liq': {
      const L = require('../lib/liqpolicy.cjs');
      const { policy, problems } = L.read((k) => (process.env[k] !== undefined ? process.env[k] : undefined));
      const bi = rest.indexOf('--bid');
      // the bid arithmetic needs the ETH price you give it (--eth-usd): a price written into the code would be stale
      const ei = rest.indexOf('--eth-usd'); const ethUsd = ei >= 0 ? Number(rest[ei + 1]) : null;
      const bid = ethUsd === null ? null : bi >= 0 ? L.bid({ grossBonusUsd: Number(rest[bi + 1]), gasUnits: Number(rest[bi + 2]), baseFeeGwei: Number(rest[bi + 3]), ethUsd, policy }) : L.bid({ grossBonusUsd: 25, gasUnits: 450000, baseFeeGwei: 0.01, ethUsd, policy });
      if (!bid && !rest.includes('--json')) console.log('  worked bid: not shown. Give the ETH price: chronos liq --eth-usd <price> [--bid <bonusUsd> <gasUnits> <baseFeeGwei>]');
      if (rest.includes('--json')) { console.log(JSON.stringify({ policy, problems, bid, feasibility: L.feasibility(), ceiling: L.ceiling() }, null, 2)); return; }
      for (const l of L.lines({ policy, bid })) console.log(l ? '  ' + l : '');
      for (const p of problems) console.log('  ! ' + p);
      return;
    }
    case 'loops': {
      const LP = require('../lib/loops.cjs');
      const r = LP.audit();
      if (rest.includes('--json')) { console.log(JSON.stringify({ ...r, coverage: LP.coverage() }, null, 2)); process.exit(r.problems.length ? 1 : 0); }
      for (const l of LP.lines(r, { limit: 12 })) console.log(l ? '  ' + l : '');
      if (rest.includes('--check') && r.problems.length) process.exit(1);
      return;
    }
    case 'sources': {
      const SRC = require('../lib/sources.cjs');
      if (rest.includes('--write')) { const w = SRC.write(); console.log(`  ✓ ${w.file} · ${w.bytes} bytes · ${w.lines} lines`); }
      const a = SRC.audit();
      if (rest.includes('--json')) { console.log(JSON.stringify(a, null, 2)); return; }
      for (const l of SRC.lines(a)) console.log(l ? '  ' + l : '');
      return;
    }
    case 'login': {
      const L = require('../lib/loginpolicy.cjs');
      if (rest.includes('--steps')) {
        const steps = L.steps();
        for (const s of steps) console.log(`  Step ${s.n} of ${s.of || steps.length} — ${s.title}\n    ${s.command || s.link || ''}${s.why ? '\n    ' + s.why : ''}`);
        return;
      }
      const d = L.decide({});
      if (rest.includes('--json')) { console.log(JSON.stringify({ decision: d, summary: L.summary() }, null, 2)); return; }
      for (const l of L.lines(d)) console.log(l ? '  ' + l : '');
      return;
    }
    case 'timeline': {
      // the order of a change-set and the order of a day, both as data: a phase that requires a later phase is a
      // fault, not a preference, so this can fail a build instead of being read and nodded at
      const T = require('../lib/timeline.cjs');
      const a = T.audit();
      if (rest.includes('--json')) { console.log(JSON.stringify(a, null, 2)); process.exit(a.faults.length ? 1 : 0); }
      for (const l of (Array.isArray(T.lines(a)) ? T.lines(a) : String(T.lines(a)).split('\n'))) console.log(l ? '  ' + l : '');
      if (rest.includes('--check') && (a.faults.length || (rest.includes('--strict') && a.warnings.length))) process.exit(1);
      return;
    }
    case 'inbox': {
      // one message in, one card out: the links with their hosts, the steps in order, the drafted answers, and the
      // whole thing on the clipboard. The message is read from a file so nothing here can fetch or send mail.
      const I = require('../lib/inbox.cjs');
      const i = rest.indexOf('--from-json');
      if (i < 0 || !rest[i + 1]) { console.log('  usage: chronos inbox --from-json <message.json> [--copy] [--json]'); process.exit(2); }
      const card = I.card(JSON.parse(require('fs').readFileSync(rest[i + 1], 'utf8')));
      if (rest.includes('--json')) { console.log(JSON.stringify(card, null, 2)); return; }
      for (const l of String(I.lines(card)).split('\n')) console.log(l ? '  ' + l : '');
      if (rest.includes('--copy')) { const c = I.copy(card.clipboard); console.log(c.ok ? `  ✓ clipboard via ${c.via}` : `  ✗ clipboard: ${c.why}`); }
      return;
    }
    case 'sentinel': {
      // a review, not a daemon: it reads what happened since the last review and proposes; applying needs --approved
      const S = require('../lib/sentinel.cjs');
      const ai = rest.indexOf('--apply');
      try {
        if (ai >= 0) { const r = S.apply(rest[ai + 1], { approved: rest.includes('--approved') }); console.log('  ' + (r.ok ? '✓ ' + (r.what || r.id) : '✗ ' + r.why)); process.exit(r.ok ? 0 : 2); }
        if (rest.includes('--idle')) { const d = S.idle({}); console.log(`  ${d.due ? 'the idle window has passed' : 'not yet'}: ${d.why}`); return; }
      } catch (e) { console.log(`  ✗ ${e.message}`); process.exit(2); }
      const r = S.review({});
      if (rest.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
      for (const l of String(S.lines(r)).split('\n')) console.log(l ? '  ' + l : '');
      return;
    }
    case 'strict': {
      // scrutiny, not advice: a strict-mode finding is a refusal (exit 1), and a waiver is printed with its reason
      const S = require('../lib/strict.cjs');
      const a = S.audit();
      if (rest.includes('--json')) { console.log(JSON.stringify(a, null, 2)); process.exit(a.ok ? 0 : 1); }
      for (const l of S.lines(a)) console.log('  ' + l);
      if (!a.ok) process.exit(1);
      return;
    }
    case 't0': {
      // the money tier is never waived: every file either has a test that fails when the file is cut, or a named gap
      // with what would close it. --sweep runs the cuts; without it the manifest is the report.
      const T = require('../lib/t0proof.cjs');
      const r = rest.includes('--sweep') ? T.sweep() : null;
      if (rest.includes('--json')) { console.log(JSON.stringify({ audit: T.audit(), results: r ? r.results : null }, null, 2)); process.exit(r && !r.ok ? 1 : 0); }
      for (const l of T.lines({ results: r ? r.results : null })) console.log('  ' + l);
      if (r && !r.ok) process.exit(1);
      return;
    }
    case 'status': {
      // the full-disclosure report is one tier of the library, so it is written by the same code as the others: one
      // builder, one state file, one place where a number can be wrong
      const R = require('../lib/reporttiers.cjs'); const P = require('path');
      const repo = P.join(__dirname, '..', '..', '..');
      const r = await R.write('status');
      console.log(`  ✓ ${P.relative(repo, r.file)} · ${(r.bytes / 1024).toFixed(1)} KB · ${r.pages} pages · ${r.facts.tests.count} tests · ${r.facts.ledger.open} open items`);
      console.log('  rebuild any tier with `chronos report <tier>`; `chronos report` lists the library and what is due.');
      console.log('  one live status shot: chronos report --json (heartbeat age, open positions, gas, mirror tag, gate status).');
      return;
    }
    case 'report': {
      const R = require('../lib/reporttiers.cjs'); const P = require('path');
      const repo = P.join(__dirname, '..', '..', '..');
      const sub = rest[0] && !rest[0].startsWith('--') ? rest[0] : null;
      if (!sub && rest.includes('--json')) {
        // one live read-only shot: heartbeat age, open positions, gas, mirror tag and gate status. A failed read is
        // FAILED (null plus why), never zero; the exit code is 1 unless the engine is alive and every read succeeded.
        const L = require('../lib/livereport.cjs');
        const envF = require('../lib/live.cjs').findEnvFile();
        const fileEnv = envF ? require('../lib/config.cjs').parseEnvFile(envF) : {};
        const get = (k) => (process.env[k] !== undefined ? process.env[k] : fileEnv[k]);
        let r;
        try { r = await L.collect({ get, currentVersion: require(path.join(ROOT, 'package.json')).version }); }
        catch (e) {
          const w = require('../lib/safety.cjs').redact(String((e && e.message) || e)).slice(0, 160);
          r = { ok: false, alive: false, at: new Date().toISOString(), failures: [`report: ${w}`] };
        }
        console.log(JSON.stringify(r, null, 2));
        process.exit(L.exitCode(r));
        return;
      }
      if (!sub) {
        for (const l of R.lines()) console.log(l ? '  ' + l : '');
        return;
      }
      if (sub === 'due') {
        const rows = R.due();
        if (rest.includes('--json')) { console.log(JSON.stringify(rows, null, 2)); return; }
        for (const r of rows) console.log(`  ${r.due ? 'DUE' : 'ok '}  ${r.id.padEnd(7)} ${r.label.padEnd(28)} ${r.cadence.padEnd(10)} ${r.why}`);
        const owed = rows.filter((r) => r.due);
        console.log(owed.length ? `\n  ${owed.length} tier(s) due: ${owed.map((r) => `chronos report ${r.id}`).join(' · ')}` : '\n  nothing is due: the library is current.');
        return;
      }
      if (sub === 'schedule') {
        console.log('  Add these to the crontab of the device that runs the engine (`crontab -e`). The engine never edits your crontab:\n');
        for (const l of R.schedule()) console.log(`  # ${l.when}\n  ${l.cron || '(no cron line: this tier is on demand)'}\n`);
        console.log('  Remove a line to stop that cadence. Every run also records itself, so `chronos report due` stays honest.');
        return;
      }
      if (!R.TIERS.some((t) => t.id === sub)) {
        console.log(`  ✗ no such report tier: ${sub} (known: ${R.TIERS.map((t) => t.id).join(', ')})`);
        process.exit(2);
      }
      const oi = rest.indexOf('--out');
      const r = await R.write(sub, oi >= 0 && rest[oi + 1] ? { outDir: rest[oi + 1] } : {});
      console.log(`  ✓ ${P.relative(repo, r.file)} · ${(r.bytes / 1024).toFixed(1)} KB · ${r.pages} pages · sha256 ${r.sha256.slice(0, 12)}…`);
      if (rest.includes('--notify')) {
        const d = await R.deliver(sub, r.file);
        console.log(d.sent ? `  sent: ${d.via.join(', ')} (the document stays on this device)` : `  not sent: ${d.why}`);
      }
      if (rest.includes('--json')) console.log(JSON.stringify({ id: sub, file: r.file, bytes: r.bytes, pages: r.pages, sha256: r.sha256 }, null, 2));
      return;
    }
    case 'calls': {
      const CM = require('../lib/callmeter.cjs');
      const r = CM.read({});
      if (rest.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
      if (r.missing) { console.log(`  no call record yet: ${r.file} is written once a minute by a running engine (chronos daemon, started by chronos service start) or the dashboard`); return; }
      if (r.unreadable) { console.log(`  ✗ ${r.file} cannot be read: ${r.unreadable}`); process.exit(1); }
      console.log('\n  CHRONOS CALLS — external calls per provider host (posts are HTTP requests; calls count each JSON-RPC call in a batch)');
      for (const p of r.processes) console.log(`  ${String(p.name).padEnd(8)} written ${p.ageMin} min ago · last hour covers ${p.lastHourCoveredMin} of 60 min · last 24 h covers ${p.last24hCoveredMin} of 1440 min`);
      if (!r.hosts.length) console.log('  no external call counted in the last 24 h');
      else {
        console.log(`\n  ${'host'.padEnd(40)}${'1h posts'.padStart(10)}${'1h calls'.padStart(10)}${'24h posts'.padStart(11)}${'24h calls'.padStart(11)}  kind`);
        for (const h of r.hosts) console.log(`  ${h.host.slice(0, 39).padEnd(40)}${String(h.lastHour.posts).padStart(10)}${String(h.lastHour.calls).padStart(10)}${String(h.last24h.posts).padStart(11)}${String(h.last24h.calls).padStart(11)}  ${h.kinds.join(',')}`);
      }
      console.log(`\n  source: ${r.file} · hosts only, never a path, a query or a key.\n`);
      return;
    }
    case 'telemetry': {
      const T = require('../lib/telemetry.cjs');
      if (rest.includes('--reset')) {
        const gone = T.reset();
        console.log(`  ✓ removed the record (${gone} event(s)); it starts again with the next call`);
        return;
      }
      const show = () => {
        const s = T.summary({}); const g = T.gauge(); const m = T.meter();
        if (rest.includes('--json')) { console.log(JSON.stringify({ gauge: g, summary: s, meter: m }, null, 2)); return; }
        console.log(`\n  CHRONOS TELEMETRY — state ${g.state} · ${g.explain}`);
        console.log(`  calls ${s.calls} · failed ${s.failed} · p50 ${s.p50 === null ? '—' : s.p50 + ' ms'} · p95 ${s.p95 === null ? '—' : s.p95 + ' ms'} · activation events ${s.stages}${s.bad ? ` · ${s.bad} unreadable line(s)` : ''}`);
        if (!s.calls) {
          console.log('  no credential has been used on this device yet: the table fills the first time the engine calls a provider.');
        } else {
          console.log(`\n  ${'credential'.padEnd(26)}${'calls'.padStart(7)}${'errors'.padStart(8)}${'p95'.padStart(8)}  last use`);
          for (const k of s.byKey) console.log(`  ${k.id.slice(0, 25).padEnd(26)}${String(k.calls).padStart(7)}${String(k.failed).padStart(8)}${String(k.p95 === null ? '—' : k.p95 + ' ms').padStart(8)}  ${k.lastAt || '—'}`);
        }
        if (m.length) {
          console.log('\n  allowance in the last minute (a host without a published gap shows no budget):');
          for (const h of m) console.log(`  ${h.host.padEnd(30)} ${h.budget ? `${String(h.used).padStart(3)} of ${String(h.budget).padStart(3)}  ${String(h.usagePct).padStart(3)}%` : `${String(h.used).padStart(3)} calls  no published budget`}`);
        }
        console.log(`\n  source: ${s.file} · names only, never a value.\n`);
      };
      show();
      if (rest.includes('--follow')) {
        if (!process.stdin.isTTY) { console.log('  --follow needs a terminal (it runs until you press Ctrl-C).'); return; }
        console.log('  following: one line every two seconds. Ctrl-C to stop.');
        const timer = setInterval(show, 2000);
        await new Promise((res) => process.on('SIGINT', () => { clearInterval(timer); res(); }));
      }
      return;
    }
    case 'activate': {
      const A = require('../lib/activate.cjs');
      const ctx = await Promise.resolve(A.defaultContext({}));
      const r = await A.run({ ctx, keepGoing: rest.includes('--keep-going'), dry: rest.includes('--dry') });
      if (rest.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
      // the run already printed each domino as it went; the gauge adds the bar and the next command, not a second list
      for (const l of A.lines(r, { rows: false })) console.log('  ' + l);
      if (!r.ok) console.log('\n  ✗ the ramp stopped: the blocked domino names the command that resolves it. Nothing was sent.');
      process.exit(r.ok ? 0 : 1);
      return;
    }
    case 'pages': {
      const PG = require('../lib/pages.cjs'); const FS = require('fs'); const P = require('path');
      const repo = P.join(__dirname, '..', '..', '..');
      const rep = PG.report();
      if (rest.includes('--json')) { console.log(JSON.stringify(rep, null, 2)); process.exit(rep.problems.length ? 1 : 0); }
      if (rest.includes('--prompt')) {
        const file = P.join(repo, PG.PROMPT_FILE || 'PAGES-AUDIT-PROMPT.md');
        FS.writeFileSync(file, PG.prompt());
        console.log(`  ✓ ${P.relative(repo, file)} · ${PG.prompt().split('\n').length} lines · the audit prompt for ${rep.required.length} enterprise pages`);
        console.log('  paste it to an agent when you want the gaps closed in the order they matter.');
        return;
      }
      for (const l of PG.lines(rep)) console.log(l ? '  ' + l : '');
      if (rest.includes('--check') && (rep.problems.length || rep.missing)) process.exit(1);
      return;
    }
    case 'monitor': {
      const M = require('../lib/monitor.cjs'); const FS = require('fs');
      const arg = (flag) => { const i = rest.indexOf(flag); return i > -1 ? rest[i + 1] : null; };
      const src = arg('--from') || arg('--apply');
      if (!src) {
        console.log('  usage: chronos monitor --from rows.json       findings from the rows the engine wrote');
        console.log('         chronos monitor --apply findings.json  apply the rows you approved, inside their bounds');
        console.log('  rows.json: {"trades":[],"routes":[],"reports":[],"moves":[],"existing":[]}');
        console.log('  ✗ nothing to read: pass --from or --apply');
        process.exit(2);
      }
      const rows = JSON.parse(FS.readFileSync(src, 'utf8'));
      if (rest.includes('--apply')) {
        const r = M.applyApproved(rows, { set: () => {} });
        for (const a of r.applied) await setCmd(a.key, a.value);
        for (const a of r.applied) console.log(`  ✓ applied ${a.key}=${a.value} for finding ${a.id}`);
        for (const x of r.rejected) console.log(`  ✗ rejected ${x.id}: ${x.why}`);
        if (!r.applied.length && !r.rejected.length) console.log('  no approved row in that file: nothing was written');
        return;
      }
      const f = M.findings(rows);
      for (const x of f) console.log(`  ${x.severity.padEnd(6)} ${x.table_name || x.table}  ${x.message}${x.proposal ? `  -> propose ${x.proposal.key}=${x.proposal.value}` : ''}`);
      if (!f.length) console.log('  no finding: every rule is silent on these rows');
      const out = src.replace(/\.json$/, '') + '.findings.json';
      FS.writeFileSync(out, JSON.stringify(M.rows(f), null, 2) + '\n');
      console.log(`  wrote ${out} (nothing was changed)`);
      return;
    }
    case 'doctor': return doctor();
    case 'daemon': {
      // One guard owns the process. The daemon installs nothing itself: the latest installGlobalGuards() call replaces
      // any earlier listeners, so this guard is the one that runs for an uncaught error, an unhandled rejection, or a
      // closed websocket left behind by a feed reconnect. A benign leftover is logged and ignored (the engine keeps
      // running); anything else records its cause (data/live/starts.json, for chronos assist and the crash-loop
      // breaker in lib/remedy.cjs), writes the crash log, and exits 1 so PM2 restarts the engine.
      const LIVE = require('../lib/live.cjs'); const RM = require('../lib/remedy.cjs'); const SAFE = require('../lib/safety.cjs');
      const STRICT = require('../lib/strict.cjs'); const LOGS = require('../lib/logs.cjs'); const FSX = require('fs');
      const fatal = (e) => { try { RM.onCrash(LIVE.DATA, e); console.error('FATAL ' + SAFE.redact(String((e && e.message) || e))); } finally { process.exit(1); } };
      STRICT.installGlobalGuards({
        benign: (e) => SAFE.benignNetworkError(e),
        onFatal: (e) => RM.onCrash(LIVE.DATA, e),
        log: (m) => { try { FSX.appendFileSync(LOGS.logPath(LIVE.DATA, 'crash'), `${new Date().toISOString()} ${m}\n`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* last resort */ } try { console.error(m); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* last resort */ } },
      });
      const D = require('../lib/daemon.cjs');
      let code; try { code = await D.runDaemon(); } catch (e) { fatal(e); } process.exit(code);  return;
    }
    case 'autopilot': { const r = await require('../lib/autopilot.cjs').runAutopilot({ service: !rest.includes('--no-service'), drive: !rest.includes('--no-drive'), firstScan: !rest.includes('--no-scan') }); process.exit(r.ok ? 0 : 1);  return; }
    case 'logs': { // every log this device writes, read in one view: exit 1 when the tail of one holds an error
      const live = require('../lib/live.cjs'); const L = require('../lib/logs.cjs');
      const n = Number(rest.find((x) => /^\d+$/.test(x)) || 40);
      const r = L.tail(live.DATA, { lines: n });
      for (const f of r.files) {
        console.log(`\n── ${f.id} · ${f.rel}${f.error ? ' (' + f.error + ')' : ''}\n   ${f.what}`);
        if (!f.lines.length) console.log('   (nothing)');
        for (const l of f.lines) console.log('   ' + l);
      }
      if (r.problems.length) {
        console.log(`\n✗ ${r.problems.length} error line(s) in the last ${Math.min(Math.max(n || 40, 1), 500)} lines of each log:`);
        for (const p of r.problems.slice(0, 20)) console.log(`   ${p.id}: ${p.line}`);
        process.exit(1);
      }
      console.log(`\n✓ no error in the last ${Math.min(Math.max(n || 40, 1), 500)} lines of every log this device writes`);
      return;
    }
    case 'service': return serviceCmd(rest[0] || 'status');
    case 'verify': {
      const I = require('../lib/integrity.cjs');
      if (rest.includes('--install')) { const t = I.tidy(); if (t.moved.length) console.log(`  moved ${t.moved.length} file(s) left by an older version to ${t.dest}: ${t.moved.join(', ')}`); }
      const v = I.verify({ allowMissingDeps: rest.includes('--install'), replaceDeps: rest.includes('--replace-deps') });
      if (v.depsReplaceable) console.log('  ! installed libraries are about to be replaced from vendor/deps.tgz');
      printIntegrity(v); process.exit(v.ok ? 0 : 1);
      return;
    }
    case 'unlock': { require('../lib/integrity.cjs').unlock(); console.log('code is editable. When you are done: chronos test && chronos seal'); return; }
    case 'lock': { require('../lib/integrity.cjs').lock(); console.log('code files are read-only'); return; }
    case 'seal': return sealCmd();
    case 'version': case '--version': return console.log('chronos v' + require('../package.json').version);
    case 'help': case '-h': case '--help': return console.log(HELP);
    default: console.log(`unknown command: ${cmd}`); console.log(HELP); process.exit(2); return;
  }
})().catch((e) => { console.error('chronos: ' + (e && e.message ? e.message : e)); process.exitCode = 1; });

async function serviceCmd(sub) {
  const SVC = require('../lib/service.cjs');
  const LS = require('../lib/livestate.cjs');
  const live = require('../lib/live.cjs');
  const _path = require('path');
  if (sub === 'install') { const r = SVC.install({ envFile: live.findEnvFile() }); for (const s of r.steps) console.log(`  ${s.ok ? '✓' : s.warn ? '!' : '✗'} ${s.msg}`); process.exit(r.ok ? 0 : 1); }
  if (sub === 'status') {
    const s = SVC.status(); const ls = LS.read(live.DATA);
    console.log(`  service     ${!s.pm2 ? 'PM2 not found (npm install -g pm2)' : s.installed ? `${s.status}${s.restarts ? ` · ${s.restarts} restarts` : ''}` : 'not installed (chronos service install)'}`);
    console.log(`  boot start  ${s.boot ? 'on' : s.bootAppReady ? 'off (chronos service install)' : 'off (install Termux:Boot, open it once)'}`);
    if (ls.ok) { const st = ls.state; const ago = (ms) => (ms < 120000 ? Math.round(ms / 1000) + ' s' : ms < 7200000 ? Math.round(ms / 60000) + ' min' : (ms / 3600000).toFixed(1) + ' h'); const alive = LS.alive(st, 120000); console.log(`  engine      ${alive ? st.phase : 'NOT RUNNING (stopped ' + ago(Date.now() - st.heartbeat) + ' ago; start it: chronos phone)'} · heartbeat ${ago(Date.now() - st.heartbeat)} ago · last scan ${st.lastScanAt ? Math.round((Date.now() - st.lastScanAt) / 1000) + ' s ago' : 'none yet'}${st.error ? ' · ' + st.error : ''}`); if (st.res) console.log(`  last scan   block ${st.res.blockNumber} · ${st.res.approved} approved · best net ${st.res.candidates[0] ? '$' + st.res.candidates[0].netUsd.toFixed(2) : '—'}`); if (st.profit && st.profit.current) console.log(`  profit      NOT PROFITING · stage ${st.profit.current.n} of 7: ${st.profit.current.name}`); }
    else console.log(`  engine      ${ls.reason === 'signature' ? 'state file failed its signature check' : 'no state yet'}`);
    process.exit(0);
  }
  if (['start', 'stop', 'restart', 'uninstall', 'logs'].includes(sub)) { try { const r = SVC.control(sub); console.log(sub === 'logs' ? r : `  ✓ ${r}`); process.exit(0); } catch (e) { console.log('  ✗ ' + e.message.split('\n')[0]); process.exit(1); } }
  console.log('usage: chronos service install | status | start | stop | restart | logs | uninstall'); process.exit(2);
}

function printIntegrity(v) {
  if (v.foreign && v.foreign.length) {
    console.log(`  ✗ ${v.foreign.length} file(s) in the Chronos folder are not part of this release (not Chronos code): ${v.foreign.slice(0, 5).join(', ')}${v.foreign.length > 5 ? ' …' : ''}`);
    console.log(`      move them out: mkdir -p ~/quarantine && cd ${require('../lib/integrity.cjs').ROOT} && mv ${v.foreign.slice(0, 5).map((f) => JSON.stringify(f)).join(' ')} ~/quarantine/`);
  }
  if (v.ok) return console.log(`  ✓ integrity: ${v.count} code files${v.depsSealed ? (v.depsInstalled ? ` + ${v.depsCount} libraries` : ' (libraries not installed yet)') : ''} match the seal from ${v.sealedAt}`);
  if (!v.sealed) return console.log('  ✗ integrity: not sealed yet (run: chronos seal)');
  console.log('  ✗ integrity: code differs from the seal');
  for (const f of v.changed) console.log('      changed  ' + f);
  for (const f of v.missing) console.log('      missing  ' + f);
  for (const f of v.added) console.log('      new      ' + f);
  if (v.deps) console.log('      ' + v.deps);
}

async function sealCmd() {
  const I = require('../lib/integrity.cjs');
  const v = I.verify();
  // a file the release did not ship is a reason to re-seal, never "already sealed and unchanged"
  if (I.sealedAndClean(v)) { I.lock(); return console.log('already sealed and unchanged; code locked read-only'); }
  // the same, for a tree whose own files match but whose library set is not in the seal yet: no file is foreign
  if (v.sealed && v.ok && !(v.foreign || []).length) { I.unlock(); I.seal(); I.lock(); const n = I.verify(); return console.log(`code unchanged; added the ${n.depsCount} installed libraries to the seal (${n.count} files) and locked read-only`); }
  printIntegrity(v);
  const confirm = process.argv.includes('--yes') || await new Promise((res) => {
    if (!process.stdin.isTTY) return res(false);
    process.stdout.write('\nTrust the code exactly as it is now? Type "seal" to confirm: ');
    process.stdin.once('data', (d) => res(String(d).trim() === 'seal'));
  });
  if (!confirm) { console.log('not sealed'); process.exit(1); }
  I.unlock(); I.seal(); I.lock();
  console.log(`sealed ${I.verify().count} files and locked them read-only`);
  process.exit(0);
}

/** chronos set KEY [VALUE]: one checked .env write. Secrets are typed hidden (never on the command line); signing keys are refused. */
async function setCmd(key, value) {
  const C = require('../lib/catalog.cjs'); const E = require('../lib/envfile.cjs'); const live = require('../lib/live.cjs');
  const { POLICY, readExecPolicy } = require('../lib/execpolicy.cjs'); const { DEPLOY_POLICY, readDeployPolicy } = require('../lib/deploy.cjs');
  const keys = [...C.SECRETS.map((x) => x.key), ...C.SETTINGS.map((x) => x.key), ...POLICY.map((x) => x.key), ...DEPLOY_POLICY.map((x) => x.key)];
  if (!key) { console.log('usage: chronos set KEY [VALUE]\nkeys: ' + keys.join(' ')); process.exit(2); }
  if (C.SIGNING_KEYS.includes(key)) { console.log(`${key} is a signing key: chronos never stores one. chronos deploy asks for it hidden, per run.`); process.exit(2); }
  const sec = C.SECRETS.find((x) => x.key === key); const st = C.SETTINGS.find((x) => x.key === key);
  const pol = POLICY.find((x) => x.key === key) || DEPLOY_POLICY.find((x) => x.key === key);
  if (!sec && !st && !pol) { console.log(`unknown key ${key}. Known: ${keys.join(' ')}`); process.exit(2); }
  if (sec && sec.secret && value !== undefined) { console.log(`${key} is secret: run "chronos set ${key}" and type it at the hidden prompt, or pipe it: printf '%s\\n' "$VALUE" | chronos set ${key} (never on the command line, so it stays out of your shell history).`); process.exit(2); }
  // a piped secret (no tty) is read from stdin: still never in argv or your shell history, and scriptable
  if (value === undefined && sec && sec.secret && !process.stdin.isTTY) {
    try { value = require('fs').readFileSync(0, 'utf8').split('\n')[0].trim(); } catch (_) { value = undefined; }
    if (value) console.error(`  ${key} read from stdin (not in argv or history)`);
  }
  if (value === undefined) {
    const P = require('../tui/prompt.cjs');
    const label = process.env.CHRONOS_SET_LABEL || `${key}: ${(sec || st || pol).what}`; // chronos keys passes its own, once
    value = sec && sec.secret ? await P.secret(label, 'hidden · paste or type · enter to save · esc to cancel') : await P.input(label);
    if (value === null || value === undefined || value === '') { console.log('cancelled, nothing saved'); process.exit(1); }
  }
  value = String(value).trim();
  let note = 'format checked';
  if (sec) { const r = await sec.test(value); if (!r.ok) { console.log(`not saved: ${r.msg}`); process.exit(1); } note = `${r.level === 'verified' ? 'verified' : 'format checked'}${r.msg ? ' · ' + r.msg : ''}`; }
  else if (st) { const e = C.checkSetting(st, value); if (e) { console.log(`not saved: ${e}`); process.exit(1); } note = `within ${st.min}–${st.max}`; }
  else { const r = (POLICY.includes(pol) ? readExecPolicy : readDeployPolicy)((k) => (k === key ? value : undefined)); if (r.problems.length) { console.log('not saved: ' + r.problems[0]); process.exit(1); } note = pol.oneOf ? `one of ${pol.oneOf.join('/')}` : `within ${pol.min}–${pol.max}`; }
  const file = live.defaultEnvFile(); const doc = E.load(file); E.set(doc, key, value); E.save(doc);
  console.log(`saved ${key}${sec && sec.secret ? ' (' + E.mask(value) + ')' : '=' + value} in ${file} · ${note}`);
  // the engine loads it on a restart: said first, since PM2 can take a while on a phone; skipped inside chronos keys
  // (one restart at the end of the whole sitting, not one per key)
  if (!process.env.CHRONOS_NO_RESTART) {
    const r = require('../lib/service.cjs').restartSoon();
    console.log(r === 'requested' ? 'engine restarting in the background to load it (a few seconds)' : 'engine not running: it loads it when it starts');
  }
  process.exit(0);
}

async function doctor() {
  try { const s = await require('../lib/device.cjs').status(); console.log(`\n  device       ${s.status} · pairing code ${s.code}${s.status === 'approved' ? ' · portal data on' : ' · approve it in your portal → Devices'}`); } catch (e) { console.log(`\n  device       ${e.status === 403 ? 'not enrolled: chronos device' : 'release service not reachable'}`); }
  const live = require('../lib/live.cjs');
  const { loadConfig } = require('../lib/config.cjs');
  const pol = require('../lib/policies.cjs');
  const sys = require('../lib/system.cjs');
  const { readRecord } = require('../lib/record.cjs');
  const ok = (b) => (b ? '✓' : '✗');
  const envFile = live.findEnvFile();
  const cfg = loadConfig(envFile);
  console.log('\n◆ CHRONOS doctor\n');
  console.log(`  .env           ${envFile || 'NOT FOUND'}`);
  console.log(`  RPC variable   ${cfg.rpcEnvKey || 'none'} (url not shown)\n`);
  { // feedback from the log reader: what each log holds, and any error line written in the last day
    const L = require('../lib/logs.cjs'); const r = L.recent(live.DATA, { hours: 24 });
    console.log('  LOGS');
    for (const f of r.files) console.log(`    ${f.error ? '·' : '✓'} ${f.id.padEnd(13)} ${f.error || f.lines.length + ' line(s)'} · ${f.rel}`);
    if (r.problems.length) {
      console.log(`    ✗ ${r.problems.length} error line(s) in the last 24 h:`);
      for (const p of r.problems.slice(0, 5)) console.log(`      ${p.id}: ${p.line.slice(0, 120)}`);
    }
    console.log('');
  }
  printIntegrity(require('../lib/integrity.cjs').verify());
  console.log('');
  console.log('  POLICIES');
  for (const p of pol.evaluatePolicies({ envFile, cfg, record: readRecord(live.workspaceDir(envFile)), lastRes: null, integrity: require('../lib/integrity.cjs').verify() })) console.log(`    ${p.id.padEnd(7)} ${p.status.padEnd(10)} ${p.name} — ${p.detail}`);
  console.log('\n  PARAMETERS');
  for (const p of pol.listParameters({ envFile, cfg })) console.log(`    ${p.ok ? '✓' : p.required ? '✗' : '·'} ${p.key.padEnd(24)} ${p.ok ? p.value : p.required ? 'MISSING (required)' : 'not set'}`);
  console.log('\n  NODES');
  const nodes = await sys.probeNodes(envFile);
  if (!nodes.length) console.log('    ✗ no RPC url in .env');
  for (const n of nodes) console.log(`    ${ok(n.ok)} ${n.key.padEnd(20)} ${n.ms !== undefined ? (n.ms + ' ms').padEnd(9) : ''.padEnd(9)} ${n.detail}${n.block ? ' · block ' + n.block : ''}`);
  console.log('\n  SERVICES');
  const s = await sys.pm2List();
  console.log(`    PM2: ${s.source}`);
  for (const a of s.apps) console.log(`    · ${a.name.padEnd(26)} ${a.status}`);
  const svc = require('../lib/service.cjs');
  const svcSt = svc.status();
  if (svcSt.installed && svcSt.foreign) console.log(`    ✗ ${svc.foreignLine(svcSt)}`);
  for (const a of sys.ecosystemApps(live.workspaceDir(envFile))) console.log(`    ${ok(a.exists)} ${a.name.padEnd(26)} ${a.exists ? 'script present' : 'script missing: ' + a.script}`);
  console.log(`\n  ${cfg.problems.length ? '✗ ' + cfg.problems.length + ' setting(s) to fix before the console can scan' : '✓ all settings valid: run  chronos'}\n`);
}
