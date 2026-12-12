# What the checks can and cannot see

`integrity.mjs` maps the console, and three of its verdicts can be read as promises they do not make. This page says
what each one means, so that "0 dead exports" is never read as "nothing is dead".

## `0 dead exports` means: none the rule can see

A name is reported dead when nothing in `bin/`, `tui/`, `lib/`, `tooling/` or `test/` reaches it. The rule reads
text, so it sees only what it can name:

- **It sees** a call by its own name (`loadState()`), a property read (`DV.publish()`), a destructuring
  (`const { publish } = require(...)`), a re-export (`module.exports = { publish }`), a barrel
  (`module.exports = require('./x')`), a spread into a default object, and a test that reaches a name through any of
  those shapes.
- **It cannot see** a name that is chosen at run time: `mod[op]()` with `op` from a file or an argument, a table of
  functions looked up by a string key, `Object.values(mod)` and a call of each entry, or a name handed to another
  process as an argument (a `chronos` subcommand that a script runs by string). For those, the honest evidence is a
  runtime probe, not a reading: a throwaway script wraps the module's exports in a Proxy, runs the suite with
  `NODE_OPTIONS=--require <probe>` and logs every property read with the stack that caused it. It is not committed —
  a probe exists to answer one question, and its answer goes in the changelog.
- **It cannot see** a name reached only from a file it does not read: `vendor/`, `cloud/` shell scripts (text is
  matched, not run), or a copy of the module in a packaged archive.

Two rules follow. A name the rule calls dead is a **candidate**, not a verdict; remove it only after the probe shows
no read and the suite stays green. And before an entry is deleted, the file/line of the last user is the proof, not
the absence of a match.

## The mask is part of the rule

Before any pattern runs, `MASK` blanks strings and comments but keeps every newline, so an index into the text is an
index into the mask. The order is: templates, single-quoted strings, double-quoted strings, block comments, line
comments. Strings must come first. With comments first, a string holding `//` blanked the rest of its line and a
string holding `/*` opened a comment that ran to the end of the file — which is how `DV.publish()` in
`bin/chronos.cjs` was reported dead while it ran on every publish. `tooling/integrity-fixtures/masked-use` proves
both directions: the name after those two strings is not reported, and an untouched orphan still is.

## `untested` counts calls, not data

`coverageOf` marks an export covered only when a test **calls** the binding it imported. An exported constant, table
or config object can therefore never be covered, however many tests read it. Those names are counted apart in
`tooling/coverage-program.json` (group `data`) and are not evidence that behaviour is untested.

## `contradictions` is a subset

The field, table, refusal and doc-constant checks compare what the code does with what a document or schema says.
They prove those pairs agree. They do not prove that a command is reachable, that a path is taken, or that a
promise in prose is true.

## The untested program

`tooling/coverage-program.mjs` splits the untested names into groups, highest risk first — `acts` (can send, sign,
stake a key or refuse), `decides` (a size, a cap, a fee, a threshold), `reports`, `data` — and writes
`tooling/coverage-program.json` with the members and counts. `--write` recomputes; running it without a flag exits
non-zero when the file and the tree disagree, so the plan cannot drift. Each turn takes the top group and records
what it covered in `done`, so the next turn resumes at the right place instead of recounting.
