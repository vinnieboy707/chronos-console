#!/bin/sh
# PURPOSE: INPUT : ingest/chronos-console/server/migrations/*.sql, ingest/chronos-console/server/functions/*,.
# FILE CONTRACT
# INPUT  : ingest/chronos-console/server/migrations/*.sql, ingest/chronos-console/server/functions/*,
#          ingest/chronos-console/server/DEPLOYED.json, supabase/functions/* (links to the real code),
#          SUPABASE_ACCESS_TOKEN (environment, or typed hidden at the prompt)
# OUTPUT : the migrations applied and the changed functions deployed on one Supabase project; then
#          ingest/chronos-console/server/DEPLOYED.json recorded and the console re-sealed, for you to commit
# OWNER  : ops        REVIEWER: risk
#
# Run from the repository root on your laptop:
#   sh deploy/loop-deploy.sh                       # project cgahfflzotplqsanetbb
#   sh deploy/loop-deploy.sh <project-ref>         # another project
#   sh deploy/loop-deploy.sh --dry-run             # print every step, touch nothing (no token needed)
#   sh deploy/loop-deploy.sh --yes                 # do not ask before the first change
#
# What it does, in order, and it stops at the first step that fails, saying which:
#   1. every file in ingest/chronos-console/server/migrations/, in filename order, through the Supabase Management API
#      (POST https://api.supabase.com/v1/projects/<ref>/database/query, body {"query": <the file>}). Every file is
#      idempotent, so running this twice changes nothing; a file that fails half way is fixed by running it again.
#   2. the edge functions whose code differs from server/DEPLOYED.json, and ingest and decisions always, with
#      `supabase functions deploy <name> --remote=<ref> --no-verify-jwt --use-api --yes` (Supabase CLI 3.6.0 through
#      npx). JWT verification stays off: the functions check the device signature themselves (docs/API.md), and with it
#      on every device would be refused. `--remote` is the CLI's current name for the older `--project-ref`.
#   3. checks the result: loop_health and the loop's pg_cron jobs through the same API, and the deployed functions
#      (GET /v1/projects/<ref>/functions): each one deployed here must be ACTIVE with verify_jwt false
#   4. records it: in ingest/chronos-console, `chronos unlock`, `release-check --record-deployed`, `seal --yes`, and
#      prints the two files to commit
#
# The token: read from SUPABASE_ACCESS_TOKEN, or typed with echo off. It is never printed, never written to a file and
# never put on a command line: curl reads the Authorization header from its standard input, and the CLI reads the
# variable from its environment. It is sent only to https://api.supabase.com (or a local test server on 127.0.0.1).
# Nothing here signs a transaction, sends funds or touches a wallet.

set -eu

REF=cgahfflzotplqsanetbb
DRY=0
YES=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --yes) YES=1 ;;
    -h|--help) sed -n '2,32p' "$0"; exit 0 ;;
    -*) printf '✗ unknown option: %s (use --dry-run, --yes or a project ref)\n' "$a" >&2; exit 2 ;;
    *) REF=$a ;;
  esac
done

die() { printf '\n✗ stopped: %s\n' "$1" >&2; exit 1; }
step() { printf '\n── %s\n' "$1"; }

case "$REF" in
  *[!a-z]*|'') die "the project ref must be 20 lowercase letters (got '$REF')" ;;
esac
[ "${#REF}" -eq 20 ] || die "the project ref must be 20 lowercase letters (got '$REF')"

CONSOLE=ingest/chronos-console
MIGDIR=$CONSOLE/server/migrations
[ -d "$MIGDIR" ] && [ -f "$CONSOLE/server/DEPLOYED.json" ] && [ -d supabase/functions ] \
  || die "run this from the repository root (the folder holding ingest/ and supabase/)"
command -v node >/dev/null 2>&1 || die "node is needed (it encodes each migration as JSON and reads DEPLOYED.json)"
command -v curl >/dev/null 2>&1 || die "curl is needed (it calls the Supabase Management API)"

API=${SUPABASE_API_URL:-https://api.supabase.com}
case "$API" in
  https://api.supabase.com) ;;
  http://127.0.0.1:*|http://localhost:*)
    port=${API#http://127.0.0.1:}; port=${port#http://localhost:}
    case "$port" in ''|*[!0-9]*) die "a local test server is http://127.0.0.1:<port> and nothing more (got '$API')" ;; esac
    printf '  (test server: %s)\n' "$API" ;;
  *) die "SUPABASE_API_URL may only be https://api.supabase.com or a local test server; the token is sent nowhere else" ;;
esac
CLI=${SUPABASE_CLI:-npx -y supabase@3.6.0}

