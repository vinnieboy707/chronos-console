'use strict';
/* global document, window -- the functions passed to page.evaluate / waitForFunction run inside the browser */
// MetaMask signing (lib/walletbridge.cjs, tui/owner.cjs): the real page, driven in a real browser (Chromium) where
// available, with a stand-in wallet (fakeWallet: EIP-1193 + EIP-6963, behaving as MetaMask documents it) that sends
// through a local chain set to Arbitrum One's chain id. The real counterpart is MetaMask itself on your phone and
// laptop (chronos owner connect); your contract's owner() is read on the real chain by verify-real (owner-wallet).
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const net = require('net');
const { ethers } = require('ethers');
const ganache = require('ganache');
const B = require('../lib/walletbridge.cjs');
const D = require('../lib/deploy.cjs');
const O = require('../tui/owner.cjs');

let chromium = null; try { ({ chromium } = require('playwright')); } catch (_) { chromium = null; }
const SKIP = chromium ? false : 'Playwright is not installed here (the protocol tests below still run)';
const AAVE = '0x794a61358D6845594F94dc1DB02A252b5b4814aD', VAULT = '0xBA12222222228d8Ba445958a75a0704d566BF2C8';

async function chain() {
  const g = ganache.provider({ logging: { quiet: true }, chain: { chainId: 42161, hardfork: 'shanghai' }, miner: { blockGasLimit: '0x3B9ACA00' }, wallet: { deterministic: true, totalAccounts: 3, defaultBalance: 1000 } });
  const provider = new ethers.BrowserProvider(g, { chainId: 42161, name: 'arbitrum' });
  const accounts = (await provider.send('eth_accounts', [])).map((a) => ethers.getAddress(a));
  return { g, provider, account: accounts[0], accounts };
}
/** contract v2.3 deployed on the local chain by `from`: the real bytecode, so owner() is the real function */
async function deployed(provider, from) {
  const art = D.loadArtifact(D.ARTIFACT_V2);
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, await provider.getSigner(from)).deploy(...D.ctorArgs(art, AAVE, { vault: VAULT }), { gasLimit: 8_000_000n });
  await c.waitForDeployment(); return ethers.getAddress(await c.getAddress());
}

/**
 * The stand-in for MetaMask in the page: each wallet is an EIP-1193 provider; those with rdns announce themselves
 * (EIP-6963), one may also be window.ethereum. Every request goes to the test (window.__wallet), which answers as
 * MetaMask does: accounts, chain switching (4902 nested in data.originalError, as MetaMask Mobile reports it), the
 * chainId check on eth_sendTransaction, 4001 when you reject.
 */
function fakeWallet(wallets) {
  return `(() => { const W = ${JSON.stringify(wallets)}; window.__p = {};
    for (const w of W) { const h = {};
      const p = { isMetaMask: !!w.isMetaMask, on(e, f) { (h[e] = h[e] || []).push(f); }, removeListener() {},
        async request({ method, params }) { const r = await window.__wallet(w.id, method, params || []);
          if (r && r.error) { const e = new Error(r.error.message); e.code = r.error.code; if (r.error.data) e.data = r.error.data; throw e; } return r.result; } };
      window.__p[w.id] = { p, emit: (e, v) => (h[e] || []).forEach((f) => f(v)) };
      if (w.injected) window.ethereum = p;
      if (w.rdns) { const ann = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: { uuid: w.id + '-uuid', name: w.name, icon: 'data:image/svg+xml,<svg/>', rdns: w.rdns }, provider: p }) }));
        window.addEventListener('eip6963:requestProvider', ann); ann(); } } })();`;
}

