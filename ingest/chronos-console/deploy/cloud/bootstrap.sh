#!/bin/sh
# Chronos on a free cloud server: one script for a fresh Oracle Cloud Always Free VM (Ubuntu 22.04 or 24.04, Ampere A1 or E2.1.Micro), as its cloud-init script or run once by hand with sudo. Safe to run again.
#   sudo sh bootstrap.sh                 everything below (as root)
#   sh bootstrap.sh --dry-run [--prefix DIR] [--user NAME] [--node-dist URL] [--steps a,b]
#                                         system changes (apt, users, swap, systemd, /etc) are printed, not made;
#                                         the release is still downloaded, verified and installed for the current user
# It installs Node.js 22 (official tarball, sha256 checked against nodejs.org's SHASUMS256.txt before unpacking) and
# PM2, adds a non-root user "chronos", enrolls this server with your release service (you approve its pairing code in
# your portal → Devices), downloads the newest release (sha256 checked twice before unpacking), installs it with the
# background engine, sets role primary, and a systemd unit (Restart=always) brings PM2 and the engine back after every
# reboot. Automatic updates stay on. Adds 2 GB swap when RAM is under 2 GB and turns on unattended security upgrades.
# Opens no port: Chronos only connects out. It never asks for, reads or writes a key or any .env value.
set -eu

BASE="${CHRONOS_RELEASE_BASE:-https://qpjbikkfkpzywyzanrgv.supabase.co/functions/v1/release}"
DIST="https://nodejs.org/dist/latest-v22.x"
PREFIX="/usr/local"
CUSER="chronos"
DRY=0; AS_USER=0; STEPS="system,node,user,release,service"; USER_SET=0; PREFIX_SET=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --as-user) AS_USER=1 ;;
    --prefix) PREFIX="$2"; PREFIX_SET=1; shift ;;
    --user) CUSER="$2"; USER_SET=1; shift ;;
    --node-dist) DIST="$2"; shift ;;
    --steps) STEPS="$2"; shift ;;
    *) echo "unknown option: $1 (see the header of this script)"; exit 2 ;;
  esac
  shift
done
[ "$DRY" = 1 ] && [ "$USER_SET" = 0 ] && CUSER=$(id -un)
say() { printf '\n◆ %s\n' "$*"; }
ok() { printf '  ✓ %s\n' "$*"; }
die() { printf '  ✗ %s\n' "$1"; [ -n "${2:-}" ] && printf '    fix: %s\n' "$2"; exit 1; }
want() { case ",$STEPS," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }
# a system change: made as root, only printed in --dry-run
sys() { if [ "$DRY" = 1 ]; then printf '  [dry-run] would run: %s\n' "$*"; else "$@"; fi; }
# a system file: written as root (mode $2), only shown in --dry-run
sysfile() { f="$1"; m="$2"; c=$(cat); if [ "$DRY" = 1 ]; then printf '  [dry-run] would write %s (mode %s):\n%s\n' "$f" "$m" "$c" | sed 's/^/    /'; return 0; fi
  mkdir -p "$(dirname "$f")"; printf '%s\n' "$c" > "$f.new" && chmod "$m" "$f.new" && mv "$f.new" "$f"; }

