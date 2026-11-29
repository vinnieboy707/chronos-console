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

