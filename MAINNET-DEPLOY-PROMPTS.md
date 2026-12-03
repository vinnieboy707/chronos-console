# Mainnet deployment — pre-written prompts, in order

Thirteen prompts that take Chronos from a sealed 2.9.79 tree to a funded, monitored, withdrawing executor on Arbitrum
One.

**Read [MAINNET-STATE.md](MAINNET-STATE.md) first.** The contract is already deployed, from a build older than this
archive, and `chronos deploy` pointed at its address would configure that older bytecode rather than the sealed one.
P4 and P5 below assume a fresh deployment and must be read with that note; [LAUNCH-PROMPT.md](LAUNCH-PROMPT.md) is the
single prompt that walks the corrected order. Each one is written to be pasted whole into a fresh agent session; the order is the dependency order, and no prompt
may be run out of turn.

These prompts do not invent a deployment procedure. Every command, exit code and acceptance check below is the one the
console already implements (`chronos deploy`, `chronos mainnet`, `chronos verify-real`, `chronos watch-allow`, the
deploy policy in `lib/deploy.cjs`), with the mainnet-specific gates on top.

## Read this before the first prompt

**Who runs what.** P0, P3 and the `YES` inside P5 are the owner's. An agent can run P1, P2, P4, P6–P12, and can run P5
only in a terminal the owner is watching, because `chronos deploy` refuses to send without a typed `YES` and refuses to
start at all without a TTY (except with `--plan`, which sends nothing but still opens the owner key).

**The rules the prompts inherit.** No private key, seed phrase, service-role key or API key is ever typed into a chat,
a command line, a file, a log or a prompt. The executor key is created in Google Cloud KMS and never exported. Every
transaction is priced before it is sent. A check that fails is fixed, not skipped.

**The one gate that outranks all of these.** Do not run P5 while the Arbitrum Security Program application is pending.
The application's operative claim is "pre-launch and unaudited"; deploying mid-review makes that false and hands a
reviewer a contradiction. P0 decides this, in writing, before anything else happens.

## Fixed facts these prompts assume

