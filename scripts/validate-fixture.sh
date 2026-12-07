#!/usr/bin/env bash
# Runs the fixture-mode HTTP checks from docs/testing-and-validation.md (section 4)
# against a server that is already running, and prints PASS or FAIL for each one.
#
#   scripts/validate-fixture.sh [BASE_URL]        default: http://127.0.0.1:3000
#
# Environment:
#   EXPECT_REUSE=0   the server was started with LOOKUP_CACHE_SECONDS=0, so a repeated
#                    check must NOT be reused (default 1: it must be reused)
#   TIMEOUT=10       seconds allowed for each request
#
# Exit status: 0 every check passed, 1 a check failed or the server could not be
# reached, 2 the script refused to run.
#
# Safety: the script sends GET requests only until the page has shown the
# "Example data" label and data-mode="fixture". A live, hosted or pilot server
# does not show both, so the script stops before it sends any POST and can never
# spend a provider call. It needs only bash, curl, sed and grep.
set -euo pipefail

case "${1:-}" in
  -h|--help) sed -n '2,/^set -euo pipefail$/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
esac

BASE="${1:-http://127.0.0.1:3000}"
BASE="${BASE%/}"
EXPECT_REUSE="${EXPECT_REUSE:-1}"
TIMEOUT="${TIMEOUT:-10}"
INVALID='{"mode":"fixture","error":"invalid_request"}'
JSON='Content-Type: application/json'

case "$BASE" in
  http://*/*|https://*/*) echo "REFUSED  give the base URL without a path, for example http://127.0.0.1:3000" >&2; exit 2 ;;
  http://?*|https://?*) ;;
  *) echo "REFUSED  the base URL must start with http:// or https://" >&2; exit 2 ;;
esac
case "$EXPECT_REUSE" in
  0|1) ;;
  *) echo "REFUSED  EXPECT_REUSE must be 0 or 1" >&2; exit 2 ;;
esac
# With no proxy in front, the server expects Origin to be the address the browser used.
ORIGIN="$BASE"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

passed=0
failed=0
ok() { passed=$((passed + 1)); printf 'PASS  %s\n' "$1"; }
bad() { failed=$((failed + 1)); printf 'FAIL  %s\n      %s\n' "$1" "$2"; }
refuse() { printf 'REFUSED  %s\n' "$1" >&2; exit 2; }

# Sends one request with curl. Sets STATUS (000 when curl itself failed) and leaves
# the body in $work/body, the headers in $work/headers and curl's error in $work/error.
request() {
  : > "$work/body"
  : > "$work/headers"
  STATUS=$(curl -sS --max-time "$TIMEOUT" -o "$work/body" -D "$work/headers" -w '%{http_code}' "$@" 2> "$work/error") || STATUS=000
  # A second lock: every JSON reply names the server's mode.
  if grep -q '"mode":"live"' "$work/body"; then
    refuse "$BASE answered in live mode. This script is for fixture servers only. Stopped before any store check was sent."
  fi
}

body() { cat "$work/body"; }
snippet() { head -c 200 "$work/body" | tr '\n' ' '; }
header() { { grep -i "^$1:" "$work/headers" || true; } | head -n 1 | tr -d '\r' | sed 's/^[^:]*: *//'; }
has() { grep -q -- "$1" "$work/body"; }
occurrences() { { grep -o -- "$1" "$work/body" || true; } | wc -l | tr -d ' '; }

# The count of one event for the card in the /api/metrics body just read. 0 when absent.
count() {
  local events value
  events=$(sed -n 's/.*"'"$CARD_ID"'":{\([^}]*\)}.*/\1/p' "$work/body")
  value=$(printf '%s' "$events" | sed -n 's/.*"'"$1"'":\([0-9][0-9]*\).*/\1/p')
  printf '%s' "${value:-0}"
}

# A request the server must refuse with this status and the fixture error body.
refused() {
  local name="$1" want="$2"
  shift 2
  request "$@"
  if [ "$STATUS" = "$want" ] && [ "$(body)" = "$INVALID" ]; then
    ok "$name -> $want"
  else
    bad "$name" "expected $want $INVALID, got $STATUS $(snippet)"
  fi
}

post_json() {
  local path="$1" data="$2"
  shift 2
  request -H "Origin: $ORIGIN" -H "$JSON" "$@" --data-binary "$data" "$BASE$path"
}

echo "Fixture validation of $BASE"

# --- Preflight: GET only -------------------------------------------------------

request "$BASE/health"
if [ "$STATUS" = 000 ]; then
  printf 'FAIL  cannot reach %s\n      %s\n' "$BASE" "$(cat "$work/error")"
  echo "Start a fixture server first: DEALS_MODE=fixture npm start"
  exit 1
