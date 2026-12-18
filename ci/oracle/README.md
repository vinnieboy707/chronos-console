# Chronos CI on an Oracle Always Free VM

GitHub Actions is blocked on this account ("account is locked due to a billing issue"), so the gate runs on your own
Oracle Cloud Always Free VM instead. Every 5 minutes the runner lists the branch heads; for each new or changed head of
`main`, `claude/*` or `race/*` it checks the commit out in a clean worktree and runs:

| Job (commit status context) | What | Timeout |
| --- | --- | --- |
| `chronos-ci/gate` | every `run:` step of `.github/workflows/gate.yml` **at that commit** (npm ci, trim, audit, verify, release-check --fresh) | the workflow's `timeout-minutes` (25), or `CI_GATE_TIMEOUT_MIN` |
| `chronos-ci/mutate` | the full planted-bug run, `node test/mutate.cjs "$PWD"` in `ingest/chronos-console` | `CI_MUTATE_TIMEOUT_MIN` (120) |
| `chronos-ci/forge` | `forge test` on the contracts repo (optional, step 6) | `CI_FORGE_TIMEOUT_MIN` (30) |

One job at a time (lock file `~/chronos-ci/ci.lock`; a tick that finds it held is skipped). Results go to:
a GitHub **commit status** on the tested SHA (then read back from GitHub to confirm it landed), a short summary to
`CHRONOS_WEBHOOK_URL` if set (same body shape as Chronos alerts), and `~/chronos-ci/results/latest.json` +
`history.jsonl`. Logs: `~/chronos-ci/logs/`, newest 200 kept, none older than 14 days.

On the first tick only `main` is tested; the other existing branches are recorded as seen, so the install does not
queue every old branch. To test one anyway: `ci run <branch>`.

Jobs get a clean environment: no token, no webhook URL. Only `ARB_RPC_URL` is passed through (for the forge fork
tests), if you put it in `~/.config/chronos-ci/env`.

## The VM

Create it in the OCI console (Compute → Instances → Create): shape **VM.Standard.A1.Flex** (Ampere, Arm),
**2 OCPU / 12 GB**, image **Ubuntu 24.04 (aarch64)**, the default 50 GB boot volume, in your **home region**.

Why: Oracle's Always Free page says "All tenancies get the first 1,500 OCPU hours and 9,000 GB hours per month for free
for VM instances using the VM.Standard.A1.Flex shape … For Always Free tenancies, this is equivalent to 2 OCPUs and
12 GB of memory", and "You must create the Always Free compute instances in your home region"
([Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm), read 2026-12-18).
Oracle's Arm page gives a larger figure (3,000 OCPU hours / 18,000 GB hours, i.e. 4 OCPU / 24 GB)
([Arm-Based Compute](https://docs.oracle.com/iaas/Content/Compute/References/arm.htm)); the two pages disagree, so
stay at 2 OCPU / 12 GB, which is free under either.

Oracle may reclaim an idle Always Free instance: over 7 days, 95th-percentile CPU under 20%, network under 20% and (A1)
memory under 20% (same page). A CI box is idle between pushes, so on a quiet week it can be reclaimed; nothing here is
lost that the install commands cannot rebuild.

## Install: one line each, in order, on the VM (ssh in as `ubuntu`)

1. Base tools:

   ```sh
   sudo apt-get update && sudo apt-get install -y git curl
   ```

2. The runner's code (the console repo is public, so no key is needed). Until the PR is merged, use `-b claude/ci-oracle`:

   ```sh
   git clone --depth 1 -b main https://github.com/vinnieboy707/chronos-console.git ~/chronos-ci-src
   ```

3. Install Node 24, jq, the `ci` helper and the 5-minute systemd timer (cron if no systemd user session):

   ```sh
   bash ~/chronos-ci-src/ci/oracle/install.sh && source ~/.bashrc
   ```

4. The status token. On GitHub make a **fine-grained** token (Settings → Developer settings → Fine-grained tokens):
   repository access "Only select repositories" → `chronos-console` and `chronos-arb-contracts`; permissions → **Commit
   statuses: Read and write**, nothing else. Then paste it here (hidden; written with mode 600; never printed):

   ```sh
   (umask 077; mkdir -p ~/.config/chronos-ci; read -rs -p "Paste the statuses token: " T; printf %s "$T" > ~/.config/chronos-ci/github-token; echo; unset T)
   ```

5. The alert webhook (optional; the same URL Chronos uses, hidden while typed):

   ```sh
   (umask 077; read -rs -p "Webhook URL: " W; printf 'CHRONOS_WEBHOOK_URL=%s\n' "$W" >> ~/.config/chronos-ci/env; echo; unset W)
   ```

6. The contracts repo (optional; it is private). Make a key, then add the printed public key on GitHub at
   chronos-arb-contracts → Settings → Deploy keys → Add, **without** "Allow write access":

   ```sh
   ssh-keygen -t ed25519 -N "" -C chronos-ci-contracts -f ~/.ssh/chronos_ci_contracts && cat ~/.ssh/chronos_ci_contracts.pub
   ```

   then switch it on (this re-runs the installer, which installs Foundry with foundryup):

   ```sh
   sed -i 's/^# contracts /contracts /' ~/.config/chronos-ci/repos.conf && bash ~/chronos-ci-src/ci/oracle/install.sh
   ```

7. Check it: posts a `chronos-ci/selftest` status on `main`, reads it back from GitHub, and sends a test webhook:

   ```sh
   ci selftest
   ```

## Everyday

| Command | What |
| --- | --- |
| `ci status` | running or idle, the last result per branch (with "status ✓" when the GitHub read-back matched), the timer |
| `ci run claude/2.15.0` | test one branch head now (`--repo=contracts` for the contracts repo, `--no-post` to keep it local) |
| `ci run main --dry-run` | show what would run and what would be posted; runs nothing |
| `ci logs` | the newest log, last 60 lines |
| `ci update` | pull the runner's own code |
| `ci uninstall` | remove the timer and helper (keeps config and work); `ci uninstall --purge` removes those too |

Settings go in `~/.config/chronos-ci/env` (mode 600): `CHRONOS_WEBHOOK_URL`, `CI_MUTATE_TIMEOUT_MIN`,
`CI_GATE_TIMEOUT_MIN`, `CI_FORGE_TIMEOUT_MIN`, `CI_KEEP_LOGS`, `CI_LOG_DAYS`, `CI_BASELINE=0` (test every branch on the
first tick), `ARB_RPC_URL`. The interval and Node version are install-time: `CI_INTERVAL_MIN=10 bash …/install.sh`,
`CI_NODE_MAJOR=22 bash …/install.sh` (gate.yml itself asks GitHub for Node 22).

## Files

`runner.cjs` (all logic, Node built-ins only), `runner.sh` (the `ci` helper), `install.sh`, `uninstall.sh`,
`repos.conf.example`, `test/runner.test.cjs` (`node --test ci/oracle/test/`).