/** the test side of fakeWallet: MetaMask's answers, sending through the local chain */
function walletState(g, account) {
  const s = { account, chainId: '0xa4b1', known: new Set(['0xa4b1', '0x1']), reject: false, hang: false, switchErrors: [], chainAnswers: [], sent: [], calls: [] };
  s.answer = async (id, method, params) => {
    s.calls.push({ id, method });
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: s.account ? [s.account.toLowerCase()] : [] };
    if (method === 'eth_chainId') return { result: s.chainAnswers.length ? s.chainAnswers.shift() : s.chainId };
    if (method === 'wallet_switchEthereumChain') {
      if (s.switchErrors.length) { const e = s.switchErrors.shift(); return e.ignored ? { result: null } : { error: e }; }
      const c = params[0].chainId; if (!s.known.has(c)) return { error: { code: -32603, message: 'Unrecognized chain ID', data: { originalError: { code: 4902, message: 'Unrecognized chain ID' } } } };
      s.chainId = c; return { result: null };
    }
    if (method === 'wallet_addEthereumChain') { s.known.add(params[0].chainId); return { result: null }; }
    if (method === 'eth_sendTransaction') {
      const tx = params[0];
      if (tx.chainId && tx.chainId !== s.chainId) return { error: { code: -32602, message: `Invalid chainId: ${tx.chainId} must match the active chainId ${s.chainId}` } };
      if (s.reject) return { error: { code: 4001, message: 'User rejected the request.' } };
      if (s.hang) return new Promise(() => {});
      s.sent.push(tx);
      const { chainId: _chainId, ...rest } = tx; // ganache takes no chainId field; MetaMask checked it above
      return { result: await g.request({ method: 'eth_sendTransaction', params: [{ ...rest, from: s.account }] }) };
    }
    return { error: { code: -32601, message: 'unsupported ' + method } };
  };
  return s;
}

async function withPage(fn, { wallets = [{ id: 'mm', rdns: 'io.metamask', name: 'MetaMask', isMetaMask: true, injected: true }], from } = {}) {
  const c = await chain();
  const st = walletState(c.g, from || c.account);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.exposeFunction('__wallet', (id, method, params) => st.answer(id, method, params));
  await page.addInitScript(fakeWallet(wallets));
  try { await fn({ page, st, ...c }); } finally { await browser.close(); }
}
const clickSend = async (page) => { await page.waitForSelector('#step:not([hidden]) #send:not([disabled])', { timeout: 20000 }); await page.click('#send'); };
const textOf = (page, id, re) => page.waitForFunction(([i, s]) => new RegExp(s).test(document.getElementById(i).textContent), [id, re.source], { timeout: 20000 });

test('MetaMask signing: the real page deploys contract v2.3 and sends a setup step; the account that approved owns it', { skip: SKIP }, async () => {
  await withPage(async ({ page, provider, account, st }) => {
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    assert.match(bridge.url, /^http:\/\/localhost:\d+\/[0-9a-f]{36}\/$/, 'the link names localhost (the loopback MetaMask Mobile allows)');
    await page.goto(bridge.url);
    await page.click('#go');
    const { account: got } = await bridge.ready;
    assert.strictEqual(got, account, 'the account MetaMask connected');
    const signer = new B.MetaMaskSigner(bridge, provider, got);
    const art = D.loadArtifact(D.ARTIFACT_V2);
    const clicker = (async () => { for (let i = 0; i < 2; i++) { await clickSend(page); await page.waitForFunction(() => /Sent 0x/.test(document.getElementById('ss').textContent), null, { timeout: 20000 }); } })();
    const d = await D.deployContract(signer, art, AAVE, 8_000_000n, () => {}, VAULT, null, null);
    assert.ok(ethers.isAddress(d.address));
    assert.strictEqual(await page.textContent('#title'), 'Deploy ChronosFlashArbV2', 'the page told you what you approved');
    const arb = new ethers.Contract(d.address, art.abi, provider);
    assert.strictEqual(await arb.owner(), account, 'the MetaMask account owns the contract');
    const router = '0xE592427A0AEce92De3Edee1F18E0157C05861564';
    const done = await D.sendAll(signer, [{ id: 'router:uni', title: `setRouter(${router}, true)`, why: 'uniswap_v3 router', tx: D.txFor({ fn: 'setRouter', args: [router, true] }, d.address) }], [200000n], () => {});
    await clicker;
    assert.strictEqual(done.length, 1); assert.strictEqual(await arb.allowedRouters(router), true, 'the setup step is on chain');
    assert.strictEqual(st.sent.length, 2); assert.ok(!st.sent[0].to, 'the first was a deployment'); assert.ok(st.sent[0].gas, 'the gas limit Chronos priced was passed to MetaMask');
    for (const t of st.sent) {
      assert.strictEqual(t.chainId, '0xa4b1', 'MetaMask is told the chain: it refuses the transaction on any other');
      assert.ok(t.maxFeePerGas && !t.gasPrice, 'an EIP-1559 fee cap from your node, never mixed with gasPrice');
    }
    bridge.finish('Done'); await textOf(page, 'log', /Done/);
    bridge.close();
  });
});

