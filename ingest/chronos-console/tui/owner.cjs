'use strict';
// The owner wallet for an action you start (deploy, venue settings, operator, payouts): MetaMask when you ask for it
// (--metamask, or CHRONOS_OWNER_SIGNER=metamask: you approve every transaction in MetaMask; the key never leaves it,
// lib/walletbridge.cjs), else your encrypted keystore (passphrase, three tries), else a key you keep in .env, else
// typed hidden for this run only. Never written in
// plaintext, never printed; after a typed key, it offers to keep it encrypted so you are not asked again.
// With MetaMask, the connected account must be your contract's owner() on Arbitrum One (read on chain) before anything
// is prepared. chronos owner status shows who owns your contract; chronos owner connect tests MetaMask end to end
// (connect, chain, owner check) and sends nothing.
const KS = require('../lib/keystore.cjs');

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const OWNER_ABI = ['function owner() view returns (address)'];

/** owner() of the contract on chain, or null when there is no contract at that address */
async function readOwner(provider, contract) {
  const { ethers } = require('ethers');
  if ((await provider.getCode(contract)) === '0x') return null;
  return ethers.getAddress(await new ethers.Contract(contract, OWNER_ABI, provider).owner());
}

/**
 * The check MetaMask's account must pass before anything is prepared: → async (account) → null (may sign) or why not.
 * No contract yet (a first deploy): any account may sign, it becomes the owner. A contract address without code, or
 * owner() unreadable: refused (fail closed).
 */
function ownerCheck(provider, contract) {
  return async (account) => {
    if (!contract) return null;
    const { ethers } = require('ethers');
    let o;
    try { o = await readOwner(provider, contract); } catch (e) { return `could not read owner() of your contract ${contract} on Arbitrum One (${String(e.shortMessage || e.message).slice(0, 100)}): nothing was sent. Check your node (chronos doctor), then connect again`; }
    if (o === null) return `there is no contract at ${contract} (CHRONOS_FLASH_ARB_ADDRESS) on Arbitrum One: nothing was sent. Fix the address (chronos set CHRONOS_FLASH_ARB_ADDRESS) first`;
    if (o !== ethers.getAddress(account)) return `MetaMask account ${ethers.getAddress(account)} is not the owner of your contract ${contract}: its owner() on Arbitrum One is ${o}. In MetaMask, switch to ${o}, then press Connect again. Nothing was sent`;
    return null;
  };
}

/** the port the MetaMask page listens on: CHRONOS_WALLET_BRIDGE_PORT (fixed, e.g. for an SSH tunnel) or any free one */
function bridgePort(get) {
  const v = String(get('CHRONOS_WALLET_BRIDGE_PORT') || '').trim();
  if (!v) return { port: 0 };
  const n = Number(v);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? { port: n } : { error: `CHRONOS_WALLET_BRIDGE_PORT must be a whole number from 1024 to 65535 (it is "${v.slice(0, 20)}"): nothing was sent` };
}

// Termux commands, each bounded (whole process group killed at the deadline): without the Termux:API app,
// termux-clipboard-set never returns, and hung children pile up until Android kills Termux (lib/notify.cjs)
const ok = (r) => !!(r && !r.error && !r.timedOut && r.code === 0 && !/Error|not found|unable/i.test(String(r.stderr || '') + String(r.stdout || '')));
/**
 * On a phone: put the link on the clipboard (Termux:API) and hand it to the MetaMask app (package io.metamask, which
 * opens http links in its own Browser) with Android's activity manager. → { opened, copied }. run/onPath for tests.
 */
async function handToMetaMaskApp(url, { run, onPath } = {}) {
  const N = require('../lib/notify.cjs'); run = run || N.runBounded; onPath = onPath || N.onPath;
  let copied = false, opened = false;
  try { const b = onPath('termux-clipboard-set'); if (b) copied = ok(await run(b, [url], { timeoutMs: 3000 })); } catch (_) { copied = false; }
  try { const am = onPath('am'); if (am) opened = ok(await run(am, ['start', '-a', 'android.intent.action.VIEW', '-d', url, '-p', 'io.metamask'], { timeoutMs: 5000 })); } catch (_) { opened = false; }
  return { opened, copied };
}
/** empty the clipboard once MetaMask connected (no text argument: it reads an empty stdin) */
async function clearClipboard({ run, onPath } = {}) {
  const N = require('../lib/notify.cjs'); run = run || N.runBounded; onPath = onPath || N.onPath;
  try { const b = onPath('termux-clipboard-set'); if (b) await run(b, [], { timeoutMs: 3000 }); } catch (_) { /* Termux:API not installed */ }
}

