// PURPOSE: Genie on the web — a read-only briefing, not a trading console.
// Genie on the web — a read-only briefing, not a trading console.
//
// The real Genie runs in your terminal, where the owner keystore and the executor live. This page has no key, no wallet,
// no write route and no way to sign: it reads the same fixed /api/state the live panel uses and answers a small set of
// questions from that data plus the policy facts in this file. If a value is unknown it says unknown.
'use strict';
(function () {

  var FACTS = {
    steps: 'Six steps remain: cloud, keys, service, pack, executor, KMS. The walkthrough above lists each one, in order, with its command.',
    stops: 'A trade is refused before it is sent when: it is below the net-profit floor, the size exceeds available liquidity, a leg\'s price impact is over the slippage cap, the daily drawdown is spent, a factory or pool is not allowlisted, the contract is paused, or no simulation passes. The engine re-simulates every send and the contract itself reverts below minProfit.',
    page: 'No. This page is read-only by construction: it fetches one fixed JSON route, cannot sign, send, deploy or connect a wallet, and holds no key. Execution happens only in your terminal, under your owner and operator keys.',
    autonomy: 'Genie in your terminal scans, sizes, decides and reports on its own schedule, but a send still passes the same floor, drawdown, allowlist and simulation checks. Autonomy is not a bypass; SHADOW mode sends nothing at all.'
  };

  var $ = function (sel) { return document.querySelector(sel); };
  var out, status;

  function say(text) {
    if (!out) return;
    out.textContent = text;
    if (status) status.textContent = 'Genie answered from the page\'s read-only state.';
  }

  function liveText(body) {
    if (!body) return 'The live read is unavailable right now, so I will not guess: chain, block and contract state are unknown.';
    function v(x, fallback) { return x === null || x === undefined || x === '' ? (fallback || 'unknown') : String(x); }
    var chain = v(body.chainId);
    var block = v(body.blockNumber);
    var paused = body.paused === null || body.paused === undefined ? 'unknown' : (body.paused ? 'paused' : 'not paused');
    var owner = v(body.owner);
    var op = body.operator || {};
    var isOp = op.isOperator === null || op.isOperator === undefined ? 'unknown' : (op.isOperator ? 'yes' : 'no');
    var eth = op.eth === null || op.eth === undefined ? 'unknown' : op.eth + ' ETH';
    return 'Chain ' + chain + ', block ' + block + '. Contract ' + paused + ', owner ' + owner + '. The operator is ' + isOp + ' and holds ' + eth + '. These are reads at that block, not a promise about the next one.';
  }

  function answer(q) {
    if (q === 'state') return liveText(window.__chronosLive);
    if (q === 'page') return FACTS.page;
    if (q === 'stops') return FACTS.stops;
    if (q === 'autonomy') return FACTS.autonomy;
    if (q === 'steps') return FACTS.steps;
    return 'I answer five things on this page: the live state, what this page can do, what stops a bad trade, how autonomy is bounded, and what is left. Everything else belongs in the terminal.';
  }

  function read() {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 9000) : null;
    return fetch('/api/state', { signal: ctrl ? ctrl.signal : undefined, headers: { accept: 'application/json' }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('read failed'); return r.json(); })
      .then(function (b) { window.__chronosLive = b; return b; })
      .catch(function () { window.__chronosLive = null; return null; })
      .then(function (b) { if (timer) clearTimeout(timer); return b; });
  }

  function init() {
    out = $('#genie-out');
    status = $('#genie-status');
    if (!out) return;
    var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-genie]'));
    buttons.forEach(function (b) {
      b.addEventListener('click', function () {
        var q = b.getAttribute('data-genie');
        say('…');
        read().then(function () { say(answer(q)); }).catch(function () { say('unknown'); });
      });
    });
    var ask = $('#genie-ask');
    if (ask) ask.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = $('#genie-q');
      var text = (input && input.value ? input.value : '').toLowerCase();
      var q = /trade|send|buy|sell|execute/.test(text) ? 'page'
        : /stop|safe|risk|drawdown|slippage/.test(text) ? 'stops'
        : /auto|schedule|alone/.test(text) ? 'autonomy'
        : /left|next|step|deploy/.test(text) ? 'steps'
        : 'state';
      say('…');
      read().then(function () { say(answer(q)); }).catch(function () { say('unknown'); });
    });
    read().then(function (b) {
      if (status) status.textContent = b ? 'Genie is reading the chain. Ask a question.' : 'The live read is unavailable; answers will say unknown rather than guess.';
    }).catch(function () { if (status) status.textContent = 'The live read is unavailable; answers will say unknown rather than guess.'; });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
