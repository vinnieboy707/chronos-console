'use strict';
// MetaMask (or any browser wallet) as your owner wallet, without your private key ever leaving the wallet.
//   · A small page is served on THIS machine only (loopback: 127.0.0.1 and ::1), behind a one-time secret link printed
//     in your terminal. The link names localhost, the one loopback name MetaMask Mobile's Android app allows over plain
//     http (its network security config permits cleartext only to localhost; 127.0.0.1 is refused there).
//   · You open it in the browser that has MetaMask; it finds MetaMask among the wallets in that browser (EIP-6963, rdns
//     io.metamask / io.metamask.mobile / io.metamask.flask), connects, switches MetaMask to Arbitrum One (adding it on
//     4902), and Chronos checks on chain that the connected account is your contract's owner() before anything is
//     prepared. Each transaction Chronos prepared (title, why, gas limit, fee cap) is shown; you approve or reject it
//     in MetaMask itself. A wrong account or chain stops the run before anything is handed to MetaMask.
//   · Chronos waits for each one on chain from its receipt before preparing the next (exactly as with your keystore),
//     and checks it is from your account, on Arbitrum One, to the address, with the data and value it prepared.
// MetaMaskSigner is an ethers signer backed by that page, so deploy, setup, payouts and owner settings use MetaMask
// with no other change. The page has no outside scripts; requests must carry the secret, name a loopback host (no
// DNS rebinding) and come from the page itself (Origin checked), so no other website you visit can use the bridge.
// Nothing is ever signed without your MetaMask click.
const http = require('http');
const crypto = require('crypto');
const { ethers } = require('ethers');

const ARBITRUM = { chainId: 42161, hex: '0xa4b1', name: 'Arbitrum One', rpc: 'https://arb1.arbitrum.io/rpc', explorer: 'https://arbiscan.io' };
// the EIP-6963 names MetaMask announces (extension, MetaMask Mobile's in-app browser, Flask)
const METAMASK_RDNS = ['io.metamask', 'io.metamask.mobile', 'io.metamask.flask'];
const hex = (v) => (v === undefined || v === null ? undefined : '0x' + BigInt(v).toString(16));
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

