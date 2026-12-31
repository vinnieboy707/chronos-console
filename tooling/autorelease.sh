#!/bin/sh
# PURPOSE: Chronos auto-release: after a version bump, gate → build → rehearse → publish, so every approved device can install.
# Chronos auto-release: after a version bump, gate → build → rehearse → publish, so every approved device can install
# it. Nothing ships that a rehearsal did not sign off: `chronos publish` refuses any archive whose sha256 is not in
# ~/.chronos/rehearsals.json, and this script runs the rehearsal on the same bytes it then publishes.
#
#   sh tooling/autorelease.sh --dry-run    the decision; nothing is built, rescued or sent
#   sh tooling/autorelease.sh              run the chain now
#   sh tooling/autorelease.sh --enable     let the git post-commit hook publish (seeds the "already out" baseline)
#   sh tooling/autorelease.sh --disable    stop the hook; it stays installed and exits immediately
#
# The chain only runs when package.json's version is HIGHER than the last version this script published, so ordinary
# commits cost nothing. Every step logs to ~/.chronos/autorelease.log; the first failure stops the chain and nothing
# is sent.
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
CONSOLE="$REPO/ingest/chronos-console"
STATE="$HOME/.chronos/autorelease.json"
LOG="$HOME/.chronos/autorelease.log"
MARK="$HOME/.chronos/autorelease-on"
# the hooks directory belongs to the git dir, which is not always <repo>/.git (a linked worktree shares one)
GITDIR=$(git -C "$REPO" rev-parse --absolute-git-dir 2>/dev/null || true)
HOOK="$(git -C "$REPO" rev-parse --git-path hooks 2>/dev/null || echo "$REPO/.git/hooks")/post-commit"
case "$HOOK" in /*) ;; *) HOOK="$REPO/$HOOK" ;; esac
mkdir -p "$HOME/.chronos" 2>/dev/null || true
say() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" | tee -a "$LOG"; }
higher() { sort -t. -k1,1n -k2,2n -k3,3n | tail -1; }

mode=run
case "${1:-}" in
  --dry-run) mode=dry ;;
  --enable) mode=enable ;;
  --disable) mode=disable ;;
  "") ;;
  *) echo "usage: $0 [--dry-run|--enable|--disable]"; exit 2 ;;
esac

cd "$CONSOLE"
VER=$(node -p "require('./package.json').version")
# test hook, honoured only in --dry-run: proves the decision flips without editing a sealed file
if [ "$mode" = dry ] && [ -n "${AUTORELEASE_VERSION_OVERRIDE:-}" ]; then VER=$AUTORELEASE_VERSION_OVERRIDE; fi
PUB=$(node -e "try{process.stdout.write(String(require('$STATE').published||''))}catch(e){}" 2>/dev/null || true)

case "$mode" in
  enable)
    printf '{"published":"%s","at":"%s","note":"the last version auto-release pushed; the hook publishes only a HIGHER one"}\n' \
      "$VER" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATE"
    TEMPLATE="$HOME/.chronos/post-commit"
    cat > "$TEMPLATE" <<'HOOKEOF'
#!/bin/sh
# Chronos auto-release, installed by tooling/autorelease.sh --enable.
# Publishes only when ingest/chronos-console/package.json holds a version higher than the last one pushed.
[ -f "$HOME/.chronos/autorelease-on" ] || exit 0
exec sh "$(git rev-parse --show-toplevel)/tooling/autorelease.sh" >/dev/null 2>&1
HOOKEOF
    chmod 755 "$TEMPLATE"
    # never install into a git dir shared with other checkouts: the hook would fire on their commits too
    case "$GITDIR" in
      "$REPO"|"$REPO"/*) ;;
      *)
        echo "this checkout shares its git dir ($GITDIR), so a hook here would run for every worktree on it."
        echo "nothing was installed. the hook is written for you at: $TEMPLATE"
        echo "install it on the machine that owns the repo:"
        echo "  sh tooling/autorelease.sh --enable"
        echo "or copy it by hand:  cp ~/.chronos/post-commit <repo>/.git/hooks/post-commit && chmod 755 <repo>/.git/hooks/post-commit"
        say "baseline set to v$VER (nothing installed: shared git dir)"
        exit 1 ;;
    esac
    cp "$TEMPLATE" "$HOOK"; chmod 755 "$HOOK"
    : > "$MARK"
    say "enabled: baseline v$VER; the hook publishes only a higher version"
    exit 0 ;;
  disable)
    rm -f "$MARK"
    say "disabled: any installed hook stays but exits immediately"
    exit 0 ;;
esac

if [ -n "$PUB" ] && [ "$(printf '%s\n%s\n' "$PUB" "$VER" | higher)" = "$PUB" ]; then
  [ "$mode" = dry ] && echo "v$VER · already published (v${PUB:-none}) — nothing to do"
  exit 0
fi

ARCH="$REPO/chronos-console-$VER.tgz"
if [ "$mode" = dry ]; then
  echo "v$VER is newer than the last published v${PUB:-none}. The chain, stopping at the first failure:"
  echo "  1  verify                  seal matches the code"
  echo "  2  release-check --fresh   the whole gate (tests included; minutes)"
  echo "  3  build                   → $ARCH"
  echo "  4  rehearse                signs off that exact sha256"
  echo "  5  publish                 every approved device; refuses an unsigned archive"
  [ -f "$ARCH" ] && echo "  note: a v$VER archive already exists at $ARCH and a fresh build replaces it"
  exit 0
fi

say "=== v$VER: gate → build → rehearse → publish ==="
node bin/chronos.cjs verify                 || { say "stop: seal check failed; nothing was built or sent"; exit 1; }
node bin/chronos.cjs release-check --fresh   || { say "stop: release gate failed; nothing was built or sent"; exit 1; }
node bin/chronos.cjs build                   || { say "stop: build failed"; exit 1; }
[ -f "$ARCH" ] || { say "stop: build produced no $ARCH"; exit 1; }
node bin/chronos.cjs rehearse "$ARCH"        || { say "stop: rehearsal failed; this archive is NOT publishable"; exit 1; }
node bin/chronos.cjs publish "$ARCH"         || { say "stop: publish refused (see above); nothing was sent"; exit 1; }
printf '{"published":"%s","at":"%s"}\n' "$VER" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATE"
say "✓ v$VER published to every approved device"
