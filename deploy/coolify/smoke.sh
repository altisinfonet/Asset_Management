#!/usr/bin/env bash
# Checks a deployment of deploy/coolify/docker-compose.yml from the OUTSIDE, through the proxy (ED-97): the API's health
# and readiness, the three sites with their security headers and Content Security Policy, HTTP to HTTPS, the QR address,
# the website's CORS to the price list, the ops port not reachable, and (local only) a full self-service sign-up.
#
# Against the real server, after a deploy (runbook "Checks after a deploy"):
#   APP_DOMAIN=app.axemtra.com SITE_DOMAIN=axemtra.com DOCS_DOMAIN=docs.axemtra.com deploy/coolify/smoke.sh
# Against the local test (local-test.sh sets these): HTTPS_PORT / HTTP_PORT (the proxy's ports), RESOLVE_IP (curl
# --resolve: no hosts file), INSECURE=1 (self-signed certificate), MAILPIT_URL (enables the sign-up check: it reads the
# verification mail there; never set it against production).
# A test server (SEARCH_NOINDEX=true in Coolify): NOINDEX=1, and the three addresses must tell search engines not to list
# them; without it they must NOT say so.
set -euo pipefail

: "${APP_DOMAIN:?}" "${SITE_DOMAIN:?}" "${DOCS_DOMAIN:?}"
HTTPS_PORT="${HTTPS_PORT:-443}"
HTTP_PORT="${HTTP_PORT:-80}"
RESOLVE_IP="${RESOLVE_IP:-}"
MAILPIT_URL="${MAILPIT_URL:-}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

curl_() {
  local args=(-sS --max-time 30)
  [ "${INSECURE:-0}" = 1 ] && args+=(-k)
  if [ -n "$RESOLVE_IP" ]; then
    for h in "$APP_DOMAIN" "$SITE_DOMAIN" "$DOCS_DOMAIN"; do
      args+=(--resolve "$h:$HTTPS_PORT:$RESOLVE_IP" --resolve "$h:$HTTP_PORT:$RESOLVE_IP")
    done
  fi
  curl "${args[@]}" "$@"
}
url() { if [ "$HTTPS_PORT" = 443 ]; then echo "https://$1$2"; else echo "https://$1:$HTTPS_PORT$2"; fi; }

FAILED=0
ok() { echo "ok   $*"; }
bad() {
  echo "FAIL $*"
  FAILED=1
}
# get NAME HOST PATH: status in $WORK/NAME.status, headers in .h, body in .b
get() {
  curl_ -o "$WORK/$1.b" -D "$WORK/$1.h" -w '%{http_code}' "$(url "$2" "$3")" >"$WORK/$1.status" || echo 000 >"$WORK/$1.status"
}
status() { cat "$WORK/$1.status"; }
header() { grep -i "^$2:" "$WORK/$1.h" | head -1 | cut -d' ' -f2- | tr -d '\r' || true; }
expect_status() { [ "$(status "$1")" = "$2" ] && ok "$3 ($2)" || bad "$3: HTTP $(status "$1"), expected $2"; }
expect_header() {
  local v
  v="$(header "$1" "$2")"
  if printf '%s' "$v" | grep -q -- "$3"; then ok "$4"; else bad "$4: $2 is '${v:-missing}'"; fi
}

# noindex NAME WHAT: X-Robots-Tag as this server should send it (ED-104)
noindex() {
  local v
  v="$(header "$1" x-robots-tag)"
  if [ "${NOINDEX:-0}" = 1 ]; then
    case "$v" in *noindex*) ok "$2 is hidden from search engines" ;; *) bad "$2 is NOT hidden from search engines (SEARCH_NOINDEX)" ;; esac
  else
    case "$v" in *noindex*) bad "$2 is hidden from search engines (SEARCH_NOINDEX; a test server: NOINDEX=1)" ;; *) ok "$2 may be listed by search engines" ;; esac
  fi
}

