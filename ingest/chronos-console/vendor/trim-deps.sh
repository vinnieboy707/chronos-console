#!/bin/sh
# PURPOSE: Trims an installed node_modules down to exactly the set vendor/deps.tgz ships, so the sealed library digest verifies.
# Trims an installed node_modules down to exactly the set vendor/deps.tgz ships, so the sealed library digest verifies
# whether the libraries came from the bundle (install.sh, offline) or from `npm ci` (the fallback path). Only runtime
# code is kept: type definitions, ES-module/browser builds, source maps and TypeScript sources are never loaded by this
# console. Idempotent, so running it twice is harmless.
#   sh vendor/trim-deps.sh [node_modules]
set -e
N=${1:-node_modules}
[ -d "$N/ethers" ] || { echo "trim-deps: $N has no ethers: not a runtime install" >&2; exit 1; }
# type definitions only, never loaded at run time
rm -rf "$N/@types" "$N/undici-types" "$N/.package-lock.json"
# ES-module and browser builds and TypeScript sources: this console loads only the CommonJS build
rm -rf "$N/ethers/lib.esm" "$N/ethers/dist" "$N/ethers/src.ts" "$N/ethers/rollup.config.mjs" \
       "$N/aes-js/lib.esm" "$N/aes-js/src.ts" "$N/aes-js/misc" "$N"/aes-js/*.tgz \
       "$N/@noble/curves/esm" "$N/@noble/curves/src" "$N/@noble/hashes/esm" "$N/@noble/hashes/src"
find "$N" -type f \( -name '*.map' -o -name '*.ts' -o -name 'README*' -o -name 'CHANGELOG*' -o -name 'SECURITY.md' \) -exec rm -f {} +
echo "✓ runtime libraries trimmed to the sealed set ($(find "$N" -type f | wc -l) files)"