fi
if [ "$STATUS" = 200 ] && [ "$(body)" = '{"status":"ok"}' ]; then
  ok 'GET /health -> 200 {"status":"ok"}'
else
  bad 'GET /health' "expected 200 {\"status\":\"ok\"}, got $STATUS $(snippet)"
fi

request "$BASE/"
if [ "$STATUS" != 200 ] || ! has '<span class="fixture-label">Example data</span>'; then
  refuse "GET / returned $STATUS without the \"Example data\" label. The server is not a local fixture server (live mode, a hosted or pilot gate, a wrong Host, or another application). No POST request was sent."
fi
ok 'GET / -> 200 with the "Example data" label'

# A catalog of one card shows that card at /. A longer catalog lists links to its cards.
CARD_PATH=/
if ! has 'data-card-id="'; then
  CARD_PATH=$({ grep -o 'href="/cards/[^"]*"' "$work/body" || true; } | head -n 1 | sed 's/^href="//; s/"$//')
  [ -n "$CARD_PATH" ] || refuse "GET / lists no card, so there is nothing to check. No POST request was sent."
fi

request "$BASE$CARD_PATH"
if [ "$STATUS" != 200 ] || ! has 'data-mode="fixture"' || ! has '<span class="fixture-label">Example data</span>'; then
  refuse "GET $CARD_PATH returned $STATUS without data-mode=\"fixture\" and the \"Example data\" label. No POST request was sent."
fi
CARD_ID=$(sed -n 's/.*data-card-id="\([^"]*\)".*/\1/p' "$work/body" | head -n 1)
case "$CARD_ID" in
  ''|*[!A-Za-z0-9._-]*) refuse "could not read a plain card id from $CARD_PATH. No POST request was sent." ;;
esac
ok "GET $CARD_PATH -> 200, card $CARD_ID, data-mode=\"fixture\""

SET_COOKIE=$(header 'Set-Cookie')
READER=$(printf '%s' "$SET_COOKIE" | sed -n 's/^\(reader=[0-9a-f-]*\);.*/\1/p')
case "$SET_COOKIE" in
  reader=*HttpOnly*SameSite=*) [ -n "$READER" ] && ok 'the card page sets an HttpOnly, SameSite reader cookie' \
    || bad 'reader cookie' 'the cookie value is not a session id' ;;
  *) bad 'reader cookie' 'expected Set-Cookie: reader=...; HttpOnly; SameSite=...' ;;
esac

for asset in '/style.css text/css' '/client.js text/javascript'; do
  set -- $asset
  request "$BASE$1"
  case "$STATUS $(header 'Content-Type')" in
    "200 $2"*) ok "GET $1 -> 200 $2" ;;
    *) bad "GET $1" "expected 200 $2, got $STATUS $(header 'Content-Type')" ;;
  esac
done

# --- Requests the server must refuse. None of them reaches the offer lookup. ----

CHECK="{\"cardId\":\"$CARD_ID\"}"
OFFERS=/api/offers/check

refused 'check from another Origin' 403 -H 'Origin: https://example.com' -H "$JSON" --data-binary "$CHECK" "$BASE$OFFERS"
refused 'check with no Origin' 403 -H "$JSON" --data-binary "$CHECK" "$BASE$OFFERS"
refused 'check for an unknown card' 404 -H "Origin: $ORIGIN" -H "$JSON" --data-binary '{"cardId":"no-such-card"}' "$BASE$OFFERS"
refused 'check with an extra key' 400 -H "Origin: $ORIGIN" -H "$JSON" --data-binary "{\"cardId\":\"$CARD_ID\",\"merchant\":\"example.net\"}" "$BASE$OFFERS"
refused 'check with malformed JSON' 400 -H "Origin: $ORIGIN" -H "$JSON" --data-binary '{' "$BASE$OFFERS"
refused 'check sent as text/plain' 415 -H "Origin: $ORIGIN" -H 'Content-Type: text/plain' --data-binary "$CHECK" "$BASE$OFFERS"
printf '%5000s' '' > "$work/large"
refused 'check with a 5000-byte body' 413 -H "Origin: $ORIGIN" -H "$JSON" --data-binary "@$work/large" "$BASE$OFFERS"
refused 'GET /health with another Host' 403 -H 'Host: wrong-host.invalid' "$BASE/health"
refused "GET $OFFERS" 405 "$BASE$OFFERS"
[ "$(header 'Allow')" = 'POST' ] && ok "GET $OFFERS names Allow: POST" \
  || bad "GET $OFFERS Allow header" "expected POST, got $(header 'Allow')"