# ───────────────────────────── user phase: runs as the chronos user (re-invoked below) ─────────────────────────────
if [ "$AS_USER" = 1 ]; then
  umask 077
  WS="$HOME/workspaces/chronos-master-workspace"; APP="$WS/chronos-console"; TMP="$HOME/.cache/chronos-bootstrap"
  mkdir -p "$HOME/.chronos" "$WS" "$TMP"; chmod 700 "$HOME/.chronos"
  STATUS="$HOME/.chronos/bootstrap.status"
  st() { printf 'Chronos (cloud): %s\n' "$*" > "$STATUS"; }
  # the marker that lets the engine install updates by itself here (lib/autoupdate.cjs, lib/cloud.cjs)
  [ -f "$HOME/.chronos/cloud-vm" ] || printf 'oracle-always-free %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$HOME/.chronos/cloud-vm"
  ok "cloud marker ~/.chronos/cloud-vm (automatic updates install here)"

  say "this server and your release service"
  DEV="$TMP/device.cjs"
  # the device helper: from the installed copy, else from your release service (the newest release's own copy)
  if [ -f "$APP/lib/device.cjs" ]; then cp "$APP/lib/device.cjs" "$DEV"
  else curl -fsSL --retry 3 -o "$DEV" "$BASE?f=device.cjs" || die "could not download the device helper from your release service" "check outbound HTTPS from this server (curl -sI https://supabase.com); publish a release from your phone first (chronos publish)"; fi
  D() { CHRONOS_RELEASE_BASE="$BASE" node "$DEV" "$@"; }
  J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let j={};try{j=JSON.parse(s)}catch(_){}const v=j[process.argv[1]];console.log(v===undefined||v===null?"":v)})' "$1"; }
  NAME="${CHRONOS_DEVICE_NAME:-$(uname -n 2>/dev/null || echo cloud)}"
  E=$(D enroll "$NAME") || die "your release service did not answer the enrollment" "check outbound HTTPS, then run this again"
  CODE=$(printf '%s' "$E" | J code)
  if [ "$(printf '%s' "$E" | J status)" != approved ]; then
    st "waiting for approval · pairing code $CODE · approve it in your portal → Devices, then this continues by itself"
    printf '  pairing code %s for %s: approve it in your portal → Devices (check the code matches)\n' "$CODE" "$NAME"
  fi
  D wait "$NAME" >/dev/null || die "this server was not approved (or was denied)" "approve pairing code $CODE in your portal → Devices, then run: sudo sh /usr/local/sbin/chronos-bootstrap"
  ok "approved · pairing code $CODE"

  say "newest release"
  CUR=0.0.0; [ -f "$APP/package.json" ] && CUR=$(node -p "require('$APP/package.json').version")
  L=$(D latest "$CUR") || die "could not ask your release service for the newest release" "run this again in a minute"
  V=$(printf '%s' "$L" | J version); SHA=$(printf '%s' "$L" | J sha256)
  newer() { node -e "process.exit(require('$DEV').cmp(process.argv[1],process.argv[2])>0?0:1)" "$1" "$2"; }
  if [ -z "$V" ]; then
    [ -f "$APP/package.json" ] || die "nothing is published yet" "on your phone: chronos publish (or run go.sh there with the archive in Downloads), then run this again"
    ok "nothing newer published; v$CUR installed"
  elif [ -f "$APP/package.json" ] && ! newer "$V" "$CUR"; then
    ok "v$CUR is installed and the newest"
  else
    case "$SHA" in *[!0-9a-f]*|"") die "the release service gave no valid sha256 for v$V: refused" "run this again; if it repeats, publish the release again from your phone" ;; esac
    [ ${#SHA} -eq 64 ] || die "the release service gave no valid sha256 for v$V: refused" "run this again; if it repeats, publish the release again from your phone"
    OUT="$TMP/chronos-console-$V.tgz"; rm -f "$OUT"
    # device.cjs refuses an archive whose sha256 differs from the one it was offered; checked here again against
    # the newest-release answer before anything is unpacked
    D download "$V" "$OUT" >/dev/null || { rm -f "$OUT"; die "download of v$V refused or failed (see above)" "run this again; a sha256 mismatch means the file changed on the way: do not install it by hand"; }
    GOT=$(sha256sum "$OUT" | cut -d' ' -f1)
    [ "$GOT" = "$SHA" ] || { rm -f "$OUT"; die "v$V sha256 $GOT does not match the published $SHA: refused, nothing unpacked" "run this again; if it repeats, publish the release again from your phone"; }
    AV=$(node -e "try{console.log(require('$DEV').archiveVersion(process.argv[1]))}catch(_){console.log('')}" "$OUT")
    [ "$AV" = "$V" ] || { rm -f "$OUT"; die "the archive says v${AV:-?}, not v$V: refused" "publish the release again from your phone"; }
    ok "v$V downloaded · sha256 $SHA verified"
    st "installing v$V"
    tar xzf "$OUT" -C "$WS"; rm -f "$OUT"
    # no keyboard: the installer and its autopilot skip every step that needs you; the engine starts under PM2
    # its autopilot stops on what only you can give (no .env yet on a new server): fine once the code is installed,
    # sealed and the engine is under PM2; anything else stops here
    if ! (cd "$APP" && sh install.sh < /dev/null); then
      (cd "$APP" && node bin/chronos.cjs verify >/dev/null 2>&1) && [ -f "$APP/data/pm2.config.cjs" ] || die "install.sh stopped (see above)" "fix what it names, then run this again"
      printf '  ! the autopilot lists what only you can give (your .env comes next, see the end): expected on a new server\n'
    fi
    ok "installed v$V with the background engine"
  fi
  node "$APP/bin/chronos.cjs" role primary < /dev/null
  [ -f "$APP/data/pm2.config.cjs" ] || (cd "$APP" && node bin/chronos.cjs service install < /dev/null) || true
  command -v pm2 >/dev/null 2>&1 && pm2 save >/dev/null 2>&1 || true
  st "v$(node -p "require('$APP/package.json').version") · primary · pairing code $CODE · check: chronos cloud check"
  exit 0
fi

# ───────────────────────────────────────────── root phase ─────────────────────────────────────────────
[ "$DRY" = 1 ] || [ "$(id -u)" = 0 ] || die "run it as root" "sudo sh $0"
case "$(uname -m)" in x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) die "unsupported CPU $(uname -m)" "use an Ampere A1 (arm64) or E2.1.Micro (x86_64) shape" ;; esac
. /etc/os-release 2>/dev/null || true
[ "${ID:-}" = ubuntu ] || printf '  ! not Ubuntu (%s): written for Ubuntu 22.04 / 24.04; continuing\n' "${PRETTY_NAME:-unknown}"
HOMEDIR=$(getent passwd "$CUSER" | cut -d: -f6 || true); [ -n "$HOMEDIR" ] || HOMEDIR="/home/$CUSER"
WSAPP="$HOMEDIR/workspaces/chronos-master-workspace/chronos-console"
TMPR=$(mktemp -d); trap 'rm -rf "$TMPR"' EXIT
# a copy that every later run (and the chronos user) can read: cloud-init keeps its own copy in a root-only folder
SELF="$0"
[ -f "$SELF" ] || die "this script must run from a file (it re-runs itself as the chronos user)" "save it as bootstrap.sh, then: sudo sh bootstrap.sh"
if [ "$DRY" = 0 ] && [ "$SELF" != /usr/local/sbin/chronos-bootstrap ]; then install -m 755 "$SELF" /usr/local/sbin/chronos-bootstrap; SELF=/usr/local/sbin/chronos-bootstrap; fi
echo "◆ CHRONOS cloud bootstrap · $(uname -m) · ${PRETTY_NAME:-?}$( [ "$DRY" = 1 ] && echo ' · dry run: system changes are only printed')"

if want system; then
  say "system: packages, security updates, swap"
  export DEBIAN_FRONTEND=noninteractive
  # the first boot's own apt run can hold the lock: wait for it (up to 10 min) instead of failing
  sys apt-get -o DPkg::Lock::Timeout=600 update -q
  sys apt-get -o DPkg::Lock::Timeout=600 install -y -q ca-certificates curl tar xz-utils unattended-upgrades rclone
  sysfile /etc/apt/apt.conf.d/20auto-upgrades 644 <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
  ok "unattended security upgrades on"
  MEMKB=$(awk '/^MemTotal:/{print $2}' /proc/meminfo); SWAPKB=$(awk '/^SwapTotal:/{print $2}' /proc/meminfo)
  if [ "$MEMKB" -lt 2000000 ] && [ "$SWAPKB" -eq 0 ]; then
    [ -f /swapfile ] || { sys fallocate -l 2G /swapfile; sys chmod 600 /swapfile; sys mkswap /swapfile; }
    sys swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab 2>/dev/null || if [ "$DRY" = 1 ]; then echo "  [dry-run] would add /swapfile to /etc/fstab"; else echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
    ok "2 GB swap at /swapfile (RAM $((MEMKB / 1024)) MB)"
  else ok "swap not needed (RAM $((MEMKB / 1024)) MB, swap $((SWAPKB / 1024)) MB)"; fi
fi

if want node; then
  say "Node.js 22 and PM2"
  if [ "$DRY" = 1 ] && [ "$PREFIX_SET" = 0 ]; then echo "  [dry-run] would install Node.js 22 ($ARCH) into $PREFIX"
  elif [ -x "$PREFIX/bin/node" ] && [ "$("$PREFIX/bin/node" -p 'process.versions.node.split(".")[0]' 2>/dev/null)" = 22 ]; then ok "Node.js $("$PREFIX/bin/node" -v) already in $PREFIX"
  else
    curl -fsSL --retry 3 -o "$TMPR/SHASUMS256.txt" "$DIST/SHASUMS256.txt" || die "could not download $DIST/SHASUMS256.txt" "check outbound HTTPS and run this again"
    LINE=$(grep -E "  node-v22\.[0-9]+\.[0-9]+-linux-$ARCH\.tar\.xz\$" "$TMPR/SHASUMS256.txt" | head -1)
    [ -n "$LINE" ] || die "no Node.js 22 linux-$ARCH tarball listed in $DIST/SHASUMS256.txt" "check $DIST in a browser; run this again later"
    NSUM=${LINE%% *}; NFILE=${LINE##* }; NDIR=${NFILE%.tar.xz}
    curl -fsSL --retry 3 -o "$TMPR/$NFILE" "$DIST/$NFILE" || die "could not download $NFILE" "run this again"
    # checked before anything is unpacked: a tarball that differs from the published sum is refused
    (cd "$TMPR" && printf '%s  %s\n' "$NSUM" "$NFILE" | sha256sum -c - >/dev/null 2>&1) || die "$NFILE does not match its sha256 in SHASUMS256.txt: refused, nothing unpacked" "run this again; if it repeats, do not install it by hand"
    ok "$NFILE sha256 verified"
    mkdir -p "$PREFIX/lib/nodejs" "$PREFIX/bin"
    tar -xJf "$TMPR/$NFILE" -C "$PREFIX/lib/nodejs"
    for b in node npm npx corepack; do [ -e "$PREFIX/lib/nodejs/$NDIR/bin/$b" ] && ln -sfn "$PREFIX/lib/nodejs/$NDIR/bin/$b" "$PREFIX/bin/$b"; done
    ok "Node.js $NDIR in $PREFIX"
  fi
  if [ -x "$PREFIX/bin/pm2" ] || { [ "$DRY" = 1 ] && command -v pm2 >/dev/null 2>&1; }; then ok "PM2 present"
  else sys "$PREFIX/bin/npm" install -g --prefix "$PREFIX" pm2 --no-audit --no-fund --loglevel=error; ok "PM2 installed in $PREFIX"; fi
fi
PATH="$PREFIX/bin:$PATH"; export PATH
PM2BIN=$(command -v pm2 || echo "$PREFIX/bin/pm2")

if want user; then
  say "user $CUSER"
  if id -u "$CUSER" >/dev/null 2>&1; then ok "$CUSER exists"
  else sys useradd --create-home --shell /bin/bash "$CUSER"; ok "$CUSER created (no password: reached through sudo from your SSH login)"; HOMEDIR="/home/$CUSER"; WSAPP="$HOMEDIR/workspaces/chronos-master-workspace/chronos-console"; fi
fi

if want release; then
  say "Chronos release (as $CUSER)"
  if [ "$(id -un)" = "$CUSER" ]; then sh "$SELF" --as-user || exit 1
  elif [ "$DRY" = 1 ]; then echo "  [dry-run] would run the release steps as $CUSER"
  else sudo -u "$CUSER" -H env PATH="$PATH" CHRONOS_RELEASE_BASE="$BASE" ${CHRONOS_DEVICE_NAME:+CHRONOS_DEVICE_NAME="$CHRONOS_DEVICE_NAME"} sh "$SELF" --as-user || exit 1; fi
fi

if want service; then
  say "start after every reboot (systemd → PM2 → engine)"
  sysfile /usr/local/lib/chronos/boot.sh 755 <<EOF
#!/bin/sh
# Chronos at boot (written by deploy/cloud/bootstrap.sh): PM2 brings back its saved list; a stopped engine stays stopped
"$PM2BIN" resurrect
[ -f "$HOMEDIR/.chronos/engine.stopped" ] && exit 0
"$PM2BIN" pid chronos-engine 2>/dev/null | grep -q '^[1-9]' || { [ -f "$WSAPP/data/pm2.config.cjs" ] && "$PM2BIN" start "$WSAPP/data/pm2.config.cjs"; }
exit 0
EOF
  # the shape of PM2's own systemd template (pm2 startup systemd), with Restart=always
  sysfile /etc/systemd/system/chronos-engine.service 644 <<EOF
[Unit]
Description=Chronos engine (PM2 as $CUSER)
After=network-online.target time-sync.target
Wants=network-online.target

[Service]
Type=forking
User=$CUSER
LimitNOFILE=infinity
Environment=HOME=$HOMEDIR
Environment=PATH=$PREFIX/bin:/usr/local/bin:/usr/bin:/bin
Environment=PM2_HOME=$HOMEDIR/.pm2
PIDFile=$HOMEDIR/.pm2/pm2.pid
Restart=always
RestartSec=30
ExecStart=/usr/local/lib/chronos/boot.sh
ExecReload=$PM2BIN reload all
ExecStop=$PM2BIN kill

[Install]
WantedBy=multi-user.target
EOF
  sysfile /usr/local/bin/chronos 755 <<EOF
#!/bin/sh
# chronos for any login on this server: runs as $CUSER (written by deploy/cloud/bootstrap.sh)
[ "\$(id -un)" = "$CUSER" ] && exec "$HOMEDIR/.local/bin/chronos" "\$@"
exec sudo -u "$CUSER" -H sh -c 'cd && exec "\$0" "\$@"' "$HOMEDIR/.local/bin/chronos" "\$@"
EOF
  sysfile /etc/update-motd.d/99-chronos 755 <<EOF
#!/bin/sh
cat "$HOMEDIR/.chronos/bootstrap.status" 2>/dev/null || true
EOF
  sys systemctl daemon-reload
  if [ "$DRY" = 0 ] && systemctl is-active --quiet chronos-engine; then sys systemctl enable chronos-engine; ok "chronos-engine.service already running; enabled"
  else
    # the PM2 the installer started belongs to this script: hand it to systemd (it resurrects the saved list)
    if [ "$DRY" = 0 ]; then sudo -u "$CUSER" -H env PATH="$PATH" PM2_HOME="$HOMEDIR/.pm2" "$PM2BIN" kill >/dev/null 2>&1 || true; fi
    sys systemctl enable --now chronos-engine
    ok "chronos-engine.service enabled and started (Restart=always)"
  fi
fi

say "done"
cat <<EOF
  This server is your PRIMARY engine; set each phone to stand by:  chronos role standby
  (a phone takes over within 10 minutes if this server goes silent, and hands back when it reports again)

  Bring your settings (.env) over: the one secure way, nothing pasted into chat or a file in the repo:
    on your phone (once):   chronos env backup --common      (encrypted with your passphrase, to your Drive)
    on this server:         rclone config                     (remote named gdrive; answer n to "auto config" and
                                                                run the rclone authorize command it prints on your phone)
                            chronos env restore --from <phone>   (asks the passphrase hidden, lists key names, writes after YES, mode 600)
                            chronos service restart
    no Drive backup? from the phone over SSH instead:
      scp ~/workspaces/chronos-master-workspace/.env ubuntu@<server ip>:chronos.env
      then here: sudo install -o $CUSER -g $CUSER -m 600 chronos.env $HOMEDIR/workspaces/chronos-master-workspace/.env && shred -u chronos.env && chronos service restart

  Check it:   chronos status   ·   chronos cloud check   ·   your portal shows this server's heartbeat (Devices / heartbeats)
EOF
