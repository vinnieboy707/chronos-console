// PURPOSE: Walletbalances.test module or file in chronos-console.
'use strict';
// chronos balances (lib/walletbalances.cjs): addresses from your settings and keystores, ETH and main tokens on Arbitrum One,
// Base and Ethereum, EIP-7702 smart accounts and contracts marked, one network failing never stopping the others,
// every request with the 45 s timeout, read-only. The nodes here are a stand-in JSON-RPC server (fakeNode); its real
// counterpart is chronos verify-real 'balance-nodes' (your real Arbitrum, Base and Ethereum nodes) and 'rpc-is-arbitrum'.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const B = require('../lib/walletbalances.cjs');

const OWNER = '0x1111111111111111111111111111111111111111';
const EXEC = '0x2222222222222222222222222222222222222222';
const CONTRACT = '0x3333333333333333333333333333333333333333';
const PAYOUT = '0x4444444444444444444444444444444444444444';
const DELEGATE = '0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B';
const ARB_USDC = B.NETS[0].tokens.USDC[0].toLowerCase();
const BASE_WETH = B.NETS[1].tokens.WETH[0].toLowerCase();

/** a JSON-RPC node for one chain: code and balances per address, ERC-20 balanceOf and owner() through eth_call */
function fakeNode({ chainId, code = {}, eth = {}, tok = {}, owner = null, fail = false }) {
  const seen = [];
  const one = (q) => {
    seen.push(q.method);
    const ok = (result) => ({ jsonrpc: '2.0', id: q.id, result });
    switch (q.method) {
      case 'eth_chainId': return ok('0x' + chainId.toString(16));
      case 'eth_blockNumber': return ok('0x1234');
      case 'eth_getCode': return ok(code[q.params[0].toLowerCase()] || '0x');
      case 'eth_getBalance': return ok('0x' + (eth[q.params[0].toLowerCase()] || 0n).toString(16));
      case 'eth_call': {
        const to = q.params[0].to.toLowerCase(); const data = q.params[0].data;
        if (data.startsWith('0x8da5cb5b')) return owner && to === CONTRACT ? ok(ethers.zeroPadValue(owner, 32)) : { jsonrpc: '2.0', id: q.id, error: { code: 3, message: 'execution reverted' } };
        const holder = ('0x' + data.slice(34, 74)).toLowerCase();
        return ok(ethers.toBeHex((tok[to] && tok[to][holder]) || 0n, 32));
      }
      default: return { jsonrpc: '2.0', id: q.id, error: { code: -32601, message: 'method not found' } };
    }
  };
  const srv = http.createServer((q, r) => {
    let raw = ''; q.on('data', (d) => { raw += d; });
    q.on('end', () => {
      if (fail) { r.writeHead(500); r.end('down'); return; }
      const body = JSON.parse(raw); r.writeHead(200, { 'content-type': 'application/json' });
      r.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  srv.seen = seen; return srv;
}
const listen = (s) => new Promise((res) => { s.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${s.address().port}/`)); });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'balances-'));

async function setup({ baseFail = false, allFail = false, owner = OWNER } = {}) {
  const nodes = {
    42161: fakeNode({ chainId: 42161, owner, fail: allFail, code: { [EXEC]: '0xef0100' + DELEGATE.slice(2).toLowerCase(), [CONTRACT]: '0x6080604052' }, eth: { [OWNER]: 10n ** 16n }, tok: { [ARB_USDC]: { [CONTRACT]: 1234500n } } }),
    8453: fakeNode({ chainId: 8453, fail: baseFail || allFail, eth: { [EXEC]: 5n * 10n ** 15n }, tok: { [BASE_WETH]: { [PAYOUT]: 2n * 10n ** 18n } } }),
    1: fakeNode({ chainId: 1, fail: allFail }),
  };
  const urls = {}; for (const [id, s] of Object.entries(nodes)) urls[id] = await listen(s);
  const made = [];
  const providerFor = (url, chainId) => { made.push([url, chainId]); const req = new ethers.FetchRequest(urls[chainId]); req.timeout = 5000; return new ethers.JsonRpcProvider(req, chainId, { staticNetwork: ethers.Network.from(chainId) }); };
  const env = { CHRONOS_EXECUTOR_ADDRESS: EXEC, CHRONOS_FLASH_ARB_ADDRESS: CONTRACT, PAYOUT_WALLET_ADDRESS: PAYOUT, TAX_RESERVE_VAULT: 'not-an-address' };
  return { nodes, made, providerFor, get: (k) => env[k], close: () => Object.values(nodes).forEach((s) => s.close()) };
}

test('every address on every network: ETH and the tokens it holds, owner from the contract, EIP-7702 and contracts marked, no prices', async () => {
  const s = await setup();
  try {
    const out = []; const code = await B.main({ get: s.get, dataDir: tmp(), print: (l) => out.push(l), providerFor: s.providerFor });
    assert.strictEqual(code, 0); const t = out.join('\n');
    assert.match(t, /Arbitrum One · block 4660/); assert.match(t, /Base · block 4660/); assert.match(t, /Ethereum · block 4660/);
    assert.match(t, new RegExp(`owner\\s+${ethers.getAddress(OWNER)}\\n\\s+ETH 0\\.01\\n`), 'the owner read from the contract\'s owner(): a plain wallet');
    assert.match(t, new RegExp(`executor\\s+${ethers.getAddress(EXEC)} \\(smart account, EIP-7702 → ${DELEGATE}\\)`));
    assert.match(t, new RegExp(`contract\\s+${ethers.getAddress(CONTRACT)} \\(contract\\)\\n\\s+ETH 0\\.0 · USDC 1\\.2345\\n`), 'token units with the token\'s own decimals; zero balances left out');
    assert.match(t, /PAYOUT_WALLET_ADDRESS\s+0x4444444444444444444444444444444444444444\n\s+ETH 0\.0 · WETH 2\.0/);
    assert.ok(!/TAX_RESERVE_VAULT/.test(t), 'a setting that is not an address is not shown');
    assert.ok(!/\$|USD /.test(t), 'no prices');
    const sent = Object.values(s.nodes).flatMap((n) => n.seen);
    assert.ok(sent.length && sent.every((m) => ['eth_chainId', 'eth_blockNumber', 'eth_getCode', 'eth_getBalance', 'eth_call'].includes(m)), 'read-only calls only: ' + [...new Set(sent)].join(','));
    assert.deepStrictEqual([...new Set(s.made.map((x) => x[1]))].sort((a, b) => a - b), [1, 8453, 42161]);
  } finally { s.close(); }
});

test('one network failing does not stop the others; all failing exits 1; missing addresses say how to set them', async () => {
  const s = await setup({ baseFail: true });
  try {
    const out = []; assert.strictEqual(await B.main({ get: s.get, dataDir: tmp(), print: (l) => out.push(l), providerFor: s.providerFor }), 0);
    const t = out.join('\n');
    assert.match(t, /Base: ✗ .*\n  fix: the public Base node did not answer: set your own \(chronos set BASE_RPC_URL https:\/\/…\)/);
    assert.match(t, /Arbitrum One · block/); assert.match(t, /Ethereum · block/);
    assert.ok(t.indexOf('Ethereum · block') > t.indexOf('Base: ✗'), 'the network after the failed one is still read');
  } finally { s.close(); }
  const d = await setup({ allFail: true, owner: null });
  try {
    const out = []; assert.strictEqual(await B.main({ get: d.get, dataDir: tmp(), print: (l) => out.push(l), providerFor: d.providerFor }), 1);
    assert.match(out.join('\n'), /owner: not set · no owner keystore here and your contract's owner\(\) could not be read/);
  } finally { d.close(); }
  const r = await B.addresses({ get: () => undefined, dataDir: tmp() });
  assert.deepStrictEqual(r.list, []); assert.deepStrictEqual(r.missing.map((m) => m.name), ['owner', 'executor', 'contract']);
  assert.match(r.missing[1].fix, /chronos set CHRONOS_EXECUTOR_ADDRESS/);
});

test('nodes come from your settings (https only) with public fallbacks; every request has the 45 s timeout', async () => {
  const get = (m) => (k) => m[k];
  assert.deepStrictEqual(B.nodeFor(B.NETS[0], get({ ALCHEMY_RPC_URL: 'https://alc.example/k', ARB_RPC_URL: 'http://plain.example' })), { url: 'https://alc.example/k', from: 'ALCHEMY_RPC_URL' });
  assert.deepStrictEqual(B.nodeFor(B.NETS[0], get({ ARB_RPC_URL: 'https://a.example', ALCHEMY_RPC_URL: 'https://b.example' })).from, 'ARB_RPC_URL');
  assert.deepStrictEqual(B.nodeFor(B.NETS[1], get({})), { url: 'https://mainnet.base.org', from: 'public node' });
  assert.deepStrictEqual(B.nodeFor(B.NETS[2], get({ ETH_RPC_URL: 'https://eth.example' })), { url: 'https://eth.example', from: 'ETH_RPC_URL' });
  assert.strictEqual(B.TIMEOUT_MS, 45000);
  // the default provider: chain.fixedProvider with the 45 s timeout, for every network
  const C = require('../lib/chain.cjs'); const keep = C.fixedProvider; const opts = [];
  C.fixedProvider = (url, o) => { opts.push(o); const p = { getBlockNumber: () => Promise.reject(new Error('offline')), destroy() {} }; return p; };
  try { await B.balances({ get: get({ CHRONOS_EXECUTOR_ADDRESS: EXEC }), dataDir: tmp() }); } finally { C.fixedProvider = keep; }
  assert.ok(opts.length >= 3 && opts.every((o) => o.timeoutMs === 45000), JSON.stringify(opts));
  assert.deepStrictEqual([...new Set(opts.map((o) => o.chainId))].sort((a, b) => a - b), [1, 8453, 42161]);
});

test('kindOf: no code is a wallet, 0xef0100 + 20 bytes is an EIP-7702 smart account, anything else a contract', () => {
  assert.deepStrictEqual(B.kindOf('0x'), { kind: 'wallet' });
  assert.deepStrictEqual(B.kindOf('0xef0100' + DELEGATE.slice(2)), { kind: 'smart account', delegate: DELEGATE });
  assert.deepStrictEqual(B.kindOf('0xef01000000'), { kind: 'contract' }, 'a short 0xef01 prefix is not a delegation');
  assert.deepStrictEqual(B.kindOf('0x6080'), { kind: 'contract' });
});

test('2.15.0: the provider chronos balances reads with is pinned to its chain and counted by the call meter', () => {
  const C = require('../lib/chain.cjs');
  const p = C.fixedProvider('https://example.invalid/rpc', { chainId: 8453, timeoutMs: 1234 });
  try {
    assert.ok(p.meter && typeof p.meter.posts === 'number', 'every post is metered');
    assert.strictEqual(Number(p._network.chainId), 8453);
  } finally { p.destroy(); }
});