const PAGE = (token, nonce, o) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'">
<title>Chronos · sign with MetaMask</title><style nonce="${nonce}">
body{font:15px/1.45 system-ui,sans-serif;margin:0;background:#0f1115;color:#e8e8ea}main{max-width:640px;margin:0 auto;padding:20px 16px}
h1{font-size:19px;margin:0 0 4px}.q{color:#9aa0a6}.card{background:#181b21;border:1px solid #2a2f38;border-radius:10px;padding:14px;margin:14px 0}
button{font:inherit;padding:10px 16px;border-radius:8px;border:0;background:#f6851b;color:#111;font-weight:600;cursor:pointer}button:disabled{opacity:.5;cursor:default}
code{font-size:12.5px;word-break:break-all}.ok{color:#6fcf97}.err{color:#ff7b72}li{margin:4px 0}#title{font-weight:600}#meta{margin:6px 0}</style></head><body><main>
<h1>Chronos · owner wallet</h1><div class="q">Every transaction is approved by you in MetaMask. Your key never leaves MetaMask.</div>
<div class="card" id="conn"><button id="go">Connect MetaMask</button> <span id="cs" class="q"></span></div>
<div class="card" id="step" hidden><div id="title"></div><div id="why" class="q"></div><div id="meta" class="q"></div>
<button id="send">Approve in MetaMask</button> <span id="ss" class="q"></span></div>
<div class="card"><div class="q">Log</div><ul id="log"></ul></div></main>
<script nonce="${nonce}">
const T=${JSON.stringify(token)}, CH=${JSON.stringify(ARBITRUM)}, RDNS=${JSON.stringify(METAMASK_RDNS)}, GIVEUP=${Number(o.giveUpMs)};
// strict-allow: weak-random — a tab id to tell two open pages apart, not a secret: the URL token is crypto.randomBytes
const PID=Math.random().toString(36).slice(2)+Date.now().toString(36); const $=(i)=>document.getElementById(i);
const log=(s,c)=>{const li=document.createElement('li');li.textContent=s;if(c)li.className=c;$('log').prepend(li);};
// strict-allow: no-timeout — the page posts to this loopback bridge only (same origin, checked by the server)
const post=(p,b)=>fetch('/'+T+'/'+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});
const code=(x)=>{const n=x&&x.data&&x.data.originalError&&x.data.originalError.code; return n!==undefined&&n!==null?n:(x&&x.code);}; // MetaMask Mobile nests the real code under -32603
const said=(x)=>{const c=code(x); if(c===4001)return 'You rejected it in MetaMask.'; if(c===-32002)return 'MetaMask already has a request waiting: open MetaMask and answer it first.'; if(c===4100)return 'MetaMask has not connected this page: press Connect again.'; return (x&&x.message)||String(x);};
// EIP-6963: listen first, then ask every wallet in this browser to announce itself; use MetaMask, never another wallet
const found=[]; window.addEventListener('eip6963:announceProvider',(ev)=>{const d=ev.detail; if(d&&d.info&&d.provider&&!found.some((f)=>f.info.uuid===d.info.uuid))found.push(d);});
window.dispatchEvent(new Event('eip6963:requestProvider'));
function pick(){const mm=found.find((f)=>RDNS.includes(String(f.info.rdns))); if(mm)return {p:mm.provider,name:mm.info.name+' ('+mm.info.rdns+')'};
 if(found.length)return null; const w=window.ethereum; if(!w)return null; // no EIP-6963 announcements: an older MetaMask injects window.ethereum only
 const list=Array.isArray(w.providers)?w.providers:[w]; const m=list.find((x)=>x&&x.isMetaMask&&!x.isBraveWallet&&!x.isCoinbaseWallet&&!x.isRabby&&!x.isPhantom);
 return m?{p:m,name:'MetaMask (window.ethereum)'}:null;}
let W=null, acct=null, cur=null, handed=null, stopped=false;
async function chain(){const e=W.p; try{await e.request({method:'wallet_switchEthereumChain',params:[{chainId:CH.hex}]});}
 catch(x){if(code(x)===4902){await e.request({method:'wallet_addEthereumChain',params:[{chainId:CH.hex,chainName:CH.name,nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},rpcUrls:[CH.rpc],blockExplorerUrls:[CH.explorer]}]});
   await e.request({method:'wallet_switchEthereumChain',params:[{chainId:CH.hex}]});}else throw x;}
 const id=await e.request({method:'eth_chainId'}); if(parseInt(id,16)!==CH.chainId) throw new Error('MetaMask is not on Arbitrum One (it is on chain '+parseInt(id,16)+'): nothing was sent');}
async function connect(){W=pick(); if(!W){$('cs').textContent=found.length?'MetaMask was not found among the wallets in this browser ('+found.map((f)=>f.info.name).join(', ')+'). Open this link where MetaMask is installed: on a phone, the Browser in the MetaMask app.':'No MetaMask in this browser. Open this link where MetaMask is installed: on a phone, the Browser in the MetaMask app; on a computer, the browser with the MetaMask extension.';$('cs').className='err';return;}
 $('go').disabled=true; $('cs').textContent='Waiting for you in MetaMask…'; $('cs').className='q';
 try{const a=await W.p.request({method:'eth_requestAccounts'}); if(!a||!a[0])throw new Error('MetaMask gave no account'); await chain();
  const r=await post('hello',{account:a[0],chainId:parseInt(await W.p.request({method:'eth_chainId'}),16),pid:PID,wallet:W.name}); const j=await r.json().catch(()=>({}));
  if(!r.ok){const m=j.error||(r.status===400?'MetaMask is not on Arbitrum One: nothing was sent. Press Connect again.':'Chronos refused this connection (HTTP '+r.status+')');$('go').disabled=false;$('cs').textContent=m;$('cs').className='err';log(m,'err');return;}
  acct=a[0]; $('cs').textContent='Connected '+acct+' on Arbitrum One · '+W.name+(j.resumed?' · resumed':''); $('cs').className='ok'; log((j.resumed?'Resumed ':'Connected ')+acct,'ok');
  if(W.p.on&&!W.on){W.on=true; W.p.on('accountsChanged',(x)=>{const n=(x&&x[0])||null; if(n&&acct&&n.toLowerCase()===acct.toLowerCase())return; post('event',{kind:'accountsChanged',account:n}); log('Account changed in MetaMask: Chronos stops the remaining steps.','err');});
   W.p.on('chainChanged',(x)=>{if(parseInt(x,16)!==CH.chainId)log('MetaMask left Arbitrum One: Chronos stops the remaining steps.','err'); post('event',{kind:'chainChanged',chainId:parseInt(x,16)});});}
  poll();}
 catch(x){$('go').disabled=false;$('cs').textContent=said(x);$('cs').className='err';}}
$('go').onclick=connect;
// a reload of this page resumes a run that is already connected (MetaMask answers eth_requestAccounts without asking again)
// strict-allow: no-timeout — the page asks this loopback bridge for the run's state once on load; nothing remote
fetch('/'+T+'/state').then((r)=>r.json()).then((s)=>{if(s&&s.connected&&!s.done)setTimeout(connect,300);}).catch(()=>{});
// strict-allow: no-timeout — the page's long-poll to this loopback bridge waits on purpose; GIVEUP below ends it
async function poll(){let fails=0, since=0; for(;;){let r; try{r=await (await fetch('/'+T+'/next')).json(); fails=0;}catch(_){if(!fails)since=Date.now(); fails++;
  if(Date.now()-since>=GIVEUP){$('step').hidden=true; log('Chronos is no longer answering (the run ended or the terminal closed). Nothing more is sent from this page; you can close it.','err'); return;} await new Promise(z=>setTimeout(z,500));continue;}
 if(r.done){$('step').hidden=true;stopped=true;log(r.message||'Finished. You can close this page.',r.failed?'err':'ok');return;}
 if(!r.id||(cur&&cur.id===r.id)){await new Promise(z=>setTimeout(z,700));continue;}
 cur=r; const t=r.tx; $('step').hidden=false; $('title').textContent=r.title; $('why').textContent=r.why||'';
 $('meta').textContent=(t.to?'to '+t.to:'new contract')+(t.gas?' · gas limit '+parseInt(t.gas,16):'')+(t.maxFeePerGas?' · fee cap '+(Number(BigInt(t.maxFeePerGas))/1e9)+' gwei':'')+(t.value&&t.value!=='0x0'?' · sends '+(Number(BigInt(t.value))/1e18)+' ETH':'');
 $('ss').textContent=''; $('send').disabled=false;}}
$('send').onclick=async()=>{const r=cur; $('send').disabled=true; $('ss').textContent='Checking MetaMask…';
 try{const a=await W.p.request({method:'eth_accounts'}); if(!a||!a[0]||a[0].toLowerCase()!==acct.toLowerCase()){await post('result',{id:r.id,error:'account-changed'}); $('ss').textContent='MetaMask is on another account: nothing was sent.'; log(r.title+': not sent (account changed)','err'); return;}
  await chain();}
 catch(x){await post('result',{id:r.id,error:code(x)===4001?'rejected':'not handed to MetaMask: '+said(x)}); $('ss').textContent=said(x)+' Nothing was sent.'; $('ss').className='err'; log(r.title+': not sent','err'); return;}
 const ok=await post('sending',{id:r.id}); if(!ok.ok){$('ss').textContent='Chronos withdrew this step: nothing was sent.'; return;}
 handed=r.id; $('ss').textContent='Waiting for you in MetaMask…';
 try{const h=await W.p.request({method:'eth_sendTransaction',params:[Object.assign({from:acct,chainId:CH.hex},r.tx)]});
  await post('result',{id:r.id,hash:h}); $('ss').textContent='Sent '+h+' · Chronos is waiting for it on chain'; $('ss').className='q'; log(r.title+': sent '+h,'ok');}
 catch(x){await post('result',{id:r.id,error:code(x)===4001?'rejected':said(x)}); $('ss').textContent=code(x)===4001?'You rejected it: nothing was sent.':'Error: '+said(x); log(r.title+': not sent','err');}
 finally{handed=null;}};
</script></body></html>`;

/**
 * Start the bridge. → { listening, url, port, ready (Promise → { account }), request(step) → Promise<hash>, finish(m),
 * stop(m), close(), status() }
 * step = { title, why, tx: { to?, data?, value?, gasLimit?, maxFeePerGas?, maxPriorityFeePerGas? } }.
 * checkAccount(address) → null when this account may sign, else the reason it may not (shown on the page and here):
 * the owner check (tui/owner.cjs ownerCheck reads owner() on chain). Rejected in MetaMask → Error('rejected in MetaMask').
 * v6Host: the second loopback the page also holds (::1; tests on a machine without IPv6 pass another loopback address).
 */
function startBridge({ host = '127.0.0.1', port = 0, log = () => {}, timeoutMs = 15 * 60000, checkAccount = null, giveUpMs = 30000, linkHost = 'localhost', v6Host = '::1' } = {}) {
  const token = crypto.randomBytes(18).toString('hex'); const nonce = crypto.randomBytes(12).toString('base64');
  let account = null, chainId = null, bound = null, readyRes, readyRej, current = null, finished = null, failed = false, closed = false, pid = null, connecting = false;
  const ready = new Promise((res, rej) => { readyRes = res; readyRej = rej; });
  ready.catch(() => {}); // a caller that never awaits it is not an unhandled rejection
  const pending = new Map(); let seq = 0;
  const mins = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} minute${Math.round(ms / 60000) === 1 ? '' : 's'}` : `${Math.round(ms / 1000)} seconds`);
  const stopAll = (why) => { for (const [, w] of pending) w.rej(new Error(`${why}: stopped, nothing more is sent`)); pending.clear(); current = null; finished = `${why}: Chronos stopped`; failed = true; };
  const body = (req) => new Promise((res) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > 16384) req.destroy(); }); req.on('end', () => { try { res(JSON.parse(s || '{}')); } catch (_) { res(null); } }); });
  const send = (res, code, type, data) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }); res.end(data); };
  const json = (res, code, o) => send(res, code, 'application/json', JSON.stringify(o));
  const hosts = () => new Set(LOOPBACK.map((h) => `${h}:${bound}`));
  const handler = async (req, res) => {
    const u = new URL(req.url, 'http://x'); const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] !== token) return send(res, 404, 'text/plain', 'not found'); // no secret, no bridge
    // only a loopback name with this port (a web page that rebinds its own name to 127.0.0.1 is refused)
    const h = String(req.headers.host || '').toLowerCase(); if (!hosts().has(h)) return send(res, 421, 'text/plain', 'wrong host');
    const origin = `http://${h}`;
    const p = parts[1] || '';
    if (req.method === 'POST') {
      // only the page itself may post: same origin as the bridge (a website you visit cannot)
      const o = req.headers.origin; if (!o || o !== origin) return send(res, 403, 'text/plain', 'forbidden');
      const b = await body(req); if (!b) return send(res, 400, 'text/plain', 'bad request');
      if (p === 'hello') {
        if (finished) return json(res, 410, { error: finished });
        if (!ethers.isAddress(b.account) || Number(b.chainId) !== ARBITRUM.chainId) return send(res, 400, 'text/plain', 'not Arbitrum One');
        const a = ethers.getAddress(String(b.account).toLowerCase());
        if (account) {
          if (a !== account) { stopAll(`MetaMask reconnected as ${a}, not ${account}`); return json(res, 409, { error: finished }); }
          // the page was reloaded: same account, same run. A step already handed to MetaMask may have been sent: stop.
          if (current && current.handed && b.pid !== pid) { stopAll(`the MetaMask page was reloaded while "${current.title}" was waiting in MetaMask; it may have been sent, so check ${ARBITRUM.explorer}/address/${account} before running again`); return json(res, 409, { error: finished }); }
          pid = b.pid || pid; log('  · MetaMask page reloaded: resumed'); return json(res, 200, { resumed: true });
        }
        if (connecting) return json(res, 409, { error: 'a connection is already being checked: wait a moment' });
        connecting = true;
        let why = null; try { why = checkAccount ? await checkAccount(a) : null; } catch (e) { why = `could not check ${a} on chain (${String(e.shortMessage || e.message).slice(0, 120)}): nothing was sent`; }
        connecting = false;
        if (why) { log(`  ✗ ${why}`); return json(res, 403, { error: why }); }
        account = a; chainId = Number(b.chainId); pid = b.pid || null;
        log(`  ✓ MetaMask connected: ${account} on Arbitrum One${b.wallet ? ' · ' + String(b.wallet).slice(0, 60) : ''}`); readyRes({ account });
        return json(res, 200, {});
      }
      if (!account) return send(res, 409, 'text/plain', 'not connected');
      if (p === 'sending') { // the page is about to hand this step to MetaMask
        if (!current || current.id !== b.id || finished) return send(res, 409, 'text/plain', 'no such step');
        current.handed = true; return json(res, 200, {});
      }
      if (p === 'result') {
        const w = pending.get(b.id); if (!w) return send(res, 404, 'text/plain', 'no such step');
        pending.delete(b.id); current = null;
        if (b.hash && /^0x[0-9a-fA-F]{64}$/.test(b.hash)) w.res(b.hash.toLowerCase());
        else w.rej(new Error(b.error === 'rejected' ? 'rejected in MetaMask: nothing was sent' : b.error === 'account-changed' ? 'MetaMask is on another account: nothing was sent' : `MetaMask did not send it: ${String(b.error || 'unknown').slice(0, 200)}`));
        return json(res, 200, {});
      }
      if (p === 'event') { // the wallet changed account or network mid-way: every step still waiting is refused
        if (b.kind === 'accountsChanged' && account && ethers.isAddress(b.account || '') && ethers.getAddress(String(b.account).toLowerCase()) === account) return json(res, 200, {}); // the same account announced again
        const why = b.kind === 'accountsChanged' ? 'the MetaMask account changed' : 'MetaMask left Arbitrum One';
        if (b.kind === 'accountsChanged' || Number(b.chainId) !== ARBITRUM.chainId) { for (const [, w] of pending) w.rej(new Error(`${why}: stopped, nothing more is sent`)); pending.clear(); current = null; finished = `${why}: Chronos stopped`; failed = true; }
        return json(res, 200, {});
      }
      return send(res, 404, 'text/plain', 'not found');
    }
    if (p === '') return send(res, 200, 'text/html; charset=utf-8', PAGE(token, nonce, { giveUpMs }));
    if (p === 'state') return json(res, 200, { connected: !!account, done: !!finished });
    if (p === 'next') {
      if (finished) return json(res, 200, { done: true, failed, message: finished });
      return json(res, 200, current ? { id: current.id, title: current.title, why: current.why, tx: current.tx } : {});
    }
    return send(res, 404, 'text/plain', 'not found');
  };
  const server = http.createServer(handler); const servers = [server];
  const listening = new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(port, host, () => {
      bound = server.address().port;
      // the same port on ::1 too, so "localhost" answers whichever loopback the browser tries first. No IPv6 here is
      // fine (nobody can listen there either); the port already taken on ::1 is not: another program would receive
      // the browser's visit to "localhost", so the bridge refuses to start.
      if (host !== '127.0.0.1' || !v6Host) { res(); return; }
      const s6 = http.createServer(handler); servers.push(s6);
      s6.once('error', (e) => { if (e && e.code === 'EADDRINUSE') { server.close(); rej(new Error(`another program already listens on [${v6Host}]:${bound}, where "localhost" may lead: the MetaMask page was not started (nothing was sent). Run again, or set CHRONOS_WALLET_BRIDGE_PORT to a free port`)); } else res(); });
      s6.listen(bound, v6Host, () => { s6.unref(); res(); });
    });
  });
  listening.catch(() => {});
  server.unref();
  const timer = setTimeout(() => { if (!account) readyRej(new Error(`MetaMask did not connect within ${mins(timeoutMs)}: nothing was sent`)); }, timeoutMs); timer.unref();
  return {
    listening,
    get port() { return bound; },
    get url() { return `http://${linkHost}:${bound}/${token}/`; },
    urlFor(name) { return `http://${name}:${bound}/${token}/`; },
    ready,
    /** hand one transaction to the page; resolves with its hash once you approve it in MetaMask */
    request(step) {
      if (closed || finished) return Promise.reject(new Error(finished || 'the MetaMask page is closed: nothing was sent'));
      if (!account) return Promise.reject(new Error('MetaMask is not connected: nothing was sent'));
      if (current) return Promise.reject(new Error('one transaction at a time'));
      const id = String(++seq); const s = step.tx;
      // EIP-1559 fields when Chronos priced them (MetaMask shows them as the site's suggestion), never mixed with gasPrice
      const fees = s.maxFeePerGas ? { maxFeePerGas: hex(s.maxFeePerGas), ...(s.maxPriorityFeePerGas !== undefined && s.maxPriorityFeePerGas !== null ? { maxPriorityFeePerGas: hex(s.maxPriorityFeePerGas) } : {}) } : s.gasPrice ? { gasPrice: hex(s.gasPrice) } : {};
      const tx = { ...(s.to ? { to: ethers.getAddress(s.to) } : {}), ...(s.data ? { data: s.data } : {}), value: hex(s.value || 0n), ...(s.gasLimit ? { gas: hex(s.gasLimit) } : {}), ...fees };
      current = { id, title: step.title || 'Transaction', why: step.why || '', tx, handed: false };
      const me = current;
      return new Promise((res, rej) => {
        const t = setTimeout(() => {
          if (!pending.has(id)) return;
          pending.delete(id); if (current === me) current = null;
          if (me.handed) { stopAll('no answer from the MetaMask page'); rej(new Error(`no answer from the MetaMask page within ${mins(timeoutMs)} after "${me.title}" was handed to MetaMask: it may have been sent, so check ${ARBITRUM.explorer}/address/${account} before running again`)); }
          else rej(new Error(`no answer from MetaMask within ${mins(timeoutMs)}: nothing was sent`));
        }, timeoutMs); t.unref();
        pending.set(id, { res: (h) => { clearTimeout(t); res(h); }, rej: (e) => { clearTimeout(t); rej(e); } });
      });
    },
    finish(message) { finished = message || 'Finished. You can close this page.'; },
    /** stop the run (shown on the page in red); every waiting step is refused */
    stop(message) { stopAll(message || 'stopped'); },
    close() { closed = true; finished = finished || 'Closed.'; for (const [, w] of pending) w.rej(new Error('closed: nothing more is sent')); pending.clear(); clearTimeout(timer); readyRej(new Error('the MetaMask page was closed before MetaMask connected: nothing was sent')); for (const s of servers) { try { s.close(); } catch (_) { /* not listening */ } } },
    status() { return { account, chainId, waiting: !!current, handed: !!(current && current.handed), finished }; },
  };
}