/** MetaMask as the owner wallet → { wallet, from: 'metamask', bridge, account } or null. d as ownerWallet, plus contract */
async function metamaskWallet(d) {
  const B = require('../lib/walletbridge.cjs'); const { get, provider, log } = d;
  const { ethers } = require('ethers');
  const raw = d.contract !== undefined ? d.contract : get('CHRONOS_FLASH_ARB_ADDRESS');
  const contract = ADDR.test(raw || '') ? ethers.getAddress(String(raw).toLowerCase()) : null;
  const bp = bridgePort(get); if (bp.error) { log(bp.error); return null; }
  const bridge = B.startBridge({ log, port: bp.port, checkAccount: ownerCheck(provider, contract), timeoutMs: d.timeoutMs });
  try { await bridge.listening; } catch (e) { log(`The MetaMask page could not start: ${e.code === 'EADDRINUSE' ? `port ${bp.port} is in use (another chronos run?). Close it, or change CHRONOS_WALLET_BRIDGE_PORT` : e.message}. Nothing was sent.`); return null; }
  const who = contract ? `the owner of your contract ${contract}` : 'the account that will own the new contract';
  const phone = d.termux !== undefined ? d.termux : !!process.env.TERMUX_VERSION;
  if (phone) {
    // on a phone the browser with MetaMask is MetaMask's own (Chrome has no MetaMask): hand the link to the app
    const h = await (d.handToApp || handToMetaMaskApp)(bridge.url);
    log(`\nOn this phone: ${h.opened ? 'MetaMask was asked to open the link in its Browser.' : 'open the MetaMask app, tap Explore, then its Browser.'} If the page is not open, paste this link into MetaMask's address bar${h.copied ? ' (it is on your clipboard)' : ' (install Termux:API to have it copied: pkg install termux-api)'}, exactly as written, starting with http://localhost:\n  ${bridge.url}\nIt works only on this phone and only for this run. Connect with ${who}, and approve each transaction in MetaMask. Waiting for MetaMask…`);
  } else {
    log(`\nOpen this link in the browser where the MetaMask extension is installed, on THIS computer (it works only here and only for this run):\n  ${bridge.url}\nConnect with ${who}, and approve each transaction in MetaMask. Waiting for MetaMask…`);
    if (d.openBrowser !== false) B.openBrowser(bridge.url);
  }
  let account; try { ({ account } = await bridge.ready); } catch (e) { log(e.message); bridge.close(); return null; }
  if (phone) await (d.clearClipboard || clearClipboard)();
  return { wallet: new B.MetaMaskSigner(bridge, provider, account), from: 'metamask', bridge, account };
}