test('MetaMask signing: a rejection in MetaMask sends nothing and stops the run', { skip: SKIP }, async () => {
  await withPage(async ({ page, provider, account, st }) => {
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go'); await bridge.ready;
    st.reject = true;
    const signer = new B.MetaMaskSigner(bridge, provider, account);
    const p = signer.sendTransaction({ to: account, value: 1n }).then(() => null, (e) => e);
    await clickSend(page);
    const err = await p; assert.ok(err instanceof Error); assert.match(err.message, /rejected in MetaMask: nothing was sent/);
    assert.strictEqual(st.sent.length, 0);
    bridge.close();
  });
});

test('MetaMask is chosen among the wallets in the browser (EIP-6963), never another wallet that also claims to be MetaMask; none: nothing connects', { skip: SKIP }, async () => {
  const wallets = [{ id: 'evil', rdns: 'com.other.wallet', name: 'Other', isMetaMask: true, injected: true }, { id: 'mm', rdns: 'io.metamask.mobile', name: 'MetaMask' }];
  await withPage(async ({ page, account, st }) => {
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go');
    assert.strictEqual((await bridge.ready).account, account);
    assert.ok(st.calls.length && st.calls.every((c) => c.id === 'mm'), 'every request went to MetaMask');
    await textOf(page, 'cs', /io\.metamask\.mobile/);
    bridge.close();
  }, { wallets });
  await withPage(async ({ page, st }) => {
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go');
    await textOf(page, 'cs', /MetaMask was not found/);
    assert.strictEqual(st.calls.length, 0, 'the other wallet was never asked'); assert.strictEqual(bridge.status().account, null);
    bridge.close();
  }, { wallets: [{ id: 'evil', rdns: 'com.other.wallet', name: 'Other', injected: true }] });
});

