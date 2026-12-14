# Releasing

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · **Releasing** · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->

<!-- GENERATED:version -->
Version **2.9.100**.
<!-- /GENERATED:version -->

Every change ships through this checklist. The gate enforces steps 2, 4 and 6, `chronos build` enforces step 5,
`chronos publish` enforces step 7, and the gate's `default-branch` check enforces step 9, so none of them can be skipped
silently.

1. **Change the code**, with a one-line header comment on every new file saying what it is for.
2. **Add tests** that fail on the old behaviour. Add a planted bug to `test/mutate.cjs` for every new guardrail.
3. **Bump the version** in `package.json` (MAJOR: how trades are found or sent; MINOR: new capability; PATCH: fixes
   and reporting).
4. **Document it:** add a `## <version> — <date>` entry to `CHANGELOG.md`; update the hand-written parts of `README.md`
   and `docs/` that describe the change; run `chronos docs` to regenerate the reference sections.
5. **Package:** `chronos seal --yes` records a sha256 for every code file and locks them read-only, then
   `chronos build` packs the console and `POLICIES.md` into `chronos-console-<version>.tgz`. The build refuses code
   that differs from its seal, extracts the archive and runs the same `verify --install` a device runs, and prints the
   archive's sha256. The seal comes first: the gate's `install` check builds the archive again from the sealed tree.
6. **Verify:** `chronos release-check --fresh` — every check, none skipped: the CHANGELOG entry, the default branch,
   syntax, the docs, the settings, the contract, the deployed server, the counterparts, the planted-bug anchors, the
   archive itself and the whole suite (`chronos test`). The `install` check builds the archive that would ship, unpacks
   it with `vendor/deps.tgz` the way a device does and requires a plain `verify` to exit 0 — the check that would have
   caught 2.9.63, whose seal listed ganache's dev tree as runtime and did not list the `POLICIES.md` the build ships, so
   every clean install failed verify and `install.sh` resealed over it. The gate only proves each planted bug still
   targets real code; running them for real takes about an hour, so do it before a release that adds or moves a
   guardrail: `node test/mutate.cjs "$PWD"` (every one must be caught; the source is restored afterwards).
7. **Rehearse:** `chronos rehearse <this>.tgz <previous>.tgz` — no chain and no phone. This archive is extracted where
   `go.sh` puts it and checked before `install.sh` can reseal over a difference (`verify --install`, then the libraries
   from `vendor/deps.tgz`, then a plain `verify`), installed with the real `install.sh`, and then `doctor`, `verify` and
   the whole gate run on that installed copy. The previous release is installed the same way (no gate: an older
   archive's tests are not this release's to pass), `.env` and `data/` are put in place, this archive is extracted over
   it, its installer runs, and the upgraded copy is verified, doctored and gated again — with `.env` and `data/` proven
   untouched. It refuses an archive that carries a `.env`, `data/`, `node_modules/` or a log, and one whose file name
   disagrees with the version inside; a release that does not install on its own is never upgraded into. With no
   arguments it takes the newest two `chronos-console-*.tgz` beside the release. The one-command path (`go.sh`) still
   needs a real device to enroll and be approved, so that stays a device check. A run that passes signs the archive
   off: its sha256 goes into this machine's record (`~/.chronos/rehearsals.json`), and nothing else does. So step 7
   cannot be skipped, only repeated — and an archive rebuilt after its rehearsal has different bytes, which no
   rehearsal has approved. The sign-off is **per machine**: publishing from another device needs that record copied
   across (`~/.chronos/rehearsals.json`), or a rehearsal run there.
8. **Publish:** put the archive in Downloads on a device allowed to publish and run the one-command installer, or run
   `chronos publish`. It checks the archive against the rehearsal sign-off first and refuses one no rehearsal has
   approved, naming both sha256 values when the version was rehearsed but the bytes were rebuilt. The sign-off is
   **per machine**, so a device that did not rehearse must have `~/.chronos/rehearsals.json` copied from the one that
   did, or run step 7 itself, or it refuses. Approved devices are offered the update.
9. **Default branch:** publish the released tree to `main` and tag it, so the default branch can never sit at an older
   version: `git push upstream <release-commit>:main`, then `git tag v<version> && git push upstream v<version>`. The
   gate's `default-branch` check reads this repository's record of `main` and fails when it is more than the release in
   preparation behind (fetch first if that record is stale).
10. **Portal:** if the portal changed, deploy `chronos-portal.tgz` from Cloud Shell.
11. **External docs:** update the Builder Playbook document's "Chronos context and current state" section with the
    new version, test and planted-bug counts, and status.

## CI has never run a step

`.github/workflows/gate.yml` is registered, and no run of it has ever executed a step: the job is created, no runner
picks it up, and the run fails in seconds with zero steps. Do not read that as green and do not wait for it.

- The workflow asks for `${{ vars.CI_RUNNER || 'ubuntu-latest' }}`: the GitHub repository variable CI_RUNNER when it is
  set, the hosted label otherwise. A repository with no self-hosted runner behaves exactly as it did.
- The evidence for a release is `chronos release-check --fresh` on the machine that built it, plus the rehearsal in
  step 7. Nothing in this repository rests on a CI result.

## What a release note states

- what changed, in user terms;
- what was verified, with counts;
- what could not be verified in the build environment;
- what the owner must do (install, approve, deploy, settings), in order.

---

<!-- GENERATED:nav -->
[Project home](../README.md) · [Docs home](README.md) · [Company](COMPANY.md) · [Architecture](ARCHITECTURE.md) · [Configuration](CONFIGURATION.md) · [Commands](COMMANDS.md) · [Operations](OPERATIONS.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · **Releasing** · [Server API](API.md) · [Changelog](../CHANGELOG.md)
<!-- /GENERATED:nav -->
