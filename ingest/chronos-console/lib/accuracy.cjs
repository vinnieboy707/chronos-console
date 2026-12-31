// PURPOSE: Accuracy module or file in chronos-console.
'use strict';
// accuracy.cjs — R8 accuracy and persistence, in one place.
//
// The rule text is docs/skills/R8-accuracy-and-persistence.md. The parameters it
// prints are docs/skills/retry-ladder.json, and this module reads that file; it
// never restates a value.
//
// It holds five things, and each has a test that fails when it is removed:
//
//   Reading     a value with its source and read time, or FAILED with the error
//   Ladder      rung 1 retry, rung 2 different method, rung 3 second source,
//               rung 4 report, inside the caps
//   moneyClaim  two independent sources agree, or the claim is refused
//   sendStep    a send is attempted once and never retried
//   loadParams  the one file, checked for every value it must carry
//
// It reads no network and writes nothing.

const { existsSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

const PARAMS = join('docs', 'skills', 'retry-ladder.json');
const REQUIRED = [
  'attemptsPerMethod', 'methodsPerTarget', 'totalAttemptsPerFact',
  'waitsMs', 'timeoutsMs', 'stepBudgetMs', 'resendSends',
];

function findRoot(start = __dirname) {
  let walk = start;
  for (let step = 0; step < 8; step += 1) {
    if (existsSync(join(walk, PARAMS))) return walk;
    const parent = dirname(walk);
    if (parent === walk) break;
    walk = parent;
  }
  throw new Error(`${PARAMS} not found above ${start}`);
}

function loadParams(root = findRoot()) {
  const raw = JSON.parse(readFileSync(join(root, PARAMS), 'utf8'));
  const missing = REQUIRED.filter((key) => raw[key] === undefined);
  if (missing.length > 0) throw new Error(`${PARAMS}: no ${missing.join(', ')}`);
  return raw;
}

// A reading is a value with its source and the time it was read, or FAILED with
// the error. A failed read renders as FAILED: it never renders as 0, as an empty
// list, or as "none found".
class Reading {
  constructor({ value, source, readAt, secondary = false }) {
    if (source === undefined || source === null || String(source).trim() === '') {
      throw new Error('a value with no source is not printed');
    }
    this.value = value;
    this.source = source;
    this.readAt = readAt;
    this.secondary = secondary;
    this.error = null;
  }

  static failed(target, attempts, error) {
    const reading = Object.create(Reading.prototype);
    reading.value = null;
    reading.source = null;
    reading.readAt = null;
    reading.secondary = false;
    reading.target = target;
    reading.attempts = [...attempts];
    reading.error = String(error);
    reading.rung = 4;
    return reading;
  }

  get ok() {
    return this.error === null;
  }

  render() {
    if (!this.ok) return `FAILED: ${this.error}`;
    const name = this.secondary ? `${this.source} (secondary)` : this.source;
    return `${this.value} (source: ${name}, read: ${this.readAt})`;
  }
}

// One call under its budget. A call past it fails closed as a timeout.
function callWithTimeout(call, timeoutMs) {
  let timer;
  const budget = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer inside ${timeoutMs} ms`)), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve().then(() => call(timeoutMs)), budget])
    .finally(() => clearTimeout(timer));
}

// The four rungs, inside the caps the parameter file sets.
//
// methods is [{ label, call }]. Each call takes the timeout in milliseconds and
// returns a value or throws. The first method is the plain read, the second is a
// different method, the third is the second source.
class Ladder {
  constructor(target, methods, options = {}) {
    this.target = target;
    this.methods = [...methods];
    this.params = options.params || loadParams();
    this.sleep = options.sleep || ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.clock = options.clock || (() => new Date().toISOString());
    this.attempts = [];
  }

  timeoutFor(attempt) {
    const list = this.params.timeoutsMs;
    return list[Math.min(attempt, list.length - 1)];
  }

  // The wait before the next attempt: 1 s, 3 s, then 9 s for every one after.
  async waitFor() {
    const list = this.params.waitsMs;
    const ms = list[Math.min(this.attempts.length - 1, list.length - 1)];
    await this.sleep(ms);
    return ms;
  }

  async run() {
    if (this.params.resendSends) throw new Error('a ladder never resends a send');
    const chosen = this.methods.slice(0, this.params.methodsPerTarget);
    for (let index = 0; index < chosen.length; index += 1) {
      const { label, call } = chosen[index];
      for (let attempt = 0; attempt < this.params.attemptsPerMethod; attempt += 1) {
        if (this.attempts.length >= this.params.totalAttemptsPerFact) return this.report();
        if (attempt > 0 || index > 0) await this.waitFor();
        const timeoutMs = this.timeoutFor(attempt);
        try {
          const value = await callWithTimeout(call, timeoutMs);
          return new Reading({ value, source: label, readAt: this.clock(), secondary: index === 2 });
        } catch (error) {
          this.attempts.push({
            method: label, attempt: attempt + 1, rung: Math.max(index, 1), timeoutMs,
            error: `${error && error.message ? error.message : error}`,
          });
        }
      }
    }
    return this.report();
  }

  report() {
    const tried = this.attempts.length > 0
      ? this.attempts.map((row) => `${row.method} attempt ${row.attempt}: ${row.error}`).join('; ')
      : 'nothing was tried';
    const methods = new Set(this.attempts.map((row) => row.method)).size;
    const missing = `${this.target} was read by ${methods} method(s) and failed`;
    const unblock = `give ${this.target} a source that answers, or name the fact it is missing`;
    return Reading.failed(this.target, this.attempts, `${missing}. Tried: ${tried}. Unblock: ${unblock}`);
  }
}

// Two independent sources agree, or the claim is refused with both printed.
// sources is [{ name, value }]. One source, two readings of one source, or two
// sources that disagree all refuse. Nothing is returned in their place.
function moneyClaim(target, sources) {
  const rows = (sources || []).map(([name, value]) => [String(name), value]);
  const names = rows.map(([name]) => name);
  if (rows.length < 2 || new Set(names).size < 2) {
    throw new Error(`${target}: a number that moves money needs two independent sources, saw ${
      names.length > 0 ? names.join(', ') : 'none'}`);
  }
  const [firstName, first] = rows[0];
  for (const [secondName, second] of rows.slice(1)) {
    if (second !== first) {
      throw new Error(`${target}: sources disagree: ${firstName} says ${first}, ${
        secondName} says ${second}; difference ${Math.abs(first - second)}`);
    }
  }
  return { value: first, sources: names.slice(0, 2) };
}

// Attempt a send once. A failure is reported and never repeated.
async function sendStep(send, timeoutMs = loadParams().timeoutsMs[0]) {
  let calls = 0;
  try {
    const value = await callWithTimeout((ms) => {
      calls += 1;
      return send(ms);
    }, timeoutMs);
    const reading = new Reading({ value, source: 'send', readAt: new Date().toISOString() });
    reading.calls = calls;
    return reading;
  } catch (error) {
    const reading = Reading.failed('send', [{ method: 'send', attempt: 1, error: String(error && error.message ? error.message : error) }], error && error.message ? error.message : error);
    reading.calls = calls;
    return reading;
  }
}

module.exports = { Reading, Ladder, moneyClaim, sendStep, loadParams, findRoot, PARAMS };
