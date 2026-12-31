#!/usr/bin/env bash
# PURPOSE: Installs the Chronos CI runner on this machine (built for an Oracle Cloud Always Free Ampere A1 VM: Ubuntu or Oracle.
# Installs the Chronos CI runner on this machine (built for an Oracle Cloud Always Free Ampere A1 VM: Ubuntu or Oracle
# Linux, arm64 or x86_64). Safe to run again. It installs Node 24, git, jq and curl; the `ci` helper in ~/.local/bin;
# a systemd user timer every CI_INTERVAL_MIN minutes (default 5), or a cron line when systemd user units are not
# available; and Foundry (forge) when the contracts repo is listed in ~/.config/chronos-ci/repos.conf.
# Usage: bash ci/oracle/install.sh            (no secrets are read or written here)
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
CFG="${CI_CONFIG_DIR:-$HOME/.config/chronos-ci}"
INTERVAL="${CI_INTERVAL_MIN:-5}"
NODE_MAJOR="${CI_NODE_MAJOR:-24}"
say() { printf '◆ %s\n' "$*"; }

say "packages: git, jq, curl, Node $NODE_MAJOR"
if command -v apt-get >/dev/null; then
  sudo apt-get update -qq && sudo apt-get install -y -qq git jq curl ca-certificates >/dev/null
  if ! node -v 2>/dev/null | grep -q "^v$NODE_MAJOR\."; then curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | sudo -E bash - >/dev/null && sudo apt-get install -y -qq nodejs >/dev/null; fi
elif command -v dnf >/dev/null; then
  sudo dnf install -y -q git jq curl >/dev/null
  if ! node -v 2>/dev/null | grep -q "^v$NODE_MAJOR\."; then curl -fsSL "https://rpm.nodesource.com/setup_${NODE_MAJOR}.x" | sudo bash - >/dev/null && sudo dnf install -y -q nodejs >/dev/null; fi
else echo "neither apt-get nor dnf found: install git, jq, curl and Node $NODE_MAJOR by hand, then run this again"; exit 1; fi
node -v | grep -q "^v$NODE_MAJOR\." || { echo "Node $NODE_MAJOR did not install (node -v says $(node -v 2>&1)); see https://github.com/nodesource/distributions"; exit 1; }

say "config folder $CFG (mode 700)"
mkdir -p "$CFG" "$HOME/.local/bin" "$HOME/chronos-ci"; chmod 700 "$CFG"
[ -f "$CFG/repos.conf" ] || cp "$SRC/repos.conf.example" "$CFG/repos.conf"
[ -f "$CFG/env" ] || { install -m 600 /dev/null "$CFG/env"; echo "# CHRONOS_WEBHOOK_URL=..., CI_MUTATE_TIMEOUT_MIN=120, ARB_RPC_URL=... (for forge fork tests)" > "$CFG/env"; }
chmod 600 "$CFG/env"

if grep -qE '^[^#]*[[:space:]]forge[[:space:]]' "$CFG/repos.conf" && ! command -v forge >/dev/null && [ ! -x "$HOME/.foundry/bin/forge" ]; then
  say "Foundry (the contracts repo is listed)"
  curl -fsSL https://foundry.paradigm.xyz | bash >/dev/null && "$HOME/.foundry/bin/foundryup" >/dev/null
fi

say "helper: ci"
chmod +x "$SRC/runner.sh" "$SRC/runner.cjs"
ln -sf "$SRC/runner.sh" "$HOME/.local/bin/ci"
grep -q '.local/bin' "$HOME/.bashrc" 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc"

if systemctl --user show-environment >/dev/null 2>&1; then
  say "systemd user timer: every $INTERVAL min"
  U="$HOME/.config/systemd/user"; mkdir -p "$U"
  cat > "$U/chronos-ci.service" <<UNIT
[Unit]
Description=Chronos CI: test new branch heads once
After=network-online.target
[Service]
Type=oneshot
ExecStart=$SRC/runner.sh once
Nice=10
UNIT
  cat > "$U/chronos-ci.timer" <<UNIT
[Unit]
Description=Chronos CI every $INTERVAL minutes
[Timer]
OnBootSec=2min
OnUnitInactiveSec=${INTERVAL}min
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now chronos-ci.timer
  sudo loginctl enable-linger "$USER" || echo "could not enable linger: the timer stops when you log out. Run  sudo loginctl enable-linger $USER"
else
  say "no systemd user session: cron every $INTERVAL min"
  ( crontab -l 2>/dev/null | grep -v 'chronos-ci' ; echo "*/$INTERVAL * * * * $SRC/runner.sh once >> $HOME/chronos-ci/cron.log 2>&1 # chronos-ci" ) | crontab -
fi
say "installed. Next: ci selftest   (after the token file exists), then: ci status"
