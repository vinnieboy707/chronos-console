# Operations runbook

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · **Operations** · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.10.1**.
<!-- /GENERATED:version -->

## First-time setup, in order

One command does the phone side in this order and hands the Google Cloud side to one Cloud Shell command:
`chronos mainnet` (run it again after Cloud Shell; finished steps are skipped). The table is what it does.

| # | Step | Command or place | Done when |
| --- | --- | --- | --- |
| 1 | Install on the device | put `chronos-console-<version>.tgz` in Downloads, run the one-command installer | the dashboard opens |
| 2 | Approve the device | portal → Devices → match the pairing code | `chronos device` says approved |
| 3 | Keys and settings | `chronos setup` (imports env-style files on the device, tests each key) | `chronos doctor` shows no missing settings |
| 4 | Websocket feed | `chronos set ARBITRUM_WSS_URL` (hidden prompt; tested live) | portal → Scanner: feeds up, pools watched |
| 5 | Wallets for profit | `chronos set TAX_RESERVE_VAULT 0x…`, `chronos set PAYOUT_WALLET_ADDRESS 0x…` | both saved (checksummed) |
| 6 | Executor key | run `cloud/gcp-setup.sh` in Google Cloud Shell, approve device `chronos-engine` | the script prints the executor address and KMS key name |
| 7 | Executor settings | `chronos set CHRONOS_EXECUTOR_ADDRESS …`, `chronos set CHRONOS_EXECUTOR_KMS_KEY …` | `chronos doctor` shows the executor |
| 8 | Contract | `chronos deploy` (costs shown, type YES) | contract deployed, routers allowed, executor is operator and funded |
| 9 | Portal | upload `chronos-portal.tgz` to Cloud Shell, `tar xzf chronos-portal.tgz && sh chronos-portal/deploy.sh`, sign in | portal shows heartbeats |

