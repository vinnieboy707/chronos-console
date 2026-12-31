// PURPOSE: Chronos site — the interactive layer. Vanilla, no dependencies, no third-party requests.
// Chronos site — the interactive layer. Vanilla, no dependencies, no third-party requests.
//
// Two jobs:
//   1. the guided walkthrough of the six remaining mainnet steps, with progress kept in this browser;
//   2. the live read-only mainnet panel, filled from GET /api/state (fixed calls in the worker, never from here).
//
// Honesty rules this file follows:
//   · a step is "verified" only when a live chain check passes; a local checkbox is labelled a local note;
//   · a failed or missing read renders "unknown", never 0 and never a stale number;
//   · nothing here signs, sends, connects a wallet or writes anything but localStorage.
'use strict';
(function () {

  var KEY = 'chronos.walk.v1';
  var STEPS = ['cloud', 'keys', 'service', 'pack', 'executor', 'kms'];
  var MIN_OPERATOR_ETH = 0.002; // EXEC_MIN_GAS_ETH default (POLICIES.md §3.2)

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function load() {
    try {
      var raw = window.localStorage.getItem(KEY);
      var value = raw ? JSON.parse(raw) : null;
      if (!value || typeof value !== 'object') return { local: {}, current: 0 };
      return { local: value.local && typeof value.local === 'object' ? value.local : {}, current: Number(value.current) || 0 };
    } catch (_) {
      return { local: {}, current: 0 };
    }
  }

  function save(value) {
    try { window.localStorage.setItem(KEY, JSON.stringify(value)); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* a private window is allowed to refuse */ }
  }

  var memory = load();
  var live = null; // the last /api/state body, or null
  var _liveError = null;
  var inflight = null;

  // ---------- walkthrough ----------

  function stepElements() {
    return $$('.wstep').map(function (el, index) {
      return { id: el.getAttribute('data-step'), index: index, el: el, summary: $('summary', el) };
    });
  }

  function isVerified(id) {
    if (id !== 'executor' || !live || !live.operator) return false;
    var eth = live.operator.eth === null || live.operator.eth === undefined ? NaN : Number(live.operator.eth);
    return live.operator.isOperator === true && window.isFinite(eth) && eth >= MIN_OPERATOR_ETH;
  }

  function badgeFor(id) {
    if (isVerified(id)) return { state: 'verified', text: 'verified on chain' };
    if (memory.local[id]) return { state: 'local', text: 'ran (local note)' };
    return { state: 'idle', text: 'not started' };
  }

  function paintBadges() {
    $$('.wstep').forEach(function (el) {
      var id = el.getAttribute('data-step');
      var badge = $('[data-badge]', el);
      if (!badge) return;
      var next = badgeFor(id);
      badge.setAttribute('data-state', next.state);
      badge.textContent = next.text;
    });
    paintProgress();
  }

  function paintProgress() {
    var verified = STEPS.filter(isVerified).length;
    var noted = STEPS.filter(function (id) { return memory.local[id] && !isVerified(id); }).length;
    var fill = $('#wfill');
    var count = $('#wcount');
    if (fill) fill.style.width = (verified / STEPS.length * 100).toFixed(1) + '%';
    if (count) {
      count.textContent = verified + ' of ' + STEPS.length + ' verified on chain · ' + noted
        + (noted === 1 ? ' recorded locally' : ' recorded locally') + ' · the other steps are verified only by the console';
    }
  }

  function openStep(index, focus) {
    var steps = stepElements();
    if (!steps.length) return;
    index = Math.max(0, Math.min(steps.length - 1, index));
    steps.forEach(function (step, i) {
      var open = i === index;
      if (step.el.open !== open) step.el.open = open;
      if (step.summary) step.summary.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    memory.current = index;
    save(memory);
    if (focus && steps[index].summary) steps[index].summary.focus();
  }

  function wireWalkthrough() {
    var steps = stepElements();
    steps.forEach(function (step, index) {
      step.summary.setAttribute('aria-expanded', step.el.open ? 'true' : 'false');
      step.el.addEventListener('toggle', function () {
        step.summary.setAttribute('aria-expanded', step.el.open ? 'true' : 'false');
        if (step.el.open) {
          steps.forEach(function (other) { if (other !== step && other.el.open) other.el.open = false; });
          memory.current = index;
          save(memory);
        }
      });
      step.summary.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          var next = index;
          if (event.key === 'ArrowDown') next = (index + 1) % steps.length;
          if (event.key === 'ArrowUp') next = (index - 1 + steps.length) % steps.length;
          if (event.key === 'Home') next = 0;
          if (event.key === 'End') next = steps.length - 1;
          steps[next].summary.focus();
        }
      });
      var localBox = $('[data-local]', step.el);
      if (localBox) {
        localBox.checked = !!memory.local[step.id];
        localBox.addEventListener('change', function () {
          if (localBox.checked) memory.local[step.id] = true; else delete memory.local[step.id];
          save(memory);
          paintBadges();
          announce(step.id + ': ' + (localBox.checked ? 'recorded on this device (local note, not a verification)' : 'local note removed'));
        });
      }
    });

    var prev = $('#wprev');
    var next = $('#wnext');
    if (prev) prev.addEventListener('click', function () { openStep(memory.current - 1, true); });
    if (next) next.addEventListener('click', function () { openStep(memory.current + 1, true); });

    openStep(memory.current, false);
    paintBadges();
  }

  // ---------- copy buttons ----------

  function announce(text) {
    var region = $('#copystat');
    if (region) region.textContent = text;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      document.body.removeChild(area);
      return ok ? resolve() : reject(new Error('copy refused'));
    });
  }

  function wireCopy() {
    $$('[data-copy]').forEach(function (button) {
      button.addEventListener('click', function () {
        var text = button.getAttribute('data-copy');
        copyText(text).then(function () {
          announce('copied: ' + text);
          var old = button.textContent;
          button.textContent = 'copied';
          window.setTimeout(function () { button.textContent = old; }, 1200);
        }).catch(function () {
          announce('copy failed — select the command and copy it by hand: ' + text);
        });
      });
    });
  }

  // ---------- live panel ----------

  function field(name, value) {
    var cell = document.querySelector('[data-field="' + name + '"]');
    if (!cell) return;
    if (value === null || value === undefined || value === '' || (typeof value === 'number' && !window.isFinite(value))) {
      cell.textContent = 'unknown';
      cell.setAttribute('data-state', 'unknown');
      return;
    }
    cell.textContent = String(value);
    cell.setAttribute('data-state', 'known');
  }

  function setDot(state, text) {
    var dot = $('#dot');
    if (dot) dot.setAttribute('data-state', state);
    var readat = $('#readat');
    if (readat) readat.textContent = text;
  }

  function renderError(message) {
    live = null;
    _liveError = message;
    ['chainId', 'blockNumber', 'owner', 'paused', 'maxLegs', 'isOperator', 'contractEth', 'operatorEth'].forEach(function (name) {
      field(name, null);
    });
    setDot('error', 'no live answer: ' + message);
    var box = $('#liveerr');
    if (box) { box.hidden = false; box.textContent = 'Read failed: ' + message + '. Nothing is shown as current until a read succeeds.'; }
    paintBadges();
  }

  function renderState(body) {
    live = body;
    _liveError = null;
    var unknown = Array.isArray(body.unknown) ? body.unknown : [];
    var why = {};
    unknown.forEach(function (row) { if (row && row.field) why[row.field] = row.why; });

    field('chainId', body.chainId === 42161 ? '42161 (Arbitrum One)' : String(body.chainId));
    field('blockNumber', body.blockNumber ? '#' + Number(body.blockNumber).toLocaleString('en-US') : null);
    field('owner', body.contract ? body.contract.owner : null);
    field('paused', body.contract && body.contract.paused !== null ? String(body.contract.paused) : null);
    field('maxLegs', body.contract ? body.contract.maxLegs : null);
    field('isOperator', body.operator && body.operator.isOperator !== null ? String(body.operator.isOperator) : null);
    field('contractEth', body.contract && body.contract.eth !== null ? body.contract.eth + ' ETH' : null);
    field('operatorEth', body.operator && body.operator.eth !== null ? body.operator.eth + ' ETH' : null);

    // A field that came back null carries its own reason rather than a shared "error".
    Object.keys(why).forEach(function (name) {
      var cell = document.querySelector('[data-field="' + name + '"]');
      if (cell) cell.title = why[name];
    });

    var when = body.readAt ? new Date(body.readAt).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'unknown time';
    if (body.blockNumber) {
      setDot(unknown.length ? 'warn' : 'ok',
        'block #' + Number(body.blockNumber).toLocaleString('en-US') + ' · read ' + when
        + (unknown.length ? ' · ' + unknown.length + ' field(s) unknown' : ''));
    } else {
      setDot('warn', 'read ' + when + ' · block not answered');
    }
    var box = $('#liveerr');
    if (box) { box.hidden = true; box.textContent = ''; }
    paintBadges();
  }

  function refresh() {
    if (inflight) inflight.abort();
    var controller = new AbortController();
    inflight = controller;
    var button = $('#refresh');
    if (button) { button.disabled = true; button.textContent = 'reading…'; }
    var timer = window.setTimeout(function () { controller.abort(); }, 12000);
    fetch('/api/state', { signal: controller.signal, headers: { accept: 'application/json' }, cache: 'no-store' })
      .then(function (response) {
        return response.json().catch(function () { return null; }).then(function (body) {
          if (!response.ok) throw new Error((body && body.error) || ('HTTP ' + response.status));
          if (!body) throw new Error('the route did not return JSON');
          return body;
        });
      })
      .then(renderState)
      .catch(function (error) {
        if (error && error.name === 'AbortError') return renderError('the read timed out');
        renderError(String(error && error.message ? error.message : error));
      })
      .then(function () {
        window.clearTimeout(timer);
        inflight = null;
        if (button) { button.disabled = false; button.textContent = 'Refresh'; }
      });
  }

  function wireLive() {
    var button = $('#refresh');
    if (button) button.addEventListener('click', refresh);
    window.setInterval(function () {
      if (document.hidden) return;
      refresh();
    }, 60000);
    refresh();
  }

  function start() {
    wireCopy();
    wireWalkthrough();
    wireLive();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
