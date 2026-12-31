#!/bin/sh
# PURPOSE: INPUT : site/, deploy/worker.js, sites.json,.
# FILE CONTRACT
# INPUT  : site/, deploy/worker.js, sites.json,
#          ingest/chronos-console/{vendor/deps.tgz,SEAL.json,package.json,package-lock.json}
# OUTPUT : $OUTDIR/chronos-deploy-kit-<sha256:12>.tgz, holding the same seven paths under kit/
# OWNER  : ops        REVIEWER: risk
#
# The deploy kit is the files a device needs, gathered once, so a deployment needs no rebuild and no download.
# It is read-only material: it holds no key, no .env and no console archive that carries one. If any of those is
# staged, the packer refuses and exits non-zero instead of packing it. Nothing here signs or sends anything.

set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
OUTDIR=${OUTDIR:-/tmp}
WORK=$(mktemp -d "${TMPDIR:-/tmp}/chronos-kit.XXXXXX")
trap 'rm -rf "$WORK"' EXIT HUP INT TERM

refuse() { printf '✗ refused: %s\n' "$1" >&2; exit 1; }

INPUTS="site deploy/worker.js sites.json ingest/chronos-console/vendor/deps.tgz ingest/chronos-console/SEAL.json ingest/chronos-console/package.json ingest/chronos-console/package-lock.json"
for p in $INPUTS; do
  [ -e "$ROOT/$p" ] || refuse "missing input $p"
done
[ -f "$ROOT/site/index.html" ] || refuse "missing input site/index.html"

STAGE="$WORK/kit"
mkdir -p "$STAGE/ingest/chronos-console/vendor" "$STAGE/deploy"
cp -R "$ROOT/site" "$STAGE/site"
cp "$ROOT/deploy/worker.js" "$STAGE/deploy/worker.js"
cp "$ROOT/sites.json" "$STAGE/sites.json"
cp "$ROOT/ingest/chronos-console/vendor/deps.tgz" "$STAGE/ingest/chronos-console/vendor/deps.tgz"
cp "$ROOT/ingest/chronos-console/SEAL.json" "$STAGE/ingest/chronos-console/SEAL.json"
cp "$ROOT/ingest/chronos-console/package.json" "$STAGE/ingest/chronos-console/package.json"
cp "$ROOT/ingest/chronos-console/package-lock.json" "$STAGE/ingest/chronos-console/package-lock.json"

# 1. No credential file rides along: any .env variant except the shipped example is a refusal.
envfile=$(find "$STAGE" -type f -name '.env*' ! -name '*.example' -print -quit)
[ -z "$envfile" ] || refuse "credential file staged: ${envfile#"$STAGE"/}"

# 2. No raw signing key name in any staged byte, text or binary. A name here means a value is near.
rawkey=$(grep -R -a -l -E 'GAS_WALLET_PRIVATE_KEY|TAX_RESERVE_WALLET_PRIVATE_KEY|PAYOUT_WALLET_PRIVATE_KEY' "$STAGE" 2>/dev/null | sed -n '1p' || true)
[ -z "$rawkey" ] || refuse "raw signing key name staged: ${rawkey#"$STAGE"/}"

# 3. No prebuilt console archive: the chronos-console-*.tgz files this repository keeps carry .env by design.
built=$(find "$STAGE" -type f -name 'chronos-console-*.tgz' -print -quit)
[ -z "$built" ] || refuse "console archive staged: ${built#"$STAGE"/}"

# Deterministic where the local tar allows it: same paths, same order, same mtime, no owner drift.
ARCHIVE="$WORK/kit.tgz"
if tar --version 2>/dev/null | grep -q 'GNU tar'; then
  tar --sort=name --mtime='UTC 2020-01-01' --owner=0 --group=0 --numeric-owner -czf "$ARCHIVE" -C "$WORK" kit
else
  printf '! note: non-GNU tar, the archive is not byte-deterministic here\n' >&2
  tar -czf "$ARCHIVE" -C "$WORK" kit
fi

sha=$(sha256sum "$ARCHIVE" | awk '{print $1}')
short=$(printf '%s' "$sha" | cut -c1-12)
OUT="$OUTDIR/chronos-deploy-kit-$short.tgz"
mv "$ARCHIVE" "$OUT"

printf '✓ deploy kit: %s\n' "$OUT"
printf '  sha256   %s\n' "$sha"
printf '  bytes    %s\n' "$(wc -c < "$OUT" | tr -d ' ')"
printf '  inputs   %s\n' "$INPUTS"
printf '  contents\n'
tar -tzf "$OUT" | sort | sed 's/^/    /'
printf '\n  recheck  sha256sum %s\n' "$OUT"
printf '  refusal  any .env (except *.example), raw signing key name, or chronos-console-*.tgz stops the pack\n'
