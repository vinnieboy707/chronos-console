// PURPOSE: Walletbridge.test module or file in chronos-console.
'use strict';
// MetaMask signing (lib/walletbridge.cjs): the real page, driven in a real browser (Chromium) where available, with a
// stand-in wallet (window.ethereum, EIP-1193) that sends through a local chain set to Arbitrum One's chain id. The
// real counterpart is MetaMask itself on your device; your deployed contract's owner is then checked on the real chain
// (verify-real: contract-deployed).
const test = require('node:test');
const assert = require('node:assert');
const _path = require('path');
const _fs = require('fs');
const { ethers } = require('ethers');
const evm = require('./evm.cjs');
const B = require('../lib/walletbridge.cjs');
const D = require('../lib/deploy.cjs');

const PW = require('./browser.cjs'); // Playwright is optional: skips with the exact fix when the browser cannot start

const { bounded } = require('./bounded.cjs'); // a bridge step waits 15 minutes: every await here is bounded

async function chain() {
  const g = evm.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, miner: { blockGasLimit: '0x3B9ACA00' }, wallet: { deterministic: true, totalAccounts: 3, defaultBalance: 1000 } });
  const provider = new ethers.BrowserProvider(g, { chainId: 42161, name: 'arbitrum' });
  const accounts = await provider.send('eth_accounts', []);
  return { g, provider, account: ethers.getAddress(accounts[0]) };
}

// the stand-in wallet in the page: forwards the requests a dapp makes to MetaMask to the local chain (via the test)
const SHIM = `window.ethereum = { isMetaMask: true, _h: {}, on(e, f) { this._h[e] = f; },
  async request({ method, params }) {
    if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
    if (method === 'eth_chainId') return '0xa4b1';
    const r = await window.__wallet(method, params || []);
    if (r && r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
    return r.result; } };`;

async function withPage(b, fn) {
  const { g, provider, account } = await chain();
  const browser = await b.launch();
  const page = await browser.newPage();
  let reject = false; const sent = [];
  await page.exposeFunction('__wallet', async (method, params) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: [account.toLowerCase()] };
    if (method === 'eth_sendTransaction') {
      if (reject) return { error: { code: 4001, message: 'User rejected the request.' } };
      const tx = params[0]; sent.push(tx);
      return { result: await g.request({ method: 'eth_sendTransaction', params: [{ ...tx, from: account }] }) };
    }
    return { error: { code: -32601, message: 'unsupported ' + method } };
  });
  await page.addInitScript(SHIM);
  try { await fn({ page, provider, account, sent, setReject: (v) => { reject = v; } }); } finally { await browser.close(); }
}