test('only the contract\'s owner (owner() read on chain) can connect: another account is refused on the page, then the owner connects', { skip: SKIP }, async () => {
  const c0 = await chain(); // accounts are deterministic: the same addresses on every local chain
  await withPage(async ({ page, provider, accounts, st }) => {
    const contract = await deployed(provider, accounts[0]);
    const logs = [];
    const bridge = B.startBridge({ log: (s) => logs.push(s), checkAccount: O.ownerCheck(provider, contract) }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go');
    await textOf(page, 'cs', /is not the owner of your contract/);
    assert.strictEqual(bridge.status().account, null, 'not connected: nothing can be prepared');
    assert.ok(logs.some((l) => l.includes(accounts[0]) && l.includes('switch to')), 'the terminal says which account to use');
    st.account = accounts[0]; // you switch to the owner in MetaMask
    await page.click('#go');
    assert.strictEqual((await bridge.ready).account, accounts[0]);
    bridge.close();
  }, { from: c0.accounts[1] });
});

test('MetaMask on another network: Arbitrum One is added (4902, nested as MetaMask Mobile reports it) and switched to; a refused, ignored or undone switch connects nothing', { skip: SKIP }, async () => {
  await withPage(async ({ page, account, st }) => {
    st.chainId = '0x1'; st.known.delete('0xa4b1');
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go');
    assert.strictEqual((await bridge.ready).account, account);
    assert.strictEqual(st.chainId, '0xa4b1'); assert.ok(st.calls.some((c) => c.method === 'wallet_addEthereumChain'));
    bridge.close();
  });
  await withPage(async ({ page, st }) => {
    st.chainId = '0x1'; st.switchErrors.push({ code: 4001, message: 'User rejected the request.' });
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go');
    await textOf(page, 'cs', /rejected it in MetaMask/);
    assert.strictEqual(bridge.status().account, null);
    bridge.close();
  });
  await withPage(async ({ page, st }) => {
    st.chainId = '0x1'; st.switchErrors.push({ ignored: true }); // a wallet that answers the switch but stays where it is
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go');
    await textOf(page, 'cs', /not on Arbitrum One \(it is on chain 1\): nothing was sent/);
    assert.strictEqual(bridge.status().account, null);
    bridge.close();
  });
  await withPage(async ({ page, st }) => {
    // MetaMask moves to another network right after the page checked it: Chronos checks the chain the page reports
    st.chainAnswers.push('0xa4b1', '0x1');
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go');
    await textOf(page, 'cs', /not on Arbitrum One: nothing was sent\. Press Connect again/);
    assert.strictEqual(bridge.status().account, null, 'the chain MetaMask is really on is checked, not assumed');
    bridge.close();
  });
});

test('a reload resumes the run; a reload while a step waits in MetaMask stops it (it may have been sent)', { skip: SKIP }, async () => {
  await withPage(async ({ page, provider, account, st }) => {
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go'); await bridge.ready;
    const signer = new B.MetaMaskSigner(bridge, provider, account);
    const p = signer.label('First', 'a').sendTransaction({ to: account, value: 1n });
    await page.waitForSelector('#step:not([hidden])'); await page.reload();
    await textOf(page, 'cs', /resumed/); // reconnected by itself
    await clickSend(page); const r = await p; assert.strictEqual(ethers.getAddress(r.from), account);
    st.hang = true; // MetaMask shows the second one; you reload before answering
    const q = signer.label('Second', 'b').sendTransaction({ to: account, value: 2n }).then(() => null, (e) => e);
    await clickSend(page); await page.waitForFunction(() => /Waiting for you in MetaMask/.test(document.getElementById('ss').textContent));
    await page.reload();
    const err = await q; assert.match(err.message, /reloaded while "Second" was waiting in MetaMask; it may have been sent/);
    await textOf(page, 'log', /Chronos stopped/);
    bridge.close();
  });
});

test('MetaMask announcing the same account again changes nothing; another account, or one switched without an event, sends nothing', { skip: SKIP }, async () => {
  await withPage(async ({ page, provider, account, accounts, st }) => {
    const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go'); await bridge.ready;
    const signer = new B.MetaMaskSigner(bridge, provider, account);
    await page.evaluate((a) => window.__p.mm.emit('accountsChanged', [a]), account.toLowerCase());
    const p = signer.sendTransaction({ to: account, value: 1n }); await clickSend(page); await p; // still running
    st.account = accounts[1]; // switched in MetaMask, no event reached the page
    const q = signer.sendTransaction({ to: account, value: 1n }).then(() => null, (e) => e); await clickSend(page);
    assert.match((await q).message, /another account: nothing was sent/); assert.strictEqual(st.sent.length, 1);
    const r = signer.sendTransaction({ to: account, value: 1n }).then(() => null, (e) => e);
    await page.waitForSelector('#step:not([hidden]) #send:not([disabled])');
    await page.evaluate((a) => window.__p.mm.emit('accountsChanged', [a]), accounts[1].toLowerCase());
    assert.match((await r).message, /account changed: stopped/); assert.strictEqual(st.sent.length, 1);
    bridge.close();
  });
});

test('the page stops (and says so) when Chronos no longer answers', { skip: SKIP }, async () => {
  await withPage(async ({ page }) => {
    const bridge = B.startBridge({ log: () => {}, giveUpMs: 1500 }); await bridge.listening;
    await page.goto(bridge.url); await page.click('#go'); await bridge.ready;
    bridge.close();
    await textOf(page, 'log', /no longer answering/);
  });
});

// ---- protocol (no browser) ----
const raw = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((res, rej) => { const u = new URL(url); const r = http.request({ host: u.hostname, port: u.port, path: u.pathname, method, headers }, (x) => { let s = ''; x.on('data', (d) => { s += d; }); x.on('end', () => res({ status: x.statusCode, body: s })); }); r.on('error', rej); if (body) r.write(body); r.end(); });

test('the bridge refuses every request without its secret link, from another host name, and every post that does not come from its own page', async () => {
  const bridge = B.startBridge({ log: () => {} }); await bridge.listening;
  const base = new URL(bridge.urlFor('127.0.0.1')); const root = `${base.protocol}//${base.host}`; const loc = `http://localhost:${bridge.port}`;
  assert.strictEqual((await fetch(root + '/')).status, 404, 'no secret: nothing is served');
  assert.strictEqual((await fetch(root + '/' + 'a'.repeat(36) + '/next')).status, 404, 'a guessed secret: nothing');
  assert.strictEqual((await raw(base.href, { headers: { host: `evil.example:${bridge.port}` } })).status, 421, 'a web page that rebinds its name to 127.0.0.1 is refused');
  const page = await fetch(base.href); assert.strictEqual(page.status, 200);
  const html = await page.text(); assert.match(html, /Content-Security-Policy/); assert.ok(!/<script src=/.test(html), 'no outside scripts');
  const hello = (origin, url = base.href) => fetch(url + 'hello', { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify({ account: '0x' + '11'.repeat(20), chainId: 42161 }) });
  assert.strictEqual((await hello('https://evil.example')).status, 403, 'another website cannot connect a wallet');
  assert.strictEqual((await hello(null)).status, 403, 'a post without an origin is refused');
  assert.strictEqual((await hello(loc)).status, 403, 'the page on one loopback name cannot post to another');
  const wrongChain = await fetch(base.href + 'hello', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ account: '0x' + '11'.repeat(20), chainId: 1 }) });
  assert.strictEqual(wrongChain.status, 400, 'a wallet on another chain is refused');
  // the protocol, as the page speaks it on the localhost link: connect, receive a step, answer with a hash
  const lu = bridge.url; assert.ok(lu.startsWith(loc));
  const post = (p, b) => raw(lu + p, { method: 'POST', headers: { host: `localhost:${bridge.port}`, origin: loc, 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.strictEqual((await post('hello', { account: '0x' + '11'.repeat(20), chainId: 42161 })).status, 200);
  assert.strictEqual((await bridge.ready).account, ethers.getAddress('0x' + '11'.repeat(20)));
  const p = bridge.request({ title: 'Test step', why: 'why', tx: { to: '0x' + '22'.repeat(20), data: '0x1234', value: 0n, gasLimit: 50000n, maxFeePerGas: 20000000n, maxPriorityFeePerGas: 0n } });
  const next = await (await fetch(base.href + 'next')).json();
  assert.strictEqual(next.title, 'Test step'); assert.strictEqual(next.tx.gas, '0xc350'); assert.strictEqual(next.tx.data, '0x1234');
  assert.strictEqual(next.tx.maxFeePerGas, '0x1312d00'); assert.strictEqual(next.tx.maxPriorityFeePerGas, '0x0'); assert.strictEqual(next.tx.gasPrice, undefined);
  await fetch(base.href + 'result', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ id: next.id, hash: '0x' + 'ab'.repeat(32) }) });
  assert.strictEqual(await p, '0x' + 'ab'.repeat(32));
  // the wallet switches account mid-run: whatever is waiting is refused
  const q = bridge.request({ title: 'Second', tx: { to: '0x' + '22'.repeat(20) } }); q.catch(() => {});
  await fetch(base.href + 'event', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ kind: 'accountsChanged', account: '0x' + '33'.repeat(20) }) });
  await assert.rejects(q, /account changed/);
  bridge.close();
});

