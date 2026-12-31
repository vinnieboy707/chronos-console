// PURPOSE: App module or file in chronos-console.
'use strict';
// The command center's whole client. One poll of GET /api/telemetry renders whichever view the hash names.
// It only ever reads: there is no fetch with a method, no form, and no code path that could send a transaction.
const $ = (id) => document.getElementById(id);
const VIEWS = ['readiness', 'center', 'market', 'route', 'plan', 'receipt', 'money', 'operations', 'research', 'audit'];
const POLL_MS = 3000;
let last = null;

const text = (el, v, fallback = '—') => { if (el) el.textContent = v === null || v === undefined || v === '' ? fallback : String(v); };
// the sign goes before the dollar sign, never inside it: -$0.1770, not $-0.1770
const usd = (n) => (Number.isFinite(n) ? `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(4)}` : '—');
// reserves are millions: four decimals on a pool total is noise, not precision
const usdBig = (n) => {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const body = a >= 1e9 ? `${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(0)}K` : a.toFixed(2);
  return `${n < 0 ? '-' : ''}$${body}`;
};
const eth = (n) => (Number.isFinite(n) ? `${n.toFixed(6)} ETH` : '—');
const ago = (s) => {
  if (!Number.isFinite(s)) return '—';
  if (s < 90) return `${Math.round(s)} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

function row(cells, tag = 'td') {
  const tr = document.createElement('tr');
  for (const c of cells) {
    const td = document.createElement(tag);
    if (c && typeof c === 'object') {
      const classes = String(c.cls || '').split(/\s+/).filter(Boolean);
      // a rounded pill needs its own box: a table cell ignores border-radius, so a state put straight on a cell
      // renders as a square outline. Every state label is the same span view 1 uses.
      if (classes.includes('pill')) {
        const pill = document.createElement('span');
        pill.className = classes.join(' ');
        pill.textContent = c.text === null || c.text === undefined ? '—' : String(c.text);
        td.appendChild(pill);
      } else {
        td.textContent = c.text === null || c.text === undefined ? '—' : String(c.text);
        if (classes.length) td.className = classes.join(' ');
      }
    } else td.textContent = c === null || c === undefined ? '—' : String(c);
    tr.appendChild(td);
  }
  return tr;
}

function view() {
  const v = (location.hash || '').replace(/^#\/?/, '');
  return VIEWS.includes(v) ? v : 'readiness';
}

function show() {
  const v = view();
  for (const name of VIEWS) $('view-' + name).classList.toggle('active', name === v);
  for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('active', a.dataset.view === v);
}

function renderReadiness(r) {
  text($('ready-summary'), r.summary);
  $('ready-summary').className = 'summary ' + (r.ok ? 'ok' : 'bad');
  text($('ready-next'), r.next ? 'Next: ' + r.next : (r.ok ? 'Everything the console can check is green.' : ''));
  const ul = $('ready-checks'); ul.innerHTML = '';
  for (const c of r.checks) {
    const li = document.createElement('li');
    const pill = document.createElement('span'); pill.className = 'pill ' + c.state.replace(' ', '-'); pill.textContent = c.state;
    const name = document.createElement('strong'); name.textContent = c.label || c.id;
    const detail = document.createElement('span'); detail.className = 'small'; detail.textContent = c.detail || '';
    li.append(pill, name, detail);
    if (c.fix) { const fix = document.createElement('code'); fix.textContent = c.fix; li.appendChild(fix); }
    ul.appendChild(li);
  }
}

function renderHeartbeat(h) {
  const e = h.engine || {};
  text($('hb-mode'), (e.mode || 'unknown').toUpperCase());
  text($('hb-engine'), `${e.paused ? 'paused · ' : ''}${e.phase || 'unknown'}${Number.isFinite(e.uptimeSec) ? ` · up ${Math.round(e.uptimeSec / 60)} min` : ''}`);
  const c = h.cloud || null;
  text($('hb-cloud'), c ? (c.ok ? `${c.ageSec}s ago · pass ${c.pass === null ? '?' : c.pass}` : `STALE · ${c.ageSec}s ago`) : 'no cloud heartbeat');
  $('hb-cloud').className = 'big' + (c && !c.ok ? ' bad' : '');
  text($('hb-cloud-note'), c
    ? `${c.service || 'cloud'} · ${c.mode || '?'} · block ${c.lastBlock === null ? '?' : c.lastBlock} · ${c.schedule || 'schedule unknown'}${c.scan && Number.isFinite(c.scan.netUsd) ? ` · best net ${usd(c.scan.netUsd)}` : ''}${c.issues && c.issues.length ? ` · ${c.issues.join('; ')}` : ''}`
    : 'run tools/cloudloop-live.mjs --write-snapshot data/cloud_heartbeat.json');
  text($('hb-gas'), Number.isFinite(h.gas && h.gas.gwei) ? `${h.gas.gwei.toFixed(4)} gwei` : '—');
  $('hb-gas-note').textContent = h.gas && h.gas.waiting ? `above the ${h.gas.ceiling} gwei ceiling: waiting` : (Number.isFinite(h.gas && h.gas.ceiling) ? `ceiling ${h.gas.ceiling} gwei` : 'no ceiling read');
  const s = h.scan || {};
  text($('hb-scan'), s.at ? ago(s.ageSec) : 'no scan yet');
  text($('hb-scan-note'), s.at ? `block ${s.block} · ${s.routes || 0} routes · ${s.approved || 0} approved${Number.isFinite(s.quoteFailPct) ? ` · ${s.quoteFailPct}% quotes failed` : ''}` : 'run chronos scan');
  const p = h.plan;
  text($('hb-plan'), p ? `${p.open} open` : '—');
  text($('hb-plan-note'), p ? `${p.closed} closed · ${Math.round((p.minutes || 0) / 60 * 10) / 10} h estimated work${p.next ? ' · next: ' + p.next : ''}` : 'no ledger read');
  const b = h.best;
  if (!b) { text($('hb-best'), 'no scan yet'); return; }
  const head = document.createElement('div');
  head.className = 'route-head';
  head.textContent = `${(b.path || []).join(' → ')} · ${b.legs || '?'} legs · size ${usd(b.amountUsd)} · net ${usd(b.netUsd)}`;
  const badge = document.createElement('span');
  badge.className = 'pill ' + (b.approved ? 'pass' : 'fail');
  badge.textContent = b.approved ? 'approved' : 'refused';
  head.appendChild(badge);
  const why = document.createElement('div');
  why.className = 'small';
  why.textContent = b.approved ? `break-even ${b.breakEvenBps} bps` : (b.reasons || []).join(' · ');
  $('hb-best').replaceChildren(head, why);
}

function renderPlan(p) {
  const handoff = $('plan-handoff');
  handoff.textContent = p.authorise || '';
  handoff.className = 'handoff';
  text($('plan-deploy'), p.deployCost ? usd(p.deployCost.usd) : (p.deploy ? '—' : 'already deployed'));
  text($('plan-deploy-note'), p.deployCost ? `${eth(p.deployCost.eth)} · gas ≤ ${p.deployCost.gas}` : (p.contract ? 'contract ' + p.contract : 'no priced plan recorded'));
  text($('plan-setup'), p.setupTotal ? usd(p.setupTotal.usd) : '—');
  text($('plan-setup-note'), p.setupTotal ? `${eth(p.setupTotal.eth)} · ${p.setup.length} calls${p.setupTotal.valueEth ? ` · ${p.setupTotal.valueEth} ETH to the executor` : ''}` : 'no setup calls');
  text($('plan-total'), p.total && p.total.usd ? usd(p.total.usd) : '—');
  text($('plan-total-note'), p.total && p.total.eth ? eth(p.total.eth) : '');
  text($('plan-wallet'), Number.isFinite(p.walletBalanceEth) ? eth(p.walletBalanceEth) : '—');
  text($('plan-wallet-note'), p.affordable === null ? '' : (p.affordable ? 'covers the plan' : 'below the plan: top up first'));
  $('plan-wallet-note').className = 'small ' + (p.affordable === false ? 'bad' : p.affordable ? 'ok' : '');
  text($('plan-command'), p.command || 'chronos deploy --v3');
  const tb = $('plan-steps').querySelector('tbody'); tb.innerHTML = '';
  (p.setup || []).forEach((s, i) => tb.appendChild(row([i + 1, s.title, s.why, s.gas])));
  if (!(p.setup || []).length) tb.appendChild(row([{ text: 'no setup calls in the last plan', cls: 'muted' }, '', '', '']));
}

function renderReceipt(r) {
  text($('rcpt-summary'), r.total ? `${r.confirmed} of ${r.total} confirmed${r.failed ? ` · ${r.failed} failed` : ''}` : 'no deploy receipts yet');
  $('rcpt-summary').className = 'summary ' + (r.complete ? 'ok' : r.total && r.failed ? 'bad' : '');
  const tb = $('rcpt-steps').querySelector('tbody'); tb.innerHTML = '';
  for (const s of r.steps) {
    const tr = row([s.title || s.id, { text: s.state, cls: 'pill ' + (s.state === 'confirmed' ? 'pass' : 'not-run') }, s.block, s.gasUsed, s.txHash ? s.txHash.slice(0, 18) + '…' : '—']);
    tb.appendChild(tr);
  }
  if (!r.steps.length) tb.appendChild(row([{ text: 'nothing sent yet', cls: 'muted' }, '', '', '', '']));
}

const int = (n) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '—');
const bps = (n) => (Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n} bps` : '—');
const pillClass = (s) => ({ pass: 'pass', ok: 'pass', fail: 'fail', warn: 'warn' }[String(s || '').toLowerCase()] || 'not-run');

