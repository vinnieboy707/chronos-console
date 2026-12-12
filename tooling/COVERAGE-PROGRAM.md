# The coverage program: what the numbers mean

This file closes the coverage program. It says what was counted, what was proved, what is shape only, what is
excluded and why, and what the checker itself got wrong before it could be trusted. A reader who has never seen this
tree should be able to read it once and know how to judge the number.

## The short version

`tooling/integrity.mjs` walks every module and function in `ingest/chronos-console`, finds which of them a test
reaches, and prints one row:

```
| modules | functions | calls mapped | contradictions | dead exports | drift | untested | verdict |
```

`untested` is the number of exported names that no test calls. It is not a score. It is a list, and every name on it
has been put in a group that says what can be done about it.

## What the checker got wrong, and how it was fixed

Three faults were found and each one is now guarded by a fixture.

1. **The mask blanked comments before strings.** A string holding `//` (any URL) blanked the rest of its line, and a
   string holding `/*` opened a comment that ran to the end of the file. That is how `DV.publish()` in
   `bin/chronos.cjs` was reported dead while it ran on every publish. `MASK` now blanks templates, single-quoted
   strings and double-quoted strings first, then block comments, then line comments. The fixture
   `tooling/integrity-fixtures/masked-use` proves both directions: the name after those two strings is not reported,
   and an untouched orphan still is.
2. **Coverage counted only `alias.name(`.** A name imported by destructuring and then called — `parseDer(buf)` — or
   constructed — `new Executor(...)` — was counted untested although a test exercised it. Both forms are counted now.
3. **A name reached through a property was reported dead.** The rule now counts property access (`BS.baseUrl()`),
   destructuring from a require, a re-export, a barrel, and the same shapes inside `test/`. The fixture
   `tooling/integrity-fixtures/namespace-access` proves both directions.

The fixtures that guard the checker, each with a `fixture.json` that states what must and must not be reported:
`dead-export`, `doc-constant`, `masked-use`, `missing-field`, `namespace-access`, `stale-map`, `table-mismatch`.
`node tooling/integrity.mjs --self-test` runs them all and must print one tick per fixture.

## The groups, and what each one means

The untested names are split by risk, highest first, and the split is written to `tooling/coverage-program.json` and
checked against the tree on every run (`node tooling/coverage-program.mjs`, which exits non-zero on drift).

| group | meaning | count |
| --- | --- | --- |
| acts | can send, sign, stake a key or refuse | 0 |
| decides | decides a size, a cap, a fee or a threshold | 0 |
| reports | reads and formatting | 1 |
| data | exported constants, which a call-based rule can never cover | 345 |
| live | needs a live chain, a live key or the network | 11 |
| terminal | needs a running host or a terminal session | 20 |
| sealed | would change the tree it is sealed in | 3 |
| engine | needs the running engine and its data | 15 |
| excluded | cannot be exercised safely, counted apart | 1 |

**acts** and **decides** are empty: every name that can move money or change a limit has a test that fixes the input
and requires the exact answer or the exact refusal.

**reports** holds one name, `lib/journal.cjs#recordTrade`, and it is proved: `test/reports5.test.cjs` calls
`recordTrade.sent(...)` and `recordTrade.settled(...)`. The rule counts a call to a name; that call names the member
of the exported object. The name stays on the list because the counter cannot see it, not because the test is
missing. This is the one place where the number is more pessimistic than the tree.

**live**, **terminal**, **sealed** and **engine** hold the 49 names a test cannot prove without faking the thing under
test. Each one carries its reason in the JSON and the program prints all of them. Examples: `basis.spot` needs an
oracle answer to price; `tui/payout.runPayout` ends in a send; `integrity.lock` would lock the tree it runs from;
`daemon.runDaemon` runs until it is stopped. They are counted apart and never called done.

**excluded** holds `lib/releasegate.cjs#recordDeployed`: it writes the tracked `server/DEPLOYED.json`, and the tree is
read-only under the seal. A test would have to unseal the tree it is checking, so it stays out with the reason
printed.

## The 345 constants

A constant cannot be covered by a call. It is covered by comparing it with the thing it claims. The split is in
`tooling/coverage-program.json` under `constants`, both lists are checked against the exports on every run, and the
two files that do it are `test/constants.test.cjs` and `test/constants-shape.test.cjs`.

- **113 have a source of truth.** An address is checked by `ethers.getAddress`, which refuses a wrong EIP-55
  checksum: 33 addresses across the tables. A selector must be four bytes. A number must not be NaN, a cap must not
  be negative. A basis point must be an integer in 0..10000, a health factor must sit just above one, and a gas
  estimate must be above the 21000 floor and below the cost of a whole scan. The close factor, the full close factor
  and the health factor under which a full close is allowed must equal the defaults the liquidation policy states.
  Each artifact path must point at a built file whose bytecode sha256 matches its own record, with an ABI and a
  deployed size under the 24576-byte limit. The setup ABI and the gas table must name the same setters.
- **232 are shape only, no source of truth.** These are a flag, a label, a regular expression or a table of strings:
  94 arrays, 58 objects, 78 strings, 1 function, 1 boolean. Nothing outside them exists to compare a value with, so
  only their shape is asserted — the type, the length, and that no entry is undefined. They are counted in their own
  group and they are **not** called tested behaviour. No value was invented to compare them with.

Between them: 345. The report prints both counts on every run.

## What is proved, by kind

Each proof fixes the input and requires the exact figure, the exact text, or the exact refusal. A sample:

- a node that answers 5000000000000000000 wei and 1234567 base units gives those exact figures for ETH and each
  token, and a missing balance stays `null`, never 0;
- an oracle that answers 3000e8 and 75000000 gives $3000 and $0.75; a zero answer is named and is not a price;
- four fixed runs and a fixed clock give 4 runs, 3 simulations, 2 wins, a rate of two thirds and $72 a day; with no
  runs the rate is 0 and the per-day figure is `null`;
- a sent trade carries its expectation and `null` for realized and gas; a settled one gives 12.5 and 0.75 for a net
  of 11.75, and a duplicate receipt does not double it;
- `BadCaller()` decodes by name, a long message is cut at 200 characters, and the route hash equals the keccak of the
  event's own encoding computed by ethers;
- a full block fills both lines of a column, a zero stays blank, a missing amount prints `—` and a real zero prints
  `$0.00`.

## How to read the number

`untested` is 396. Of that, 345 are constants (113 proved against a source, 232 shape only), 49 are named with a
reason, 1 is excluded with a reason, and 1 is proved but invisible to the counter. The number is a list, and each
entry says which of those five things it is. A fall in the number is only good when the entry moved to "proved".

## Running it

```bash
cd chronos-console
node tooling/integrity.mjs              # the table; exits non-zero on any violation
node tooling/integrity.mjs --write      # rewrite MAP.json and MAP.md after a seal
node tooling/integrity.mjs --self-test  # the fixtures above; one tick each
node tooling/coverage-program.mjs       # the groups; exits non-zero when the file and the tree disagree
node tooling/coverage-program.mjs --note # the same, plus why recordTrade is still listed
node tooling/coverage-program.mjs --write # recompute the file after real progress
```

`chronos test` runs the suite. `chronos seal --yes` locks the tree and `chronos verify` proves it is the sealed one.
