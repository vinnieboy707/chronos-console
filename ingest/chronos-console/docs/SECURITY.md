# Security

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · **Security** · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.10.1**.
<!-- /GENERATED:version -->

## Principles

1. **Fail closed.** A missing price, failed node, wrong chain, stale quote or unreadable contract means no send.
2. **Nothing invented.** Every number acted on comes from the chain or your settings. Simulations only choose between
   routes and prove your contract's exact call before a send.
3. **Gated autonomy.** Routine work runs on its own. Keys, limits, contract code and moving funds need your approval.
4. **Least privilege.** Each part holds only what it needs: the engine holds a key name, not a key; devices hold only
   their own identity; the portal reads with your sign-in.

## Keys and custody

| Key | Held by | Used for | Never |
| --- | --- | --- | --- |
| Executor signing key | Google Cloud KMS (HSM, secp256k1) | signing LIVE sends | exported, written to disk, or seen by Chronos |
| Executor key on your phone (2.9.11, instead of KMS) | encrypted keystore `data/keystore/executor.json` (600); in memory only inside the key agent after `chronos executor unlock`; the agent answers only on a socket (600) in `~/.chronos/agent` (yours, 700; a too-deep home falls back to `chronos-agent-<uid>` in TMPDIR or `$PREFIX/tmp`), refused if that folder is a link, another user's, or open to others | signing trades: chain 42161, to your contract, `execute()` only, no ETH, ≤ 0.05 ETH worst-case gas, ≤ 30/min | in plaintext, in `.env`, in chat, in the settings bundle, in the engine's memory, or used for anything but a trade; never your owner key |
| Owner key | MetaMask (`--metamask` or `CHRONOS_OWNER_SIGNER=metamask`: you approve each transaction there; Chronos only receives the hash), or your encrypted owner keystore, or optionally your `.env` | deploy, contract setup, payout (after YES) | written by Chronos, logged, or sent anywhere; with MetaMask, never seen by Chronos at all |
| RPC and websocket urls | `.env` (mode 600) | reading the chain | logged, synced, packaged or shown |
| Device key (Ed25519) | `~/.chronos/device.key` (mode 600) | signing portal requests | shared between devices |
| Your `.env` backups on Drive | `gdrive:Chronos/devices/<device>.env.enc` and `common.env.enc` (`CHRONOS_DRIVE_BACKUP_FOLDER`), scrypt + AES-256-GCM with the header authenticated; the key derived from your passphrase in `~/.chronos/env-backup.key` (600, folder 700) on each device that backs up | restoring your settings on another or a new device (`chronos env restore`: the passphrase every time, key names only, YES before writing) | in plaintext on Drive, in logs, in Drive file names or the portal; private keys (never included); a value shown on screen; a file made on another device accepted under this device's name |
| Supabase publishable key | portal page | reading tables with your sign-in | sufficient on its own: every table is owner-only |

The phone executor is weaker than the HSM: while unlocked, the key is in the key agent's memory on a phone that runs
24/7. What limits the damage if the phone were compromised: the agent signs only trades to your contract (the contract
itself then enforces operator-only, allowlisted venues and the on-chain profit minimum), an operator can never
withdraw (only the owner can), and the most it can spend is the ETH you keep on the executor for gas. Keep that gas
small, and move to the Cloud KMS executor (`cloud/gcp-setup.sh`) when you can; then `chronos executor lock`.

## Devices and releases

- Each device creates its own Ed25519 key, shows a pairing code, and waits until you approve it in the portal.
- Requests are signed over `timestamp.body`; the server accepts a signature only within 60 seconds.
- Only devices you allowed to publish can publish a release. Approved devices download releases and verify the
  sha256 before installing. Revoking a device stops its access immediately.

## Data leaving a device

Only allowlisted tables and columns: heartbeats (status and scan figures), opportunities that passed every guardrail,
shadow-test results, executions from receipts, balances verified by a second source, and agent events. Never: urls,
keys, `.env` contents, call data or route internals. Your `.env` goes to your own Google Drive only encrypted (`chronos env backup`), never to the portal. The portal's database uses row-level security so only the owner
account can read or write.

## Your portal page and chronos chat
- The portal passcode stays on your device (`CHRONOS_PORTAL_PASSCODE`, `.env` mode 600). Your acting primary engine
  sends only a salted PBKDF2-SHA256 hash (310,000 rounds), device-signed, to the portal function.
- Sign-in compares in constant time. 5 wrong passcodes from one address, or 20 from anywhere, within 15 minutes lock
  sign-in for 15 minutes. Only a hash of each address is kept.
- The session is a random 256-bit token in a `__Host-` cookie (`HttpOnly; Secure; SameSite=Strict`, 2 hours). The
  server keeps only its SHA-256. A new passcode ends every session.
- The page loads no third-party script and carries no key. Its policy is `default-src 'none'`, scripts and styles by
  per-response nonce only, `connect-src 'self'` and `frame-ancestors 'none'`. Every POST needs the page's own header
  and a JSON body.
- Replies pass through `redact()` before they leave the engine. Approving in the portal sets only yes or no on an
  approval reference; the action stays on the engine, as before.
- `chronos chat` answers come back as files signed with this install's key, so another program cannot answer in your
  engine's name.

## Money

- The contract repays the loan and fee and enforces `minProfit` in the same transaction, or reverts. A revert costs
  only gas, capped per day by policy.
- Every live send is preceded by a fresh simulation of the exact call at the current block.
- Payouts move only verified holdings (confirmed by a second node or Blockscout), reserve 30% of net profit for taxes
  first (rounded up), and resume safely if interrupted.
