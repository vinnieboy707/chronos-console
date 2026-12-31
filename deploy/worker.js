// PURPOSE: Chronos site worker — static assets plus ONE read-only JSON route.
// Chronos site worker — static assets plus ONE read-only JSON route.
//
// GET /api/state answers the site's live mainnet panel. The route takes no input that can change a call: every
// request it makes is built here, against a fixed contract and a fixed selector set. There is no URL parameter that
// becomes a fetch target, no key, and no write method (a send would need eth_sendRawTransaction, which is not in
// METHODS). Anything that is not /api/state is served from the uploaded assets, unchanged.
//
// Cloudflare Workers runtime: fetch + Web APIs only, module-level cache per isolate (30 s, matching Cache-Control).

const CHAIN_ID = 42161n;
// Ordered public endpoints. The first is Arbitrum's own; the rest are fallbacks for its rate limit. All three answer the
// same fixed, already-allowlisted calls — an endpoint is a transport, never a way to widen what may be asked.
const RPC_URLS = [
  'https://arb1.arbitrum.io/rpc',
  'https://arbitrum-one-rpc.publicnode.com',
  'https://arbitrum-one.public.blastapi.io',
  'https://arbitrum.drpc.org',
];
const CONTRACT = '0x31837899Aa8e17a5EF802A17e86149216545D076';
const OPERATOR = '0xf98C2648D480DfBe80F79c97Ac2ce476C20B6362';
const TTL_MS = 30_000;
const RPC_TIMEOUT_MS = 8_000;

// The only methods this worker may ever call. A method missing here is refused before any fetch.
const METHODS = new Set(['eth_chainId', 'eth_blockNumber', 'eth_call', 'eth_getBalance']);
// eth_call may only go to the contract, and only with one of these selectors.
const SELECTORS = new Set(['0x8da5cb5b', '0x5c975abb', '0xe22b1552', '0x13e7c9d8']);
// eth_getBalance may only read these two addresses.
const BALANCE_ADDRESSES = new Set([CONTRACT.toLowerCase(), OPERATOR.toLowerCase()]);

let cache = { at: 0, body: null };

const isHex = (value, bytes = null) => typeof value === 'string'
  && /^0x[0-9a-fA-F]*$/.test(value)
  && (bytes === null ? value.length >= 2 : value.length === 2 + bytes * 2);

function assertMethod(method) {
  if (!METHODS.has(method)) throw new Error(`method not allowed: ${String(method)}`);
  return method;
}

function assertCall(to, data) {
  if (!to || to.toLowerCase() !== CONTRACT.toLowerCase()) throw new Error('eth_call target not allowed');
  if (!isHex(data)) throw new Error('eth_call data is not hex');
  const selector = data.slice(0, 10).toLowerCase();
  if (!SELECTORS.has(selector)) throw new Error(`eth_call selector not allowed: ${selector}`);
  return { to: CONTRACT, data };
}

function assertBalance(address) {
  if (!address || !BALANCE_ADDRESSES.has(address.toLowerCase())) throw new Error('eth_getBalance address not allowed');
  return address;
}