test('MetaMask signing: the real page deploys contract v2.3 and sends a setup step; the account that approved owns it', async (t) => {
  const b = await PW.ready(); if (b.why) return t.skip(b.why);
  await withPage(b, async ({ page, provider, account, sent }) => {
    const bridge = B.startBridge({ log: () => {} }); await bounded(bridge.listening, 5000, 'the bridge to start listening');
    await page.goto(bridge.url);
    await page.click('#go');
    const { account: got } = await bounded(bridge.bridgeReady, 5000, 'the wallet to connect');
    assert.strictEqual(got, account, 'the account MetaMask connected');
    const signer = new B.MetaMaskSigner(bridge, provider, got);
    // the deploy, exactly as chronos deploy does it (same constructor arguments, a label shown on the page)
    const art = D.loadArtifact(D.ARTIFACT_V2);
    const aave = '0x794a61358D6845594F94dc1DB02A252b5b4814aD', vault = '0xBA12222222228d8Ba445958a75a0704d566BF2C8';
    const clicker = (async () => { for (let i = 0; i < 2; i++) { await page.waitForSelector('#step:not([hidden]) #send:not([disabled])', { timeout: 20000 }); await page.click('#send'); await page.waitForFunction(() => /Sent 0x/.test(document.getElementById('ss').textContent), null, { timeout: 20000 }); } })();
    const d = await D.deployContract(signer, art, aave, 8_000_000n, () => {}, vault, null, null);
    assert.ok(ethers.isAddress(d.address));
    assert.strictEqual(await page.textContent('#title'), 'Deploy ChronosFlashArbV2', 'the page told you what you approved');
    const arb = new ethers.Contract(d.address, art.abi, provider);
    assert.strictEqual(await arb.owner(), account, 'the MetaMask account owns the contract');
    // a setup step through the same page (setRouter), labelled
    const router = '0xE592427A0AEce92De3Edee1F18E0157C05861564';
    const done = await D.sendAll(signer, [{ id: 'router:uni', title: `setRouter(${router}, true)`, why: 'uniswap_v3 router', tx: D.txFor({ fn: 'setRouter', args: [router, true] }, d.address) }], [200000n], () => {});
    await clicker;
    assert.strictEqual(done.length, 1); assert.strictEqual(await arb.allowedRouters(router), true, 'the setup step is on chain');
    assert.strictEqual(sent.length, 2); assert.ok(!sent[0].to, 'the first was a deployment'); assert.ok(sent[0].gas, 'the gas limit Chronos priced was passed to MetaMask');
    bridge.finish('Done'); await page.waitForFunction(() => /Done/.test(document.getElementById('log').textContent), null, { timeout: 10000 });
    bridge.close();
  });
});

test('MetaMask signing: a rejection in MetaMask sends nothing and stops the run', async (t) => {
  const b = await PW.ready(); if (b.why) return t.skip(b.why);
  await withPage(b, async ({ page, provider, account, sent, setReject }) => {
    const bridge = B.startBridge({ log: () => {} }); await bounded(bridge.listening, 5000, 'the bridge to start listening');
    await page.goto(bridge.url); await page.click('#go'); await bounded(bridge.bridgeReady, 5000, 'the wallet to connect');
    setReject(true);
    const signer = new B.MetaMaskSigner(bridge, provider, account);
    const p = signer.sendTransaction({ to: account, value: 1n }).then(() => null, (e) => e); // caught at once: the rejection is the expected answer
    await page.waitForSelector('#step:not([hidden]) #send:not([disabled])', { timeout: 20000 }); await page.click('#send');
    const err = await bounded(p, 5000, 'the MetaMask rejection'); assert.ok(err instanceof Error); assert.match(err.message, /rejected in MetaMask: nothing was sent/);
    assert.strictEqual(sent.length, 0);
    bridge.close();
  });
});

