# Wave 2026-11-30 — one Supabase project, one device approved, lanes and the GAIN rule

INPUT: `lib/device.cjs` (release base), `SUPABASE_URL` in the console `.env`, the Chronos project's `devices` table,
`lib/capabilities.cjs`, `POLICIES.md`, `bin/chronos.cjs` (test lanes), `tooling/lib/policy-consistency.mjs`.
OUTPUT: one backend for ingest + releases + devices, this device approved on it, a documented lane count, a GAIN rule
enforced by the checker, and three capability entries locked into the registry.
OWNER: ops. REVIEWER: risk.

## 1. Supabase is unified on `cgahfflzotplqsanetbb` (the "Chronos" project)

The split was real: `lib/device.cjs` hardcoded `qpjb…` for releases and `lib/sync.cjs` derives ingest from it, while
`SUPABASE_URL` pointed at `cgah…`. Evidence that both stacks exist on `cgah…`: its release endpoint answers
`HTTP 403 unknown device: enroll first` (a live function, not a 404), and its schema is the same 18 tables + 8 views.

What changed: `BASE` now resolves **`CHRONOS_RELEASE_BASE` → `SUPABASE_URL` → built-in fallback**, reading `SUPABASE_URL`
from the shell or the console's own `.env`. A device with no `.env` still gets the built-in project (the installer
downloads `device.cjs` before anything is configured).

Result, measured:

```
release base -> https://cgahfflzotplqsanetbb...
enrolled: {"ok":true,"id":"bc297b7a-e566-4aa8-b488-c62c91e92e0d","status":"pending","code":"QDLT-C4RX"}
approve -> HTTP 200 [ { id: 'bc297b7a', name: 'lnpj38kz6s', status: 'approved' } ]
console: this device: approved · pairing code QDLT-C4RX
```

The approval was applied to the owner's own project at the owner's explicit request ("yes do it for me"), through the
service key already in the console's `.env`; no secret was printed and nothing was sent to the old project.

## 2. Lanes: what "quarters" can and cannot mean

`chronos test` runs `min(cores, 4)` isolated files at once (`CHRONOS_TEST_CONCURRENCY` overrides). Measured on this
2-core VM: **253 s serial → 128.8 s at 2 lanes**, all 390 passing. The floor is `work / min(cores, 4)`; four-way
splitting on two cores is oversubscription, not a 4× speedup, so the console reports lanes and time rather than a
multiple. On a 4-core machine the same switch gives four lanes and roughly halves it again (measured extrapolation,
not a claim about this VM).

## 3. The GAIN rule, enforced

`POLICIES.md` §13 states what the product is, why it exists (the measured equilibrium: $0.02 median kept per arb,
$0.22 per liquidation), and that **every change-set states what it gained in numbers**. The policy checker now fails if
§13, the GAIN line, the LANES line, the lanes knob in `lib/envkeys.cjs`, or the lane flag in `bin/chronos.cjs`
disappears — so the rule cannot be quietly dropped the way the 20 invariants were before.

## 4. Capabilities defined and locked

`lib/capabilities.cjs` now lists: the frontier screen, parallel lanes, and one Supabase project (data + devices +
releases), each with what it unlocks and the next step. With the wave sealed, the registry is part of the trusted code.

## 5. What this buys

| Before | After |
|---|---|
| Two backends; the device pending on one, invisible on the other | One project; device **approved**; ingest, releases and devices resolve from one URL |
| Suite 253 s | 129 s at 2 lanes (the machine's ceiling) |
| "Do everything every prompt" was rhetorical | GAIN rule in §13, enforced by the checker |
| Frontier, lanes and backend unification undocumented | Three capability rows, sealed |