# ── what will happen ─────────────────────────────────────────────────────────────────────────────────────────────
MIGS=$(cd "$MIGDIR" && ls -1 | grep '\.sql$' | LC_ALL=C sort) || die "no migration in $MIGDIR"
[ -n "$MIGS" ] || die "no migration in $MIGDIR"
# the same fingerprint the release gate uses (lib/releasegate.cjs serverFingerprint): sha256 of index.ts + auth.ts
CHANGED=$(node -e '
  const G = require("./'"$CONSOLE"'/lib/releasegate.cjs");
  const rec = JSON.parse(require("fs").readFileSync("'"$CONSOLE"'/server/DEPLOYED.json", "utf8"));
  const now = G.serverFingerprint();
  const names = new Set(Object.keys(now.functions).filter((f) => rec.functions[f] !== now.functions[f]));
  for (const f of ["ingest", "decisions"]) if (now.functions[f]) names.add(f);
  process.stdout.write([...names].sort().join(" "));
') || die "could not compare the functions with server/DEPLOYED.json"
for f in $CHANGED; do
  [ -f "supabase/functions/$f/index.ts" ] || die "supabase/functions/$f/index.ts is missing (the link to $CONSOLE/server/functions/$f)"
done

printf 'Loop deploy to Supabase project %s\n' "$REF"
printf '  migrations, in this order:\n'; for m in $MIGS; do printf '    %s\n' "$m"; done
printf '  functions to deploy (changed since server/DEPLOYED.json, plus ingest and decisions): %s\n' "$CHANGED"

if [ "$DRY" -eq 1 ]; then
  step "dry run: nothing below is sent"
  for m in $MIGS; do printf '  POST %s/v1/projects/%s/database/query  {"query": <%s>}\n' "$API" "$REF" "$MIGDIR/$m"; done
  for f in $CHANGED; do printf '  %s functions deploy %s --remote=%s --no-verify-jwt --use-api --yes\n' "$CLI" "$f" "$REF"; done
  printf '  POST %s/v1/projects/%s/database/query  {"query": "select ... from public.loop_health"}\n' "$API" "$REF"
  printf '  POST %s/v1/projects/%s/database/query  {"query": "select jobname, schedule from cron.job where jobname in (chronos-loop-feedback, chronos-loop-prune)"}\n' "$API" "$REF"
  printf '  GET  %s/v1/projects/%s/functions  (each deployed function ACTIVE, verify_jwt false)\n' "$API" "$REF"
  printf '  (cd %s && node bin/chronos.cjs unlock && node bin/chronos.cjs release-check --record-deployed && node bin/chronos.cjs seal --yes)\n' "$CONSOLE"
  printf '\n✓ dry run: nothing was sent and nothing was changed\n'
  exit 0
fi

# ── the token ────────────────────────────────────────────────────────────────────────────────────────────────────
if [ -z "${SUPABASE_ACCESS_TOKEN:-}" ]; then
  [ -t 0 ] || die "SUPABASE_ACCESS_TOKEN is not set and there is no terminal to type it in"
  printf 'Supabase access token (typed hidden; supabase.com/dashboard/account/tokens): ' >&2
  trap 'stty echo 2>/dev/null' EXIT HUP INT TERM
  stty -echo
  IFS= read -r SUPABASE_ACCESS_TOKEN || true
  stty echo
  trap - EXIT HUP INT TERM
  printf '\n' >&2
fi
case "$SUPABASE_ACCESS_TOKEN" in
  ''|*[!A-Za-z0-9_.-]*) die "the access token is empty or has characters a token does not have (it was not printed)" ;;
esac
export SUPABASE_ACCESS_TOKEN

if [ "$YES" -ne 1 ]; then
  [ -t 0 ] || die "no terminal to confirm on: run with --yes, or --dry-run to see the steps"
  printf '\nApply the %s migration file(s) and deploy %s to project %s? Type the project ref to go on: ' "$(printf '%s\n' "$MIGS" | wc -l | tr -d ' ')" "$CHANGED" "$REF"
  IFS= read -r answer || true
  [ "$answer" = "$REF" ] || die "not confirmed; nothing was changed"
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/loop-deploy.XXXXXX")
trap 'rm -rf "$WORK"' EXIT HUP INT TERM

# one Management API call: method, path, optional body file; the answer lands in $WORK/out, the status in $CODE
api() {
  if [ -n "${3:-}" ]; then
    CODE=$(printf 'Authorization: Bearer %s\n' "$SUPABASE_ACCESS_TOKEN" | curl -sS -X "$1" -H @- \
      -H 'Content-Type: application/json' --data-binary @"$3" -o "$WORK/out" -w '%{http_code}' "$API$2") || CODE=000
  else
    CODE=$(printf 'Authorization: Bearer %s\n' "$SUPABASE_ACCESS_TOKEN" | curl -sS -X "$1" -H @- \
      -o "$WORK/out" -w '%{http_code}' "$API$2") || CODE=000
  fi
}
# a SQL text as the body {"query": ...}
sqlbody() { node -e 'process.stdout.write(JSON.stringify({ query: require("fs").readFileSync(0, "utf8") }))' > "$WORK/body.json"; }
answer() { head -c 600 "$WORK/out" 2>/dev/null; printf '\n'; }