/** an ethers signer whose every transaction is approved by you in MetaMask through the bridge */
class MetaMaskSigner extends ethers.AbstractSigner {
  constructor(bridge, provider, account) { super(provider); this.bridge = bridge; this.account = account; this.titles = []; }
  connect(provider) { return new MetaMaskSigner(this.bridge, provider, this.account); }
  getAddress() { return Promise.resolve(this.account); }
  /** the next transaction's title and reason on the page (what you are approving and why) */
  label(title, why) { this.titles.push({ title, why }); return this; }
  async sendTransaction(tx) {
    const t = await ethers.resolveProperties(tx);
    if (t.from && ethers.getAddress(t.from) !== this.account) throw new Error('transaction is from another account');
    if (t.chainId !== undefined && t.chainId !== null && BigInt(t.chainId) !== BigInt(ARBITRUM.chainId)) throw new Error(`transaction is for chain ${t.chainId}, not Arbitrum One: nothing was sent`);
    const lab = this.titles.shift() || { title: t.to ? `Call ${t.to}` : 'Deploy your contract', why: '' };
    // the nonce is MetaMask's. The fee cap is the one Chronos priced from your node (EIP-1559; MetaMask shows it as the
    // site's suggestion and you may change it there); without one MetaMask picks its own.
    let fees = {};
    if (t.maxFeePerGas) fees = { maxFeePerGas: t.maxFeePerGas, maxPriorityFeePerGas: t.maxPriorityFeePerGas };
    else if (t.gasPrice) fees = { gasPrice: t.gasPrice };
    else if (this.provider && typeof this.provider.getFeeData === 'function') { try { const f = await this.provider.getFeeData(); if (f.maxFeePerGas) fees = { maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas || 0n }; } catch (_) { /* MetaMask prices it */ } }
    const hash = await this.bridge.request({ ...lab, tx: { to: t.to || undefined, data: t.data || undefined, value: t.value || 0n, gasLimit: t.gasLimit || undefined, ...fees } });
    for (let i = 0; i < 120; i++) { // MetaMask sends through its own node: wait until ours sees it
      const r = await this.provider.getTransaction(hash).catch(() => null);
      if (r) {
        const stop = (m) => { if (this.bridge.stop) this.bridge.stop(m); return new Error(m); };
        if (ethers.getAddress(r.from) !== this.account) throw new Error(`${hash} was sent from ${r.from}, not ${this.account}`);
        if (r.chainId !== undefined && r.chainId !== null && BigInt(r.chainId) !== BigInt(ARBITRUM.chainId)) throw stop(`${hash} is for chain ${r.chainId}, not Arbitrum One`);
        const want = t.to ? ethers.getAddress(t.to) : null, got = r.to ? ethers.getAddress(r.to) : null; // null = a deployment
        if (want !== got) throw new Error(`${hash} went to ${got || 'a new contract'}, not ${want || 'a new contract'}`);
        if (t.data && r.data && r.data.toLowerCase() !== String(t.data).toLowerCase()) throw new Error(`${hash} carries different data than Chronos prepared`);
        if (BigInt(r.value || 0) !== BigInt(t.value || 0)) throw stop(`${hash} sends ${ethers.formatEther(r.value || 0)} ETH, not the ${ethers.formatEther(t.value || 0)} ETH Chronos prepared`);
        return r;
      }
      await new Promise((z) => { setTimeout(z, 1000); });
    }
    throw new Error(`${hash} was approved in MetaMask but your node has not seen it after 2 minutes; check it on arbiscan.io before trying again`);
  }
  signTransaction() { return Promise.reject(new Error('MetaMask sends transactions itself; Chronos never holds a signed transaction')); }
  signMessage() { return Promise.reject(new Error('not used')); }
  signTypedData() { return Promise.reject(new Error('not used')); }
}

/** open the link in the default browser where possible (desktop xdg-open/open); else print it */
function openBrowser(url) {
  const { spawn } = require('child_process');
  const cmd = process.env.TERMUX_VERSION ? 'termux-open-url' : process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try { const c = spawn(cmd, args, { stdio: 'ignore', detached: true }); c.on('error', () => {}); c.unref(); return true; } catch (_) { return false; }
}

module.exports = { startBridge, MetaMaskSigner, openBrowser, ARBITRUM, METAMASK_RDNS, LOOPBACK };