/** → { wallet, from } or null (cancelled / not valid). d: { P, get, provider, dataDir, log, signingKeys, offerSave, contract? } */
async function ownerWallet(d) {
  const { ethers } = require('ethers'); const { P, get, provider, dataDir, log } = d;
  if (d.metamask || String(get('CHRONOS_OWNER_SIGNER') || '').toLowerCase() === 'metamask') return metamaskWallet(d);
  const addr = KS.ownerAddress(dataDir);
  if (addr) {
    for (let i = 0; i < 3; i++) {
      const pass = await P.secret(`Passphrase for your owner keystore (${addr.slice(0, 6)}…${addr.slice(-4)})`, 'hidden · the key stays encrypted on this device');
      if (!pass) { log('Cancelled.'); return null; }
      try { return { wallet: await KS.unlockOwner(dataDir, pass, provider), from: 'keystore' }; } catch (_) { log('That passphrase does not open the keystore.'); }
    }
    log('Three wrong passphrases: nothing was sent.'); return null;
  }
  for (const k of d.signingKeys) { const x = get(k); if (x) { try { return { wallet: new ethers.Wallet(x.startsWith('0x') ? x : '0x' + x, provider), from: k }; } catch (_) { log(`${k} in your .env is not a valid private key.`); return null; } } }
  let key = await P.secret('Owner wallet private key (hidden; used for this run only)', d.hint || 'the wallet that owns the contract');
  if (!key) { log('Cancelled.'); return null; }
  let wallet; try { wallet = new ethers.Wallet(key.startsWith('0x') ? key : '0x' + key, provider); } catch (_) { log('That is not a valid private key. Nothing was sent.'); return null; }
  if (d.offerSave !== false && P.confirm && (await P.confirm('Keep this key encrypted on this device so next time you only type a passphrase?'))) {
    const p1 = await P.secret(`New passphrase (at least ${KS.MIN_PASS} characters; a few words is best)`, 'hidden');
    const p2 = p1 ? await P.secret('Same passphrase again', 'hidden') : null;
    if (p1 && p1 === p2 && !KS.passOk(p1)) { const a = await KS.saveOwner(dataDir, key, p1); log(`  ✓ owner key kept encrypted (keystore for ${a}); next time: your passphrase`); }
    else log('  not kept: ' + (p1 !== p2 ? 'the two passphrases differ' : KS.passOk(p1 || '') || 'cancelled'));
  }
  key = null;
  return { wallet, from: 'typed' };
}

/** `chronos owner status`: who owns your contract on Arbitrum One, and how owner actions are signed here. Read-only. */
async function ownerStatus(d) {
  const { ethers } = require('ethers'); const { get, log } = d;
  const mode = String(get('CHRONOS_OWNER_SIGNER') || '').toLowerCase() === 'metamask' ? 'metamask' : 'keystore';
  const ks = KS.ownerAddress(d.dataDir);
  const raw = get('CHRONOS_FLASH_ARB_ADDRESS'); const contract = ADDR.test(raw || '') ? ethers.getAddress(String(raw).toLowerCase()) : null;
  log(`Owner actions are signed with: ${mode === 'metamask' ? 'MetaMask (CHRONOS_OWNER_SIGNER=metamask)' : `your owner keystore${ks ? ` (${ks})` : ' (none here yet: chronos owner save, or use MetaMask with --metamask)'}`}`);
  if (!contract) { log('No contract yet (CHRONOS_FLASH_ARB_ADDRESS is not set): the account you deploy with becomes its owner (chronos deploy --metamask).'); return 0; }
  let o; try { o = await readOwner(await d.provider(), contract); } catch (e) { log(`✗ could not read owner() of ${contract} on Arbitrum One: ${String(e.shortMessage || e.message).slice(0, 120)}`); return 1; }
  if (o === null) { log(`✗ there is no contract at ${contract} on Arbitrum One: fix CHRONOS_FLASH_ARB_ADDRESS`); return 1; }
  log(`Contract ${contract} · owner() on Arbitrum One: ${o}`);
  if (mode === 'metamask') log(`  → in MetaMask, use account ${o}. Test it without sending anything: chronos owner connect`);
  else if (ks && ks !== o) { log(`  ✗ your keystore here is ${ks}, not the owner: deploy and payouts with it would be refused. Use MetaMask (--metamask) or chronos owner save with the owner's key`); return 1; }
  else if (ks) log('  ✓ your keystore here is the owner');
  return 0;
}

/** `chronos owner connect`: open the MetaMask page, connect, check chain and owner on chain, send nothing. */
async function ownerConnect(d) {
  const ow = await metamaskWallet(d);
  if (!ow) { d.log('✗ MetaMask connection test failed: nothing was sent.'); return 1; }
  d.log(`✓ MetaMask works for owner actions: ${ow.account} on Arbitrum One${(d.get('CHRONOS_FLASH_ARB_ADDRESS') || '') ? ' is your contract\'s owner' : ''}. Nothing was sent.`);
  ow.bridge.finish('Connection test passed: MetaMask is connected as your owner on Arbitrum One. Nothing was sent. You can close this page.');
  await new Promise((z) => { setTimeout(z, d.lingerMs === undefined ? 3000 : d.lingerMs); });
  ow.bridge.close();
  return 0;
}

module.exports = { ownerWallet, metamaskWallet, ownerCheck, readOwner, ownerStatus, ownerConnect, bridgePort, handToMetaMaskApp, clearClipboard };