- No price is hard coded or guessed: every token and ETH price is the Aave oracle's, checked against its Chainlink
  feed at each scan's block (stale, incomplete and fixed-price sources are refused), and an unknown gas cost or price
  is never counted as $0 ([PRICES.md](PRICES.md); the release gate's `prices` step enforces it).
- The words used for money, readiness and release state are defined once in [VOCABULARY.md](VOCABULARY.md), the
  vocabulary index of core terms (`test/vocabulary.test.cjs`).
- `chronos publish` refuses an archive carrying any `.env` variant (except `*.example`), `data/`, `node_modules/`, a
  log or a key file, before anything is uploaded (`lib/device.cjs` `archiveRefusals`).

## The VP's authority

Until the first verified profit the VP may change execution limits and a listed set of trading settings, each inside a
safe range ([Company](COMPANY.md#the-vp)); after it, limits only. It can never move funds except to your own wallets,
touch keys, exceed the gas and loss caps, switch off the profit guard, or run unsealed code.

## Automatic actions and the AI agent

- The engine's automatic resolutions are a fixed allowlist (see [Operations → Automatic
  resolution](OPERATIONS.md#automatic-resolution)). None touches keys, limits, deploys, code or funds.
- The AI agent can only choose an action from that allowlist that has not been tried for the incident; any other
  answer is refused and the incident is escalated to you. What it receives is redacted.
- `chronos assist --fix` runs only its listed terminal steps (wake lock, engine service start or install, device key)
  and verifies each.
- What the restart paths may run (each written by Chronos with absolute paths, nothing else): the phone watchdog
  (`~/.chronos/bin/chronos-watchdog.sh`, every 15 min) runs `pm2 pid`, `termux-wake-lock`, `pm2 resurrect`, and
  `pm2 start` of the engine's own config (`data/pm2.config.cjs`). The boot script (`~/.termux/boot/chronos-engine`)
  runs `termux-wake-lock`, `termux-job-scheduler` for that watchdog (job 4242), `pm2 pid`, `pm2 start` of the same config
  and `pm2 resurrect`. The Termux-open hook in `~/.bashrc` / `~/.zshrc` runs `pm2 pid`, `termux-wake-lock` and
  `pm2 resurrect`. Each step has a deadline, and none reads or touches keys, settings, code or funds. All three do nothing
  while `~/.chronos/engine.stopped` exists (`chronos service stop`). `pm2 resurrect` restores the process list you
  saved with PM2, so it can also start your other saved PM2 apps. The pinned notification's Status button runs
  `chronos service status` and posts it with `termux-notification`.
- The alert webhook accepts only https urls; payloads are redacted and can be signed with your secret.
- Your agent team ([Company → Your agent team](COMPANY.md#your-agent-team)) has read-only tools and `propose`, and
  nothing else. It has no tool that signs, sends, deploys, writes `.env` or edits code. Its file tools see only the
  shipped code and docs, and secrets reach it only as "set". Depth, count, tool inheritance, lifetime and its AI budget
  are limits in code. Any request for another tool is refused and logged.

## Code integrity

The installed code is sealed with SHA-256 hashes of every shipped file. The engine refuses to run, and deploy refuses
to send, if the code differs from its seal. Files that are not part of Chronos are reported. Packaging refuses stray
files (screenshots, logs, archives, env files).

## Known limits

- The MetaMask page is plain http on loopback (MetaMask Mobile allows nothing else without a certificate). Any
  program on the same device can reach loopback, so the page also needs its one-time secret, checks Host and Origin,
  refuses to start if another program holds its port on ::1, and can only ask: MetaMask signs nothing without your
  confirmation. It is never served on your Wi-Fi; between devices it goes through SSH
  ([Operations](OPERATIONS.md#engine-on-one-device-metamask-on-the-other)).
- The contract (`ChronosFlashArb`) is your own and **has not been externally audited**.
- Real Arbitrum mainnet behaviour, Cloud KMS signing and the Firebase deployment are verified on your device and in
  your cloud project, not in the build environment (see [Testing](TESTING.md#what-no-test-here-can-reach)).
- Android may stop Termux when the screen is off, or with its phantom process killer. `chronos phone` sets up the wake
  lock, the watchdog job and boot start, and `chronos doctor` names what only you can turn off (see [Operations](OPERATIONS.md#keeping-the-engine-running-on-your-phone)).

## Strict audit

`chronos audit --strict` (and the release gate's `strict` step) reads the code without running it or touching the
network, in about 12 seconds:

- **Strict lint** of `lib/ bin/ tui/ test/` and the server functions: undefined and unused names, `===` only, no
  implicit globals, no empty catch without a comment saying why, no `eval` / `new Function`, consistent returns,
  `require-await`, no redeclared built-ins or module imports, and no dropped promise from an async function in `lib/`.
- **TypeScript parse** of every server function.
- **Security checks:** a secret setting's value logged without `redact()`; a shell command built from a string; a
  plain `http://` address to a remote host; a node provider or `fetch` with no timeout (every provider outside
  start-up uses `chain.fixedProvider`, 45 s per request, never ethers' 5 minutes); `Math.random` near anything secret;
  SQL built by concatenation; and in `server/schema.sql`, every table with row-level security and no write for anon.

An exception is written where it applies, `// strict-allow: <rule> — <why>`, or, for a server function (whose bytes are
recorded as deployed), in `lib/strictaudit-allow.json`. An exception with no reason, or with nothing left to waive, fails
the audit.

## Reporting and rotation

Rotate any secret that appears outside your `.env`: in a chat, a screenshot, a shared document or a log. Restrict link
sharing on any file that holds keys.

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · **Security** · [Testing](TESTING.md) · [Releasing](RELEASING.md) · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
