# The launch prompt — six steps left, contract already on Arbitrum One

**The contract is already deployed.** `0x31837899aa8e17a5ef802a17e86149216545d076`, v2, since 2026-11-26T10:30:11Z. This
prompt therefore does **not** begin with a deployment, and nothing here should be read as a fresh-launch checklist. It
leads with the six steps the console itself lists as remaining (`chronos mainnet --yes`), in that order, and hands the
owner-only ones to the owner with the exact command.

**A typed `YES` cannot reach the prompt while the three raw signing keys are set.** `chronos deploy`, `payout`,
`executor` and `owner` check for raw signing keys at startup (`bin/chronos.cjs`, before the command switch) and exit
**78** if `GAS_WALLET_PRIVATE_KEY`, `TAX_RESERVE_WALLET_PRIVATE_KEY` or `PAYOUT_WALLET_PRIVATE_KEY` is non-empty in
Settings → Secrets. The refusal happens **before** the YES prompt exists, so typing YES — in any case, any number of
times — changes nothing. Verified 2026-12-03:

```
$ node bin/chronos.cjs deploy --v2 --plan
✗ refusing to run: raw signing key in Settings → Secrets / shell: GAS_WALLET_PRIVATE_KEY,
  TAX_RESERVE_WALLET_PRIVATE_KEY, PAYOUT_WALLET_PRIVATE_KEY — delete it, use the encrypted keystore
  (chronos owner save / chronos executor import), never a raw key (nothing was sent)
exit=78
```

Deleting those three names loses nothing: `GAS_WALLET_ADDRESS`, `PAYOUT_WALLET_ADDRESS` and `TAX_RESERVE_VAULT` stay in
`.env` and are public.

Read `MAINNET-STATE.md` (what the chain says) and `ENV-LEDGER.md` (every environment name, set or not). Both come from
code and chain reads, not memory.

---

## The six remaining steps