test('the bridge refuses every request without its secret link, and every post that does not come from its own page', async () => {
  const bridge = B.startBridge({ log: () => {} }); await bounded(bridge.listening, 5000, 'the bridge to start listening');
  const base = new URL(bridge.url); const root = `${base.protocol}//${base.host}`;
  assert.strictEqual((await fetch(root + '/')).status, 404, 'no secret: nothing is served');
  assert.strictEqual((await fetch(root + '/' + 'a'.repeat(36) + '/next')).status, 404, 'a guessed secret: nothing');
  const page = await fetch(bridge.url); assert.strictEqual(page.status, 200);
  const html = await page.text(); assert.match(html, /Content-Security-Policy/); assert.ok(!/<script src=/.test(html), 'no outside scripts');
  const hello = (origin) => fetch(bridge.url + 'hello', { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify({ account: '0x' + '11'.repeat(20), chainId: 42161 }) });
  assert.strictEqual((await hello('https://evil.example')).status, 403, 'another website cannot connect a wallet');
  assert.strictEqual((await hello(null)).status, 403, 'a post without an origin is refused');
  const wrongChain = await fetch(bridge.url + 'hello', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ account: '0x' + '11'.repeat(20), chainId: 1 }) });
  assert.strictEqual(wrongChain.status, 400, 'a wallet on another chain is refused');
  // the protocol, as the page speaks it: connect, receive a step, answer with a hash
  assert.strictEqual((await hello(root)).status, 200);
  assert.strictEqual((await bounded(bridge.bridgeReady, 5000, 'the wallet to connect')).account, ethers.getAddress('0x' + '11'.repeat(20)));
  const p = bridge.request({ title: 'Test step', why: 'why', tx: { to: '0x' + '22'.repeat(20), data: '0x1234', value: 0n, gasLimit: 50000n } });
  const next = await (await fetch(bridge.url + 'next')).json();
  assert.strictEqual(next.title, 'Test step'); assert.strictEqual(next.tx.gas, '0xc350'); assert.strictEqual(next.tx.data, '0x1234');
  await fetch(bridge.url + 'result', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ id: next.id, hash: '0x' + 'ab'.repeat(32) }) });
  assert.strictEqual(await bounded(p, 5000, 'the step hash'), '0x' + 'ab'.repeat(32));
  // the wallet switches account mid-run: whatever is waiting is refused
  const q = bridge.request({ title: 'Second', tx: { to: '0x' + '22'.repeat(20) } }).then(() => { throw new Error('should have been refused'); }, (e) => { throw e; });
  q.catch(() => { /* handled below; this only stops an early rejection from being unhandled */ });
  await fetch(bridge.url + 'event', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ kind: 'accountsChanged', account: '0x' + '33'.repeat(20) }) });
  const t0 = Date.now();
  await assert.rejects(bounded(q, 2000, 'a step waiting when the account switched'), /account changed/);
  assert.ok(Date.now() - t0 < 2000, 'refused at once, not left to the 15-minute bridge timeout');
  bridge.close();
});

test('the MetaMask signer refuses a transaction that differs from the one Chronos prepared', async () => {
  const account = ethers.getAddress('0x' + '11'.repeat(20)); const to = '0x' + '22'.repeat(20);
  const fakeBridge = { request: async () => '0x' + 'cd'.repeat(32) };
  const provider = { getTransaction: async () => ({ from: account, to: '0x' + '99'.repeat(20), data: '0x' }) };
  const s = new B.MetaMaskSigner(fakeBridge, provider, account);
  await assert.rejects(s.sendTransaction({ to, data: '0x' }), /went to/);
  const p2 = { getTransaction: async () => ({ from: '0x' + '44'.repeat(20), to, data: '0x' }) };
  const s2 = new B.MetaMaskSigner(fakeBridge, p2, account);
  await assert.rejects(s2.sendTransaction({ to, data: '0x' }), /was sent from/);
});

