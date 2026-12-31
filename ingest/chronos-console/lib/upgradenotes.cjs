// PURPOSE: Upgradenotes module or file in chronos-console.
'use strict';
// Upgrade notes (2.15.0): one line each for a setting whose MEANING changed while your value stayed in your .env.
// Nothing here changes a setting: an owner-set value is the owner's to change (chronos set). install.sh prints these
// after every install; go.sh passes the version it is upgrading from (CHRONOS_FROM_VERSION).
//
// EXEC_TIP_SHARE_BPS changed meaning in 2.11.1. Before (2.10.x and earlier): the share of the surplus ABOVE YOUR FLOOR
// bid as priority fee (default 5000). Since 2.11.1: the share of the trade's GROSS profit (default 1000 = 10%), still
// capped at the surplus above your floor and at today's gas-loss room (lib/executor.cjs). Gross is always at least the
// surplus, so an old value asks for more than it used to: 5000 asks for half of gross, 8000 for 80%. Where that is more
// than the surplus above your floor, the bid is cut to the surplus, and the executor's on-chain minimum (worst-case gas
// at twice the base fee, plus the bid, plus the floor) can then no longer be met, so the trade is not sent (fail closed;
// proven in test/execution.test.cjs). An old value therefore costs trades, never money.
const OLD_MEANING_BEFORE = '2.11.1';
// with no "from" version: a value above 2000 (20% of gross, the most the 14 Dec 2026 block study saw a winner bid on its
// largest hits) is taken to be one set under the old meaning, whose own default was 5000
const OLD_STYLE_ABOVE = 2000;
const cmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const isVersion = (v) => /^\d+\.\d+\.\d+$/.test(String(v || ''));

/** env: your .env values · from: the version installed before this one, or '' when unknown → [one-line notes] */
function notes({ env = {}, from = '' } = {}) {
  const out = [];
  const raw = env.EXEC_TIP_SHARE_BPS;
  if (raw !== undefined && String(raw).trim() !== '') {
    const v = Number(raw);
    const old = isVersion(from) ? cmp(from, OLD_MEANING_BEFORE) < 0 : (Number.isFinite(v) && v > OLD_STYLE_ABOVE);
    if (old) {
      const pct = Number.isFinite(v) ? `${(v / 100).toFixed(v % 100 ? 1 : 0)}%` : 'an unreadable share';
      out.push(`note: EXEC_TIP_SHARE_BPS=${String(raw).trim()} in your .env was set when it meant a share of the surplus above your floor; since 2.11.1 it is a share of the trade's gross profit, so it now asks to bid up to ${pct} of gross; a trade where that is more than the surplus above your floor is not sent (the bid is cut to the surplus, and the trade can then no longer cover its worst-case gas on-chain). Nothing was changed: keep it, or use the new default with  chronos set EXEC_TIP_SHARE_BPS 1000`);
    }
  }
  return out;
}

module.exports = { notes, OLD_MEANING_BEFORE, OLD_STYLE_ABOVE };