test('a connection is refused until the account passes the owner check; a reconnect as another account stops the run; the same account resumes', async () => {
  const owner = ethers.getAddress('0x' + '11'.repeat(20)), other = ethers.getAddress('0x' + '44'.repeat(20));
  const bridge = B.startBridge({ log: () => {}, checkAccount: (a) => (Promise.resolve(a === owner ? null : `${a} is not the owner`)) }); await bridge.listening;
  const root = `http://127.0.0.1:${bridge.port}`; const u = bridge.urlFor('127.0.0.1');
  const hello = (account, pid) => fetch(u + 'hello', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ account, chainId: 42161, pid }) });
  const r = await hello(other, 'a'); assert.strictEqual(r.status, 403); assert.match((await r.json()).error, /is not the owner/);
  assert.strictEqual(bridge.status().account, null);
  assert.strictEqual((await hello(owner, 'a')).status, 200); await bridge.ready;
  const again = await hello(owner, 'b'); assert.strictEqual(again.status, 200); assert.strictEqual((await again.json()).resumed, true);
  await fetch(u + 'event', { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify({ kind: 'accountsChanged', account: owner.toLowerCase() }) });
  assert.strictEqual(bridge.status().finished, null, 'MetaMask announcing the same account again stops nothing');
  const p = bridge.request({ title: 'x', tx: { to: owner } }); p.catch(() => {});
  assert.strictEqual((await hello(other, 'c')).status, 409);
  await assert.rejects(p, /reconnected as/); assert.ok(bridge.status().finished);
  await assert.rejects(bridge.request({ title: 'y', tx: { to: owner } }), /Chronos stopped/);
  bridge.close();
});

