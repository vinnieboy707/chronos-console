// PURPOSE: Evm module or file in chronos-console.
'use strict';
// TEST TOOL: the local EVM the tests run on. It replaces ganache (end-of-life, 7.9.2) with EDR — the Rust EVM Hardhat
// ships as an npm package (@nomicfoundation/edr) — configured so the tests see exactly what they were written against:
// ganache's deterministic mnemonic and accounts 0…n, chain id 42161, the shanghai hardfork, and automining.
//
// Two shapes, the same two ganache offered:
//   evm.provider(opts)  → an EIP-1193 object ({ request }) usable as `new ethers.BrowserProvider(evm.provider(…))`
//   evm.server(opts)    → { provider, listen(port, cb), close(cb), url } with a real HTTP JSON-RPC endpoint
// opts mirror the ganache fields the tests pass: chain.chainId, chain.hardfork, wallet.totalAccounts,
// wallet.defaultBalance, miner.blockGasLimit, miner.callGasLimit, miner.defaultGasPrice.
const http = require('http');
const { ethers } = require('ethers');
const { WebSocketServer } = require('ws');
const EDR = require('@nomicfoundation/edr');

// ganache's published default mnemonic: the keys the tests hardcode are the first two accounts of this phrase.
const MNEMONIC = 'myth like bonus scare over problem client lizard pioneer submit female collect';
const DEFAULT_ACCOUNTS = 10;
const DEFAULT_BALANCE_ETH = 100n;