function renderMarket(m) {
  const d = m.discovery;
  text($('mk-found'), d ? `${int(d.usable)} / ${int(d.found)}` : '—');
  text($('mk-found-note'), d ? `${int(d.broken)} broken · ${int(d.dead)} dead routes · ${int(d.quoted)} quoted` : 'no scan yet: run chronos scan');
  text($('mk-broken'), d ? int(d.broken) : '—');
  text($('mk-broken-note'), d ? `of ${int(d.found)} discovered pools` : 'no scan yet');
  text($('mk-gas'), d && Number.isFinite(d.gasGwei) ? `${d.gasGwei} gwei` : '—');
  text($('mk-gas-note'), d && Number.isFinite(d.premiumBps) ? `flash premium ${d.premiumBps} bps` : 'no gas read');
  text($('mk-quotes'), d && d.quotes ? int(d.quotes.unique) : '—');
  text($('mk-quotes-note'), d && d.quotes ? `${int(d.quotes.failed)} failed · ${int(d.quotes.reused)} reused` : 'no quote read');
  const f = m.frontier;
  text($('mk-frontier-note'), f ? `${int(f.summary && f.summary.outside)} outside · ${int(f.summary && f.summary.priced)} priced · ${usdBig(f.summary && f.summary.reserveUsd)} reserve${f.summary && Number.isFinite(f.summary.widestBps) ? ` · widest ${bps(f.summary.widestBps)}` : ''}${f.at ? ` · ${f.at}` : ''}` : (m.cache ? `no frontier read · ${int(m.cache.markets)} markets cached` : 'no frontier read'));
  const tb = $('mk-frontier').querySelector('tbody'); tb.innerHTML = '';
  for (const r of (f ? f.rows : [])) tb.appendChild(row([r.name, usdBig(r.reserveUsd), Number.isFinite(r.priceUsd) ? r.priceUsd.toFixed(4) : '—', bps(r.dislocationBps)]));
  if (!(f && f.rows.length)) tb.appendChild(row([{ text: 'no priced pool yet', cls: 'muted' }, '', '', '']));
}