test('no answer from the page: "nothing was sent" only when the step never reached MetaMask', async () => {
  const keep = setInterval(() => {}, 100); // the bridge's timers do not hold a process open on their own
  const bridge = B.startBridge({ log: () => {}, timeoutMs: 400 }); await bridge.listening;
  const root = `http://127.0.0.1:${bridge.port}`; const u = bridge.urlFor('127.0.0.1');
  const post = (p, b) => fetch(u + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: root }, body: JSON.stringify(b) });
  await post('hello', { account: '0x' + '11'.repeat(20), chainId: 42161 }); await bridge.ready;
  await assert.rejects(bridge.request({ title: 'a', tx: { to: '0x' + '22'.repeat(20) } }), /no answer from MetaMask within 0 seconds: nothing was sent/);
  const q = bridge.request({ title: 'b', tx: { to: '0x' + '22'.repeat(20) } }); q.catch(() => {});
  const next = await (await fetch(u + 'next')).json(); assert.strictEqual((await post('sending', { id: next.id })).status, 200);
  await assert.rejects(q, /handed to MetaMask: it may have been sent, so check https:\/\/arbiscan\.io\/address\//);
  assert.match(bridge.status().finished, /Chronos stopped/, 'nothing more is prepared after that');
  bridge.close();
  const b2 = B.startBridge({ log: () => {}, timeoutMs: 300 }); await b2.listening;
  await assert.rejects(b2.ready, /did not connect within 0 seconds: nothing was sent/); b2.close();
  clearInterval(keep);
});

test('the MetaMask signer refuses a transaction that differs from the one Chronos prepared, or is on another chain', async () => {
  const account = ethers.getAddress('0x' + '11'.repeat(20)); const to = ethers.getAddress('0x' + '22'.repeat(20));
  const asked = []; const fakeBridge = { request: (s) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { asked.push(s); return '0x' + 'cd'.repeat(32); })()); }); }, stop() { fakeBridge.stopped = true; } };
  const prov = (r, fee = null) => ({ getTransaction: () => Promise.resolve(r), ...(fee ? { getFeeData: () => Promise.resolve(fee) } : {}) });
  await assert.rejects(new B.MetaMaskSigner(fakeBridge, prov({ from: account, to: '0x' + '99'.repeat(20), data: '0x', value: 0n }), account).sendTransaction({ to, data: '0x' }), /went to/);
  await assert.rejects(new B.MetaMaskSigner(fakeBridge, prov({ from: '0x' + '44'.repeat(20), to, data: '0x', value: 0n }), account).sendTransaction({ to, data: '0x' }), /was sent from/);
  await assert.rejects(new B.MetaMaskSigner(fakeBridge, prov({ from: account, to, data: '0x', value: 5n }), account).sendTransaction({ to, data: '0x', value: 1n }), /sends 0\.000000000000000005 ETH, not/);
  assert.ok(fakeBridge.stopped, 'a mismatch stops the run');
  await assert.rejects(new B.MetaMaskSigner(fakeBridge, prov({ from: account, to, data: '0x', value: 0n, chainId: 1n }), account).sendTransaction({ to, data: '0x' }), /chain 1, not Arbitrum One/);
  const n = asked.length;
  await assert.rejects(new B.MetaMaskSigner(fakeBridge, prov(null), account).sendTransaction({ to, chainId: 1n }), /not Arbitrum One: nothing was sent/);
  assert.strictEqual(asked.length, n, 'a transaction for another chain never reaches the page');
  // the fee cap comes from your node (EIP-1559), never gasPrice beside it
  const ok = await new B.MetaMaskSigner(fakeBridge, prov({ from: account, to, data: '0x', value: 0n, chainId: 42161n }, { maxFeePerGas: 30n, maxPriorityFeePerGas: 1n, gasPrice: 99n }), account).sendTransaction({ to, data: '0x' });
  assert.ok(ok); const last = asked[asked.length - 1].tx; assert.strictEqual(last.maxFeePerGas, 30n); assert.strictEqual(last.gasPrice, undefined);
});

