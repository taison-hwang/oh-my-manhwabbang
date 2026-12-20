#!/usr/bin/env bash
#
# e2e-oidc.sh — the oidc round of ruling E-74 (U-E), invoked by
# `make e2e-synthetic-oidc`. The password/no-auth rounds stay in scripts/e2e/e2e.sh.
#
#   1. build dist/shelf and the fake uni-auth (tools/fakeoidc, not linked
#      into dist/shelf)
#   2. build the synthetic fixture tree and start the fake on a free loopback port
#   3. write an `auth.mode: oidc` config whose issuer is the fake (E-74 §2.19's
#      loopback http exception) and start the real binary on it
#   4. wait for the start-up scan, then curl the surface a visitor without a
#      session reaches (§2.11 cross_origin, §2.18)
#   5. Playwright: web/e2e/14-oidc.spec.ts under web/playwright.oidc.config.ts,
#      every case but the `@profile` ones, with display profiles off (E-80's default)
#   6. restart the fake with email/profile registered and profiles with pictures,
#      and the server with auth.oidc.scopes and picture_hosts on a fresh data
#      directory, then Playwright again for the `@profile` cases only
#   7. signup approval (SG-21, SG-23, SG-11): the server with signup_requests and
#      login_methods on a fresh data directory, the `@signup` cases (people sign
#      up at the fake), a restart on the same data, the `@signup-restart` case;
#      then server.log is searched for the applicants' emails, names and picture
#      address (SG-17)
#   8. app tokens (A-27, ui-spec §8.9): the server with opds.enabled on a fresh
#      data directory, at / and again at /reader, the `@opds` cases each time;
#      then the logs and auth.db are searched for the token values the cases made
#
# Everything lives under $SHELF_E2E_STATE (default /tmp/shelf-e2e-oidc-<pid>);
# the server listens on $SHELF_E2E_OIDC_PORT (default 8792), never 9909/9910.
#
# Options:
#   --keep             leave the state directory behind
#   --no-build         reuse dist/shelf as it is
#   --no-playwright    stop after step 4

set -uo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo"

keep=0
do_build=1
do_playwright=1
while [ $# -gt 0 ]; do
  case "$1" in
    --keep) keep=1 ;;
    --no-build) do_build=0 ;;
    --no-playwright) do_playwright=0 ;;
    -h|--help) sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "e2e-oidc.sh: unknown argument $1" >&2; exit 2 ;;
  esac
  shift
done

port="${SHELF_E2E_OIDC_PORT:-8792}"
case "$port" in 9909|9910) echo "e2e-oidc.sh: port $port belongs to the user's servers" >&2; exit 2 ;; esac
STATE="${SHELF_E2E_STATE:-/tmp/shelf-e2e-oidc-$$}"
BASE="http://127.0.0.1:$port"
BIN="$repo/dist/shelf"
FAKE_BIN="$STATE/bin/fakeoidc"
CONFIG="$STATE/shelf.oidc.yaml"
LOG="$STATE/server.log"
BASE_PATH=""
EXTRA_CONFIG=""
FAKE_LOG="$STATE/fakeoidc.log"
GOENV=(GOPROXY=https://proxy.golang.org,direct GOSUMDB=sum.golang.org GOTOOLCHAIN=auto)

# The fake's users. Admin ⊂ allowed; mallory signs in at uni-auth but is not
# on the list (E-74 §2.8).
SUB_ALICE="a11ce000-0000-4000-8000-00000000000a"
SUB_BOB="b0b00000-0000-4000-8000-00000000000b"
SUB_MALLORY="ma11000-0000-4000-8000-00000000000c"
# Step 6 only: carol is allowed but never signs in (no profile row); dave signs
# in at uni-auth, has a profile there and is on no list.
SUB_CAROL="ca201000-0000-4000-8000-00000000000d"
SUB_DAVE="dave0000-0000-4000-8000-00000000000e"
# Step 6 only: erin's only display field is a 77-character address with no break opportunity.
SUB_ERIN="e2110000-0000-4000-8000-00000000000f"
# Step 6 only: frank is allowed and signs in, and uni-auth has no name or email for him (MB-6).
SUB_FRANK="f2a40000-0000-4000-8000-000000000010"
ERIN_EMAIL="mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm@example.test"
CLIENT_ID="shelf-e2e"

failures=0
server_pid=""
fake_pid=""
pw_pid=""

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok()   { printf '  PASS  %s\n' "$*"; }
bad()  { printf '  FAIL  %s\n' "$*"; failures=$((failures + 1)); }
die()  { printf '\ne2e-oidc.sh: %s\n' "$*" >&2; exit 1; }

stop_pid() {
  local pid="$1"
  [ -n "$pid" ] || return 0
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 100); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.1; done
  kill -9 "$pid" 2>/dev/null || true
}