test('the MetaMask signer refuses a different ETH value or data, names the check, and accepts exactly what Chronos prepared', async () => {
  const account = ethers.getAddress('0x' + '11'.repeat(20)); const to = ethers.getAddress('0x' + '22'.repeat(20));
  const hash = '0x' + 'cd'.repeat(32); const finished = [];
  const fakeBridge = { request: async () => hash, finish: (m) => finished.push(m) };
  const send = (sent, tx) => new B.MetaMaskSigner(fakeBridge, { getTransaction: async () => ({ from: account, to, ...sent }) }, account).sendTransaction({ to, ...tx });
  // value check: same account, destination and data, but MetaMask sent another ETH value (more, or less)
  await assert.rejects(send({ data: '0x', value: 5n }, { data: '0x', value: 0n }), /^Error: value check: 0x(cd){32} sends 5 wei, not the 0 wei Chronos prepared$/);
  await assert.rejects(send({ data: '0x', value: 1n }, { data: '0x', value: 2n }), /value check: .* sends 1 wei, not the 2 wei Chronos prepared/);
  await assert.rejects(send({ data: '0x', value: 1n }, { data: '0x' }), /value check: .* sends 1 wei, not the 0 wei/, 'no value prepared means 0 wei');
  // a node that reports no value cannot confirm it: refused, not taken as 0
  await assert.rejects(send({ data: '0x' }, { data: '0x', value: 0n }), /value check: your node returned no ETH value/);
  // data check: a plain transfer must not become a contract call, and a call must carry exactly the prepared data
  await assert.rejects(send({ data: '0xa9059cbb' + '00'.repeat(64), value: 1n }, { value: 1n }), /data check: .* sent 0xa9059cbb… \(68 bytes\), prepared 0x \(0 bytes\)/);
  await assert.rejects(send({ data: '0x12345678', value: 0n }, { data: '0x12345679', value: 0n }), /data check: .*different data/);
  await assert.rejects(send({ value: 0n }, { data: '0x12345678', value: 0n }), /data check: your node returned no data/);
  assert.strictEqual(finished.length, 7, 'every refusal also ends the bridge');
  assert.match(finished[0], /^value check: .* Chronos stopped: nothing after it is sent\.$/);
  // exactly what was prepared is accepted (a refusal-only signer would block every payout)
  assert.strictEqual((await send({ data: '0x', value: 7n }, { data: '0x', value: 7n })).value, 7n, 'the value it prepared is accepted');
  assert.strictEqual((await send({ data: '0x', value: 7n }, { value: '0x7' })).value, 7n, 'a value prepared as hex is the same value');
  assert.strictEqual((await send({ data: '0xABCDEF01', value: 0n }, { data: '0xabcdef01' })).data, '0xABCDEF01', 'data compared without regard to hex case');
  assert.strictEqual(finished.length, 7, 'an accepted transaction does not end the bridge');
});

test('after a value mismatch the bridge itself refuses every later step and tells the page why', async () => {
  const bridge = B.startBridge({ log: () => {} }); await bounded(bridge.listening, 5000, 'the bridge to start listening');
  const base = new URL(bridge.url); const root = `${base.protocol}//${base.host}`;
  const post = (p, b) => fetch(bridge.url + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify(b) });
  const account = ethers.getAddress('0x' + '11'.repeat(20)); const to = ethers.getAddress('0x' + '22'.repeat(20)); const hash = '0x' + 'ef'.repeat(32);
  assert.strictEqual((await post('hello', { account, chainId: 42161 })).status, 200);
  await bounded(bridge.bridgeReady, 5000, 'the wallet to connect');
  // the node sees the transaction MetaMask sent: 1 ETH instead of the 0 Chronos prepared
  const provider = { getTransaction: async (h) => (h === hash ? { from: account, to, data: '0x', value: 10n ** 18n } : null) };
  try {
    const p = new B.MetaMaskSigner(bridge, provider, account).label('Withdraw', 'payout step 1 of 1').sendTransaction({ to, data: '0x', value: 0n }).then(() => null, (e) => e);
    const next = await (await fetch(bridge.url + 'next')).json();
    assert.strictEqual(next.title, 'Withdraw'); assert.strictEqual(next.tx.value, '0x0', 'the page was asked for 0 wei');
    await post('result', { id: next.id, hash });
    const err = await bounded(p, 5000, 'the value check');
    assert.ok(err instanceof Error); assert.match(err.message, /^value check: .* sends 1000000000000000000 wei, not the 0 wei Chronos prepared$/);
    const after = await (await fetch(bridge.url + 'next')).json();
    assert.strictEqual(after.done, true); assert.match(after.message, /value check: .* Chronos stopped: nothing after it is sent\./, 'the page shows why it stopped');
    const later = bridge.request({ title: 'Transfer', tx: { to, value: 0n } });
    await assert.rejects(bounded(later, 2000, 'a later step'), /value check: .* Chronos stopped/);
  } finally { bridge.close(); }
});