test('the owner check reads owner() of the real contract bytecode on chain and fails closed', async () => {
  const { provider, accounts } = await chain();
  const contract = await deployed(provider, accounts[0]);
  assert.strictEqual(await O.ownerCheck(provider, contract)(accounts[0]), null, 'the owner may sign');
  assert.match(await O.ownerCheck(provider, contract)(accounts[1]), new RegExp(`owner\\(\\) on Arbitrum One is ${accounts[0]}`));
  assert.match(await O.ownerCheck(provider, accounts[2])(accounts[0]), /there is no contract at/, 'an address without code: refused');
  assert.match(await O.ownerCheck({ getCode: () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { throw new Error('node down'); })()); }); } }, contract)(accounts[0]), /could not read owner\(\).*nothing was sent/);
  assert.strictEqual(await O.ownerCheck(provider, null)(accounts[1]), null, 'no contract yet: the deployer becomes the owner');
  // chronos owner status: the owner on chain, and a keystore that is not the owner is called out
  const out = []; const get = (k) => ({ CHRONOS_FLASH_ARB_ADDRESS: contract, CHRONOS_OWNER_SIGNER: 'metamask' }[k]);
  assert.strictEqual(await O.ownerStatus({ get, provider: () => Promise.resolve(provider), dataDir: require('os').tmpdir() + '/no-such-chronos-dir', log: (s) => out.push(s) }), 0);
  assert.ok(out.some((l) => l.includes(`owner() on Arbitrum One: ${accounts[0]}`)) && out.some((l) => /chronos owner connect/.test(l)));
  assert.strictEqual(await O.ownerStatus({ get: (k) => (k === 'CHRONOS_FLASH_ARB_ADDRESS' ? accounts[2] : ''), provider: () => Promise.resolve(provider), dataDir: '/nonexistent', log: () => {} }), 1);
});