function renderRoute(r) {
  text($('route-summary'), r.state === 'no data' ? 'no scan yet: run chronos scan' : `${int(r.total)} candidates · ${int(r.approved)} approved · ${int(r.optimised)} optimised · block ${int(r.block)}${r.at ? ` · ${ago(Math.max(0, last.at - r.at))}` : ''}`);
  $('route-summary').className = 'summary ' + (r.approved ? 'ok' : 'bad');
  const tb = $('route-table').querySelector('tbody'); tb.innerHTML = '';
  for (const c of r.candidates) {
    tb.appendChild(row([c.rank, (c.path || []).join(' → '), c.legsCount, usd(c.amountUsd), usd(c.netUsd), { text: c.approved ? 'approved' : 'refused', cls: 'pill ' + (c.approved ? 'pass' : 'fail') }]));
  }
  if (!r.candidates.length) tb.appendChild(row([{ text: 'no candidate in the last scan', cls: 'muted' }, '', '', '', '', '']));
  const legs = $('route-legs').querySelector('tbody'); legs.innerHTML = '';
  const first = r.candidates[0];
  for (const l of (first ? first.legs : [])) {
    legs.appendChild(row([l.venue, `${l.from} → ${l.to}`, Number.isFinite(l.fee) ? l.fee : '—', Number.isFinite(l.impactBps) ? l.impactBps : '—', l.ready ? 'ready' : (l.pending ? l.pending.call : 'not ready')]));
  }
  if (!(first && first.legs.length)) legs.appendChild(row([{ text: 'no legs recorded', cls: 'muted' }, '', '', '', '']));
}