These are the steps `chronos mainnet --yes` prints as left on 2026-12-05 ("headless plan: 6 step(s) left, listed above.
Nothing was sent."), each with who can do it. It also prints what is already done: device approved, `ARB_RPC_URL`,
`TAX_RESERVE_VAULT`, `PAYOUT_WALLET_ADDRESS`, engine running, and contract v2 deployed at
`0x31837899Aa8e17a5EF802A17e86149216545D076`.

| # | Step | Command | Who |
|---|---|---|---|
| 1 | Create the Cloud KMS HSM key + cloud engine; prints the executor address and key version | Cloud Shell: `CHRONOS_TGZ=~/chronos-console-2.9.80.tgz bash chronos-console/cloud/mainnet-cloud.sh` | **owner** — their Google Cloud project |
| 2 | Store the secrets the console asks for at hidden prompts | `chronos keys` | **owner** — hidden prompts, needs a TTY |
| 3 | Install and start the engine service | `chronos service install` | **owner**, in a terminal |
| 4 | Write the settings bundle for the cloud engine | `chronos cloud-pack` | **owner**, in a terminal |
| 5 | Register the executor address | `chronos set CHRONOS_EXECUTOR_ADDRESS 0x…` | agent can run it once the value is pasted (it is public) |
| 6 | Register the KMS key version | `chronos set CHRONOS_EXECUTOR_KMS_KEY projects/…/cryptoKeyVersions/N` | agent can run it once the value is pasted (it is public) |

**The database step is no longer on this list, and that is a measurement, not a decision.** The 2026-12-03 text here told
the owner to run a revoke block for `chain_policies` and `mainnet_progress`. On 2026-12-05 `chronos verify-real` reported
`portal-grants` **pass** (28 tables and views from `server/schema.sql`, each revoking `anon`, none selectable by a
signed-out visitor), and a request with the portal publishable key returned `HTTP 401 · 42501 permission denied`. There was
no block to paste; the step is closed with that output.

Steps 5 and 6 are the only two in this list that are not owner-typing work, and they are the two that are currently
**missing from `.env` entirely** — which is why the KMS key the owner has created is not yet doing anything. There is
also no `data/keystore/` directory on this machine, so no owner keystore and no executor keystore exist yet.

A working executor is already on chain — see the next section — so step 2 is about the **cloud** HSM signer, not about
creating the first operator.

---

## What is true right now (verified 2026-12-03)

| Fact | Value | How it was verified |
|---|---|---|
| Release | 2.9.79, tree `c4522628`, archive `c68b0ee486d1db7dd47ee565a240231edc814a473210e4312a1ca4d0a3c5e257` | `chronos version`, `sha256sum` |
| Tag | **none for 2.9.79** (newest tag is `v2.9.78`) | `git tag --list` |
| Gate | 12/12 on 2.9.79; 551 tests (548 passed, 3 skipped) in 96 files | recorded in `CHANGELOG.md` |
| Contract | `0x31837899aa8e17a5ef802a17e86149216545d076`, v2, deployed | `eth_getCode` on chain 42161 |
| Deploy transaction | `0x393f3a92b97cfeeea8ae3f94897dda361eb91de6bf5d295ea4769ef42fe5ef67`, block `527701563`, 2026-11-26T10:30:11Z | Etherscan `getcontractcreation` |
| Owner / creator | `0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a` | `owner()` on the contract |
| Owner account for contract v3 | `0xB2B33E9464c060aF8e6B95eaF77FE3954e7E13A0` | the deploy path: `chronos deploy --v3 --owner 0xB2B3…` makes it `owner()` of the new contract |
| Contract state | `paused()=false`, `MAX_LEGS()=5`, `VAULT()`=Balancer V2, `POOL()`=Aave V3, ETH balance `0` | direct `eth_call` |
| **Operator (executor) on chain** | **`0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362` — `operators()=true`, `0.005` ETH** | `operators()` + `eth_getBalance`, 2026-12-03 |
| Executor registered in the console | **no** — `CHRONOS_EXECUTOR_ADDRESS` and `CHRONOS_EXECUTOR_KMS_KEY` are unset in `.env` and in the shell, and there is no `data/keystore/` | file + env check |
| Other balances | owner `0.00011` ETH, `PAYOUT_WALLET_ADDRESS` `0.005` ETH, `TAX_RESERVE_VAULT` `0.0` ETH | `eth_getBalance` |
| Allowlist | **6 of 9** routers; missing `factory:camelot_v2`, `factory:dromos_v3`, `lookup:dromos_v3` | `chronos watch-allow` (exit 1) |
| Loan caps | `maxLoan(WETH)` = 17.655 WETH — caps are set | `eth_call` |
| Receipts | **`data/deployments.jsonl` absent** — the deploy has no console receipt | file check |
| Arbiscan source | **not verified** | Etherscan `getsourcecode` |
| Real checks | 17 pass · 3 fail · 7 not run | `chronos verify-real` (exit 1) |
| Gate to `deploy`/`payout`/`executor`/`owner` | **exit 78** — three raw signing keys still in Settings → Secrets (a typed YES never reaches the prompt) | `chronos deploy --v2 --plan` |
| Site | live, HTTP 200, byte-identical to `site/index.html` (`fb079841…6512`) | `curl` + `sha256sum` |

So: deployed, an operator exists and is funded with gas, but the console does not know that executor and holds no key
that can sign with it. "Mainnet active" means the first live receipt from the contract's own `Arbitrage` event, net of
gas actually paid — not the address existing, and not the operator existing.

---

## Paste this

```
Chronos launch — the contract is already deployed; finish the seven remaining steps.

Read first: MAINNET-STATE.md (chain truth), ENV-LEDGER.md (every env name, set or not),
MAINNET-DEPLOY-PROMPTS.md (the gates, cited as Pn below).

The contract is live at 0x31837899aa8e17a5ef802a17e86149216545d076 (deployed 2026-11-26T10:30:11Z,
tx 0x393f3a92…ef67, block 527701563). It already has an operator:
0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362 (operators()=true, 0.005 ETH). Do not plan a deployment.

A typed YES cannot reach the prompt right now: chronos deploy, payout, executor and owner exit 78 at
startup while GAS_WALLET_PRIVATE_KEY, TAX_RESERVE_WALLET_PRIVATE_KEY and PAYOUT_WALLET_PRIVATE_KEY are
set in Settings → Secrets. The check runs before the prompt, so retyping YES is not a fix. Say this
plainly to the owner rather than prompting again.

Rules that outrank this prompt:
- No secret is printed, stored, pasted, or written anywhere. Names only. If a key appears in a transcript,
  rotate it at the provider before anything else.
- The owner's key signs. An agent never types YES and never pipes it into a prompt.
- A failing check is fixed, not skipped or weakened.
- Do not send value while the Arbitrum Security Program application is pending (P0).

Step 0 — remove the three raw signing keys (owner, Settings → Project settings → Secrets).
  Delete GAS_WALLET_PRIVATE_KEY, PAYOUT_WALLET_PRIVATE_KEY, TAX_RESERVE_WALLET_PRIVATE_KEY. The three
  ADDRESSES stay in .env and are public. Confirm in a fresh shell, names only:
    node -e "console.log(Object.keys(process.env).filter(k=>/WALLET_PRIVATE_KEY|MNEMONIC|SEED_PHRASE|^SEED$/.test(k)).join(', ')||'none')"
  Acceptance: prints "none", and `node bin/chronos.cjs deploy --v2 --plan` no longer exits 78.
  Do not work around exit 78 and do not copy a key anywhere on the way out. Nothing below is blocked by it
  except chronos keys/executor and the eventual deploy/payout YES prompts.

Step 1 — the portal database exposure (owner runs one SQL block).
  chronos verify-real fails: a signed-out visitor can read public.chain_policies and
  public.mainnet_progress, and 26 of the 28 relations server/schema.sql revokes are still readable by
  anon (3 return rows). Print the revoke block verify-real emits and have the owner paste it into
  Supabase → SQL editor. Do not run it yourself: it changes production grants and the portal client may
  depend on them. Re-run verify-real afterwards and report the two lines.
  Acceptance: both portal checks pass (17 pass becomes 19).

Step 2 — Cloud KMS HSM key and the cloud engine (owner, Cloud Shell).
  Upload chronos-console-2.9.79.tgz, chronos-portal.tgz and chronos-settings.env (chronos cloud-pack
  writes the last one), then:
    cd ~ && tar xzf chronos-console-2.9.79.tgz && CHRONOS_TGZ=~/chronos-console-2.9.79.tgz bash chronos-console/cloud/mainnet-cloud.sh
  Then approve the device "chronos-engine" in portal → Devices.
  Acceptance: the script prints an executor address and a KMS key version under
  projects/…/cryptoKeyVersions/N. Record both; neither is secret.

Step 3 — register the executor settings (agent, once the owner supplies the two public values).
    node bin/chronos.cjs set CHRONOS_EXECUTOR_ADDRESS 0x…
    node bin/chronos.cjs set CHRONOS_EXECUTOR_KMS_KEY projects/…/cryptoKeyVersions/N
  chronos set validates the format before saving and both keys are non-secret, so they may appear on the
  command line. If the HSM key signs for an address that is not already an operator, the contract needs
  setOperator for it — that is a YES prompt and belongs to the owner.
  Acceptance: both names present in .env; `chronos verify-real` KMS line passes instead of "not run".
  Note: 0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362 is already an operator with 0.005 ETH.

Step 4 — the console's own keys and service (owner, in a terminal — these ask at hidden prompts).
    node bin/chronos.cjs keys            # exits 2 unless it has a TTY
    node bin/chronos.cjs service install
    node bin/chronos.cjs cloud-pack
  Acceptance: `chronos doctor` shows no missing required setting; service status is running; the pack
  file exists.

Step 5 — decide which bytecode is the product (owner), then close the allowlist.
  The live address holds a 14,020-byte creation build; the sealed artifact is 14,089 and diverges at
  byte 14. It is an older compilation, so `chronos deploy --v2` pointed at that address would configure
  the OLD contract and never mention the difference. Put both options to the owner and record the
  choice in docs/MAINNET-AUTHORISATION.md:
    (a) finish on the deployed build — accept it as the product, write down that it does not match the
        archive, and continue against that address; or
    (b) deploy the sealed artifact to a new address, keep the old one as CHRONOS_FLASH_ARB_V1_ADDRESS,
        and re-run every cap and router step against the new one. That is a second deployment with its
        own YES.
  An agent must not choose. Then plan:
    node bin/chronos.cjs deploy --v2 --plan
  Expected beyond the operator: setFactory(camelot_v2, true, measured fee), setFactory(dromos_v3, true, 0),
  setV3Lookup(dromos_v3, mode), plus the executor gas top-up (shortfall only). Anything else: stop and report.
  The owner then runs `node bin/chronos.cjs deploy --v2` in a terminal and types YES — which only reaches
  a prompt once Step 0 is done.
  Acceptance: `chronos watch-allow` exits 0; every transaction has a hash and block; the re-run plan says
  "Nothing left to send".

Step 6 — make the deployed code legible (owner approves the verification).
  Submit the contract source to Arbiscan (compiler 0.8.24, viaIR, optimizer 200). It is unverified, which
  makes the address unauditable by anyone outside this machine.
  Acceptance: Arbitrum One shows verified source matching contract/ChronosFlashArbV2.sol. If verification
  fails, report the compiler settings Arbiscan reports and stop; never hand-edit the source to match.

Step 7 — the environment gaps that are the owner's to close (report, do not invent keys).
  From ENV-LEDGER.md:
  - ONEINCH_API_KEY: resolved 2026-12-05 — `chronos keys inject` tested the key held as `ONE_INCH_KEY` and
    saved it under the name the code reads. The old secret can be deleted.
  - BYKARANTELI_API_KEY: the service refuses a free-account key; needs the account's own key or nothing.
  - ANTHROPIC_API_KEY / OPENROUTER_API_KEY / GEMINI_API_KEY: VP narration only; optional.
  - ARBITRUM_WSS_URL: unset; the sequencer feed already triggers scans, so this is an upgrade, not a blocker.
  - POLICY_T1_TAX_BPS and MAX_DAILY_DRAWDOWN_USD: unset, so 3000 bps and $25 apply by default. Decide
    explicitly before the first live send.
  - CHRONOS_DAILY_SPEND_CAP_USD: unset; the first week needs a number.
  - GAS_UNITS_ASSUMED is 900000 and uncalibrated: fix it with `chronos gas 0xTX…` after the first send.
  Acceptance: each name is either set with a stated value or recorded as deliberately left at its default.

Step 8 — shadow soak (agent, no sends).
  Leave CHRONOS_MODE at auto. Run `chronos measure`, then `chronos progress` and `chronos genie hive` after
  at least one scan interval. Record the verdict, the blocking stage, shadow wins/losses/reverts, and the
  closest route's gross − flash fee − gas. Change no limit. A NO-GO names the single blocking limit.
  Acceptance: verdict and reasons recorded; zero limits changed by the agent.

Step 9 — first live sends (agent watches, owner notified).
  Watch for the first execution. The only proof of profit is a receipt of the contract's own Arbitrage
  event with a real hash, net of gas actually paid. Itemise the first three: hash, block, legs, venues,
  loan fee, swap fees, gas, net. A negative net is reported plainly.
  Acceptance: first live receipt observed and itemised; profit counted from the receipt only.

Step 10 — payout (owner types YES, after Step 0).
  `chronos payout --plan` reviewed with the owner (T1 reserve to TAX_RESERVE_VAULT at POLICY_T1_TAX_BPS,
  remainder to PAYOUT_WALLET_ADDRESS), then `chronos payout`. Reserve at or above policy.
  Acceptance: payouts.jsonl lines; reserve arithmetic checked against receipts.

Step 11 — the live URL and the evidence bundle.
  - Site: https://chronos-arbitrum-flash-loan-arbitrage-oet5ct.freebuff.site answers 200 and its sha256
    equals site/index.html. Redeploy sites.json only if the file changed.
  - Contract: link the Arbiscan address from Step 6.
  - Evidence table: address, deploy tx, block, compiler/OpenZeppelin, bytecode sha256, every setup tx with
    hash, executor address + operator status + gas, caps in force, first live receipt's net.
  - State audit status exactly: unaudited unless an audit report exists.
  - Append the release-note paragraph docs/RELEASING.md requires, and draft (do not send) the ASP change note.
  Acceptance: one table, every figure traceable to a receipt or a chain read, URL verified.

Report at every step: the command, its exit code, and the one line that changed. Stop conditions are per
step; when one trips, report it and send nothing rather than finding a way around it.
```

---

## Why each owner-only step is owner-only

- **Step 0** removes secrets. An agent that moved them would be handling key material.
- **Step 1** changes production database grants that the portal client may rely on.
- **Step 2** creates an HSM key in the owner's Google Cloud project, approved by the owner's phone.
- **Step 4** types secrets at hidden prompts and starts a service.
- **Steps 5, 10** send value. `deploy`/`payout` require a typed `YES` for exactly this reason — and that prompt only
  becomes reachable after Step 0.
- **Step 6** spends the owner's Etherscan quota and asserts authorship publicly.

## What this prompt deliberately does not do

- It does not deploy. The contract exists; leading with a deployment would be wrong.
- It does not assume the typed YES was heard. Exit 78 fires before the prompt, so the prompt is proven unreachable, not
  merely unanswered.
- It does not silently accept the 14,020-byte live build or silently replace it: that stays an explicit owner choice
  before any setup transaction.
- It does not lower a limit to force a first trade.
- It does not treat the site being live, or the operator existing, as the product being live. The product is a receipt.
- It does not claim "audited" anywhere.