echo "== API ($APP_DOMAIN)"
get health "$APP_DOMAIN" /v1/health
expect_status health 200 "GET /v1/health"
grep -q '"status":"ok"' "$WORK/health.b" && ok "health says ok" || bad "health body: $(head -c 200 "$WORK/health.b")"
expect_header health strict-transport-security 'max-age=31536000' "the API answers carry HSTS"
get readyz "$APP_DOMAIN" /readyz
expect_status readyz 200 "GET /readyz (database, sign-in database, migrations)"
get metrics "$APP_DOMAIN" /metrics
if grep -q '^# HELP' "$WORK/metrics.b"; then bad "/metrics is reachable from outside"; else ok "/metrics is not served publicly ($(status metrics))"; fi

echo "== web app ($APP_DOMAIN)"
get login "$APP_DOMAIN" /login/
expect_status login 200 "GET /login/"
expect_header login content-security-policy "default-src 'none'" "CSP header with default-src 'none'"
expect_header login content-security-policy "script-src 'self'.*'sha256-" "CSP header with the page's script hashes"
expect_header login strict-transport-security 'max-age=31536000' "HSTS on the app"
expect_header login x-frame-options DENY "X-Frame-Options DENY"
expect_header login x-content-type-options nosniff "X-Content-Type-Options nosniff"
noindex login "the app"
get qr "$APP_DOMAIN" /s/AB12CD
expect_status qr 200 "a label's QR address (/s/<code>) opens the app"
code="$(curl_ -o /dev/null -w '%{http_code}' "http://$APP_DOMAIN:$HTTP_PORT/login/" || true)"
loc="$(curl_ -o /dev/null -w '%{redirect_url}' "http://$APP_DOMAIN:$HTTP_PORT/login/" || true)"
case "$code" in 301 | 308) [[ "$loc" == https://* ]] && ok "HTTP redirects to HTTPS ($code)" || bad "redirect to '$loc'" ;; *) bad "HTTP answered $code, expected a redirect" ;; esac

echo "== website ($SITE_DOMAIN)"
get site "$SITE_DOMAIN" /
expect_status site 200 "GET /"
expect_header site content-security-policy "default-src 'none'" "CSP header with default-src 'none'"
expect_header site content-security-policy "connect-src 'self' https://$APP_DOMAIN" "CSP lets the page read the live prices from the app's address"
expect_header site strict-transport-security 'max-age=31536000' "HSTS on the website"
noindex site "the website"
get prices "$APP_DOMAIN" "/v1/public/prices?country=IN"
curl_ -o /dev/null -D "$WORK/cors.h" -H "Origin: https://$SITE_DOMAIN" "$(url "$APP_DOMAIN" "/v1/public/prices?country=IN")" || true
expect_header cors access-control-allow-origin "https://$SITE_DOMAIN" "the price list answers CORS to the website"

# ED-103: the site's server shows what the operator set in Settings > Branding (read once a minute), or our own look
branding() {
  local host="$1" what="$2" kind id i
  for kind in logo favicon; do
    id="$(grep -o "\"$kind\":{\"url\":\"/v1/public/images/[0-9a-f]*" "$WORK/settings.b" | grep -oE '[0-9a-f]{64}$' || true)"
    if [ -z "$id" ]; then
      ok "$what: no $kind set by the operator"
      continue
    fi
    for i in $(seq 1 14); do
      get brandcss "$host" /brand/brand.css
      get brandpage "$host" /
      grep -q "/brand/$id.png" "$WORK/brandcss.b" "$WORK/brandpage.b" && break
      sleep 5
    done
    get brandimage "$host" "/brand/$id.png"
    if grep -q "/brand/$id.png" "$WORK/brandcss.b" "$WORK/brandpage.b" && [ "$(status brandimage)" = 200 ]; then
      ok "$what shows the operator's $kind"
    else
      bad "$what does not show the operator's $kind"
    fi
  done
}
get settings "$APP_DOMAIN" /v1/public/settings
expect_status settings 200 "GET /v1/public/settings"
branding "$SITE_DOMAIN" "the website"

echo "== docs ($DOCS_DOMAIN)"
get docs "$DOCS_DOMAIN" /
expect_status docs 200 "GET /"
expect_header docs content-security-policy "default-src 'none'" "CSP header with default-src 'none'"
expect_header docs strict-transport-security 'max-age=31536000' "HSTS on the docs"
noindex docs "the docs"
branding "$DOCS_DOMAIN" "the docs"
get pagefind "$DOCS_DOMAIN" /pagefind/pagefind.js
expect_status pagefind 200 "the search index is served"
get openapi "$DOCS_DOMAIN" /downloads/openapi.json
expect_status openapi 200 "the API contract download"
grep -q "https://$APP_DOMAIN" "$WORK/openapi.b" && ok "the contract names https://$APP_DOMAIN as its server" || bad "the contract does not name https://$APP_DOMAIN"

if [ -n "$MAILPIT_URL" ]; then
  echo "== self-service sign-up through the app's address (local only)"
  email="smoke-$(date +%s)-$RANDOM@example.test"
  password="Smoke $(openssl rand -hex 12)"
  jar="$WORK/cookies"
  curl_ -c "$jar" -b "$jar" -o "$WORK/form.b" "$(url "$APP_DOMAIN" /v1/signup)"
  form_token="$(grep -o '"form_token":"[^"]*"' "$WORK/form.b" | cut -d'"' -f4)"
  [ -n "$form_token" ] && ok "GET /v1/signup gives a form token" || bad "no form token: $(head -c 200 "$WORK/form.b")"
  sleep 4 # the form's timing check (SIGNUP_MIN_FORM_SECONDS, 3)
  post() { curl_ -c "$jar" -b "$jar" -o "$WORK/$1.b" -w '%{http_code}' -H 'content-type: application/json' --data "$3" "$(url "$APP_DOMAIN" "$2")"; }
  s="$(post signup /v1/signup "{\"display_name\":\"Smoke Test\",\"email\":\"$email\",\"password\":\"$password\",\"form_token\":\"$form_token\",\"website\":\"\",\"accept_terms\":true}")"
  [ "$s" = 202 ] && ok "POST /v1/signup (202)" || bad "POST /v1/signup: $s $(head -c 300 "$WORK/signup.b")"
  token=""
  for _ in $(seq 1 30); do
    id="$(curl -sS "$MAILPIT_URL/api/v1/search?query=to:$email" | grep -o '"ID":"[^"]*"' | head -1 | cut -d'"' -f4 || true)"
    if [ -n "$id" ]; then
      token="$(curl -sS "$MAILPIT_URL/api/v1/message/$id" | grep -o 'signup/verify?token=[A-Za-z0-9_%-]*' | head -1 | cut -d= -f2 || true)"
      [ -n "$token" ] && break
    fi
    sleep 2
  done
  [ -n "$token" ] && ok "the verification mail arrived (worker and SMTP work)" || bad "no verification mail for $email"
  s="$(post verify /v1/signup/verify "{\"token\":\"$token\"}")"
  [ "$s" = 200 ] && ok "POST /v1/signup/verify (200)" || bad "verify: $s $(head -c 300 "$WORK/verify.b")"
  s="$(post password /v1/signup/password "{\"token\":\"$token\",\"password\":\"$password\"}")"
  [ "$s" = 200 ] && ok "POST /v1/signup/password (200)" || bad "password: $s $(head -c 300 "$WORK/password.b")"
  s="$(post org /v1/signup/organisation "{\"token\":\"$token\",\"organisation_name\":\"Smoke Org $RANDOM\"}")"
  [ "$s" = 201 ] && ok "POST /v1/signup/organisation (201): the organisation exists" || bad "organisation: $s $(head -c 300 "$WORK/org.b")"
  grep -q '__Host-at_session' "$jar" && ok "the session cookie is __Host- (Secure)" || bad "no __Host-at_session cookie"
  s="$(curl_ -c "$jar" -b "$jar" -o "$WORK/me.b" -w '%{http_code}' "$(url "$APP_DOMAIN" /v1/auth/me)")"
  [ "$s" = 200 ] && ok "GET /v1/auth/me signed in (200)" || bad "me: $s $(head -c 300 "$WORK/me.b")"
fi

[ "$FAILED" = 0 ] && echo "smoke: all checks passed" || {
  echo "smoke: FAILED"
  exit 1
}