function renderMoney(m) {
  text($('mn-live'), `${int(m.live)} / ${int(m.total)}`);
  text($('mn-live-note'), 'models measured live; the rest name what they need');
  text($('mn-policies'), int(m.policies.length));
  text($('mn-policies-note'), 'rules, each with the code that enforces it');
  text($('mn-leads'), `${int(m.measured)} / ${int(m.leads.length)}`);
  text($('mn-leads-note'), 'leads measured; an unmeasured one names the read that would measure it');
  const mt = $('mn-models').querySelector('tbody'); mt.innerHTML = '';
  for (const x of m.models) mt.appendChild(row([x.name, { text: x.live ? 'live' : 'not live', cls: 'pill ' + (x.live ? 'pass' : 'not-run') }, x.edge, x.need || '—']));
  const ul = $('mn-untapped'); ul.innerHTML = '';
  for (const l of m.leads) {
    const li = document.createElement('li');
    const tagEl = document.createElement('span'); tagEl.className = 'pill ' + (l.measured ? 'pass' : 'not-run'); tagEl.textContent = l.measured ? 'measured' : 'unmeasured';
    const strong = document.createElement('strong'); strong.textContent = l.title + (Number.isFinite(l.valueUsd) ? ` · ${usd(l.valueUsd)}` : '');
    const small = document.createElement('span'); small.className = 'small'; small.textContent = `${l.why} · ${l.do} · need: ${l.need}`;
    li.append(tagEl, strong, small); ul.appendChild(li);
  }
  const pl = $('mn-policy-list'); pl.innerHTML = '';
  for (const p of m.policies) {
    const li = document.createElement('li');
    const strong = document.createElement('strong'); strong.textContent = p.id;
    const small = document.createElement('span'); small.className = 'small'; small.textContent = p.rule;
    const code = document.createElement('code'); code.textContent = p.enforced;
    li.append(strong, small, code); pl.appendChild(li);
  }
}

function renderOperations(o) {
  const e = o.engine || {};
  text($('op-mode'), e.mode ? String(e.mode).toUpperCase() : '—');
  text($('op-mode-note'), e.mode ? `${e.paused ? 'paused · ' : ''}${e.phase || 'unknown'}${Number.isFinite(e.uptimeSec) ? ` · up ${Math.round(e.uptimeSec / 60)} min` : ''}${Number.isFinite(e.balanceEth) ? ` · ${e.balanceEth} ETH` : ''}` : 'no engine state file');
  const c = o.cadence;
  text($('op-cadence'), c && c.stats && Number.isFinite(c.stats.medianMs) ? `${Math.round(c.stats.medianMs / 1000)} s` : '—');
  text($('op-cadence-note'), c ? `${int(c.scans)} scans · ${int(c.stats && c.stats.perHour)}/h · worst ${c.stats && Number.isFinite(c.stats.maxMs) ? Math.round(c.stats.maxMs / 1000) : '—'} s` : 'no engine log read');
  const a = o.audit;
  text($('op-audit'), a ? `${int(a.pass)} pass · ${int(a.fail)} fail` : '—');
  text($('op-audit-note'), a ? `${a.at || ''}${a.next ? ` · next: ${a.next}` : ''}` : 'no audit recorded');
  const rows = o.connections ? o.connections.rows : [];
  const ok = rows.filter((x) => x.status === 'ok').length;
  text($('op-conn'), rows.length ? `${ok} / ${rows.length}` : '—');
  text($('op-conn-note'), o.connections && o.connections.at ? `probed ${o.connections.at}` : 'no connection probe');
  const rt = $('op-reasons').querySelector('tbody'); rt.innerHTML = '';
  for (const x of (c && c.long ? c.long.reasons : [])) rt.appendChild(row([x.kind, int(x.count)]));
  if (!(c && c.long)) rt.appendChild(row([{ text: 'no cadence read', cls: 'muted' }, '']));
  const ct = $('op-checks').querySelector('tbody'); ct.innerHTML = '';
  for (const x of (a ? a.checks : [])) ct.appendChild(row([x.id, { text: x.status, cls: 'pill ' + pillClass(x.status) }, x.detail]));
  if (!(a && a.checks.length)) ct.appendChild(row([{ text: 'nothing audited yet', cls: 'muted' }, '', '']));
  const nt = $('op-conns').querySelector('tbody'); nt.innerHTML = '';
  for (const x of rows) nt.appendChild(row([x.id, { text: x.status, cls: 'pill ' + pillClass(x.status) }, x.detail]));
  if (!rows.length) nt.appendChild(row([{ text: 'nothing probed yet', cls: 'muted' }, '', '']));
}