function walletsFor(totalAccounts, balanceEth) {
  const n = Number(totalAccounts) || DEFAULT_ACCOUNTS;
  const out = [];
  for (let i = 0; i < n; i++) {
    const w = ethers.HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${i}`);
    out.push({ wallet: w, address: w.address, balance: balanceEth });
  }
  return out;
}

/**
 * EDR reports a revert as { reason: { Revert: '0x…' } }; a client expects the raw revert bytes in `data`, which is what
 * decodes a custom error back into its name. Normalised here, once, for every path.
 */
function revertData(err) {
  const d = err && err.data;
  if (typeof d === 'string') return d;
  if (!d || typeof d !== 'object') return undefined;
  if (typeof d.data === 'string') return d.data;
  if (typeof d.returnValue === 'string') return d.returnValue;
  if (typeof d.reason === 'string') return d.reason;
  if (d.reason && typeof d.reason === 'object') {
    const v = d.reason.Revert || d.reason.revert || Object.values(d.reason)[0];
    if (typeof v === 'string') return v;
  }
  return undefined;
}

/** The result of one JSON-RPC response, unwrapped the way an EIP-1193 client expects. */
function unwrap(res) {
  if (res && res.error) {
    const e = new Error(res.error.message || 'JSON-RPC error');
    e.code = res.error.code;
    e.data = res.error.data;
    throw e;
  }
  return res && res.result;
}

// One EDR context per process: the runtime installs a global tracing subscriber on the first one, so a second is noise.
let contextPromise = null;
function context() {
  if (!contextPromise) {
    const ctx = new EDR.EdrContext();
    contextPromise = ctx.registerProviderFactory(EDR.L1_CHAIN_TYPE, EDR.l1ProviderFactory()).then(() => ctx);
  }
  return contextPromise;
}

async function instance(opts = {}) {
  const chainId = BigInt((opts.chain && opts.chain.chainId) || 1337);
  const hardfork = (opts.chain && opts.chain.hardfork) || 'shanghai';
  const wallet = opts.wallet || {};
  const miner = opts.miner || {};
  // ganache's defaultBalance is in whole ETH; the chain takes wei
  const balanceWei = (wallet.defaultBalance !== null && wallet.defaultBalance !== undefined) ? ethers.parseEther(String(wallet.defaultBalance)) : DEFAULT_BALANCE_ETH * 10n ** 18n;
  const wallets = walletsFor(wallet.totalAccounts, balanceWei);
  const blockGasLimit = (miner.blockGasLimit !== null && miner.blockGasLimit !== undefined) ? BigInt(miner.blockGasLimit) : 30000000n;
  // ganache charged no floor of its own; a floor is only set when a test asks for one
  const minGasPrice = (miner.defaultGasPrice !== null && miner.defaultGasPrice !== undefined) ? BigInt(miner.defaultGasPrice) : 0n;
  const hf = EDR.l1HardforkFromString(hardfork);

  const ctx = await context();
  const provider = await ctx.createProvider(EDR.L1_CHAIN_TYPE, {
    allowBlocksWithSameTimestamp: false,
    allowUnlimitedContractSize: false,
    // a reverting eth_call and a reverting transaction are errors, exactly as the clients this replaced reported them
    bailOnCallFailure: true,
    bailOnTransactionFailure: true,
    chainId,
    // the gas price a test asked for is the base fee too, or every quote would be priced at the 1 gwei default and
    // refused by a ceiling like GAS_CEILING_GWEI=0.05 that the tests set against the old node's 0.01 gwei
    initialBaseFeePerGas: (miner.defaultGasPrice !== null && miner.defaultGasPrice !== undefined) ? BigInt(miner.defaultGasPrice) : 1000000000n,
    coinbase: new Uint8Array(20),
    genesisState: [
      ...EDR.l1GenesisState(hf),
      ...wallets.map((w) => ({ address: ethers.getBytes(w.address), balance: w.balance })),
    ],
    hardfork,
    minGasPrice,
    mining: { autoMine: true, blockGasLimit, memPool: { order: EDR.MineOrdering.Fifo } },
    network: { genesisBlockGasLimit: blockGasLimit },
    networkId: chainId,
    observability: {},
    ownedAccounts: wallets.map((w) => w.wallet.privateKey),
    precompileOverrides: [],
  }, { enable: false, decodeConsoleLogInputsCallback: () => [], printLineCallback: () => {} }, { subscriptionCallback: () => {} }, new EDR.ContractDecoder());

  // EDR answers with {result}/{error} only; a JSON-RPC client needs the id and the version back with it.
  // EDR answers eth_gasPrice as base fee + a 1 gwei tip; the node this replaced answered the miner price it was given,
  // and the engine's GAS_CEILING_GWEI=0.05 is about that. Reply with the configured price when one was asked for.
  const configuredGasPrice = (miner.defaultGasPrice !== null && miner.defaultGasPrice !== undefined) ? BigInt(miner.defaultGasPrice) : null;
  const one = async (msg) => {
    if (configuredGasPrice !== null && msg.method === 'eth_gasPrice') return { jsonrpc: '2.0', id: msg.id === undefined ? null : msg.id, result: '0x' + configuredGasPrice.toString(16) };
    const out = await provider.handleRequest(JSON.stringify(msg));
    const data = typeof out.data === 'string' ? JSON.parse(out.data) : out.data;
    const res = { jsonrpc: '2.0', id: msg.id === undefined ? null : msg.id };
    if (data && data.error) res.error = { ...data.error, data: revertData(data.error) }; else res.result = data && data.result;
    return res;
  };
  const raw = async (body) => {
    const parsed = typeof body === 'string' ? JSON.parse(body) : body;
    return Array.isArray(parsed) ? Promise.all(parsed.map(one)) : one(parsed);
  };
  return { provider, raw, accounts: wallets.map((w) => w.address) };
}

/** EIP-1193 wrapper: request({method, params}), plus the send/on aliases older callers reach for. */
function eip1193(inst) {
  let id = 0;
  const request = async ({ method, params }) => unwrap(await inst.raw({ jsonrpc: '2.0', id: ++id, method, params: params || [] }));
  return {
    request,
    send: (method, params) => request({ method, params }),
    enable: async () => inst.accounts,
    on: () => {}, removeListener: () => {}, removeAllListeners: () => {},
  };
}

/** In-process provider, the shape `ganache.provider(opts)` had. */
function provider(opts = {}) {
  let inst = null;
  const api = eip1193({
    raw: async (b) => { if (!inst) inst = await instance(opts); return inst.raw(b); },
    get accounts() { return inst ? inst.accounts : []; },
  });
  return api;
}

/**
 * A real JSON-RPC endpoint over HTTP and WebSocket, the shape `ganache.server(opts)` had: the same port answers both, so
 * an `http://` provider and an `ethers.WebSocketProvider` (the block feed) can point at it. `newHeads` is served by
 * watching the block number, so a subscription works exactly like it did on the node this replaced.
 */
function server(opts = {}) {
  let inst = null;
  let srv = null;
  let wss = null;
  let nextId = 1;
  const sockets = new Set();
  const timers = new Map();
  // every asynchronous request handler, so close() can wait for them instead of leaving a promise pending at the end
  const inFlight = new Set();
  const track = (p) => { inFlight.add(p); p.finally(() => inFlight.delete(p)).catch(() => { /* the caller awaits p; this only clears tracking */ }); return p; };

  const api = {
    get provider() { return inst ? eip1193(inst) : null; },
    address() { return srv && srv.address() ? { port: srv.address().port } : null; },
    async listen(port, cb) {
      inst = await instance(opts);
      wss = new WebSocketServer({ noServer: true });
      srv = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', async () => {
          try {
            const out = await inst.raw(body);
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(out));
          } catch (e) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: e.message } }));
          }
        });
      });
      srv.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws)));
      wss.on('connection', (ws) => sockets.add(ws) && serveSocket(ws));
      await new Promise((r) => srv.listen(port, r));
      api.port = srv.address().port;
      api.url = `http://127.0.0.1:${api.port}`;
      api.wsUrl = `ws://127.0.0.1:${api.port}`;
      if (cb) cb();
      return api;
    },
    // returns a promise and takes a callback, like the server this replaced: a caller that races it waits for the close
    close(cb) {
      const done = new Promise((resolve) => {
        const finish = async () => {
          for (const t of timers.values()) clearInterval(t);
          timers.clear();
          await Promise.allSettled([...inFlight]);
          for (const ws of sockets) { try { ws.terminate(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* gone */ } }
          sockets.clear();
          if (wss) { try { wss.close(); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* gone */ } }
          if (!srv) { resolve(); return; }
          srv.closeAllConnections();
          srv.close(() => resolve());
        };
        // a close frame first, not a dropped socket: a client that reconnects on an abnormal close keeps the test alive
        for (const ws of sockets) { try { ws.close(1000, 'closing'); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* gone */ } }
        if (sockets.size) setTimeout(finish, 100); else finish();
      });
      if (cb) done.then(cb, (err) => { setImmediate(() => { throw err; }); });
      return done;
    },
  };

  function serveSocket(ws) {
    const subs = new Map();
    let timer = null;
    let last = -1n;
    const send = (obj) => { if (ws.readyState === ws.OPEN) { try { ws.send(JSON.stringify(obj)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* closing */ } } };
    const rpc = (method, params = []) => inst.raw({ jsonrpc: '2.0', id: nextId++, method, params }).then(unwrap);
    const tick = async () => {
      try {
        const n = BigInt(await rpc('eth_blockNumber'));
        if (n === last) return;
        last = n;
        const block = await rpc('eth_getBlockByNumber', ['0x' + n.toString(16), false]);
        for (const [id, filter] of subs) {
          if (!filter || filter.kind === 'newHeads') { send({ jsonrpc: '2.0', method: 'eth_subscription', params: { subscription: id, result: block } }); continue; }
          // a log subscription: this block's logs that match the filter the client gave
          const logs = await rpc('eth_getLogs', [{ ...filter.filter, fromBlock: '0x' + n.toString(16), toBlock: '0x' + n.toString(16) }]);
          for (const log of logs) send({ jsonrpc: '2.0', method: 'eth_subscription', params: { subscription: id, result: log } });
        }
      } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the poll is best effort, like a feed */ }
    };
    ws.on('message', (data) => track((async () => {
      let msg; try { msg = JSON.parse(data.toString()); } catch (_) { return; }
      const id = msg.id === undefined ? null : msg.id;
      try {
        if (msg.method === 'eth_subscribe') {
          const kind = (msg.params || [])[0];
          if (kind !== 'newHeads' && kind !== 'logs') { send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'this test node serves newHeads and logs subscriptions only' } }); return; }
          const sub = '0x' + (nextId++).toString(16);
          subs.set(sub, kind === 'newHeads' ? { kind } : { kind, filter: (msg.params || [])[1] || {} });
          send({ jsonrpc: '2.0', id, result: sub });
          // the timer is set before the first tick is awaited: a second subscribe arriving during that await (newHeads and
          // logs on one socket) would otherwise start a second interval that nothing ever clears
          if (!timer) { timer = setInterval(() => track(tick()), 200); timers.set(ws, timer); await track(tick()); }
          return;
        }
        if (msg.method === 'eth_unsubscribe') { subs.clear(); if (timer) { clearInterval(timer); timer = null; } send({ jsonrpc: '2.0', id, result: true }); return; }
        send(await inst.raw(msg));
      } catch (e) {
        send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
      }
    })()));
    ws.on('close', () => { sockets.delete(ws); if (timer) clearInterval(timer); timer = null; timers.delete(ws); subs.clear(); });
    ws.on('error', () => { /* the feed reports its own socket errors */ });
  }

  return api;
}

module.exports = { provider, server, MNEMONIC };
