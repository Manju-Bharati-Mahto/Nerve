#!/usr/bin/env bash
set -euo pipefail

# Adds the three proxy blocks the MCP integration needs to the LIVE nginx vhost:
#
#   location = /.well-known/oauth-authorization-server   → API      (:3001)
#   location   /.well-known/oauth-protected-resource     → gateway  (:3002)
#   location = /mcp                                      → gateway  (:3002)
#
# Same reasoning, and the same shape, as add-portal-routes.sh: the live vhost
# has diverged from nginx/nerve.conf (it terminates TLS and sets HSTS/CSP), so
# the repo copy must never be copied over it. This patches the live file in
# place, idempotently, and rolls back if nginx rejects the result.
#
# Without these blocks the three paths fall through to the SPA fallback and an
# AI client asking "where do I sign in?" is handed index.html.

CONF="${CONF:-}"
BACKUP_DIR="${BACKUP_DIR:-/srv/nerve/backups/nginx}"
API_UPSTREAM="${API_UPSTREAM:-http://127.0.0.1:3001}"
MCP_UPSTREAM="${MCP_UPSTREAM:-http://127.0.0.1:3002}"

fail() { echo "  ✗ $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "run as root (nginx config + reload need it)"

# ── locate the live vhost ─────────────────────────────────────────────────
if [ -z "$CONF" ]; then
  for c in /etc/nginx/sites-enabled/nerve /etc/nginx/conf.d/nerve.conf; do
    [ -f "$c" ] && { CONF=$(readlink -f "$c"); break; }
  done
fi
[ -n "$CONF" ] && [ -f "$CONF" ] || fail "could not find the vhost; pass CONF=/path/to/conf"
echo "  vhost: $CONF"

# ── already patched? ──────────────────────────────────────────────────────
have_mcp=0; have_as=0; have_prm=0
grep -qE '^\s*location\s+=\s+/mcp\s*\{' "$CONF" && have_mcp=1
grep -qE '^\s*location\s+=\s+/\.well-known/oauth-authorization-server\s*\{' "$CONF" && have_as=1
grep -qE '^\s*location\s+/\.well-known/oauth-protected-resource\s*\{' "$CONF" && have_prm=1
if [ "$have_mcp$have_as$have_prm" = 111 ]; then
  echo "  ✓ MCP blocks already present — nothing to do"
  exit 0
fi
if [ "$have_mcp$have_as$have_prm" != 000 ]; then
  fail "the vhost has some MCP blocks but not all three (mcp=$have_mcp authorization-server=$have_as protected-resource=$have_prm) — finish it by hand from nginx/nerve.conf"
fi

# ── the SPA fallback is our anchor; we must sit strictly before it ────────
ANCHORS=$(grep -cE '^\s*location\s+/\s*\{' "$CONF" || true)
[ "$ANCHORS" = 1 ] || fail "expected exactly one 'location / {', found $ANCHORS — patch by hand, see the block printed by: grep -n 'location' $CONF"

# ── back up before touching anything ──────────────────────────────────────
mkdir -p "$BACKUP_DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_DIR/$(basename "$CONF").$STAMP.bak"
cp -a "$CONF" "$BACKUP"
echo "  backup: $BACKUP"

# ── insert ────────────────────────────────────────────────────────────────
TMP=$(mktemp)
awk -v api="$API_UPSTREAM" -v mcp="$MCP_UPSTREAM" '
  function headers() {
    print "        proxy_http_version 1.1;"
    print "        proxy_set_header   Host              $host;"
    print "        proxy_set_header   X-Real-IP         $remote_addr;"
    print "        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;"
    print "        proxy_set_header   X-Forwarded-Proto $scheme;"
  }
  /^[[:space:]]*location[[:space:]]+\/[[:space:]]*\{/ && !done {
    print "    # ── Connected AI applications (MCP) — Media Ops only ──"
    print "    # Sign-in discovery → API; resource discovery and the MCP endpoint → gateway."
    print "    # Without these the paths fall through to the SPA fallback below."
    print "    location = /.well-known/oauth-authorization-server {"
    print "        proxy_pass         " api ";"
    headers()
    print "    }"
    print ""
    print "    location /.well-known/oauth-protected-resource {"
    print "        proxy_pass         " mcp ";"
    headers()
    print "    }"
    print ""
    print "    location = /mcp {"
    print "        client_max_body_size 1m;"
    print "        proxy_buffering    off;"
    print "        proxy_read_timeout 300s;"
    print "        proxy_pass         " mcp ";"
    headers()
    print "    }"
    print ""
    done = 1
  }
  { print }
' "$CONF" > "$TMP"

cat "$TMP" > "$CONF"   # preserve original ownership/permissions
rm -f "$TMP"
echo "  patched — diff against backup:"
diff -u "$BACKUP" "$CONF" | sed 's/^/    /' || true

# ── validate, and undo if nginx is unhappy ────────────────────────────────
if ! nginx -t; then
  cp -a "$BACKUP" "$CONF"
  fail "nginx -t FAILED — config restored from backup, nginx NOT reloaded"
fi

nginx -s reload || systemctl reload nginx
echo "  ✓ nginx validated and reloaded"

# ── does it answer? ───────────────────────────────────────────────────────
# Asked of nginx itself on loopback, so this checks the routing just added
# without depending on DNS or the certificate.
check() {  # $1 path, $2 what a correct answer contains
  local body
  body=$(curl -fsS -m 5 -k -H "Host: ${SERVER_NAME:-localhost}" "${LOCAL_ORIGIN:-http://127.0.0.1}$1" 2>/dev/null || true)
  if printf '%s' "$body" | grep -q "$2"; then echo "  ✓ $1"; else echo "  ⚠ $1 did not answer as expected — is the ${3} running?"; fi
}
check /.well-known/oauth-authorization-server '"authorization_endpoint"' "API"
check /.well-known/oauth-protected-resource/mcp '"authorization_servers"' "MCP gateway (docker compose --profile mcp up -d mcp)"