function renderResearch(r) {
  text($('rs-window'), r.from !== null && r.to !== null ? `${int(r.from)} → ${int(r.to)}` : (r.state === 'measured' ? 'measured' : '—'));
  text($('rs-window-note'), r.at ? `blocks · ${r.at}` : 'no research recorded: run chronos research');
  const t = r.totals;
  text($('rs-txs'), t ? `${int(t.succeeded)} / ${int(t.transactions)}` : '—');
  text($('rs-txs-note'), t ? 'succeeded' : 'no window measured');
  text($('rs-profit'), t ? int(t.profitable) : '—');
  text($('rs-profit-note'), t ? `of ${int(t.transactions)} kept profit after gas` : 'no window measured');
  text($('rs-median'), t ? usd(t.medianProfitUsd) : '—');
  text($('rs-median-note'), t && Number.isFinite(t.medianGas) ? `median gas ${int(t.medianGas)}` : '');
  const lt = $('rs-legs').querySelector('tbody'); lt.innerHTML = '';
  for (const x of r.legs) lt.appendChild(row([x.legs, int(x.count)]));
  if (!r.legs.length) lt.appendChild(row([{ text: 'no legs measured', cls: 'muted' }, '']));
  const vt = $('rs-venues').querySelector('tbody'); vt.innerHTML = '';
  for (const v of r.venues) vt.appendChild(row([v.venue, int(v.swaps)]));
  if (!r.venues.length) vt.appendChild(row([{ text: 'no venue measured', cls: 'muted' }, '']));
  const ul = $('rs-lessons'); ul.innerHTML = '';
  for (const l of r.lessons) {
    const li = document.createElement('li');
    const strong = document.createElement('strong'); strong.textContent = l.claim;
    const small = document.createElement('span'); small.className = 'small'; small.textContent = `${l.action} · check: ${l.check}`;
    li.append(strong, small); ul.appendChild(li);
  }
  if (!r.lessons.length) { const li = document.createElement('li'); li.className = 'muted'; li.textContent = 'no lesson recorded: run chronos history study'; ul.appendChild(li); }
}

function renderAudit(a) {
  text($('au-summary'), a.count ? `${int(a.count)} entries, newest first` : 'no audit data yet');
  $('au-summary').className = 'summary ' + (a.count ? '' : 'bad');
  const tb = $('au-entries').querySelector('tbody'); tb.innerHTML = '';
  for (const x of a.entries) {
    tb.appendChild(row([x.at ? new Date(x.at).toLocaleString() : '—', x.kind, { text: x.state, cls: 'pill ' + pillClass(x.state) }, x.title, x.detail || '—']));
  }
  if (!a.entries.length) tb.appendChild(row([{ text: 'nothing recorded yet', cls: 'muted' }, '', '', '', '']));
}

function render(doc) {
  last = doc;
  renderReadiness(doc.readiness);
  renderHeartbeat(doc.heartbeat);
  renderMarket(doc.market);
  renderRoute(doc.route);
  renderPlan(doc.plan);
  renderReceipt(doc.receipt);
  renderMoney(doc.money);
  renderOperations(doc.operations);
  renderResearch(doc.research);
  renderAudit(doc.audit);
  const bad = !doc.readiness.ok;
  $('health-dot').className = 'dot ' + (bad ? 'bad' : 'ok');
  text($('meta'), `v${doc.version || '?'} · chain ${doc.chainId || '?'} · ${new Date((doc.at || 0) * 1000).toLocaleTimeString()}`);
  text($('stamp'), `updated ${new Date().toLocaleTimeString()}`);
}

async function poll() {
  try {
    const r = await fetch('/api/telemetry', { headers: { accept: 'application/json' }, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    render(await r.json());
  } catch (e) {
    text($('meta'), 'not reachable: ' + (e && e.message ? e.message : e));
  }
}

$('copy-command').addEventListener('click', async () => {
  const cmd = ($('plan-command').textContent || 'chronos deploy --v3').trim();
  try { await navigator.clipboard.writeText(cmd); $('copy-command').textContent = 'Copied'; }
  catch (_) { $('copy-command').textContent = 'Select it and copy'; }
  setTimeout(() => { $('copy-command').textContent = 'Copy command'; }, 1600);
});

addEventListener('hashchange', show);
show();
poll();
setInterval(poll, POLL_MS);