cleanup() {
  [ -n "$pw_pid" ] && { kill -TERM "-$pw_pid" 2>/dev/null || kill -TERM "$pw_pid" 2>/dev/null || true; }
  stop_pid "$server_pid"; server_pid=""
  stop_pid "$fake_pid"; fake_pid=""
  if [ "$keep" -eq 1 ]; then
    printf '\nkept: %s\n' "$STATE"
  else
    rm -rf "$STATE"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# ---------------------------------------------------------------------------
step "1 · build"
# ---------------------------------------------------------------------------
if ss -ltnH "sport = :$port" 2>/dev/null | grep -q .; then
  die "port $port is already in use: $(ss -ltnpH "sport = :$port")"
fi
mkdir -p "$STATE/bin" "$STATE/data" "$STATE/cache" "$STATE/tmp"
if [ "$do_build" -eq 1 ]; then
  make build >/dev/null || die "make build failed"
fi
[ -x "$BIN" ] || die "$BIN does not exist; run without --no-build"
env "${GOENV[@]}" CGO_ENABLED=0 go build -o "$FAKE_BIN" ./tools/fakeoidc || die "building tools/fakeoidc failed"
ok "$("$BIN" --version | head -1)"

# ---------------------------------------------------------------------------
step "2 · fixture and fake uni-auth"
# ---------------------------------------------------------------------------
env "${GOENV[@]}" CGO_ENABLED=0 go run ./tools/mkfixture -out "$STATE/fixture" >/dev/null \
  || die "building the synthetic fixture tree failed"
# start_fake <extra args...> — sets ISSUER and fake_pid.
start_fake() {
  rm -f "$STATE/fakeoidc.addr"
  "$FAKE_BIN" -addr 127.0.0.1:0 -addr-file "$STATE/fakeoidc.addr" -client-id "$CLIENT_ID" \
    -audience "$BASE$BASE_PATH/api" -redirect-uri "$BASE$BASE_PATH/api/auth/oidc/callback" "$@" >>"$FAKE_LOG" 2>&1 &
  fake_pid=$!
  for _ in $(seq 1 100); do [ -s "$STATE/fakeoidc.addr" ] && break; sleep 0.1; done
  ISSUER=$(tr -d '\n' <"$STATE/fakeoidc.addr" 2>/dev/null)
  [ -n "$ISSUER" ] || die "the fake never wrote its address: $(cat "$FAKE_LOG")"
  curl -fsS -m 5 "$ISSUER/.well-known/openid-configuration" >/dev/null || die "the fake does not answer discovery"
}
start_fake -users "alice=$SUB_ALICE,bob=$SUB_BOB,mallory=$SUB_MALLORY"
ok "fake uni-auth at $ISSUER"

# ---------------------------------------------------------------------------
step "3 · oidc-mode server"
# ---------------------------------------------------------------------------
# start_server — writes $CONFIG from DATA, CACHE, ALLOWED and PROFILE_KEYS and
# starts the binary on it, logging to $LOG; waits for the start-up scan.
start_server() {
  cat >"$CONFIG" <<EOF
server:
  listen: "127.0.0.1"
  port: $port
  base_path: "$BASE_PATH"
  shutdown_grace: "5s"
roots:
  - name: "mangga"
    label: "만화 (oidc E2E)"
    path: "$STATE/fixture"
storage:
  data_dir: "$DATA"
  cache_dir: "$CACHE"
scan:
  on_start: true
  workers: 4
  include_globs:
    - "Clover 클로버 (총4권)"
    - "바퀴.zip"
thumbnails:
  widths: [120, 240, 400, 640]
  workers: 2
log:
  level: "debug"
  format: "text"
auth:
  mode: "oidc"
  session_ttl: "12h"
  oidc:
    issuer: "$ISSUER"
    client_id: "$CLIENT_ID"
    audience: "$BASE$BASE_PATH/api"
    redirect_url: "$BASE$BASE_PATH/api/auth/oidc/callback"
    allowed_subs: [$ALLOWED]
    admin_subs: [$ADMINS]
$PROFILE_KEYS
$EXTRA_CONFIG
EOF
  TMPDIR="$STATE/tmp" "$BIN" --config "$CONFIG" >"$LOG" 2>&1 &
  server_pid=$!
  up=0
  for _ in $(seq 1 300); do
    kill -0 "$server_pid" 2>/dev/null || die "the server exited during start-up: $(tail -20 "$LOG")"
    curl -fsS -m 2 "$BASE$BASE_PATH/api/health" >/dev/null 2>&1 && { up=1; break; }
    sleep 0.1
  done
  [ "$up" -eq 1 ] || die "the server did not answer /api/health within 30 s"
  owner=$(ss -ltnpH "sport = :$port" | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u)
  [ "$owner" = "$server_pid" ] || die "port $port is held by pid(s) '$owner', not our server $server_pid"
  ok "listening on $BASE (pid $server_pid)"

  found=0
  for _ in $(seq 1 1200); do
    grep -q 'msg="scan finished"' "$LOG" && { found=1; break; }
    sleep 0.1
  done
  [ "$found" -eq 1 ] && ok "the start-up scan finished" || die "no 'scan finished' in $LOG within 120 s"
}
DATA="$STATE/data" CACHE="$STATE/cache"
ALLOWED="\"$SUB_ALICE\", \"$SUB_BOB\""
ADMINS="\"$SUB_ALICE\""
PROFILE_KEYS=""
start_server

# ---------------------------------------------------------------------------
step "4 · the surface without a session (E-74 §2.11, §2.18)"
# ---------------------------------------------------------------------------
# reason <curl args...> — prints "<status> <detail.reason>".
reason() {
  curl -sS -m 10 -o "$STATE/body" -w '%{http_code}' "$@" >"$STATE/code" 2>/dev/null || true
  printf '%s %s' "$(cat "$STATE/code")" "$(python3 -c '
import json, sys
try:
    d = json.load(open(sys.argv[1]))
    print((d.get("error", {}).get("detail") or {}).get("reason", "-"))
except Exception:
    print("not-json")' "$STATE/body")"
}
expect_reason() {
  local want="$1" what="$2"; shift 2
  local got
  got=$(reason "$@")
  [ "$got" = "$want" ] && ok "$what → $got" || bad "$what: expected '$want', got '$got'"
}
JSON=(-H 'Content-Type: application/json' -d '{"full":false}')
expect_reason "403 cross_origin" "POST /api/scan from another Origin" \
  -X POST -H 'Origin: http://127.0.0.1.evil.example' "${JSON[@]}" "$BASE/api/scan"
expect_reason "403 cross_origin" "POST /api/scan with Sec-Fetch-Site: cross-site and no Origin" \
  -X POST -H 'Sec-Fetch-Site: cross-site' "${JSON[@]}" "$BASE/api/scan"
expect_reason "403 cross_origin" "POST /api/scan with neither Origin nor Sec-Fetch-Site" \
  -X POST "${JSON[@]}" "$BASE/api/scan"
expect_reason "403 cross_origin" "PUT /api/settings from a neighbouring port's Origin" \
  -X PUT -H "Origin: http://127.0.0.1:$((port + 1))" -H 'Content-Type: application/json' -d '{}' "$BASE/api/settings"
expect_reason "403 cross_origin" "POST /api/auth/oidc/end-session from another Origin" \
  -X POST -H 'Origin: http://evil.example' "$BASE/api/auth/oidc/end-session"
# The same request from our own origin gets past the origin check and is refused
# for having no session — so the 403s above are the origin check, not a blanket refusal.
expect_reason "401 -" "POST /api/scan from our own Origin, no session" \
  -X POST -H "Origin: $BASE" "${JSON[@]}" "$BASE/api/scan"
expect_reason "401 -" "GET /api/series without a session" "$BASE/api/series"
code=$(curl -sS -m 10 -o "$STATE/body" -w '%{http_code}' -H 'Accept: text/html' "$BASE/series/x" || true)
if [ "$code" = "401" ] && grep -q 'uni-auth로 로그인' "$STATE/body" && ! grep -qi '<script' "$STATE/body"; then
  ok "a browser visit without a session gets the server's sign-in page (401, no SPA assets)"
else
  bad "a browser visit without a session: status $code, body $(head -c 200 "$STATE/body")"
fi

# playwright <args...> — 14-oidc.spec.ts against the running server and fake.
playwright() {
  ( cd web && exec setsid env PLAYWRIGHT_BASE_URL="$BASE" PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
      SHELF_E2E_OIDC_BASE_PATH="$BASE_PATH" SHELF_E2E_OIDC_ISSUER="$ISSUER" SHELF_E2E_OIDC_AUTH_DB="$DATA/auth.db" \
      SHELF_E2E_OIDC_ALICE="$SUB_ALICE" SHELF_E2E_OIDC_BOB="$SUB_BOB" SHELF_E2E_OIDC_MALLORY="$SUB_MALLORY" \
      pnpm exec playwright test --config playwright.oidc.config.ts "$@" ) &
  pw_pid=$!
  if wait "$pw_pid"; then ok "playwright $*"; else bad "playwright $*: see the list above and web/playwright-report-oidc/"; fi
  pw_pid=""
}

# ---------------------------------------------------------------------------
step "5 · Playwright (web/e2e/14-oidc.spec.ts), display profiles off"
# ---------------------------------------------------------------------------
if [ "$do_playwright" -eq 0 ]; then
  echo "  skip  --no-playwright"
else
  playwright --grep-invert '@profile|@signup|@opds'
fi

# ---------------------------------------------------------------------------
step "6 · display profiles on (E-80): fake with email/profile, server with scopes"
# ---------------------------------------------------------------------------
if [ "$do_playwright" -eq 0 ]; then
  echo "  skip  --no-playwright"
else
  stop_pid "$server_pid"; server_pid=""
  stop_pid "$fake_pid"; fake_pid=""
  LONG_NAME="가나다라마바사아자차카타파하 Abcdefghijklmnopqrstuvwxyz 0123456789 길고긴이름끝가가가가가"  # 64 characters
  LONG_EMAIL="a.very.long.mailbox.name.for.layout.checks@sub.domain.example.test"
  python3 -I - "$STATE/profiles.json" <<PY
import json, sys
json.dump({
    "$SUB_ALICE": {"email": "$LONG_EMAIL", "email_verified": True, "name": "관리자 앨리스", "picture": "ok", "login_provider": "google"},
    "$SUB_BOB": {"email": "$LONG_EMAIL", "email_verified": False, "name": "$LONG_NAME", "picture": "404"},
    "$SUB_MALLORY": {"name": "<img src=x onerror=alert(1)>", "picture": "ok", "login_provider": "<b>x</b>"},
    "$SUB_ERIN": {"email": "$ERIN_EMAIL", "email_verified": True},
    "$SUB_DAVE": {"email": "dave@example.test", "email_verified": True, "name": "데이브 외부인", "picture": "ok"},
}, open(sys.argv[1], "w"), ensure_ascii=False)
PY
  start_fake -users "alice=$SUB_ALICE,bob=$SUB_BOB,mallory=$SUB_MALLORY,dave=$SUB_DAVE,erin=$SUB_ERIN,frank=$SUB_FRANK" \
    -registered-scopes openid,offline_access,email,profile -profiles "$STATE/profiles.json"
  ok "fake uni-auth with display profiles at $ISSUER"
  LOG="$STATE/server-profile.log"
  DATA="$STATE/data-profile" CACHE="$STATE/cache-profile"
  mkdir -p "$DATA" "$CACHE"
  ALLOWED="\"$SUB_ALICE\", \"$SUB_BOB\", \"$SUB_MALLORY\", \"$SUB_CAROL\", \"$SUB_ERIN\", \"$SUB_FRANK\""
  PROFILE_KEYS='    scopes: ["openid", "email", "profile"]
    picture_hosts: ["127.0.0.1"]'
  start_server
  SHELF_E2E_OIDC_CAROL="$SUB_CAROL" SHELF_E2E_OIDC_DAVE="$SUB_DAVE" SHELF_E2E_OIDC_FRANK="$SUB_FRANK" \
    SHELF_E2E_OIDC_ERIN_EMAIL="$ERIN_EMAIL" \
    SHELF_E2E_OIDC_LONG_NAME="$LONG_NAME" SHELF_E2E_OIDC_LONG_EMAIL="$LONG_EMAIL" \
    playwright --grep @profile
fi

# ---------------------------------------------------------------------------
step "7 · signup approval (SG-21, SG-23, SG-11), then server.log (SG-17)"
# ---------------------------------------------------------------------------
# The applicants sign up at the fake during the run; these are the profiles
# they give it, so the search below knows what must not be in the log.
APPLICANTS='{"first":{"name":"신청자 하나","email":"first-applicant@example.test"},"second":{"name":"신청자 둘","email":"second-applicant@example.test"},"third":{"name":"신청자 셋","email":"third-applicant@example.test"}}'
if [ "$do_playwright" -eq 0 ]; then
  echo "  skip  --no-playwright"
else
  stop_pid "$server_pid"; server_pid=""
  stop_pid "$fake_pid"; fake_pid=""
  start_fake -users "alice=$SUB_ALICE,bob=$SUB_BOB" -registered-scopes openid,offline_access,email,profile
  ok "fake uni-auth with sign-up at $ISSUER"
  LOG="$STATE/server-signup.log"
  DATA="$STATE/data-signup" CACHE="$STATE/cache-signup"
  mkdir -p "$DATA" "$CACHE"
  ALLOWED="\"$SUB_ALICE\", \"$SUB_BOB\""
  ADMINS="\"$SUB_ALICE\", \"$SUB_BOB\""
  PROFILE_KEYS='    scopes: ["openid", "email", "profile"]
    picture_hosts: ["127.0.0.1"]
    signup_requests: true
    login_methods: ["google", "kakao", "email"]'
  start_server
  export SHELF_E2E_SIGNUP_FACTS="$STATE/signup-facts.json" SHELF_E2E_SIGNUP_APPLICANTS="$APPLICANTS"
  playwright --grep @signup --grep-invert @signup-restart
  stop_pid "$server_pid"; server_pid=""
  LOG="$STATE/server-signup-restarted.log"
  start_server
  playwright --grep @signup-restart

  # SG-17: no applicant email, name or picture address in any server log of the round.
  leaks=$(python3 -I - "$APPLICANTS" "$STATE"/server*.log <<'PY'
import json, sys
needles = [v for a in json.loads(sys.argv[1]).values() for v in (a["name"], a["email"])] + ["/_fake/picture/"]
for path in sys.argv[2:]:
    for n, line in enumerate(open(path, encoding="utf-8", errors="replace"), 1):
        for needle in needles:
            if needle in line:
                print(f"{path.rsplit('/', 1)[-1]}:{n}: {needle}")
PY
)
  if [ -z "$leaks" ]; then
    ok "SG-17: no applicant email, name or picture address in $(ls "$STATE"/server*.log | xargs -n1 basename | tr '\n' ' ')"
  else
    bad "SG-17: server.log carries applicant profile values:
$leaks"
  fi
fi

# ---------------------------------------------------------------------------
step "8 · app tokens for OPDS readers (A-27): opds.enabled, at / and at /reader"
# ---------------------------------------------------------------------------
if [ "$do_playwright" -eq 0 ]; then
  echo "  skip  --no-playwright"
else
  export SHELF_E2E_OPDS_VALUES="$STATE/opds-values.txt"
  : >"$SHELF_E2E_OPDS_VALUES"
  ALLOWED="\"$SUB_ALICE\", \"$SUB_BOB\""
  ADMINS="\"$SUB_ALICE\""
  PROFILE_KEYS=""
  EXTRA_CONFIG=$'opds:\n  enabled: true'
  for BASE_PATH in "" /reader; do
    stop_pid "$server_pid"; server_pid=""
    stop_pid "$fake_pid"; fake_pid=""
    start_fake -users "alice=$SUB_ALICE,bob=$SUB_BOB"
    LOG="$STATE/server-opds${BASE_PATH//\//-}.log"
    DATA="$STATE/data-opds${BASE_PATH//\//-}" CACHE="$STATE/cache-opds${BASE_PATH//\//-}"
    mkdir -p "$DATA" "$CACHE"
    start_server
    playwright --grep @opds
  done
  stop_pid "$server_pid"; server_pid=""
  made=$(wc -l <"$SHELF_E2E_OPDS_VALUES")
  if [ "$made" -eq 0 ]; then
    bad "the @opds cases recorded no token value, so the search below would prove nothing"
  elif grep -rqaFf "$SHELF_E2E_OPDS_VALUES" "$STATE"/server-opds*.log "$STATE"/data-opds*; then
    bad "a token value is in the server log or in the data directory"
  else
    ok "none of the $made token values is in a server log or a data directory"
  fi
fi

# ---------------------------------------------------------------------------
step "summary"
# ---------------------------------------------------------------------------
stop_pid "$server_pid"; server_pid=""
if cat "$STATE"/server*.log 2>/dev/null | grep -Eq 'id_token=|code_verifier=|[?&]code=[A-Za-z0-9_-]{10}'; then
  bad "server.log carries a token, a code or a verifier (E-74 §2.6)"
else
  ok "server.log carries no code, verifier or token"
fi
if [ "$failures" -eq 0 ]; then
  printf '\n\033[32mE2E PASSED\033[0m (oidc round)\n'
  exit 0
fi
printf '\n\033[31mE2E FAILED\033[0m — %d failing step(s), oidc round\nserver log: %s\n' "$failures" "$LOG"
[ "$keep" -eq 1 ] || printf '(rerun with --keep to keep it)\n'
exit 1