# ── 1. migrations ────────────────────────────────────────────────────────────────────────────────────────────────
step "1. migrations"
for m in $MIGS; do
  sqlbody < "$MIGDIR/$m"
  api POST "/v1/projects/$REF/database/query" "$WORK/body.json"
  case "$CODE" in
    2??) printf '  ✓ %s\n' "$m" ;;
    *) answer >&2; die "migration $m was refused (HTTP $CODE); the files before it are applied. Fix it, then run this again (every file is idempotent)" ;;
  esac
done

# ── 2. functions ─────────────────────────────────────────────────────────────────────────────────────────────────
step "2. functions"
for f in $CHANGED; do
  printf '  deploying %s\n' "$f"
  # shellcheck disable=SC2086 # CLI is a command with its arguments
  $CLI functions deploy "$f" --remote="$REF" --no-verify-jwt --use-api --yes \
    || die "function $f did not deploy (the migrations are applied). Fix it, then run this again"
  printf '  ✓ %s\n' "$f"
done

# ── 3. check ─────────────────────────────────────────────────────────────────────────────────────────────────────
step "3. check"
printf '%s' "select project, state, quiet_seconds, errors_last_hour, open_instructions from public.loop_health order by project" | sqlbody
api POST "/v1/projects/$REF/database/query" "$WORK/body.json"
case "$CODE" in 2??) ;; *) answer >&2; die "loop_health could not be read (HTTP $CODE)" ;; esac
node -e '
  const rows = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  if (!Array.isArray(rows) || !rows.length) { console.error("loop_health answered no rows"); process.exit(1); }
  for (const r of rows) console.log(`  ${String(r.project).padEnd(10)} ${r.state}`);
' "$WORK/out" || die "loop_health answered nothing usable"

printf '%s' "select jobname, schedule from cron.job where jobname in ('chronos-loop-feedback', 'chronos-loop-prune') order by jobname" | sqlbody
api POST "/v1/projects/$REF/database/query" "$WORK/body.json"
case "$CODE" in 2??) ;; *) answer >&2; die "the pg_cron jobs could not be read (HTTP $CODE)" ;; esac
node -e '
  const rows = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const names = (Array.isArray(rows) ? rows : []).map((r) => r.jobname);
  for (const j of ["chronos-loop-feedback", "chronos-loop-prune"]) {
    if (!names.includes(j)) { console.error(`pg_cron job ${j} is not scheduled`); process.exit(1); }
    console.log(`  ✓ pg_cron ${j} ${rows.find((r) => r.jobname === j).schedule}`);
  }
' "$WORK/out" || die "the loop's pg_cron jobs are not both scheduled"

api GET "/v1/projects/$REF/functions"
case "$CODE" in 2??) ;; *) answer >&2; die "the deployed functions could not be listed (HTTP $CODE)" ;; esac
node -e '
  const list = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  let bad = 0;
  for (const f of process.argv[2].split(" ").filter(Boolean)) {
    const d = (Array.isArray(list) ? list : []).find((x) => x.slug === f || x.name === f);
    if (!d) { console.error(`  ✗ ${f} is not listed`); bad++; continue; }
    if (d.status !== "ACTIVE" || d.verify_jwt !== false) { console.error(`  ✗ ${f}: status ${d.status}, verify_jwt ${d.verify_jwt} (needs ACTIVE and false)`); bad++; continue; }
    console.log(`  ✓ ${f} version ${d.version} ACTIVE, verify_jwt false`);
  }
  process.exit(bad ? 1 : 0);
' "$WORK/out" "$CHANGED" || die "a deployed function is not ACTIVE with JWT verification off"

# ── 4. record ────────────────────────────────────────────────────────────────────────────────────────────────────
step "4. record what is deployed"
( cd "$CONSOLE" && node bin/chronos.cjs unlock && node bin/chronos.cjs release-check --record-deployed && node bin/chronos.cjs seal --yes ) \
  || die "recording server/DEPLOYED.json or re-sealing failed (what is deployed is deployed; record it by hand)"

printf '\n✓ deployed to %s. Commit the record:\n' "$REF"
printf '  git add %s/server/DEPLOYED.json %s/SEAL.json && git commit -m "Record deploy: loop migrations and functions (%s) on %s"\n' "$CONSOLE" "$CONSOLE" "$CHANGED" "$REF"