// Without a browser (the tests above skip where Chromium cannot start): the same bridge protocol the page speaks, with
// the transactions sent on a local chain, so the sender, destination, data and value checks run on real transactions.
async function headlessPage(bridge, g, account, tamper = (tx) => tx) {
  const base = new URL(bridge.url); const root = `${base.protocol}//${base.host}`;
  const post = (p, b) => fetch(bridge.url + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify(b) });
  assert.strictEqual((await post('hello', { account, chainId: 42161 })).status, 200);
  await bounded(bridge.bridgeReady, 5000, 'the wallet to connect');
  let stop = false; const sent = [];
  let failed = null; // an error in the stand-in page is kept and raised by end(), never left unhandled
  const loop = (async () => {
    let last = null;
    while (!stop) {
      const r = await (await fetch(bridge.url + 'next')).json();
      if (r.done) return;
      if (!r.id || r.id === last) { await new Promise((z) => setTimeout(z, 50)); continue; }
      last = r.id; const tx = tamper({ ...r.tx, from: account }); sent.push(tx);
      await post('result', { id: r.id, hash: await g.request({ method: 'eth_sendTransaction', params: [tx] }) });
    }
  })().catch((e) => { failed = e; });
  return { sent, end: async () => { stop = true; await bounded(loop, 5000, 'the stand-in page to stop'); if (failed) throw failed; } };
}

test('without a browser: a real deploy, a setup step and an ETH transfer pass the checks on a local chain; a changed value is refused', async () => {
  const { g, provider, account } = await chain();
  const bridge = B.startBridge({ log: () => {} }); await bounded(bridge.listening, 5000, 'the bridge to start listening');
  const page = await headlessPage(bridge, g, account);
  const dest = ethers.Wallet.createRandom().address;
  try {
    const signer = new B.MetaMaskSigner(bridge, provider, account);
    const art = D.loadArtifact(D.ARTIFACT_V2);
    const deploying = D.deployContract(signer, art, '0x794a61358D6845594F94dc1DB02A252b5b4814aD', 8_000_000n, () => {}, '0xBA12222222228d8Ba445958a75a0704d566BF2C8', null, null);
    const d = await bounded(deploying, 20000, 'the deploy');
    assert.strictEqual(await new ethers.Contract(d.address, art.abi, provider).owner(), account, 'the account that approved owns it');
    const router = '0xE592427A0AEce92De3Edee1F18E0157C05861564';
    const setup = D.sendAll(signer, [{ id: 'router:uni', title: 'setRouter', why: 'test', tx: D.txFor({ fn: 'setRouter', args: [router, true] }, d.address) }], [200000n], () => {});
    await bounded(setup, 20000, 'the setup step');
    const r = await bounded(signer.sendTransaction({ to: dest, value: 12345n }), 20000, 'an ETH transfer');
    assert.strictEqual(r.value, 12345n); await r.wait(); assert.strictEqual(await provider.getBalance(dest), 12345n, 'the prepared value arrived, no more');
    assert.strictEqual(page.sent.length, 3);
  } finally { await page.end(); bridge.close(); } // a failed assertion must not leave the stand-in page polling

  // the same, with a wallet that sends 1 wei more than Chronos prepared: refused by the value check, and the bridge stops
  const bridge2 = B.startBridge({ log: () => {} }); await bounded(bridge2.listening, 5000, 'the bridge to start listening');
  const bad = await headlessPage(bridge2, g, account, (tx) => ({ ...tx, value: '0x' + (BigInt(tx.value) + 1n).toString(16) }));
  try {
    const s2 = new B.MetaMaskSigner(bridge2, provider, account);
    await assert.rejects(bounded(s2.sendTransaction({ to: dest, value: 100n }), 20000, 'the tampered transfer'), /^Error: value check: 0x[0-9a-f]{64} sends 101 wei, not the 100 wei Chronos prepared$/);
    await assert.rejects(bounded(s2.sendTransaction({ to: dest, value: 100n }), 2000, 'a later step'), /value check: .* Chronos stopped: nothing after it is sent/);
    assert.strictEqual(bad.sent.length, 1, 'nothing after the refused one reached the wallet');
  } finally { await bad.end(); bridge2.close(); }
});
