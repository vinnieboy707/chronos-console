#!/usr/bin/env bash
# PURPOSE: Removes the Chronos CI timer, cron line and `ci` helper. Your config (~/.config/chronos-ci, with the token) and the.
# Removes the Chronos CI timer, cron line and `ci` helper. Your config (~/.config/chronos-ci, with the token) and the
# work folder (~/chronos-ci) are kept unless you pass --purge.
set -uo pipefail
systemctl --user disable --now chronos-ci.timer 2>/dev/null
rm -f "$HOME/.config/systemd/user/chronos-ci.service" "$HOME/.config/systemd/user/chronos-ci.timer"
systemctl --user daemon-reload 2>/dev/null
crontab -l 2>/dev/null | grep -v 'chronos-ci' | crontab - 2>/dev/null
rm -f "$HOME/.local/bin/ci"
if [ "${1:-}" = "--purge" ]; then rm -rf "$HOME/chronos-ci" "${CI_CONFIG_DIR:-$HOME/.config/chronos-ci}"; echo "removed the timer, the helper, ~/chronos-ci and the config (token file included)"
else echo "removed the timer and the helper; kept ~/chronos-ci and ~/.config/chronos-ci (run with --purge to delete them)"; fi
