'use strict';
// The command center's whole client. One poll of GET /api/telemetry renders whichever view the hash names.
// It only ever reads: there is no fetch with a method, no form, and no code path that could send a transaction.
const $ = (id) => document.getElementById(id);
const VIEWS = ['readiness', 'center', 'plan', 'receipt'];
const POLL_MS = 3000;
let last = null;

const text = (el, v, fallback = '—') => { if (el) el.textContent = v === null || v === undefined || v === '' ? fallback : String(v); };
const usd = (n) => (Number.isFinite(n) ? `$${n.toFixed(4)}` : '—');
const eth = (n) => (Number.isFinite(n) ? `${n.toFixed(6)} ETH` : '—');
const ago = (s) => (Number.isFinite(s) ? (s < 90 ? `${Math.round(s)} s ago` : `${Math.round(s / 60)} min ago`) : '—');

function row(cells, tag = 'td') {
  const tr = document.createElement('tr');
  for (const c of cells) {
    const td = document.createElement(tag);
    if (c && typeof c === 'object') { td.textContent = c.text; if (c.cls) td.className = c.cls; } else td.textContent = c === null || c === undefined ? '—' : String(c);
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

function render(doc) {
  last = doc;
  renderReadiness(doc.readiness);
  renderHeartbeat(doc.heartbeat);
  renderPlan(doc.plan);
  renderReceipt(doc.receipt);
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
