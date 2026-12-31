#!/usr/bin/env bash
# PURPOSE: Ci`: the owner's handle on the Chronos CI runner. Installed as ~/.local/bin/ci by install.sh.
# `ci`: the owner's handle on the Chronos CI runner. Installed as ~/.local/bin/ci by install.sh.
#   ci status            what is running, the last results, the timer
#   ci run <branch>      test one branch head now (add --repo=contracts for the contracts repo, --no-post to keep it local)
#   ci once              one tick: what the timer runs every few minutes
#   ci selftest          post a test commit status and read it back; send a test webhook
#   ci logs              the newest log, last 60 lines
#   ci update            pull the runner's own code (main)
#   ci uninstall         remove the timer, the helper and (asks first) ~/chronos-ci
set -uo pipefail
SRC="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
CFG="${CI_CONFIG_DIR:-$HOME/.config/chronos-ci}"
if [ -f "$CFG/env" ]; then set -a; . "$CFG/env"; set +a; fi
export PATH="$HOME/.local/bin:$HOME/.foundry/bin:$PATH"
command -v node >/dev/null || { echo "node is not installed: run  bash $SRC/install.sh"; exit 1; }
cmd="${1:-status}"; [ $# -gt 0 ] && shift
case "$cmd" in
  status)
    node "$SRC/runner.cjs" status
    systemctl --user list-timers chronos-ci.timer --no-pager 2>/dev/null | head -3 || crontab -l 2>/dev/null | grep chronos-ci ;;
  logs) f="$(ls -t "${CI_HOME:-$HOME/chronos-ci}"/logs/*.log 2>/dev/null | head -1)"; [ -n "$f" ] && { echo "== $f"; tail -n 60 "$f"; } || echo "no logs yet" ;;
  update) git -C "$SRC/../.." pull --ff-only --quiet && echo "runner code updated to $(git -C "$SRC/../.." rev-parse --short HEAD)" ;;
  uninstall) exec bash "$SRC/uninstall.sh" "$@" ;;
  *) exec node "$SRC/runner.cjs" "$cmd" "$@" ;;
esac