test('on the phone: the localhost link goes to the MetaMask app and the clipboard (bounded), which is emptied once MetaMask connects; the port setting is checked', async () => {
  const handed = []; let cleared = 0; const out = [];
  const d = { get: (k) => (k === 'CHRONOS_FLASH_ARB_ADDRESS' ? '' : undefined), provider: null, log: (s) => out.push(s), termux: true, handToApp: (u) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { handed.push(u); return { opened: true, copied: true }; })()); }); }, clearClipboard: () => { return new Promise(($resolveAsync) => { $resolveAsync((() => { cleared++; })()); }); } };
  const pw = O.metamaskWallet(d);
  for (let i = 0; i < 50 && !handed.length; i++) await new Promise((z) => { setTimeout(z, 20); });
  assert.strictEqual(handed.length, 1); assert.match(handed[0], /^http:\/\/localhost:\d+\/[0-9a-f]{36}\/$/);
  assert.ok(out.some((l) => l.includes(handed[0]) && /MetaMask was asked to open/.test(l)));
  const port = new URL(handed[0]).port; const origin = `http://localhost:${port}`;
  const r = await raw(handed[0] + 'hello', { method: 'POST', headers: { host: `localhost:${port}`, origin, 'content-type': 'application/json' }, body: JSON.stringify({ account: '0x' + '11'.repeat(20), chainId: 42161 }) });
  assert.strictEqual(r.status, 200);
  const ow = await pw; assert.strictEqual(ow.from, 'metamask'); assert.strictEqual(cleared, 1); ow.bridge.close();
  // the default hand-off: every Termux command through the bounded runner (a missing Termux:API app cannot hang it)
  const calls = []; const run = (bin, args, o) => { return new Promise(($resolveAsync) => { $resolveAsync((() => { calls.push([bin, args, o]); return { code: 0, stdout: '', stderr: '', timedOut: false, error: null }; })()); }); };
  const onPath = (b) => '/bin/' + b;
  assert.deepStrictEqual(await O.handToMetaMaskApp('http://localhost:1/x/', { run, onPath }), { opened: true, copied: true });
  assert.deepStrictEqual(calls[0], ['/bin/termux-clipboard-set', ['http://localhost:1/x/'], { timeoutMs: 3000 }]);
  assert.ok(calls[1][0] === '/bin/am' && calls[1][1].includes('io.metamask') && calls[1][1].includes('http://localhost:1/x/') && calls[1][2].timeoutMs > 0);
  const hung = () => (Promise.resolve({ code: null, timedOut: true, signal: 'SIGKILL', stdout: '', stderr: '' }));
  assert.deepStrictEqual(await O.handToMetaMaskApp('http://localhost:1/x/', { run: hung, onPath }), { opened: false, copied: false }, 'a command that hit its deadline counts as not done');
  assert.deepStrictEqual(await O.handToMetaMaskApp('http://localhost:1/x/', { run, onPath: () => null }), { opened: false, copied: false }, 'no Termux:API: nothing is run');
  calls.length = 0; await O.clearClipboard({ run, onPath }); assert.deepStrictEqual(calls[0], ['/bin/termux-clipboard-set', [], { timeoutMs: 3000 }]);
  const bad = []; assert.strictEqual(await O.metamaskWallet({ ...d, get: (k) => (k === 'CHRONOS_WALLET_BRIDGE_PORT' ? '80' : undefined), log: (s) => bad.push(s) }), null);
  assert.match(bad.join(' '), /CHRONOS_WALLET_BRIDGE_PORT must be a whole number from 1024 to 65535/);
  assert.deepStrictEqual(O.bridgePort(() => '47613'), { port: 47613 });
});

/** another program holding a loopback port before the bridge (the squatter the bridge must not share "localhost" with) */
const squat = (host, port = 0) => new Promise((res) => { const s = net.createServer(); s.once('error', () => res(null)); s.listen(port, host, () => res(s)); });
const freeOn = (host, port) => new Promise((res) => { const p = net.createServer(); p.once('error', () => res(false)); p.listen(port, host, () => p.close(() => res(true))); });

test('the bridge does not start when another program holds its second loopback port (where "localhost" may lead)', async () => {
  // the same rule on a second IPv4 loopback address (every Linux host has 127.0.0.0/8), so it runs without IPv6 too
  const s = await squat('127.0.0.2');
  assert.ok(s, 'Linux answers on every 127.x address');
  const port = s.address().port; assert.ok(await freeOn('127.0.0.1', port));
  const bridge = B.startBridge({ log: () => {}, port, v6Host: '127.0.0.2' });
  await assert.rejects(bridge.listening, /another program already listens on \[127\.0\.0\.2\]/);
  s.close();
  const fine = B.startBridge({ log: () => {}, port, v6Host: '127.0.0.2' }); await fine.listening; fine.close(); // free again: it starts
});

test('the bridge does not start when another program holds its port on ::1', async (t) => {
  const s = await squat('::1');
  if (!s) { t.skip('no IPv6 loopback here (then nothing can listen there either); the IPv4 test above proves the rule'); return; }
  const port = s.address().port;
  if (!(await freeOn('127.0.0.1', port))) { s.close(); { t.skip('port taken on 127.0.0.1 too'); return; } }
  const bridge = B.startBridge({ log: () => {}, port });
  await assert.rejects(bridge.listening, /another program already listens on \[::1\]/);
  s.close();
});
