#!/usr/bin/env bash
set -euo pipefail

# Adds the dynamic-QR resolver block (location /q/) to the LIVE nginx vhost.
#
# A printed QR code encodes https://<host>/q/<token>. That path must reach the
# API's resolver (302 to the current destination, or a branded status page).
# Without this block it falls through to the SPA fallback and every scanned code
# shows React Router's "page not found".
#
# Same approach as add-portal-routes.sh, and for the same reason: the live vhost
# has diverged from nginx/nerve.conf (TLS, HTTP/2, HSTS/CSP), so copying the repo
# file over it would take the site down. This patches the live file in place —
# idempotently, backed up, validated with nginx -t, and rolled back on failure.
# deploy.sh runs it on every deploy; it is a no-op once the block exists.

CONF="${CONF:-}"
BACKUP_DIR="${BACKUP_DIR:-/srv/nerve/backups/nginx}"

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
if grep -qE '^\s*location\s+/q/\s*\{' "$CONF"; then
  echo "  ✓ QR resolver block already present — nothing to do"
  exit 0
fi

# ── the SPA fallback is our anchor; we must sit strictly before it ────────
ANCHORS=$(grep -cE '^\s*location\s+/\s*\{' "$CONF" || true)
[ "$ANCHORS" = 1 ] || fail "expected exactly one 'location / {', found $ANCHORS — patch by hand, see: grep -n 'location' $CONF"

# ── back up before touching anything ──────────────────────────────────────
mkdir -p "$BACKUP_DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$BACKUP_DIR/$(basename "$CONF").$STAMP.qr.bak"
cp -a "$CONF" "$BACKUP"
echo "  backup: $BACKUP"

# ── insert ────────────────────────────────────────────────────────────────
# "/q/" (trailing slash) matches /q/<token> only — never the SPA's own /qr page.
TMP=$(mktemp)
awk '
  /^[[:space:]]*location[[:space:]]+\/[[:space:]]*\{/ && !done {
    print "    # ── Dynamic QR resolver ──────────────────────────────────────────────────"
    print "    # A scanned code opens /q/<token>; it must reach the API resolver, not the"
    print "    # SPA fallback below. Added by deploy/scripts/add-qr-routes.sh."
    print "    location /q/ {"
    print "        proxy_pass         http://127.0.0.1:3001;"
    print "        proxy_http_version 1.1;"
    print "        proxy_set_header   Host              $host;"
    print "        proxy_set_header   X-Real-IP         $remote_addr;"
    print "        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;"
    print "        proxy_set_header   X-Forwarded-Proto $scheme;"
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