The engine starts in SHADOW. It switches to LIVE on its own only when your promotion rules hold (see
[Configuration](CONFIGURATION.md#execution-policy)).

## Updating

- **Normal path (automatic):** on your phone the engine checks every hour and installs a newer release by itself
  (`CHRONOS_AUTO_UPDATE`, on by default; `off` only notifies, every 6 hours). `chronos update` installs it now. Every archive's sha256 is verified before install; your `.env` and `data/` are kept.
- **From a file:** put the new `chronos-console-<version>.tgz` in Downloads and run the one-command installer. If this
  device may publish, it also publishes the release to your other approved devices.
- **Contract changes** are never automatic: a new contract version is deployed only by `chronos deploy` after you
  approve it.

## Daily operation

| Watch | Where | Healthy |
| --- | --- | --- |
| Engine alive | portal → Engine, dashboard header | heartbeat under 90 s old |
| Scans current | dashboard → Path to profit, stage 2 | last scan within 3 × the scan interval |
| Block feed | portal → Scanner, dashboard System tab | at least one websocket feed up |
| What blocks trades | portal → Scanner "blocked by", dashboard Measure tab | understood; change a limit only on purpose |
| Shadow results | portal → Shadow tests | wins before LIVE |
| Realized profit | portal → Realized (receipts only) | positive after gas |
| Approvals | portal → Needs your approval | decided before they expire |
| Real checks | portal → Real checks, `chronos verify-real` | no fail; "not run" only where nothing is configured |
| Your contract | portal → Scanner "your contract" | v2 to borrow from Balancer and swap pools directly |

`chronos research 6` shows what flash-loan arbitrage actually landed on Arbitrum in the last 6 hours (contracts,
legs, venues, gas, kept), and the portal shows its summary.

Research also finds own-capital arbitrage (no flash loan): every swap in the newest `RESEARCH_SWAP_BLOCKS` blocks,
grouped by transaction; two or more pools in one transaction make a candidate, and it counts as arbitrage only when
the sender and its contract ended with no token less and at least one more. Swaps include Uniswap V4 (the
PoolManager's Swap log, one pool per poolId). WETH that the trader unwraps to ETH in the same transaction (a Withdrawal,
or Arbitrum WETH's burn to 0x0) is counted as kept, not as tokens leaving, and a wrap is the trader's own ETH, not
tokens arriving; before 2.9.19's fix a real winner (0xd3248f…, 28 Nov 2026) was dropped this way. Every arbitrage row
in `data/research.json` records its position in the block (`txIndex`), its priority tip over the block's base fee
(`tipGwei`, null when the base fee is not known), `baseFeeGwei`, `unwrappedWei` and the raw kept amount per token
(`keptRaw`); the summary adds `medianTxIndex` and `medianTipGwei` for all rows, `profitableMedianTxIndex` and
`profitableMedianTipGwei` for the profitable ones, and both medians per contract in `topContracts`.

## Keeping the engine running on your phone

Android may close Termux (swiped away, battery optimisation, low memory, the phantom process killer), and PM2 and the
engine stop with it. On 2026-11-27/28 all three engines went silent for 18–21 hours overnight, and the primary phone
(H8S8: no Termux:Boot, battery not Unrestricted) stopped heartbeating at 10:39 PM. The causes this release removes:
`termux-notification` and the other `termux-*` commands wait forever when the Termux:API app is missing or not allowed
([termux-api-package#138](https://github.com/termux/termux-api-package/issues/138),
[#80](https://github.com/termux/termux-api-package/issues/80)); a timeout used to kill only the shell wrapper, so the
hung children piled up against Android 12+'s limit of 32 phantom processes for all apps together, and Android then
killed Termux ([termux-app](https://github.com/termux/termux-app),
[Android-Docs: phantom processes](https://github.com/agnostic-apollo/Android-Docs/blob/master/en/docs/apps/processes/phantom-cached-and-empty-processes.md)).
Nothing then brought the engine back until Termux was opened again.

What Chronos does now:

- **Every phone call is bounded.** Each `termux-*`, `am`, `pm`, `getprop` and `pm2` call runs in its own process group
  and the whole group is killed at its deadline (`runBounded` in `lib/notify.cjs`): notifications 8 s, the Termux:API
  probe 8 s, the job scheduler 15 s, the wake lock and the battery screen 10 s, the clipboard 3 s, voice engines 15 s,
  and spoken lines a deadline that grows with their length.
- **Backoff.** After two notification timeouts in a row, phone notifications rest for 30 minutes. Your webhook keeps
  carrying every alert, and `data/notifications.log` has a `PAUSE` line that says why.
- **Termux:API detection.** Termux 0.118+ sets `TERMUX_API_VERSION` when the Termux:API app is installed and
  `TERMUX_APK_RELEASE` always ([v0.118.0 release notes](https://github.com/termux/termux-app/releases/tag/v0.118.0)).
  When the app is missing, Chronos names the fix and does not call anything that would hang. Otherwise it asks the
  app once with an 8 s `termux-battery-status`.
- **Watchdog.** `chronos phone` writes `~/.chronos/bin/chronos-watchdog.sh` and schedules it with
  `termux-job-scheduler` (job 4242, every 15 minutes, the shortest period Android allows, kept across reboots,
  `--network any`). It runs `pm2 resurrect` when the engine is down, runs one at a time (a lock), bounds every step, and
  logs to `data/logs/watchdog.log`. This works without Termux:Boot and without the Unrestricted battery setting. Android
  may still delay a job when the phone sleeps deeply.
- **Boot script.** `~/.termux/boot/chronos-engine` uses absolute paths, bounds every step, takes the wake lock,
  re-schedules the watchdog, then starts the engine from its PM2 config and falls back to `pm2 resurrect`. "Boot start
  on" means this script is the current one and is executable. Termux:Boot runs every file in `~/.termux/boot/` after
  it has been opened once ([termux-boot](https://github.com/termux/termux-boot)).
- **No restarts to write it.** `chronos phone` writes the boot script only. It never deletes or restarts a running
  engine. A stopped engine is started (`pm2 start`) and is only installed when it is missing.
- **Stopped stays stopped.** `chronos service stop` leaves `~/.chronos/engine.stopped`. The watchdog, the boot script and
  the Termux-open hook all leave the engine stopped while it is there. `chronos service start`, `restart` and `install`
  remove it.
- **Laptop.** Off Termux, `chronos phone` checks PM2 and the portal only, and writes nothing phone-only.

### One-time setup on each phone

1. Install Termux, Termux:API and Termux:Boot from one source, F-Droid. Builds from different sources are signed with
   different keys and do not work together. If `chronos doctor` says Termux is the Google Play build or older than
   0.118, run `chronos keys export` first and copy `chronos-keys.enc` off the phone, because uninstalling Termux deletes
   its home folder. Then uninstall Termux and every plugin, reinstall all three from F-Droid, and run
   `chronos keys import`.
2. Open Termux:API once and allow it. Open Termux:Boot once. In Termux run `pkg install termux-api` and
   `termux-setup-storage`.
3. Turn off the phantom process killer (see the table below).
4. Run `chronos phone`. Its last part is the same read-only list as the PHONE section of `chronos doctor`: one line per
   item, each with the one command that fixes it.
5. Optional: Settings → Apps → Termux → Battery → Unrestricted. If you decline it, the watchdog and the wake lock carry
   the engine.

### Android's phantom process killer

Android 12 and later kill "phantom" processes beyond 32 for all apps together, and also kill ones that use too much
CPU. `chronos doctor` reads the Android version (`getprop ro.build.version.release`, bounded) and the setting. When
Termux cannot read the setting, it says "unknown", never "ok".

| Android | Turn it off (once) | Check |
| --- | --- | --- |
| 11 and older | nothing to do | — |
| 12 (API 31) | from a computer: `adb shell "device_config set_sync_disabled_for_tests persistent; device_config put activity_manager max_phantom_processes 2147483647"` (only the limit; Android 12 has no switch for the CPU kill) | `adb shell device_config get activity_manager max_phantom_processes` |
| 12L and 13 (API 32–33) | from a computer: `adb shell settings put global settings_enable_monitor_phantom_procs false` | `adb shell settings get global settings_enable_monitor_phantom_procs` |
| 14 and newer | Settings → System → Developer options → **Disable child process restrictions** on. Turning Developer options off turns it on again. | `chronos doctor` |

Sources: [Android-Docs: phantom, cached and empty processes](https://github.com/agnostic-apollo/Android-Docs/blob/master/en/docs/apps/processes/phantom-cached-and-empty-processes.md)
(with the commands to undo each), [termux-app README](https://github.com/termux/termux-app),
[termux-boot README](https://github.com/termux/termux-boot),
[termux-job-scheduler usage](https://github.com/termux/termux-api-package/blob/master/scripts/termux-job-scheduler.in),
[termux-api-package#138](https://github.com/termux/termux-api-package/issues/138) and
[#80](https://github.com/termux/termux-api-package/issues/80) (commands hang without the app),
[termux-app v0.118.0](https://github.com/termux/termux-app/releases/tag/v0.118.0) (`TERMUX_API_VERSION`, `TERMUX_APK_RELEASE`).

`chronos verify-real` checks all of this on the real phone: `termux-api-app`, `phone-watchdog`, `phone-termux` and
`phone-notify` (bounded, 15 s). It is safe to run `chronos phone` any time, and `chronos mainnet` runs it first.

## Run Chronos on a free cloud server (2.10.1)

An always-on copy of Chronos on an Oracle Cloud **Always Free** VM, as your **primary** engine; your phones become
**standby** and take over within 10 minutes if the server goes silent (lib/roles.cjs), handing back when it reports
again. Expected cost: **$0** on Always Free resources. The script is `deploy/cloud/bootstrap.sh`
(`chronos cloud script` prints it, so you can copy it from a phone).

1. **Account and region.** Sign up at cloud.oracle.com. Always Free compute must be created in your **home region**.
2. **Create the instance** (Compute → Instances → Create instance):
   - **Image:** Change image → **Ubuntu** → 24.04 (or 22.04), the build marked "Always Free eligible".
   - **Shape:** Change shape → **Ampere** → `VM.Standard.A1.Flex` (Always Free: 2 OCPUs and 12 GB in total per
     tenancy; 1 OCPU / 6 GB is plenty), or **Specialty and previous generation** → `VM.Standard.E2.1.Micro`
     (AMD, 1/8 OCPU, 1 GB RAM; the script adds 2 GB swap there). "Out of host capacity" means none is free in that
     availability domain right now: try another one or later.
   - **Networking:** the default VCN and a public subnet with a public IPv4 address (for your SSH only). Add no
     ingress rule: Chronos needs no inbound port; the default security list allows SSH (22) only.
   - **Add SSH keys:** "Paste public keys" with your own public key (on the phone: `pkg install openssh`,
     `ssh-keygen -t ed25519`, then `cat ~/.ssh/id_ed25519.pub`), or let Oracle generate a pair and download the
     private key.
   - **Show advanced options → Management → Initialization script:** "Paste cloud-init script" and paste the whole
     output of `chronos cloud script` (it starts with `#!/bin/sh`; under Oracle's 32 000-byte limit; it never reboots).
   - Boot volume: the default (about 47–50 GB) is inside the 200 GB Always Free block storage.
3. **Approve the server.** Within a few minutes your portal → Devices shows a new device named after the VM with a
   pairing code. Before you approve, check the code: `ssh ubuntu@<public ip>` (Ubuntu images log in as `ubuntu`) and
   the login message shows it (or `sudo tail /var/log/cloud-init-output.log`). The script waits up to 30 minutes;
   if you approve later, run `sudo sh /usr/local/sbin/chronos-bootstrap` (safe to run again: every step checks what
   is already done).
4. **What the script does:** Node.js 22 from nodejs.org (the tarball's sha256 is checked against `SHASUMS256.txt`
   before unpacking) and PM2; a non-root user `chronos`; the newest release from your release service, by the same
   protocol as `go.sh` (enroll, approve, `latest`, a 120-second link, sha256 checked by `device.cjs` and again by the
   script against the newest-release answer; a mismatch is refused and nothing is unpacked); `install.sh` with the
   background engine; `chronos role primary`; the systemd unit `chronos-engine.service` (Type=forking, as `chronos`,
   `pm2 resurrect` at boot, Restart=always; a `chronos service stop` stays stopped); `~/.chronos/cloud-vm`, so
   automatic updates install here as on a phone (`CHRONOS_AUTO_UPDATE` stays on); 2 GB `/swapfile` when RAM is
   under 2 GB; unattended security upgrades. It opens no port and never asks for or writes a secret.
   `/usr/local/bin/chronos` runs every command as `chronos`, so from your SSH login `chronos status` just works.
5. **Phones to standby:** on each phone `chronos role standby`.
6. **Bring your .env over** (the one secure way; nothing goes through chat or a file in the repo): on your phone
   `chronos env backup --common` (encrypted with your passphrase, to Drive; see "Your .env on every device"); on the
   server `rclone config` (remote `gdrive`; answer **n** to "Use auto config?" and run the `rclone authorize "drive"`
   command it prints on a device with a browser), then `chronos env restore --from <phone>` (passphrase hidden, key
   names only, writes after YES, mode 600) and `chronos service restart`. Without Drive backups:
   `scp ~/workspaces/chronos-master-workspace/.env ubuntu@<ip>:chronos.env` from the phone, then on the server
   `sudo install -o chronos -g chronos -m 600 chronos.env /home/chronos/workspaces/chronos-master-workspace/.env && shred -u chronos.env && chronos service restart`.
7. **Check it:** `chronos status`, `chronos cloud check` (starts after a reboot, engine online and saved for
   `pm2 resurrect`, heartbeat, role primary, automatic updates, .env present and 600, disk / RAM / swap, NTP clock,
   every configured node and the release service reachable, no inbound listener, a trade signer, Oracle's idle rule;
   each problem with its fix), and the server's heartbeat in your portal. To prove reboot survival:
   `sudo reboot`, wait two minutes, `chronos cloud check`.

**Trades are sent only by the primary.** The server has no signing key unless you put one there yourself
(`chronos executor import`, then `chronos executor unlock` after each restart, or a Cloud KMS key). Until then it
scans and reports but sends nothing; `chronos cloud check` warns (`trade signer`). If your executor key stays on a
phone, keep that phone primary and the server standby (`chronos role` on each).

**Oracle may reclaim idle Always Free instances.** Oracle's rule: over 7 days, the 95th-percentile CPU use is under
20%, network use under 20% and, on A1 shapes, memory use under 20%. Chronos scans continuously, so it is never idle in
the usual sense, but a single Node process may stay under 20% CPU on a 2-OCPU A1 VM: watch the instance's metrics in the
Oracle console (`chronos cloud check` warns when the 15-minute load is under 20% of the cores). A 1-OCPU A1 or the
E2.1.Micro makes the same work a larger share. Oracle says Always Free resources stay free after an upgrade to Pay As
You Go; check Oracle's current terms before relying on that. If the server is reclaimed or dies, the first standby
phone (by name) takes over within 10 minutes; run the steps above on a new VM to get it back.

## Your executor key on the phone (2.9.11)

Until the Cloud KMS executor runs, your own operator account can sign trades on the phone:

1. `chronos executor import`: type its private key at the hidden prompt (Termux, never in chat) and pick a passphrase
   (twice). It is kept only in the encrypted keystore; the owner key is refused here.
2. `chronos executor unlock` (asked at the end of import too): starts the key agent. The engine picks it up within a
   minute; `chronos executor status` shows the agent and checks your real contract (operator, gas, refusal probes).
3. After a phone restart the agent is locked: you get a notification, trading is held, and `chronos executor unlock`
   resumes it. Engine restarts never lock it.
4. `chronos executor lock` stops it at any time (for example once the Cloud KMS executor is live).

Where the key agent listens (2.9.19): on a socket in a private folder, `~/.chronos/agent/a-<12 hex>.sock` (the hex
names your data folder, so each Chronos install has its own). On Termux that is
`/data/data/com.termux/files/home/.chronos/agent/a-….sock`, 67 bytes. It used to be `data/keystore/agent.sock`, but a
socket path may be at most 107 bytes on Linux and Android (103 on macOS), and a deep workspace went over that
(`listen EINVAL`). If your home folder is too deep, the agent uses `chronos-agent-<uid>` in your temporary folder, then
in `$PREFIX/tmp`; Termux empties `$PREFIX/tmp` whenever the app restarts (the agent is locked by then anyway, and the
folder is made again at the next unlock). The folder must be yours and mode 700, and the folder above it must not be
writable by others (unless it has the sticky bit, like /tmp); otherwise unlock refuses before it asks for the
passphrase, and the engine refuses to talk through it. Unlock (and lock) also retires the old socket: an old agent
still answering there is asked to stop, a dead socket is removed, and any other file there is moved to the
`quarantine` folder next to `chronos-console`, never deleted. `chronos executor status` says why the agent cannot run
when something is in the way.

## Your .env on every device (encrypted on Drive)

Each device keeps its own `.env` on Google Drive, encrypted, next to the others:
`gdrive:Chronos/devices/<device>.env.enc` (the folder is `CHRONOS_DRIVE_BACKUP_FOLDER`, default `Chronos/devices`,
made on the first backup). `<device>` is the engine's name (`chronos device` shows the pairing code: on a phone the
name is `localhost-` and its first 4 characters, e.g. `localhost-H8S8`; on the laptop its host name, e.g. `vdizzle`).
Nothing in plaintext goes to Drive: scrypt (the settings bundle's parameters) and AES-256-GCM, the header (version,
device, time, key count, a hash of the key names) authenticated with the data. Private keys (`PRIVATE_KEY`,
mnemonics, seeds) are never included, not even encrypted. The copy already on Drive is kept as `<device>.env.enc.prev`
before each new one.

You choose a passphrase once (typed twice, hidden). Each device that backs up keeps the key derived from it in
`~/.chronos/env-backup.key` (600, folder 700), so later backups, and the engine's automatic ones, ask nothing. Use
the same passphrase on every device: the second device's first backup checks it against the backups already on Drive
and refuses a different one. Restoring always asks for the passphrase.

Shared and per-device settings: `chronos env backup --common` writes `common.env.enc` with every key of this device's
`.env` except the naturally per-device ones (rule: the code's list `PER_DEVICE` in `lib/envbackup.cjs`, plus any key
ending in `_DIR`, `_FILE` or `_PATH`). Per-device: `CHRONOS_ROLE_FILE` (the role itself is `~/.chronos/role`, never
backed up), `CHRONOS_MODE` (shadow or live), `CHRONOS_EXECUTOR_ADDRESS`, `CHRONOS_AGENT_MAX_TX_ETH`,
`CHRONOS_OWNER_SIGNER`, `CHRONOS_ENV_BACKUP`, the trade sizes and tune values (`SIZE_LADDER_USD`, `SCREEN_SIZE_USD`,
`MIN_NET_PROFIT_USD`, `FLOOR_GAS_MULT`), device paths (`ENV_FILE`, `CHRONOS_WORKSPACE`, `CHRONOS_DATA_DIR`,
`CHRONOS_IMPORT_FROM` …), `CHRONOS_WALLET_BRIDGE_PORT` and the phone's voice settings. Shared: everything else, e.g.
your node urls (`ARB_RPC_URL`, `ARBITRUM_WSS_URL`), API keys (`OPENROUTER_API_KEY`, `ETHERSCAN_API_KEY`), your contract
(`CHRONOS_FLASH_ARB_ADDRESS`), payout and tax addresses. Restore reads `common.env.enc` first, then the device's own
file: the device wins. Make `common.env.enc` again on the device whose shared keys are current when you change one.

Commands, per device (rclone with a remote named `gdrive` is needed once on each: `pkg install rclone` on a phone,
then `rclone config`; `chronos verify-real` checks it as `drive-remote`):

| Device | Once | Afterwards |
| --- | --- | --- |
| Phone H8S8 (Termux, has your working `.env`) | `chronos env backup` (choose the passphrase, twice; auto-backup turns on) · `chronos env backup --common` | nothing: the engine saves each change within a minute; `chronos doctor` shows when |
| Phone EJCZ (Termux) | `chronos env restore --list` · `chronos env restore` (the shared settings, plus its own file if it has one) · then `chronos env backup` (the same passphrase) | nothing; `chronos env restore --from H8S8` copies H8S8's own file too |
| Laptop vdizzle (Linux) | `rclone config` (remote `gdrive`) · `chronos env restore` · `chronos env backup` | nothing; `chronos env backup --common` after you change a shared key here |
| A new or replaced device | `chronos env restore` (shared settings) or `chronos env restore --from <old device>` (all of the old device's keys) | `chronos env backup` |

Restore downloads the backups, asks the passphrase (hidden), and lists the keys that would be added or changed, by name
only (a value is never shown). It writes nothing until you type YES; then it changes only those keys, keeps every
other line of your `.env`, keeps the file before as `.env.bak-<time>` (600) and leaves the `.env` at mode 600. Keys
only in this `.env` are kept. A running engine picks the change up by itself within a minute.

Other switches: `chronos env backup --auto on|off` (`CHRONOS_ENV_BACKUP`; off until your first backup, which turns it
on) · `chronos env backup --new-passphrase` (a new passphrase and key for this device) · `chronos env restore --prev`
(the copy before the last backup) · `chronos env restore --no-common` (this device's own file only). The engine's
automatic backup waits 20 s after the last change, runs one backup at a time, bounds every rclone call (at most 2 min),
logs in words (`env backup: …`) and retries a failure after 1, 2, 4 … 30 min; it never stops the engine.
`chronos verify-real` (`env-backup`) downloads this device's backup, opens it with the stored key and compares it with
the live `.env` by name; `chronos doctor` shows one line, `ENV BACKUP (Drive)`.

## Signing with MetaMask (owner wallet)

Owner actions (deploy, contract setup, payouts) can be approved in MetaMask instead of a keystore: your owner private
key never leaves MetaMask. Add `--metamask` to `chronos deploy`, `chronos payout` or `chronos mainnet`, or make it the
default with `chronos set CHRONOS_OWNER_SIGNER metamask`. Trades are never signed this way (the executor signs them).

How it works: Chronos serves a one-time page on this device only (loopback, behind a secret link that works for this
run only). The page finds MetaMask among the wallets in the browser (EIP-6963), connects, switches MetaMask to
Arbitrum One (adding it if MetaMask does not know it), and Chronos reads `owner()` of your contract on chain: if the
connected account is not the owner, nothing is prepared and the page says which account to switch to. Each prepared
transaction shows its title, reason, gas limit and fee cap; you approve or reject it in MetaMask. A wrong account, a
network switch, a reload while MetaMask is asking, or no answer stops the run before anything more is sent.

The link starts with `http://localhost:`. Use it exactly as printed: MetaMask Mobile on Android allows plain http only
to `localhost` (it refuses `127.0.0.1` and Wi-Fi addresses with "ERR_CLEARTEXT_NOT_PERMITTED").

**Check first (sends nothing):** `chronos owner status` shows your contract's owner on Arbitrum One, and
`chronos owner connect` runs the whole connection (page, MetaMask, chain, owner check) without sending anything.

### On your phone (engine in Termux, MetaMask Mobile on the same phone)

1. Once: install MetaMask from the Play Store and add your owner account (the one `chronos owner status` names).
   Install the Termux:API app and run `pkg install termux-api` (the link is then copied for you). Run `chronos phone`
   once so the wake lock keeps Termux running while you are in MetaMask.
2. `chronos owner connect`. Chronos asks Android to open the link in the MetaMask app. If MetaMask opens without the
   page: tap **Explore**, open the browser, tap the address bar and paste the link (it is on your clipboard).
3. Tap **Connect MetaMask**, choose your owner account in MetaMask and approve; approve the switch to Arbitrum One.
   Termux shows `✓ MetaMask works for owner actions`. The clipboard is emptied once MetaMask connects.
4. For a real action: `chronos deploy --metamask --plan` (costs only), then `chronos deploy --metamask` or
   `chronos payout --metamask`. Type YES in Termux, switch to MetaMask, tap **Approve in MetaMask** on the page, check
   the request and confirm it in MetaMask. Chronos waits for each one on chain, then shows the next.
5. Do not reload the page while MetaMask is asking you to confirm (Chronos then stops, because it cannot know whether
   you confirmed). Reloading at any other time is fine: the page reconnects by itself.

### On your laptop (engine and the MetaMask extension on the laptop)

1. `chronos owner connect` opens the link in your default browser. If that browser does not have MetaMask, copy the
   link into the one that does.
2. Click **Connect MetaMask**, pick your owner account, approve the switch to Arbitrum One. Then use `--metamask` on
   deploy or payout as on the phone.

### Engine on one device, MetaMask on the other

The page never listens on your Wi-Fi: plain http there could be altered by anyone on the network before MetaMask sees
the request, and MetaMask Mobile refuses it anyway. Carry it over SSH instead (encrypted, and only you can log in), on
a fixed port that is the same on both ends:

- **Engine on the phone, MetaMask extension on the laptop.** On the phone, once: `pkg install openssh`, `passwd`,
  `sshd` (Termux listens on port 8022), and `chronos set CHRONOS_WALLET_BRIDGE_PORT 47613`. On the laptop:
  `ssh -t -p 8022 -L 47613:127.0.0.1:47613 <phone Wi-Fi address>`, and in that session run `chronos owner connect`
  (or deploy/payout with `--metamask`). The link is printed in your laptop terminal: open it in the laptop browser.
- **Engine on the laptop, MetaMask Mobile on the phone.** On the laptop: run an SSH server and
  `chronos set CHRONOS_WALLET_BRIDGE_PORT 47613`. In Termux: `ssh -t -L 47613:127.0.0.1:47613 you@<laptop address>`
  and run the chronos command there; long-press the printed link to copy it and paste it into MetaMask's browser.

### MetaMask messages and what to do

| Message | Fix |
| --- | --- |
| `MetaMask account … is not the owner of your contract …: its owner() on Arbitrum One is …` | in MetaMask, switch to the account named, then press Connect MetaMask again |
| `could not read owner() of your contract … on Arbitrum One` | your node did not answer: `chronos doctor`, add a second node (`chronos set ARB_RPC_URL_2`), connect again |
| `there is no contract at … (CHRONOS_FLASH_ARB_ADDRESS) on Arbitrum One` | the address is wrong: `chronos set CHRONOS_FLASH_ARB_ADDRESS 0x…` with your contract |
| `MetaMask was not found among the wallets in this browser` / `No MetaMask in this browser` | open the link in MetaMask's own browser on the phone, or in the browser with the MetaMask extension |
| `MetaMask is not on Arbitrum One …: nothing was sent` / `You rejected it in MetaMask.` | press Connect MetaMask again and approve the switch to Arbitrum One |
| `MetaMask already has a request waiting` | open MetaMask and answer (or reject) what it shows, then try again |
| `MetaMask has not connected this page` / `MetaMask gave no account` | unlock MetaMask and press Connect MetaMask again |
| `MetaMask is on another account: nothing was sent` / `the MetaMask account changed: Chronos stopped` / `MetaMask reconnected as …` | switch back to your owner account and run the command again (deploy skips finished steps; payout resumes) |
| `MetaMask left Arbitrum One: Chronos stopped` | switch MetaMask back to Arbitrum One and run the command again |
| `the MetaMask page was reloaded while "…" was waiting in MetaMask; it may have been sent` / `no answer from the MetaMask page … after "…" was handed to MetaMask: it may have been sent` | look at MetaMask's Activity and arbiscan.io/address/<your owner>: if it was sent, wait for it, then run the command again (finished steps are skipped); never approve it twice |
| `no answer from MetaMask within …: nothing was sent` / `MetaMask did not connect within …: nothing was sent` | run the command again and answer in MetaMask within 15 minutes |
| `MetaMask did not send it: Invalid chainId …` | MetaMask is on another network: switch it to Arbitrum One and run again |
| `transaction is for chain …, not Arbitrum One` / `… is for chain …, not Arbitrum One` / `… sends … ETH, not the … ETH Chronos prepared` | stopped: something changed the transaction. Check it on arbiscan.io, remove browser extensions you do not trust, and report it |
| `Chronos is no longer answering` (on the page) | the terminal run ended or Termux was stopped: run the command again (`chronos phone` keeps Termux awake) |
| `CHRONOS_WALLET_BRIDGE_PORT must be a whole number from 1024 to 65535` | `chronos set CHRONOS_WALLET_BRIDGE_PORT 47613` (or remove it for any free port) |
| `The MetaMask page could not start: port … is in use` | another chronos run holds it: close that run, or pick another port with `chronos set CHRONOS_WALLET_BRIDGE_PORT` |
| `another program already listens on [::1]:…` | some other program holds that port on the IPv6 loopback, where localhost may lead: run again (a new port), or set a different `CHRONOS_WALLET_BRIDGE_PORT` |
| "ERR_CLEARTEXT_NOT_PERMITTED" in MetaMask, or `wrong host` | the link was changed: use it exactly as printed, starting with `http://localhost:` |
| verify-real owner-wallet: `owner() is …, your owner keystore here is …` / `the MetaMask page could not start here` | your keystore is not the owner: use MetaMask (`--metamask`), or `chronos owner save` with the owner's key; for the page, see the port rows above |

## Hearing what Chronos does (2.9.17)

`chronos narrate` reads the engine's live commentary aloud. Once on the phone: install the Termux:API app (F-Droid,
same source as Termux) and run `pkg install termux-api`; `chronos narrate --voices` lists your voice engines and
`chronos set CHRONOS_VOICE_ENGINE <name>` picks one (Google's speech engine has the most natural voices; choose the
voice itself in Android Settings → Text-to-speech). Space pauses and resumes, q quits; your place is kept.

## Measuring Aave liquidations (chronos liquidations)

`chronos liquidations [days] [--arbitrum|--base]` reads every Aave V3 liquidation of the last days (14 by default) on
Arbitrum One and Base, what the winners kept after gas, and whether the build gates pass. Read-only: nothing is signed
or sent. The report is saved to `data/research/liquidations-<date>.json`.

| Chain | Read through | Needs |
| --- | --- | --- |
| Arbitrum One | Etherscan API V2 | `chronos set ETHERSCAN_API_KEY` (the free plan covers Arbitrum One) |
| Base | your Base node if `BASE_RPC_URL` is set; else Etherscan; when Etherscan's plan refuses Base (the free plan does), Base's public node https://mainnet.base.org | nothing on the free plan; `chronos set BASE_RPC_URL` for a faster, steadier Base node |

From a Base node, logs are read in ranges of at most 2,000 blocks (Base's docs advise under 2,000). When the node
refuses a range or does not answer within 15 s, the range is halved and read again; a rate limit is waited out. Gas
(with Base's L1 data fee) and the SVR auction come from each liquidation's receipt, the time from its block. The public
node is rate limited and best effort, so a 14-day Base run takes a few minutes. Each pool must answer with Aave's own
addresses provider, or that chain is not measured.

`chronos verify-real` checks the same sources (aave-liquidation-sources). Arbitrum One through Etherscan must pass:
the build decision rests on it. Base passes through Etherscan or a Base node. When neither reaches Base, Base is shown
as "not run" with its fix, and never counted as a pass.

## Moving to contract v2

Contract v2 (`ChronosFlashArbV2`) borrows from Balancer V2 (0% fee when last read) as well as Aave, and swaps directly
on V3 pools and V2 pairs of factories it allows, which costs less gas than going through a router. It is not
externally audited. In order:

1. `chronos verify-real` on your phone: its contract v2 line runs v2 against the real Aave, Balancer, Uniswap, Sushi
   and Pancake contracts in one eth_call (nothing sent). All 12 of its checks should pass.
2. `chronos deploy --v2 --plan`: every transaction and its worst-case cost, nothing sent. It deploys v2 with the Balancer
   vault, allows each checked venue's factory (V3 with fee 0; V2 with its swap fee measured on-chain, rounded up), makes
   your executor an operator, allows the routers and sets the loan caps.
3. `chronos deploy --v2` and type YES. Your v1 address is kept as `CHRONOS_FLASH_ARB_V1_ADDRESS` (still yours: withdraw
   from it any time); `CHRONOS_FLASH_ARB_ADDRESS` becomes v2 and the engine restarts on it.
4. The engine reads which contract it drives every hour. On v2 it borrows from Balancer when Balancer is cheaper and
   holds enough of the asset (otherwise Aave), swaps directly on pools and pairs of allowed factories (routers
   elsewhere), and shadow-tests each exact call against your contract before anything is sent, as before.

## Historical study: is it worth it with our pools? (chronos study)

`chronos study` answers one go/no-go question from the chain's history: **what share of the winning arbitrage on
Arbitrum One could we reach with the pools in our own venues.json?** It is read-only (GET requests to Etherscan only;
nothing is signed or sent) and runs on the phone with your free Etherscan key (`chronos set ETHERSCAN_API_KEY`).

| Step | Command | Notes |
| --- | --- | --- |
| Start | `chronos study` | last 30 days, 24 windows of 240 blocks (about a minute) a day; prints its plan first |
| Continue | `chronos study --resume` | after any stop, or the next day when the budget ran out; the same windows are drawn again (seeded), finished windows are never read again |
| Smaller first run | `chronos study --days 3` | about 9,700 calls, about 1 hour 20 minutes |
| Options | `--days N` (1–90) `--windows N` (strata a day) `--window-blocks N` `--budget N` | changing windows or window blocks for a day already started is refused (its saved windows would not match) |

**What it does.** Each history day is split into equal block strata (an hour each at 24) and one random window is
drawn in each. Every swap log of every venue family (Uniswap/Sushi/Camelot V3, PancakeSwap V3, V2, Balancer, Curve,
Uniswap V4) in the window is read; a transaction touching two or more pools is a candidate; its receipt is classified
by the same code as `chronos research`; arbitrages then get their transaction (tip, calldata), the block's base fee
and each pool's `factory()` (cached in `data/study/cache.json`). The top contracts' revert rates come from one
txlist call each (their last ≤1,000 calls in the study's blocks). Counts "a day" are scaled from the blocks sampled.

**Prices.** Etherscan's eth_call answers only at the latest block, so Aave's oracle cannot be asked about a past
block directly. The study asks the oracle now which Chainlink feed it uses for each token, checks that feed matches
Aave's price now (within 1%), and takes the feed round in force before each block from its AnswerUpdated logs. A token
priced another way (an adapter without readable history) is **unpriced**: its rows have no dollar value, are never
winners and are counted in the verdict line. Nothing is ever assumed.

**Budget.** Etherscan's free plan allows 3 calls a second and 100,000 calls a day (docs.etherscan.io rate limits,
read 2026-11-28; Arbitrum One is "Free Tier Available"). The study paces itself to 3 a second and spends at most
`--budget` calls a UTC day (default 20,000, a fifth of the cap, so the engine and other tools keep room on the same
key); the ledger is `data/study/budget.json`. A history day costs about 3,200 calls (20 to 30 minutes), so the default
30 days is about 97,000 calls: five days of `chronos study --resume` (about 4 hours a day while the day's 20,000
last), 11 to 14 hours of running in all. The plan printed at the start gives the figures for your options.

**Files.** `data/study/<YYYY-MM-DD>.json` per history day, written after every window; `data/study/report-<date>.json`
the last report; `data/study/reverts.json` the revert reads.

**The verdict.** GO when at least **50 winning arbitrages a day** were reachable with our pools at a **median of at
least $0.10 net** (kept minus gas, at the block's price). Otherwise NO-GO with the numbers. "Reachable" means every
pool the transaction swapped in belongs to a venue in venues.json (by factory, or a listed Curve pool); the line also
says how many of those used only venues our contract can trade. The table "venues the winners use that venues.json
lacks" is where to look first on a NO-GO. A verdict marked provisional comes from unfinished days.

## AI: free models first (2.10.1)

Every AI call in Chronos goes through one brain (`lib/llm.cjs`). It uses free open models first, the way Freebuff
stays free, and pays only for hard work and only inside the cap you set.

| Provider | Setting | Tier | Models |
|---|---|---|---|
| Groq | `GROQ_API_KEY` | free tier | active chat models from Groq's live model list (Llama, Qwen, DeepSeek …) |
| Google Gemini | `GEMINI_API_KEY` | free tier (AI Studio key) | flash models from Gemini's live model list |
| OpenRouter | `OPENROUTER_API_KEY` (… `_5`) | free | ids ending `:free` whose listed price is 0, by context length |
| OpenRouter | the same keys | paid | `CHRONOS_AGENT_MODEL`, else the newest Claude Sonnet |
| Anthropic | `ANTHROPIC_API_KEY` | paid | `CHRONOS_ANTHROPIC_MODEL` (default claude-sonnet-5-5) |

- **Chat and summaries** (the VP's analyst, diagnoses, incident picks, `chronos ask`, `chronos assist`) use free models
  only, always.
- **Code and contract-audit** work goes free first. It escalates to a paid model only if no free answer passed its
  check (empty, refused, invalid JSON, invalid patch, or the caller's own check) and the cap allows it.
- `CHRONOS_AI_PAID_DAILY_USD` (default 0: never pay) is the most paid AI may cost a UTC day. Each paid call's worst
  case at the price OpenRouter lists right now must fit it and `CHRONOS_DAILY_SPEND_CAP_USD`. No live price: no call.
- `CHRONOS_AI_MODE`: `free-only` (never paid), `free-first` (default) or `paid` (code and contract-audit try the paid
  model first, still inside the cap).
- A rate limit (429) rests that key and model for its `Retry-After` and the call moves to the next free model.

`chronos ai` shows which keys are set and answering, today's free calls, paid spend against the cap and the last
errors, each with its fix. `chronos verify-real` runs `ai-openrouter-free`, `ai-groq` and `ai-gemini` (a real model
list and a tiny free completion each) and `ai-paid-price` (the live price of each paid model; no paid completion).

The free tiers are the providers' own: Groq and Gemini keys on a project with billing turned on may be charged by
that provider. Use AI Studio and Groq keys from free-tier accounts.

## Automatic resolution

Every problem the engine detects, and every error line in its log, opens an **incident**. For each incident the
engine:

1. runs the problem's researched resolutions **in order, one at a time** (table below);
2. **verifies** each one: it waits, then checks whether the problem is still there, and records the evidence;
3. **never repeats** a resolution within the same incident;
4. when the list is used up, lets the **AI agent** (any AI key set: free models answer it, see below) pick up
   to two more steps, only from the allowlisted actions not yet tried, verified the same way;
5. **escalates to you** when nothing is left: phone alert, portal (agent activity), and your webhook, with the exact
   steps;
6. escalates at once a problem that **came back 3 times within an hour** after being resolved, instead of looping.

Death loops are broken separately: a crash-restart loop puts the engine in **safe mode** (shadow only, websocket feed
and fast lane off, no token discovery, 4× slower scans) until it has run 30 minutes without crashing; the recorded
crash cause is shown by `chronos assist`. Repeated scan failures re-initialise after 3, back off from 6 (at most 5
minutes between scans), and alert you at 10. The watchdog restarts a stalled engine at most 3 times an hour.

Nothing automatic touches keys, limits, deploys, code or funds.

<!-- GENERATED:resolutions -->
| Problem | Automatic resolutions, in order (each verified, never repeated) | When those are used up, you |
| --- | --- | --- |
| No RPC node answers as Arbitrum One | `web-reference-check` → `reinit` → `failover-node` → `backoff` → `reduce-load` | fix the url in chronos setup or add ARB_RPC_URL_2 |
| Node unreachable or timing out | `web-reference-check` → `reinit` → `failover-node` → `backoff` | check your provider; add a second node (ARB_RPC_URL_2) |
| Node rate-limited (HTTP 429) | `reduce-load` → `backoff` → `fast-lane-off` → `failover-node` | chronos nodes shows each plan's limits; raise the plan (INFURA_PLAN / SWIFTNODES_PLAN tell Chronos) or add a node from another provider |
| Node behind the chain | `failover-node` → `reinit` | switch provider or add a second node |
| Last scan failed | `reinit` → `failover-node` → `clear-market-cache` → `reduce-load` → `backoff` | read the message; chronos doctor |
| Stage 2 not met, 0 errors | `scan-now` → `reinit` → `restart-engine` | chronos service status, then chronos service restart |
| Many quotes failing | `reduce-load` → `failover-node` → `clear-market-cache` | check your node; chronos doctor |
| No executable venue passed its check | `web-reference-check` → `reinit` → `failover-node` | check venues.json against the chain (chronos audit) |
| Aave reports no flash-loanable asset | `web-reference-check` → `reinit` → `failover-node` | check Aave status; the engine stays in shadow |
| Websocket feed down | `restart-feed` → `fast-lane-off` | check the wss url (chronos set ARBITRUM_WSS_URL) |
| Portal sync backlog | `flush-sync` | chronos device (approved?), then check the portal |
| Disk full or state cannot be written | `prune-logs` | free space on the device |
| Trades reverting | `shadow-only` | read the shadow failures in the portal before changing limits |
| Nonce errors | `reinit` | make sure no other program sends from the executor address |
| Executor out of gas | none: only you can resolve it | send ETH on Arbitrum to the executor address (chronos deploy tops it up) |
| `Code integrity check failed` | none: only you can resolve it | chronos update (reinstalls the verified release) or re-seal a deliberate change |
| State file failed its signature check | none: only you can resolve it | something wrote to the engine state file: check the device; chronos service restart |
| Policy check failing | none: only you can resolve it | chronos doctor lists the policy and its fix |

| Action | What it does |
| --- | --- |
| `web-reference-check` | compare your node with Arbitrum's public endpoint (is the chain moving? is your node behind or down?) |
| `reinit` | re-initialise the chain connection, venues and pool list |
| `failover-node` | switch to your next configured RPC node |
| `backoff` | double the time between scans (at most 5 minutes) |
| `reduce-load` | halve parallel quotes and batch size, and pause the fast lane |
| `fast-lane-off` | pause the per-block fast lane (full scans continue) |
| `clear-market-cache` | drop the cached pool list and rediscover pools |
| `restart-feed` | reconnect the websocket block feeds |
| `scan-now` | start a scan immediately |
| `shadow-only` | stop sending for an hour (shadow tests continue; nothing is sent) |
| `flush-sync` | push the queued portal rows now |
| `prune-logs` | rotate engine logs larger than 5 MB (the last 1 MB is kept) |
| `restart-engine` | restart the engine (at most 3 times an hour) |
<!-- /GENERATED:resolutions -->

On this device, `chronos assist --fix` runs the terminal resolutions that need no decision from you (keep Termux
awake, start or install the engine service, create the device key), in order, verifying each.

**Webhook:** set `CHRONOS_ALERT_WEBHOOK_URL` (https) and optionally `CHRONOS_ALERT_WEBHOOK_SECRET` with
`chronos set`. Each incident, attempt, verification, resolution and escalation is POSTed as JSON with
`x-chronos-signature: t=<unix seconds>,v1=<HMAC-SHA256 of "t.body">`. Text is redacted; the same event is not sent
twice within a minute.

## Troubleshooting

`chronos assist` checks your device and engine, finds which of these rows apply, and shows the fix. Ask it a question
too: `chronos assist "why no trades?"`.

| Symptom | Cause | Fix |
| --- | --- | --- |
| study: `Etherscan: Free API access is not supported for this chain` | Etherscan says the key's plan does not cover Arbitrum One (its docs list Arbitrum One as Free Tier Available, read 2026-11-28) | check it is an Etherscan key (`chronos set ETHERSCAN_API_KEY`), or a Lite plan if Etherscan moved Arbitrum to paid; then `chronos study --resume` |
| study: `Etherscan: daily limit reached` | the key's daily cap (Free: 100,000 calls) is used up, by the study or another tool on the same key | wait for 00:00 UTC, then `chronos study --resume` |
| study: `Etherscan: rate limit reached` (twice in a row) | something else uses the same key at the same time | stop the other program or wait a minute, then `chronos study --resume` |
| study: `Etherscan: invalid API key` or `no ETHERSCAN_API_KEY` | key missing, mistyped or not active yet | `chronos set ETHERSCAN_API_KEY` (new keys take a few minutes), then `chronos study --resume` |
| study: `Etherscan did not answer within 20 s` or `Etherscan unreachable` | the phone's connection, or Etherscan busy (tried twice) | check the connection, then `chronos study --resume` |
| study: `today's study budget of N Etherscan calls is spent` | the run used its `--budget` for this UTC day | tomorrow `chronos study --resume`, or allow more today with `--budget N` (at most 100,000) |
| study: `progress already saved for N of these days` | you ran `chronos study` again without `--resume` | `chronos study --resume`; to start over, move the `data/study` folder aside first |
| study: `… was studied with N windows of M blocks` | the day was started with other window settings | run with those `--windows` and `--window-blocks`, or move `data/study` aside to start over |
| study: many rows `unpriced` | Aave prices those tokens through an adapter whose history the study cannot read | nothing to fix: they are left out of the verdict, which says how many; the verdict line is a lower bound |
| `curl: (22) … 404` on the first device | nothing published yet | put the release archive in Downloads; the installer uses it |
| engine stops; logs show `WebSocket was closed before the connection was established` or `provider destroyed` (before 2.9.12) | a websocket feed error that nothing caught | update to 2.9.12 or newer; then `chronos service start` (and `chronos phone` on phones) |
| `Chronos engine cannot start: exceeded maximum retry limit` | your node is rate-limiting or out of quota | 2.9.12 moves to your next node each minute; add a second provider (`chronos set ARB_RPC_URL_2`) or a paid plan |
| emails stop with `daily limit of 40 emails reached` in email_log | one alert repeating (before 2.9.12) | fixed server-side: repeats within 30 min are not emailed |
| update check: `Registry audit … N mismatch(es)` on every pool (2.9.8–2.9.11) | the Curve venue broke the audit | fixed in 2.9.12; what remains is real (`chronos audit` shows each pool) |
| update check: `Drive env files … rclone reported an error` | rclone's message was hidden | 2.9.12 shows it with its fix; `chronos verify-real` (drive-remote) tests Drive on its own |
| Drive: `your Drive sign-in for rclone expired` | Google token revoked or expired | `rclone config reconnect gdrive:` and sign in once |
| Drive: `took over 4 min to list` | a large Drive | `chronos set CHRONOS_DRIVE_ENV_FOLDER "<folder with your env files>"` |
| portal: killer `dead pool` | a route through a pool with almost nothing behind it | nothing to do: it is benched automatically; `DEPTH_MIN_USD` sets the floor |
| verify-real: `blockscout-witness` fails (before 2.9.15) | Blockscout indexing a few seconds behind, or asking for a key | 2.9.15 tolerates indexer lag and uses Etherscan (`chronos set ETHERSCAN_API_KEY`) when Blockscout does not answer |
| `Base: could not be measured: Etherscan: Free API access is not supported for this chain…` (chronos liquidations, before this fix) | Etherscan's free plan does not cover Base | update; Base is now read from a Base node (Base's public node, or your `BASE_RPC_URL`) |
| chronos liquidations / verify-real: `Etherscan: free plan does not cover Base` followed by a node error, or `Base: not run` | Etherscan's free plan refuses Base and no Base node answered (the public node is rate limited, best effort) | `chronos set BASE_RPC_URL` with a Base node from any provider, or upgrade your Etherscan plan to one that covers Base; then `chronos verify-real` |
| `… answers as chain …, not 8453` | `BASE_RPC_URL` is a node for another chain | `chronos set BASE_RPC_URL` with a Base mainnet (8453) url |
| `… refused blocks …: reading … blocks at a time` (chronos liquidations) | the Base node limits eth_getLogs ranges | nothing to do: the range is halved until the node takes it |
| `block range too large` (or another refusal) even at 1 block, `… not reachable`, or `rate-limited … after 6 tries` | the Base node refuses eth_getLogs, is unreachable, or is over its limit | wait and run again, or `chronos set BASE_RPC_URL` with another provider's Base node |
| `… answers with provider …, not Aave's …: wrong pool address` | the pool address in `lib/liquidations.cjs` is not Aave's pool on that chain (or the node is wrong) | nothing was measured for that chain: check the pool against Aave's address book and report it |
| `… no receipt for …`, `… has no gas price`, `… gave no addresses provider` or `eth_getLogs gave no list` (chronos liquidations) | the Base node gave an incomplete answer (a pruned or partial node) | run again; if it repeats, `chronos set BASE_RPC_URL` with a full Base node from another provider |
| `the Base node url must start with https://` | `BASE_RPC_URL` is not an https url | `chronos set BASE_RPC_URL https://…` |
| verify-real: executor-agent `no executor keystore on this device` | the phone key was never imported here | `chronos executor import`, then `chronos executor status` |
| `No speech engine on this device` (chronos narrate) | Termux:API missing | install the Termux:API app, then `pkg install termux-api` |
| narrate: `no voice engine answered` | Termux:API not allowed yet | open the Termux:API app once and allow it |
| log: `burst: every node is cooling down` | every node in the burst hit its limit at once | nothing to do: the next scan starts when the first node is back; add a node (`chronos set ARB_RPC_URL_2`) for more room |
| log: `burst mode: no node can join it` | every node may bill per request, or you have one node | add a free node, or `chronos set CHRONOS_BURST_NODES all` if you accept per-request billing |
| `executor key is locked (the key agent is not running on this phone)` | the phone restarted, or `chronos executor lock` | `chronos executor unlock` |
| any MetaMask message (`not the owner`, `MetaMask was not found`, `it may have been sent` …) | see the table in Signing with MetaMask | [MetaMask messages and what to do](#metamask-messages-and-what-to-do) |
| `listen EINVAL: invalid argument …/data/keystore/agent.sock` (chronos executor unlock, 2.9.18 and older) | the socket path was over the 107-byte limit for a unix socket (109 bytes in a deep Termux workspace) | update to 2.9.19 or newer: the socket moves to `~/.chronos/agent` (67 bytes on Termux); then `chronos executor unlock` |
| `the key agent cannot run here: its socket path would be N bytes` | your home folder and temporary folder are both too deep for a socket | point TMPDIR at a short folder you own: `mkdir -p ~/t && chmod 700 ~/t && export TMPDIR=~/t`, then `chronos executor unlock` |
| `the key agent folder … can be opened by other users` | `~/.chronos/agent` (or the temporary-folder fallback) is not mode 700 | `chmod 700 ~/.chronos/agent`, then `chronos executor unlock` |
| `the key agent folder … is a symbolic link, refused` | something replaced the agent folder with a link | move it aside (`mv ~/.chronos/agent ~/.chronos/agent.moved`, check what it points to), then `chronos executor unlock` |
| `the key agent folder … belongs to another user` | the folder (often the `/tmp` fallback) was made by someone else | move it aside, or point TMPDIR at a short folder you own, then `chronos executor unlock` |
| `… can be written by other users (mode …), so someone else could swap the key agent folder` | the folder above the agent folder (usually `~/.chronos`) is writable by others | `chmod go-w ~/.chronos`, then `chronos executor unlock` |
| `refusing to talk to the key agent: …` | the engine found the agent folder unsafe (see the rows above) | fix the folder as its message says, then `chronos executor lock` and `chronos executor unlock` |
| `another program holds the key agent socket` | something else is listening on the agent's socket | `chronos executor lock`, then `chronos executor unlock`; if it stays, find which program it is before removing anything |
| `the key agent may not create its socket in … (permission denied)` | the agent folder is not writable by you | `chmod 700` that folder (it must be yours), or point TMPDIR at a folder you own |
| `moved …/keystore/agent.sock (not a socket) to …/quarantine/…` | a file that was not a socket sat where 2.9.18 kept the agent socket | nothing was deleted: look at the file in `quarantine` and keep or remove it yourself |
| `refused by the key agent: no max fee per gas` | a transaction without a max fee reached the agent (the gas cap cannot be checked) | nothing was signed; Chronos sets the fee on every trade, so if this repeats run `chronos assist` and `chronos update` |
| `refused by the key agent: …` | something asked the phone key to sign a non-trade (or over the gas cap) | nothing was signed; if it is a real trade over the cap, raise `CHRONOS_AGENT_MAX_TX_ETH`, then lock and unlock |
| `the executor keystore here is 0x… but CHRONOS_EXECUTOR_ADDRESS is 0x…` | the key you imported is for another account | `chronos executor import` with the key for your executor, or set the address to the imported one and make it an operator (`chronos deploy`) |
| `the agent was unlocked for contract 0x…, yours is now 0x…` | you deployed a new contract after unlocking | `chronos executor lock`, then `chronos executor unlock` |
| `chronos deploy` says `CONTRACT_ADDRESS … is not a ChronosFlashArb` | that address belongs to another tool | nothing to do: Chronos uses `CHRONOS_FLASH_ARB_ADDRESS` and leaves the other key alone |
| `not a valid 0x address (checksum failed)` | a placeholder or mistyped address | paste the real address from your wallet |
| Portal shows no data from a device on 1.1.0 | 1.1.0 used the retired shared secret | install 2.0.1 or newer; it signs with the device key |
| `this device is not enrolled yet` | device key missing or not approved | `chronos device`, then approve the pairing code in the portal |
| Stage 2 not met, 0 errors | scans stale: engine stopped or dashboard not following it | `chronos service status`, then `chronos service restart` |
| Engine stops when the phone screen is off | Android killed Termux | run `termux-wake-lock` in Termux |
| phone: `Termux:API app … not installed (Termux 0.118+ sets TERMUX_API_VERSION when it is)` | the termux-api package is there, the app is not; its commands would wait forever | install Termux:API from F-Droid (same source as Termux), open it once, then `chronos phone` |
| phone: `termux-battery-status gave no answer in 8 s` | the Termux:API app is installed but not allowed, or Android holds it | open the Termux:API app once and allow it; Settings → Apps → Termux:API → Battery → not restricted; then `chronos phone` |
| `notifications.log`: `PAUSE phone notifications for 30 min` | `termux-notification` timed out twice in a row | alerts still go to your webhook; fix Termux:API as in the row above; phone notifications resume after 30 min |
| phone: `PM2 is slow: pm2 jlist gave no answer in 15 s` | a busy phone; the daemon is not down | nothing was started or restarted; wait a minute, then `chronos service status` |
| phone: `stopped on purpose (chronos service stop)` | you stopped it; the watchdog, boot script and Termux hook leave it | `chronos service start` |
| phone: `watchdog … scheduling it needs the Termux:API app` / `termux-job-scheduler gave no answer in 15 s` | no Termux:API app, or it is not allowed | fix Termux:API, then `chronos phone` (it schedules job 4242) |
| `watchdog.log`: `engine still not running: open Termux and run chronos phone` | `pm2 resurrect` and the config start both failed | open Termux, run `chronos phone`, read `data/logs/engine.err.log` |
| `watchdog.log`: `another watchdog run is active: skipped` | a run is still going (a lock under 10 min old) | nothing; a lock older than 10 min is taken over |
| doctor: `boot script — older or different` / `not executable` | written by an older release, or edited | `chronos phone` rewrites it |
| doctor: `Termux:Boot app — not installed` | nothing starts the engine after a reboot | install Termux:Boot from F-Droid, open it once, `chronos phone` |
| doctor: `Termux … the Google Play build` / `older than 0.118` | the wrong Termux build | `chronos keys export` first (uninstalling deletes Termux's home folder), reinstall Termux and its plugins from F-Droid, `chronos keys import` |
| doctor: `phantom process killer on` / `unknown` | Android 12+ kills Termux past 32 processes | the table in [Android's phantom process killer](#androids-phantom-process-killer) |
| doctor: `~/.bash_profile does not read ~/.bashrc` | bash never runs the Termux-open hook | `echo '[ -f ~/.bashrc ] && . ~/.bashrc' >> ~/.bash_profile` |
| phone: `your shell is fish` | fish never reads `~/.bashrc` | add the line `chronos phone` shows to `~/.config/fish/config.fish`, or `chsh -s bash` |
| doctor: `PM2 socket path … over the 107-byte socket limit` | a long `PM2_HOME` | `export PM2_HOME="$HOME/.pm2"` (also in `~/.bashrc`), then `chronos phone` |
| doctor: `no ~/storage` | shared storage never allowed | `termux-setup-storage` |
| doctor: `temp folder … not writable (Termux has no /tmp)` | `TMPDIR` overridden | `export TMPDIR="$PREFIX/tmp"` |
| env backup: `The two passphrases differ: nothing saved` | the second entry did not match the first | `chronos env backup` again, type the same passphrase twice |
| env backup: `This passphrase is not the one your backup of … uses` | your other devices' backups on Drive were made with another passphrase | type that passphrase; or `chronos env backup --new-passphrase` to give this device its own (restoring it then needs that one) |
| env backup: `env-backup.key can be read by other users: refused` | the key file's mode was changed | `chmod 600 ~/.chronos/env-backup.key` |
| env backup: `env-backup.key is damaged` | the key file was edited or cut short | `chronos env backup --new-passphrase` (the old file is moved aside, not deleted) |
| env backup: `this device has no backup key yet` (also in the engine log) | auto-backup is on, but this device never made a backup | `chronos env backup` once (asks the passphrase) |
| env backup: `Nothing to back up: … has no settings` | no `.env` here yet | `chronos setup`, or `chronos env restore` from Drive |
| env backup or restore: `Drive did not answer within N s while …` | slow or no connection; nothing on Drive was replaced | check the connection, then run the command again |
| env backup or restore: `your Drive sign-in for rclone expired` | Google token revoked or expired | `rclone config reconnect gdrive:` and sign in once |
| env backup or restore: `no connection to Google Drive right now: try again when online` | offline | try again when online (the engine retries by itself when auto-backup is on) |
| env backup or restore: `Google limited the requests for a moment` | Drive's request limit | try again in a minute |
| env backup or restore: `rclone lsjson gave an answer that is not JSON` | a very old rclone | `pkg upgrade rclone` (phone) or update rclone (laptop) |
| env backup or restore: `Drive not linked` or `rclone is not installed` | no rclone remote named gdrive on this device | `pkg install rclone`, then `rclone config` (a remote named gdrive) |
| engine log: `env backup: not saved: … Tries again in N min` | the reason is named in the line | fix that reason (rows above); the engine retries by itself, or `chronos env backup` now |
| engine log: `env backup: skipped this time: …` | an unexpected error in the automatic backup (the engine keeps running) | `chronos env backup` to see it in full; `chronos verify-real` (env-backup) |
| restore: `No env backups in gdrive:… yet` | no device has backed up to that folder | on the device that has your `.env`: `chronos env backup`; check `CHRONOS_DRIVE_BACKUP_FOLDER` is the same on both |
| restore: `no backup named …` | the name after `--from` matches none | `chronos env restore --list`, then `--from` one of the names shown (the 4-character code is enough) |
| restore: `no backup for this device (…)` | this device never backed up and there is no `common.env.enc` | `chronos env restore --from <device>`; or on that device `chronos env backup --common` |
| restore: `… was made on another device (…), not this one (…): refused` | a file was copied or renamed to this device's name on Drive | `chronos env restore --from <that device>` if you want its settings; `chronos env backup` here makes this device's own |
| restore: `… was made on …, not … (renamed or copied): refused` | the file under that name belongs to another device | on the device named: `chronos env backup`; then `chronos env restore --from <it>` |
| restore: `common.env.enc is not a shared-settings backup` | a device file was copied over `common.env.enc` | `chronos env backup --common` on a device you trust |
| restore: `wrong passphrase for …` | not the passphrase that backup was made with | type the one chosen at its first `chronos env backup`; skip the shared file with `--no-common` if only that one differs |
| restore: `… was changed after it was made (its check failed): refused, nothing written` | the file on Drive was altered or damaged (the GCM tag does not match) | `chronos env restore --prev` (the copy before the last backup), or `chronos env backup` again on the device it belongs to |
| restore: `… is not a Chronos env backup` | a different file with that name is in the folder | move it out of the backup folder on Drive; then `chronos env backup` on its device |
| restore: `Not written: type YES in capitals` | `yes` was typed in lower case | `chronos env restore` again and type `YES` |
| restore: `not written: KEY (contains a newline, quote or backtick)` | that value cannot be written into a `.env` safely | set it by hand: `chronos set KEY` |
| `chronos env … asks the passphrase at a hidden prompt: run it in a terminal` | run from a script or without a terminal | run it in Termux or a terminal |
| verify-real: `env-backup` `differs from the live .env (names only)` | the `.env` changed after the last backup (auto-backup off, or the change is under a minute old) | `chronos env backup`, or `chronos env backup --auto on` |
| verify-real: `env-backup` `… is not on Drive (backed up …)` | the file was moved or deleted on Drive, or `CHRONOS_DRIVE_BACKUP_FOLDER` changed | `chronos env backup` |
| verify-real: `env-backup` `made with another passphrase than the key on this device` | another device (or `--new-passphrase`) wrote this device's file | `chronos env backup` here |
| doctor: `ENV BACKUP` `the .env changed since` | a change not backed up yet | wait a minute with auto-backup on, or `chronos env backup` |
| doctor: `rclone … not installed` | no Drive key pull on update | `pkg install rclone`, then `rclone config` (a remote named gdrive) |
| doctor: `Node.js … older than 18` | old Node | `pkg install nodejs-lts` |
| verify-real: `phone-watchdog` `job 4242 is not scheduled` | the job was never scheduled, or was cancelled | `chronos phone` |
| verify-real: `phone-notify` `no answer in 15 s` | Termux:API missing or not allowed | fix Termux:API as above, then `chronos verify-real` |
| phone: `termux-wake-lock gave no answer in 10 s` | Termux started in the background, not from its icon | open Termux once from its icon, then `chronos phone` |
| `Code integrity check failed` | code differs from its seal | reinstall the release, or `chronos unlock` → change → `chronos seal` if deliberate |
| Foreign files reported by `chronos doctor` | files from another project in the Chronos folder | move them out (do not delete without checking what they are) |
| No routes approved for hours | real market: gaps closed or below your floor | read "blocked by" and `chronos research`; lower a limit only deliberately |
| Broken pools are taking the quotes | the best route loses ~100% of its size: a drained pool with a fake price, not the market | `chronos update` (2.9.6 leaves pools more than 20% from the oracle out of routing) |
| Engine keeps crashing (safe mode) | an error stops the engine again and again | `chronos assist` shows the recorded cause; fix it, then `chronos service restart` |
| Node unreachable or timing out | the provider is down, slow, or the network dropped | automatic: reference check, re-initialise, switch node, back off; you: check your provider, add `ARB_RPC_URL_2` |
| Node rate-limited (HTTP 429) | too many requests for your provider plan | automatic: lower load, back off, pause fast lane, switch node; you: raise the plan or add a node |
| Node behind the chain | your node's block is well behind Arbitrum's public endpoint | automatic: switch node, re-initialise; you: change provider |
| Many quotes failing | node trouble or a pool that changed | automatic: lower load, switch node, rediscover pools; you: `chronos doctor` |
| No executable venue passed its check | a venue address changed or the node is wrong | automatic: reference check, re-initialise, switch node; you: `chronos audit` |
| Aave reports no flash-loanable asset | node trouble or Aave paused | automatic: reference check, re-initialise, switch node; the engine stays in shadow |
| Websocket feed down | the websocket provider dropped or the url is wrong | automatic: reconnect, then fall back to timed re-checks; you: `chronos set ARBITRUM_WSS_URL` |
| Portal sync backlog | the device cannot reach the portal or is not approved | automatic: push the queue; you: `chronos device`, approve in the portal |
| Disk full or state cannot be written | the device ran out of space | automatic: rotate large engine logs; you: free space |
| Trades reverting | the market moved between simulation and inclusion | automatic: stop sending for an hour (shadow continues); the profit guard also returns to shadow |
| Nonce errors | another program sends from the executor address | automatic: re-initialise; you: use the executor address for Chronos only |
| Executor out of gas | the executor's ETH ran low | you: send ETH on Arbitrum to the executor (`chronos deploy` tops it up) |
| State file failed its signature check | something other than the engine wrote its state file | you: check the device, then `chronos service restart` |
| Policy check failing | a policy from your baseline is not met | you: `chronos doctor` lists it and its fix |
| Settings missing | required settings are not in `.env` | `chronos setup`, then `chronos doctor` |
| No RPC node answers as Arbitrum One | url wrong, provider down, or not chain 42161 | check the url in `chronos setup`; add a second node (`ARB_RPC_URL_2`) |
| Device not approved yet | the pairing code has not been approved in the portal | portal → Devices → approve the code `chronos device` shows |
| Engine not running | service stopped or never installed | `chronos service install` (first time) or `chronos service start` |
| Last scan failed | node, quote or settings error shown in the message | read the message; `chronos doctor`; the watchdog restarts a stalled engine |
| No websocket feed | no `wss://` url set, so re-checks run on a timer | `chronos set ARBITRUM_WSS_URL` (hidden prompt, tested live) |
| No executor yet | the Cloud KMS signing key is not set up | run `cloud/gcp-setup.sh` in Cloud Shell, then `chronos set CHRONOS_EXECUTOR_ADDRESS` and `CHRONOS_EXECUTOR_KMS_KEY` |
| Contract not deployed | `CHRONOS_FLASH_ARB_ADDRESS` is not set | `chronos deploy` (costs shown, type YES) |
| Profit wallets not set | `TAX_RESERVE_VAULT` or `PAYOUT_WALLET_ADDRESS` missing | `chronos set TAX_RESERVE_VAULT 0x…` and `chronos set PAYOUT_WALLET_ADDRESS 0x…` |

## Database: one-time SQL for 2.9.7
Run once in the Supabase SQL editor (project qpjbikkfkpzywyzanrgv). It lets the VP's audits into `reports` and removes
the default public grants on the new tables and views (row-level security already hides every row; this closes the
grants too):

```sql
alter table public.reports drop constraint if exists reports_kind_check;
alter table public.reports add constraint reports_kind_check check (kind = any (array['daily-report','alert','build-request','audit']));
revoke all on public.chain_trades, public.pool_moves, public.competitors, public.venue_usage, public.chain_policies, public.chain_indicators, public.chain_numbers from anon, authenticated;
grant select on public.chain_trades, public.pool_moves, public.competitors, public.venue_usage, public.chain_policies, public.chain_indicators, public.chain_numbers to authenticated;
revoke all on function public.chronos_pool_moves_broadcast(), public.chronos_prune_moves() from public, anon, authenticated;
```

## Rollback

The installer only moves forward to newer releases, so a rollback is done by hand. Your `.env` (in the workspace
folder) is untouched; `data/` is copied across.

```sh
cd ~/workspaces/chronos-master-workspace
chronos service stop
mv chronos-console chronos-console.prev
tar xzf /sdcard/Download/chronos-console-<previous version>.tgz
cp -r chronos-console.prev/data chronos-console/
(cd chronos-console && sh install.sh)
chronos service start && chronos doctor
```

The contract is unaffected by engine rollbacks. To stop all sends immediately without touching the engine, run
`chronos set CHRONOS_MODE shadow`, or pause the contract from the owner wallet.

## Incident response

| Incident | Do now | Then |
| --- | --- | --- |
| A secret was exposed (chat, screenshot, shared file) | rotate it at the provider; set the new value with `chronos set KEY` | check the provider's usage log; restrict the file's sharing |
| Executor key suspected compromised | disable the KMS key version in Google Cloud; `chronos set CHRONOS_MODE shadow` | remove the operator with `setOperator(executor, false)` from the owner wallet; create a new key |
| Repeated reverts | the profit guard returns the engine to SHADOW after losses; confirm in the portal | read the shadow failures; adjust limits only after understanding them |
| Unknown device in the portal | Deny or Revoke it | review approved devices; only approved devices receive releases |
| Funds left in the contract | `chronos payout` | verify the receipts in the portal |

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · **Operations** · [Security](SECURITY.md) · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