| Fact | Value |
|---|---|
| Chain | Arbitrum One, chain id `42161`. Mainnet only; no testnet path exists in this tree. |
| Release | `ingest/chronos-console` **2.9.79**, tree `c4522628`, **untagged** (newest tag is `v2.9.79`); gate 12/12; 551 tests (548 passed, 3 skipped) in 96 files; archive sha256 `c68b0ee486d1db7dd47ee565a240231edc814a473210e4312a1ca4d0a3c5e257`. Any other version invalidates the bytecode hash in P4. |
| Contract | `contract/ChronosFlashArbV2.sol` — 496 lines, 385 SLOC, Solidity 0.8.24, OpenZeppelin 5.4.0, viaIR, optimizer 200. `MAX_LEGS = 5`. |
| Lenders | Aave V3 `flashLoanSimple` → `executeOperation`; Balancer V2 vault → `receiveFlashLoan`; Morpho Blue → `onMorphoFlashLoan`; Uniswap V4 PoolManager → `unlockCallback`. |
| Swap callbacks | `uniswapV3SwapCallback`, `pancakeV3SwapCallback`, `ramsesV2SwapCallback`, `solidlyV3SwapCallback`, `algebraSwapCallback`, all paying through one `_payPool`. |
| Admin | `Ownable2Step`; operators may pause, only the owner unpauses; `withdraw` always pays `owner()`; `renounceOwnership` disabled; no `receive`/`fallback`, so the contract cannot hold ETH. |
| Receipts | `data/deployments.jsonl` and `data/payouts.jsonl`. **Neither exists**, although `0x31837899aa8e17a5ef802a17e86149216545d076` was deployed on 2026-11-26 from an earlier build (14,020 bytes vs the artifact's 14,089). See [MAINNET-STATE.md](MAINNET-STATE.md); the receipt must be reconstructed before P4, and the bytecode decision comes before P5. |
| Exit codes | `0` finished · `1` stopped safely, nothing sent unless stated · `2` needs setup first (no `.env`, missing settings, integrity failure) · `75` service restart requested · `78` a raw signing key exists as an environment variable, so `deploy`/`payout`/`executor`/`owner` refuse. |
| Promotion | `PROMOTE_MIN_WINS` shadow wins at `PROMOTE_MIN_WIN_RATE_BPS`, positive after gas. `CHRONOS_MODE=shadow` is the stop switch, not a permission switch. |

## Order and gates

| Prompt | Owner | Runs | Gate to pass before the next prompt |
|---|---|---|---|
| P0 | owner | decision only | ASP status is "declined", "withdrawn" or "not submitted"; capital and gas budget written down |
| P1 | agent | local | `verify` 0, `doctor` clean, `release-check --fresh` 0 |
| P2 | agent | read-only chain | `verify-real` every check passes (27 checks; ends `N pass · N fail · N not run`), `watch-allow` exit 0 or every gap named |
| P3 | owner | phone + Cloud Shell | executor address and KMS key name in `.env`, settings file accepted by `--check-settings` |
| P4 | agent | local | plan prints the deploy plus every setup transaction; owner balance covers worst case |
| P5 | owner (agent watches) | on-chain writes | deploy receipt and setup receipts in `data/deployments.jsonl` |
| P6 | agent | read-only chain | contract line passes, allowlist gap list empty, `doctor` clean |
| P7 | agent (owner approves) | on-chain write | executor is operator and funded; `executor status` probes pass |
| P8 | agent | observation | measurement GO, shadow wins at the promotion thresholds, no unexplained reverts |
| P9 | agent (owner notified) | live sends | first live receipt with a real hash, profit net of gas, guard armed |
| P10 | owner (agent prepares) | payout | `--plan` reviewed, payout receipts filed, reserve split correct |
| P11 | agent | incident | engine in shadow, contract paused, funds accounted for |
| P12 | agent | documentation | evidence bundle filed for the grant follow-ups and the release note |

---

## P0 — Authorisation gate (owner)

Paste to the agent only after the owner has answered this in writing. The agent records the answer; it does not decide.

```
P0 — deployment authorisation record.

Do not run any deployment command in this prompt. Record the owner's written answers in a short note at
docs/MAINNET-AUTHORISATION.md (create it; it holds no secrets):

1. Arbitrum Security Program status: not submitted / pending / declined / withdrawn. Date of that status.
   If it is "pending", stop here: the ASP application rests on "pre-launch and unaudited", and P5 must wait until
   the programme has answered or the application has been withdrawn. Do not deploy mid-review.
2. Uniswap Foundation status: not submitted / submitted / declined. If a UF application is live, note the same
   sequencing rule: no extracted executor code is published before the ASP Commitment Agreement is signed.
3. Audit status: unaudited / audit booked / audit complete with report link. Record the auditor's name.
   The deploy does not depend on an audit, but the risk of P5 changes completely if the contract is unaudited.
4. Capital ceiling for the first live week, in USD, and the ETH the owner is willing to put on Arbitrum One for
   owner gas plus executor gas. Cross-check it against CHRONOS_DAILY_SPEND_CAP_USD (default 5).
5. Who types YES: the owner, in person, in the shared terminal. An agent never types YES on the owner's behalf.
6. The two payout addresses: TAX_RESERVE_VAULT and PAYOUT_WALLET_ADDRESS, both checksummed, both owned by the owner.

Acceptance: the note exists, every line is filled with a dated answer, and item 1 is not "pending".
If item 1 is "pending", stop and report: "P0 blocked: ASP application still under review."
Report: the six answers in one table, plus the file path.
```

---

## P1 — Release integrity and environment hygiene (agent)

```
P1 — prove the tree is the sealed release before touching mainnet.

Working directory: ingest/chronos-console.

1. Record the version:    node bin/chronos.cjs version. It prints `chronos v2.9.79`. Any other version: stop.
2. Prove the code: node bin/chronos.cjs verify. Exit 0 required. A seal failure means the code differs from what
   was tested; reinstall the release (chronos update) rather than re-sealing over it.
3. Prove the environment: node bin/chronos.cjs doctor. Record every line that is not green. Missing settings are
   fixed with chronos setup, never by hand-editing .env with values from a chat.
4. Run the gate: node bin/chronos.cjs release-check --fresh. Exit 0 required. It runs the whole suite, the archive
   install check and the planted-bug anchors; expect it to take minutes, not seconds.
5. Check for the exit-78 trap without printing anything secret — names only, never values:
   node -e "console.log(Object.keys(process.env).filter(k => /WALLET_PRIVATE_KEY|MNEMONIC|SEED_PHRASE|^SEED$/.test(k)).join(', ') || 'none')"
   `deploy`, `payout`, `executor` and `owner` refuse with exit 78 only for those four name shapes; any other
   `*_PRIVATE_KEY` (for example `DEPLOYER_PRIVATE_KEY`) is not refused, so rename it rather than wait for an error.
   Do not echo the environment: report the key name and
   the owner unsets it in their own shell. The refusal is correct behaviour, not a bug to work around.
6. From the repository root (one level above ingest/chronos-console), confirm the archive is the same build:
   sha256sum chronos-console-2.9.79.tgz
   It must be c68b0ee486d1db7dd47ee565a240231edc814a473210e4312a1ca4d0a3c5e257.

Acceptance: version 2.9.79, verify 0, doctor with no missing settings, release-check 0, no signing-key names in the
environment.
Stop conditions: any seal failure, any gate failure, a version mismatch. Fix the cause; do not skip the check.
Report: the four exit codes, the gate's last 15 lines verbatim, and the archive sha256.
```

---

## P2 — Read-only chain, venue and allowlist proof (agent)

```
P2 — prove the chain agrees with the plan before any transaction exists.

Working directory: ingest/chronos-console. Nothing in this prompt sends a transaction and nothing needs a key.

1. node bin/chronos.cjs verify-real — every stand-in's real counterpart, one command. It prints one line per check
   and ends with `N pass · N fail · N not run`. Record that summary and every line that is not a pass. Each must
   pass unless its subject does not exist yet: the KMS executor before P3, the deployed contract before P5.
   Everything else passing is the bar, and a line that fails for any other reason is a stop condition.
2. node bin/chronos.cjs audit — the pool registry checked on-chain. Record the mismatch count.
3. node bin/chronos.cjs watch-allow — exit 0 means the contract's current allowlist covers what executable venues
   need; exit 1 lists what is missing. Before deployment the list is expected to be long: record it verbatim, it is
   the acceptance list for P6.
4. node bin/chronos.cjs nodes — each node's provider, plan and role, and which are being rate-limited or kept out.
5. node bin/chronos.cjs scan — one scan, printed as text. Record block number, markets found, markets usable,
   routes enumerated, routes quoted, sized and approved. These are the numbers a grant reviewer can check, so copy
   them exactly rather than rounding.
6. Record whether a websocket url is set — `chronos nodes` lists the feeds; do not print the url itself, it is a
   secret. If none is set, record ARBITRUM_WSS_URL as unset rather than inventing one.

Acceptance: every real check passes except the lines whose subject does not exist yet (KMS before P3, the deployed
contract before P5), each named with that reason; audit mismatch count recorded, allowlist gap list recorded, one scan
with exact figures.
Stop conditions: a failed RPC check, a chain-id other than 42161, venues that do not resolve. Nothing is sent, so
stop and report; do not "fix" a node by editing settings you do not own.
Report: the real-check summary (pass / fail / not run) with every non-pass line and its reason, the audit count,
the allowlist gap list, and the scan figures by name.
```

---

## P3 — Executor key and settings bundle (owner, in Cloud Shell)

```
P3 — create the HSM executor key, then carry only non-secret settings to the cloud.

This prompt is the owner's. An agent may prepare the commands and read the output, but must never type, store or
repeat a secret.

1. On the phone, in the console directory: node bin/chronos.cjs cloud-pack
   It writes chronos-settings.env — settings only, no secrets. Check it before it leaves the device:
   sh cloud/gcp-setup.sh --check-settings chronos-settings.env
   Exit 0 = clean; 1 = a secret-shaped name or value (rewrite the pack, do not hand-edit around the guard);
   2 = no such file.
2. Upload chronos-console-2.9.79.tgz and chronos-settings.env to Google Cloud Shell. The script looks for
   $HOME/chronos-console.tgz by default, so rename the archive first, then run it:
   mv ~/chronos-console-2.9.79.tgz ~/chronos-console.tgz && tar xzf ~/chronos-console.tgz
   bash ~/chronos-console/cloud/gcp-setup.sh PROJECT_ID
   (leave the name alone and run CHRONOS_TGZ=$HOME/chronos-console-2.9.79.tgz bash ~/chronos-console/cloud/gcp-setup.sh
   PROJECT_ID instead.) The script creates the KMS HSM key, the VM and the secrets (each typed hidden), prints the
   executor address and the KMS key version, and writes ~/chronos-executor.sh holding the two `chronos set` lines.
   It refuses a settings file that carries a credential; that refusal is the guard working.
3. Approve the device named chronos-engine in the portal → Devices, and confirm its heartbeat. The offer is only
   readable by an approved device: before that, `chronos executor` exits 1 with "this device is not approved".
4. On the phone: node bin/chronos.cjs executor — it fetches the offer and saves both public values into .env,
   printing "✓ saved: executor 0x… from <device>" and the KMS key. If it says "No executor offered yet", run the
   downloaded file instead: bash ~/storage/downloads/chronos-executor.sh (two `chronos set` lines).
5. Confirm both values are in .env. They are public, so printing them is safe; doctor does not show the executor,
   and the KMS key is proven later by verify-real's KMS line (P7):
   grep -E '^CHRONOS_EXECUTOR_(ADDRESS|KMS_KEY)=' .env

Acceptance: --check-settings 0; the script printed an executor address and a KMS key version; `chronos executor`
printed "✓ saved"; both values are in .env; the cloud engine heartbeats; no key material exists outside Google Cloud
and the owner's own keystore.
Stop conditions: a settings file refused by the guard (rewrite the pack), a KMS permission error (fix the IAM role,
do not switch to a phone key "for now"), any request to paste a key into the chat (refuse and rotate if one leaked).
Report: the executor address (public), the KMS key version (public), the guard's exit code, and the save line.
```

---

## P4 — Deployment plan, priced (agent)

```
P4 — produce the exact mainnet plan, with nothing sent.

Preconditions: P0 recorded and not blocked; P1 green (a working `.env` with an RPC — deploy exits 2 without one);
P3 done (an executor exists, otherwise the plan is missing the operator and gas-top-up steps and must be re-run
after P3).

Working directory: ingest/chronos-console.

1. node bin/chronos.cjs deploy --v2 --plan
   --plan sends nothing and needs no typed YES, but it still opens the owner key to read the owner balance and price
   from it: run it in a terminal, where the owner-key prompt appears (keystore passphrase, a key already in .env, or
   the hidden key prompt on a first run). For contract v2 the console also needs Balancer's vault, which it reads
   on-chain; if it cannot find the vault it exits 1 with a message and sends nothing — record that and stop.
2. From the output, record exactly:
   - the contract line: ChronosFlashArbV2, compiler 0.8.24, OpenZeppelin 5.4.0, bytecode sha256 (first 16 chars);
   - the single deploy transaction, its gas limit, max fee in gwei and worst-case ETH and USD;
   - every setup transaction in order, with its title and why: setRouter per executable venue, setFactory for V3 pools
     looked up by fee and for V2 pairs (with the measured swap fee, rounded up), setV3Lookup for the tick-spacing and
     poolByPair conventions, setCurvePool for each checked Curve pool, setOperator for the executor, setMaxLoan per
     asset, and the executor gas top-up;
   - every note line beginning with "!" — especially venues that are pair/pool-direct only because their router is
     not callable by the contract, and venues whose swap fee could not be measured.
3. Add the owner balance and confirm it covers the worst case. If it does not, stop; the owner funds the owner
   wallet on Arbitrum One and the plan is re-run. Never top up from the contract or from the executor.
4. Compare the plan's venue list with P2's allowlist gap list. Every gap must be closed by a planned transaction.
   A gap with no corresponding step is a stop condition: report it instead of deploying around it.
5. Cross-check the caps: the loan headroom (MAX_LOAN_HEADROOM_PCT) and the executor gas top-up (EXEC_GAS_TOPUP_ETH)
   are policy values, and both are visible in the plan's numbers. Note anything that would let a single trade exceed
   the capital ceiling P0 recorded.

Acceptance: --plan exit 0, one deploy plus N setup transactions fully itemised, owner balance sufficient, every
allowlist gap mapped to a step, caps inside the P0 ceiling.
Stop conditions: missing Balancer vault, insufficient owner balance, an unmapped allowlist gap, a bytecode hash that
does not match the 2.9.79 artifact.
Report: the transaction table verbatim (title, why, gas, worst-case cost), the totals, the gap mapping, and the
bytecode hash. Nothing was sent.
```

---

## P5 — Deployment and setup, owner-approved (owner types YES)

```
P5 — send the deployment, with the owner at the keyboard.

Preconditions: P4 accepted, owner present, owner wallet funded on Arbitrum One, no raw signing key in the shell
(exit 78 means stop).

1. Open the shared terminal (not a background command) and run, from ingest/chronos-console:
   node bin/chronos.cjs deploy --v2
2. Read the first block aloud to the owner: contract, compiler, OpenZeppelin version, bytecode hash, source note
   ("Not externally audited"), owner address and balance. The owner compares the hash with P4.
3. The console prices the deployment and asks the owner to type YES. The owner types it. An agent never types it,
   never pipes it, never pre-answers the prompt.
4. After the deploy it prints the address, block, transaction hash and gas paid, writes
   CHRONOS_FLASH_ARB_ADDRESS to .env, records the line in data/deployments.jsonl, and (if it replaced a contract)
   keeps the old one as CHRONOS_FLASH_ARB_V1_ADDRESS.
5. It then lists the setup transactions, prices them together, and asks for a second YES. Same rule: owner only.
   Each one prints its title, block and hash as it confirms.
6. If the owner declines at either prompt, nothing is sent beyond what was already confirmed. Re-running is safe:
   finished steps are skipped.
7. At the end it restarts the engine if it runs as a service.

Acceptance: deploy transaction mined; every planned setup transaction mined; data/deployments.jsonl has one line per
transaction; .env carries the new address; the engine restarted on it.
Stop conditions: owner balance short (stop before YES), a reverted transaction (report the hash and the revert
reason, do not retry blind), a hash mismatch against P4 (stop).
Report: address, one line per transaction with hash and block, gas paid, and the file path of the receipts.
```

---

## P6 — Post-deployment contract verification (agent)

```
P6 — prove the deployed contract is set up the way P4 said it would be. Read-only.

1. node bin/chronos.cjs watch-allow — it must now exit 0. Anything still missing is a contract fact, not a console
   setting: report each one with the venue it belongs to.
2. node bin/chronos.cjs verify-real — the deployed-contract line must pass now, and the contract v2 line must run
   v2 against the real Aave, Balancer, Uniswap, Sushi and Pancake contracts in one eth_call. Every line green except
   the ones whose subject is not configured yet (the phone executor keystore, for example).
3. node bin/chronos.cjs doctor — no missing required setting. It does not print the executor or the contract; those
   are proven by steps 1, 2 and 5, not here.
4. Read the receipts: data/deployments.jsonl. Confirm the deploy line's address equals CHRONOS_FLASH_ARB_ADDRESS and
   that every setup step P4 listed has a matching line.
5. Re-run the plan against the deployed contract: node bin/chronos.cjs deploy --v2 --plan. With every step confirmed
   it prints the kept lines — "executor 0x… is already an operator", "<venue> router already allowed",
   "<venue> factory already allowed (fee … bps)", "<venue> factory lookup already mode …", "<TOKEN> cap … already
   set" (or "kept (yours; below the …)" when the cap is under what the largest size needs) and "executor holds …
   ETH (target …)" — and then "Nothing left to send: the contract is deployed and set up." It opens the owner key
   for the same reason P4 does, so run it in a terminal.
   Any transaction still listed is a step P4 planned and P5 did not confirm. (`chronos executor status` is not the
   check here: with a Cloud KMS executor there is no phone keystore, so it reports "No executor keystore here".)
6. Confirm the engine is in shadow and has begun shadow-testing the new contract: the dashboard header, or the
   portal's Shadow tests after one scan interval.

Acceptance: watch-allow 0, every real-check line green except those whose subject is not configured, receipts
complete, the plan re-run printing "Nothing left to send", engine shadow-testing.
Stop conditions: an allowlist gap, a step still outstanding after a confirmed transaction, an unexpected ETH balance
in the contract. Report; do not send more transactions to "fix" it without a new plan.
Report: watch-allow exit code, the real-check summary and non-pass lines, the receipt count and address, the plan's
kept lines, and the engine's shadow state.
```

---

## P7 — Executor operator and gas (agent, owner approves)

```
P7 — make sure the executor can actually trade, without giving it more than it needs.

1. If the executor was not in .env during P5, re-run the deployment command so it adds the operator and the gas
   top-up: node bin/chronos.cjs deploy --v2. It prices the remaining steps, the owner types YES, finished steps are
   skipped. If nothing is left it prints "Nothing left to send".
2. node bin/chronos.cjs verify-real — the KMS line ("the executor key is a real Cloud KMS HSM key") must pass. That
   line, not `executor status`, is the KMS executor's proof: `executor status` inspects the phone keystore and says
   "No executor keystore here" when the KMS key signs. Use it only if a phone key is the signer.
3. Re-run the deployment plan: node bin/chronos.cjs deploy --v2 --plan. The kept lines are the operator and gas
   proof — "executor 0x… is already an operator" and "executor holds … ETH (target …)". If either appears as a step
   instead, the owner confirms it in P5's terminal.
4. Confirm the executor's ETH is small and deliberate. EXEC_GAS_TOPUP_ETH is the target and only the shortfall is
   ever sent; a surplus simply stops further top-ups, so do not try to "recover" it — sending from the executor is
   exactly the power you do not want that key to have.
5. If the cloud engine is meant to sign, confirm CHRONOS_EXECUTOR_KMS_KEY is set and the phone key agent is locked
   (chronos executor lock; it prints "The key agent is not running: already locked." when there is nothing to stop)
   so only one signer exists.
6. node bin/chronos.cjs progress — record which milestones the chain can already prove (contract deployed, operator
   set, first execution pending).

Acceptance: the KMS check passes, the plan's kept lines show the operator and the gas target, exactly one signer is
active, and progress shows the deployed milestone.
Stop conditions: the KMS line failing, the executor still a pending step after a confirmed transaction, two signers
active.
Report: the KMS line, the plan's kept lines, which signer is active, and the progress milestones.
```

---

## P8 — Shadow soak and measurement (agent)

```
P8 — let the shadow test earn the promotion, and do not help it.

1. Leave CHRONOS_MODE at auto. Shadow-testing runs against the deployed contract every scan; the promotion rules are
   PROMOTE_MIN_WINS shadow wins at PROMOTE_MIN_WIN_RATE_BPS, each positive after gas.
2. Run node bin/chronos.cjs measure — the timed GO / NO-GO run. Record the verdict, the blocking stage, and the exact
   reasons it lists.
3. Run node bin/chronos.cjs progress and node bin/chronos.cjs genie hive — the honeycomb separates "unmeasured" from
   "failing", which is the difference between waiting and having a problem.
4. Record the shadow results after at least one scan interval: wins, losses, reverts with their reasons, and the
   closest route's gross minus flash fee minus gas. A revert during shadow is a finding about the contract or the
   route, not a reason to lower a limit.
5. If the measurement says NO-GO, name the single limit that is blocking (MIN_NET_PROFIT_USD, GAS_CEILING_GWEI,
   MAX_SLIPPAGE_BPS, DEPTH_MIN_USD, MIN_PROFIT_CAPTURE_BPS) and change nothing. The owner decides whether to move it,
   one at a time, and only after the reason is understood.
6. Do not set CHRONOS_MODE=live. There is no such switch; promotion is automatic and rule-based.

Acceptance: measurement verdict recorded with its blocking reason, shadow results recorded over at least one
interval, no limit changed by the agent.
Stop conditions: repeated reverts in shadow, a scan failure, a contract call that cannot be simulated. Report it;
spend no gas proving it on-chain.
Report: verdict, blocking stage and reasons, shadow win/loss/revert counts, and the closest route's arithmetic.
```

---

## P9 — First live sends and guardrails (agent, owner notified)

```
P9 — watch the first live trades and prove the guardrails before scaling anything.

Preconditions: P8 shows shadow wins at the promotion thresholds; the owner has confirmed the P0 capital ceiling;
CHRONOS_DAILY_SPEND_CAP_USD is the intended number for the first week.

1. Confirm the guard settings before the first send. Read the ones you have set, and note that an unset key uses its
   default (PROMOTE_MIN_WINS 5, PROMOTE_MIN_WIN_RATE_BPS 6000, MAX_CONSECUTIVE_REVERTS 3, GUARD_MIN_SENDS 5,
   CHRONOS_DAILY_SPEND_CAP_USD 5):
   grep -E '^(PROMOTE_MIN_WINS|PROMOTE_MIN_WIN_RATE_BPS|MAX_CONSECUTIVE_REVERTS|GUARD_MIN_SENDS|CHRONOS_DAILY_SPEND_CAP_USD|MIN_NET_PROFIT_USD|MIN_PROFIT_CAPTURE_BPS)=' .env
   Record what is set; do not change it.
2. Watch for the first live execution. The only proof of profit is a receipt of the contract's own Arbitrage event,
   with a real transaction hash, net of gas actually paid. A quote, a simulation or the engine's own estimate is not
   profit and must never be reported as such.
3. For each of the first three live transactions record: hash, block, legs, venues, loan fee, swap fees, gas paid,
   and net. If any is negative, say so plainly and note whether the guard caught it.
4. Run node bin/chronos.cjs progress after the first receipt, and confirm the dashboard's "Making money?" reads YES
   only from the receipt.
5. If the guard trips (consecutive reverts or losing sends), record the trigger and leave the engine in shadow until
   the cause is understood. Do not raise a limit to get past a guard.

Acceptance: first live receipt observed and itemised, profit counted from the receipt only, guard state recorded,
no limit raised by the agent.
Stop conditions: a revert with an unclear cause, two signers active, a send the agent cannot attribute to a receipt.
Report: the three transactions itemised, the guard state, and the progress line.
```

---

## P10 — Payout (owner, agent prepares the plan)

```
P10 — take confirmed profit out, with the reserve split intact.

Preconditions: TAX_RESERVE_VAULT and PAYOUT_WALLET_ADDRESS are set (payout exits 2 without them), and the owner is
present.

1. node bin/chronos.cjs payout --plan — prices every withdrawal and transfer, sends nothing. Run it in a terminal:
   even --plan opens your owner key (keystore passphrase, a key already in .env, or the hidden prompt) to check the
   contract's owner and price from it. Review with the owner:
   the contract's balances at one block, each confirmed by a second source; the T1 reserve (POLICY_T1_TAX_BPS,
   default 30% of net, rounded up) to TAX_RESERVE_VAULT; the remainder to PAYOUT_WALLET_ADDRESS.
2. If the two sources disagree on a token, the run excludes it. That is correct; do not force it through.
3. The owner runs node bin/chronos.cjs payout and types YES. Each transaction is listed with its cost first. An agent
   never types YES.
4. Record data/payouts.jsonl lines and the portal's Payouts tab. A run that stops part-way is finished by the next
   run; nothing is lost.
5. Confirm the reserve arithmetic against the receipts: reserve = 30% of (value − gas paid since the last payout), at
   that moment's oracle prices, rounded up. A reserve below that is a finding.

Acceptance: --plan reviewed, payout transactions confirmed, receipts filed, reserve at or above the policy figure.
Stop conditions: an unconfirmed balance, a token the second source cannot verify, a reserve shortfall.
Report: tokens paid, amounts, hashes, reserve split, and the receipts path.
```

---

## P11 — Pause, incident and rollback (agent)

```
P11 — the stop procedure, rehearsed before it is needed.

1. Stop sends without touching the engine's code: node bin/chronos.cjs set CHRONOS_MODE shadow. Sends stop; scans and
   shadow tests continue.
2. Pause the contract from the owner wallet (operators may pause; only the owner unpauses). Record the transaction.
3. Withdraw remaining balances with node bin/chronos.cjs payout after the pause, so nothing is stranded.
4. If the executor key is suspected compromised: disable the KMS key version in Google Cloud, keep the engine in
   shadow, then remove the operator with setOperator(executor,false) from the owner wallet and create a new key.
   Do not reuse the address.
5. If a new contract is ever deployed, the old one stays yours: CHRONOS_FLASH_ARB_V1_ADDRESS remains withdrawable.
6. If the engine itself is broken, roll back the console per docs/OPERATIONS.md → Rollback; the contract is
   unaffected by an engine rollback.

Acceptance: `chronos set CHRONOS_MODE shadow` printed `saved CHRONOS_MODE=shadow … · one of auto/shadow`; `chronos
doctor` lists the LIVE policy as READ-ONLY; no execution receipt appears after the next scan; pause transaction
confirmed; balances withdrawn to the owner's wallets; incident note written.
Report: each step's transaction hash or command output, and what was left in place deliberately.
```

---

## P12 — Evidence bundle for the grants and the release note (agent)

```
P12 — turn the deployment into checkable evidence, without overstating it.

Preconditions: P5–P7 complete. This prompt writes documents only; it sends nothing.

1. Build the evidence table: contract address, deploy transaction, block, compiler and OpenZeppelin version,
   bytecode sha256, each setup transaction with its hash, the executor address and its operator status, the caps in
   force, and the first live receipt's net figure once P9 has one.
2. State the audit status exactly. If the contract is unaudited, every document says so; a deployment does not make
   it audited and must never be described as reviewed.
3. Update the grant follow-ups: the ASP application said "pre-launch and unaudited" at submission, so a deployment
   after approval is a change the programme should hear about in writing, with the address and the audit status.
   Do not send anything to a programme inside this prompt; draft the note for the owner to send.
4. Add a release-note paragraph in the form docs/RELEASING.md requires: what changed, what was verified with counts,
   what could not be verified in the build environment, and what the owner still has to do.
5. File the evidence where the owner can find it, and keep keys, urls with credentials and `.env` contents out of it.

Acceptance: one table with every hash, audit status stated plainly, draft note ready, release-note paragraph written.
Stop conditions: any figure that cannot be traced to a receipt or a chain read. Omit it rather than estimate it.
Report: the evidence table and the draft note, with the one thing you could not verify named explicitly.
```

---

## Appendix — what these prompts deliberately do not do

- They do not deploy to a testnet. The tree has no testnet path; the shadow test against the real chain is the
  rehearsal.
- They do not lower a limit to make a first trade happen. A NO-GO measurement is information.
- They do not run `convex dev` or any interactive cloud sign-in.
- They do not print, store or transmit a secret, and they do not accept one pasted into a chat. If a key appears in a
  transcript, it is rotated at the provider before anything else happens.
- They do not submit, amend or chase a grant application. P12 drafts; the owner sends.

*Written against `ingest/chronos-console` 2.9.79, 3 December 2026. If the version moves, the bytecode hash in P4 and
the archive hash in P1 change first; re-read this file before pasting P4.*