refused 'click with an unknown event name' 400 -H "Origin: $ORIGIN" -H "$JSON" --data-binary "{\"cardId\":\"$CARD_ID\",\"event\":\"made_up\"}" "$BASE/api/events"

request -X PUT "$BASE/health"
if [ "$STATUS" = 405 ] && [ "$(header 'Allow')" = 'GET, HEAD' ]; then
  ok 'PUT /health -> 405, Allow: GET, HEAD'
else
  bad 'PUT /health' "expected 405 with Allow: GET, HEAD, got $STATUS with Allow: $(header 'Allow')"
fi

request "$BASE/no-such-page"
[ "$STATUS" = 404 ] && ok 'GET /no-such-page -> 404' || bad 'GET /no-such-page' "expected 404, got $STATUS"

# --- The store check, reuse, a click and the counters ---------------------------

request "$BASE/api/metrics"
if [ "$STATUS" = 200 ] && has '"since":"' && has '"cards":{'; then
  ok 'GET /api/metrics -> 200 with since and cards'
else
  bad 'GET /api/metrics' "expected 200 with since and cards, got $STATUS $(snippet)"
fi
checks_before=$(count check)
reuse_before=$(count cache_reuse)
clicks_before=$(count retailer_click)

post_json "$OFFERS" "$CHECK" -H "Cookie: $READER"
offers=$(occurrences '"testStatus":')
tokens=$(occurrences '"feedbackToken":null')
if [ "$STATUS" = 200 ] && has '"mode":"fixture"' && has '"state":"offers"' && has '"merchant":"example.com"' \
  && [ "$offers" = 2 ] && [ "$tokens" = 2 ]; then
  ok 'store check -> 200, fixture, state offers, 2 offers on example.com, no feedback tokens'
else
  bad 'store check' "expected 200 with mode fixture, state offers, merchant example.com and 2 offers without feedback tokens; got $STATUS with $offers offers: $(snippet)"
fi
checked_first=$(sed -n 's/.*"checkedAt":"\([^"]*\)".*/\1/p' "$work/body")
[ -n "$checked_first" ] && ok 'store check carries checkedAt' || bad 'store check checkedAt' 'the answer has no checkedAt'

post_json "$OFFERS" "$CHECK" -H "Cookie: $READER"
checked_second=$(sed -n 's/.*"checkedAt":"\([^"]*\)".*/\1/p' "$work/body")
if [ "$EXPECT_REUSE" = 1 ]; then
  if [ "$STATUS" = 200 ] && has '"reused":true' && [ "$checked_second" = "$checked_first" ]; then
    ok 'repeat check -> 200, reused, same checkedAt'
  else
    bad 'repeat check' "expected \"reused\":true with the first checkedAt (a server started with LOOKUP_CACHE_SECONDS=0 needs EXPECT_REUSE=0); got $STATUS: ...$(tail -c 80 "$work/body")"
  fi
else
  if [ "$STATUS" = 200 ] && ! has '"reused":true'; then
    ok 'repeat check -> 200, not reused (EXPECT_REUSE=0)'
  else
    bad 'repeat check' "EXPECT_REUSE=0 expects a fresh answer, but the server reused one; got $STATUS: ...$(tail -c 80 "$work/body")"
  fi
fi

post_json /api/events "{\"cardId\":\"$CARD_ID\",\"event\":\"retailer_click\"}"
if [ "$STATUS" = 204 ] && [ ! -s "$work/body" ]; then
  ok 'click event -> 204 with an empty body'
else
  bad 'click event' "expected an empty 204, got $STATUS $(snippet)"
fi

request "$BASE/api/metrics"
checks_after=$(count check)
reuse_after=$(count cache_reuse)
clicks_after=$(count retailer_click)
want_reuse=$((reuse_before + EXPECT_REUSE))
if [ "$STATUS" = 200 ] && [ "$checks_after" -ge $((checks_before + 2)) ] \
  && [ "$reuse_after" -ge "$want_reuse" ] && [ "$clicks_after" -ge $((clicks_before + 1)) ]; then
  ok "metrics for $CARD_ID: check $checks_before -> $checks_after, cache_reuse $reuse_before -> $reuse_after, retailer_click $clicks_before -> $clicks_after"
else
  bad "metrics for $CARD_ID" "expected check +2, cache_reuse +$EXPECT_REUSE, retailer_click +1; got check $checks_before -> $checks_after, cache_reuse $reuse_before -> $reuse_after, retailer_click $clicks_before -> $clicks_after"
fi

echo "$passed passed, $failed failed"
[ "$failed" -eq 0 ]