async function rpc(calls) {
  // calls: [{ method, params }] — every entry was checked by the assert* helpers above.
  const body = calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, method: assertMethod(c.method), params: c.params }));
  let last = null;
  for (const url of RPC_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) { last = new Error(`RPC answered HTTP ${response.status}`); continue; }
      const json = await response.json();
      const rows = Array.isArray(json) ? json : [json];
      const byId = new Map(rows.map((row) => [row && row.id, row]));
      return calls.map((c, i) => {
        const row = byId.get(i + 1);
        if (!row) throw new Error(`RPC gave no answer for call ${i + 1} (${c.method})`);
        if (row.error) throw new Error(`${c.method}: ${row.error.message || 'RPC error'}`);
        return row.result;
      });
    } catch (e) {
      last = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${RPC_URLS.length} RPC endpoints failed; last: ${last ? last.message : 'no answer'}`);
}

const toBig = (hex) => {
  if (!isHex(hex)) throw new Error(`expected a hex quantity, got ${JSON.stringify(hex)}`);
  return BigInt(hex);
};

const wordToAddress = (hex) => {
  const n = toBig(hex);
  if (n < 0n || n >= 1n << 160n) throw new Error('eth_call result is not an address word');
  return '0x' + n.toString(16).padStart(40, '0');
};

const weiToEth = (wei) => {
  const s = wei.toString().padStart(19, '0');
  return `${s.slice(0, -18)}.${s.slice(-18, -12)}`;
};

const padAddress = (address) => '0'.repeat(24) + address.slice(2).toLowerCase();

/** Read the fixed snapshot. A failing field becomes null plus an `unknown` entry, never a zero. */
async function readState() {
  const calls = [
    { method: 'eth_chainId', params: [] },
    { method: 'eth_blockNumber', params: [] },
    { method: 'eth_call', params: [assertCall(CONTRACT, '0x8da5cb5b'), 'latest'] },
    { method: 'eth_call', params: [assertCall(CONTRACT, '0x5c975abb'), 'latest'] },
    { method: 'eth_call', params: [assertCall(CONTRACT, '0xe22b1552'), 'latest'] },
    { method: 'eth_call', params: [assertCall(CONTRACT, '0x13e7c9d8' + padAddress(OPERATOR)), 'latest'] },
    { method: 'eth_getBalance', params: [assertBalance(CONTRACT), 'latest'] },
    { method: 'eth_getBalance', params: [assertBalance(OPERATOR), 'latest'] },
  ];
  const [chainIdHex, blockHex, ownerHex, pausedHex, maxLegsHex, operatorHex, contractWeiHex, operatorWeiHex] = await rpc(calls);
  const chainId = Number(toBig(chainIdHex));
  if (chainId !== Number(CHAIN_ID)) throw new Error(`this RPC is chain ${chainId}, not Arbitrum One (42161)`);

  const unknown = [];
  const field = (name, read) => {
    try { return read(); } catch (error) { unknown.push({ field: name, why: String(error && error.message ? error.message : error) }); return null; }
  };

  const owner = field('owner', () => wordToAddress(ownerHex));
  const paused = field('paused', () => toBig(pausedHex) !== 0n);
  const maxLegs = field('maxLegs', () => Number(toBig(maxLegsHex)));
  const isOperator = field('isOperator', () => toBig(operatorHex) !== 0n);
  const contractWei = field('contractEth', () => toBig(contractWeiHex));
  const operatorWei = field('operatorEth', () => toBig(operatorWeiHex));

  return {
    ok: unknown.length === 0,
    readAt: new Date().toISOString(),
    chainId,
    blockNumber: Number(toBig(blockHex)),
    contract: {
      address: CONTRACT,
      owner,
      paused,
      maxLegs,
      eth: contractWei === null ? null : weiToEth(contractWei),
      ethWei: contractWei === null ? null : contractWei.toString(),
    },
    operator: {
      address: OPERATOR,
      isOperator,
      eth: operatorWei === null ? null : weiToEth(operatorWei),
      ethWei: operatorWei === null ? null : operatorWei.toString(),
    },
    unknown,
  };
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body, null, 2) + '\n', {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=30, s-maxage=30',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...extra,
    },
  });
}

async function state(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'read-only route: GET only' }, 405, { allow: 'GET, HEAD' });
  }
  // A caller may name a method, but naming one outside the allowlist is refused before any RPC is made. Naming an
  // allowed one changes nothing: the route still fans out its own fixed calls.
  const named = url.searchParams.get('method');
  if (named !== null && !METHODS.has(named)) {
    return json({ error: `method not allowed: ${named}`, allowed: [...METHODS] }, 400);
  }
  const now = Date.now();
  if (cache.body && now - cache.at < TTL_MS) {
    return new Response(cache.body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=30, s-maxage=30',
        'x-content-type-options': 'nosniff',
        'x-chronos-cache': 'hit',
      },
    });
  }
  try {
    const snapshot = await readState();
    const body = JSON.stringify(snapshot, null, 2) + '\n';
    cache = { at: now, body };
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=30, s-maxage=30',
        'x-content-type-options': 'nosniff',
        'x-chronos-cache': 'miss',
      },
    });
  } catch (error) {
    return json({ error: String(error && error.message ? error.message : error), readAt: new Date().toISOString() }, 503);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/state') return state(request, url);
    if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== 'function') {
      return new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    return env.ASSETS.fetch(request);
  },
};
