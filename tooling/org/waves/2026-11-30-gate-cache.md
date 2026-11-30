# Wave 2026-11-30 — the gate stops re-proving bytes it has already proved

INPUT: `lib/gatecache.cjs` (new), `lib/releasegate.cjs` (`INPUTS` per step + cache-aware `check`), `bin/chronos.cjs`
(`--fresh`), `lib/envkeys.cjs` (`CHRONOS_GATE_CACHE`), `test/gatecache.test.cjs` (new), `test/manifest.cjs`.
OUTPUT: a pass may be reused only while every input it reads is byte-identical to the run that passed; everything else
reruns. Cold gate 112.6 s → warm gate **0.134 s**, with the invalidation proved, not assumed.
OWNER: ops. REVIEWER: auditor.

## How it works

Each step declares the files whose bytes decide its verdict (`INPUTS`). At the start of a full gate the runner computes
`sha256(salt + path:hash …)` per step, where the salt carries the package version, `process.version` and a cache format
version. A stored pass with the same fingerprint is reused and the line says so:

```
✓ tests  the full suite passes: 393 passed (cached: inputs identical since 2026-11-30T05:32:15.413Z)
```

Everything else reruns: a different fingerprint, a missing entry, a corrupt cache file, `CHRONOS_GATE_CACHE=off`, or
`release-check --fresh`. `stable` is deliberately not in `INPUTS` — it is a statement about the tree during the run, not
an input. Failures are never stored (`drop` on any failure), so a red step cannot be remembered as green.

## Measured, this machine

| Run | Time | Result |
|---|---|---|
| Cold (cache deleted) | **112.6 s** | 10/10, 393 passed |
| Warm (nothing changed) | **0.134 s** | 9 steps cached, `stable` re-checked |
| One docs input changed | ~0.3 s | `docs` reran; `tests` still cached — selective invalidation proved |
| Restored and re-run | ~0.2 s | `docs` cached against the restored run |

The cache is `data/gate-cache.json` (9 steps, v1). It is written only by the gate, holds file hashes and verdict text —
never a secret, never a key, never a path outside the console.

## Why this is not a skipped check

The seal already proves identity by hash; this applies the same proof to the gate. A step is reused only when the bytes
it reads are identical to the run that passed it, so the only changes that could fail are changes that change a
fingerprint, and those rerun. The alternative — running the 393-test suite to re-learn that unchanged files still
pass — was 112 s of stale time per prompt.

## Tests and gates

- `test/gatecache.test.cjs` (3 tests): a changed byte misses, a different step or a dropped entry misses, a failure is
  never reused, a corrupt cache loads empty, the cache round-trips through `data/gate-cache.json`.
- Suite **393 passed, 0 failed** inside the cold gate; seal **164 files + 326 libraries**.
- Policy unchanged: §13 GAIN and LANES still enforced by `tooling/lib/policy-consistency.mjs`.
