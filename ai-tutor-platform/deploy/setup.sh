#!/usr/bin/env bash
# One-command server setup (Ubuntu VPS, e.g. Hostinger). Run from anywhere inside the repo:
#   bash ai-tutor-platform/deploy/setup.sh
# Safe to run again (updates): secrets already written are kept. Every answer can also be given as an
# environment variable (DOMAIN, ADMIN_EMAIL, ADMIN_PASSWORD, GEMINI_API_KEY) to run without questions.
set -euo pipefail
cd "$(dirname "$0")/.."                      # ai-tutor-platform/
ENV_FILE=backend/.env
DEPLOY_ENV=deploy/.env

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
secret() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"; }
fernet() { openssl rand -base64 32 | tr '+/' '-_'; }
setting() { grep -E "^$1=" "$2" 2>/dev/null | head -1 | cut -d= -f2- || true; }

if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker (one time)…"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null

# ---------------------------------------------------------------- the address students and teachers will use
DOMAIN=${DOMAIN:-$(setting DOMAIN "$DEPLOY_ENV")}
if [ -z "$DOMAIN" ]; then
  IP=$(hostname -I | awk '{print $1}')
  FREE="api-${IP//./-}.sslip.io"
  say "Web address for the server"
  echo "Press Enter to use a free address that works right away: $FREE"
  echo "(or type your own, e.g. api.yourschool.in, after pointing its DNS A record to $IP)"
  read -rp "> " DOMAIN
  DOMAIN=${DOMAIN:-$FREE}
fi

# ---------------------------------------------------------------- secrets (generated once, never overwritten)
if [ ! -f "$ENV_FILE" ]; then
  ADMIN_EMAIL=${ADMIN_EMAIL:-}
  while [ -z "$ADMIN_EMAIL" ]; do read -rp "Admin email (your sign-in): " ADMIN_EMAIL; done
  ADMIN_PASSWORD=${ADMIN_PASSWORD:-}
  while [ "${#ADMIN_PASSWORD}" -lt 12 ]; do
    read -rsp "Admin password (12+ characters): " ADMIN_PASSWORD; echo
  done
  if [ -z "${GEMINI_API_KEY+x}" ]; then
    read -rsp "Gemini API key (Enter to skip; you can add it later in Admin): " GEMINI_API_KEY; echo
  fi
  umask 077
  cat > "$ENV_FILE" <<EOF
TUTOR_ENV=production
TUTOR_JWT_SECRET=$(secret 64)
TUTOR_SECRETS_KEY=$(fernet)
TUTOR_BOOTSTRAP_ADMIN_EMAIL=$ADMIN_EMAIL
TUTOR_BOOTSTRAP_ADMIN_PASSWORD=$ADMIN_PASSWORD
GEMINI_API_KEY=${GEMINI_API_KEY:-}
EOF
  echo "Wrote $ENV_FILE (keep it private; it holds your secrets)."
fi
POSTGRES_PASSWORD=$(setting POSTGRES_PASSWORD "$DEPLOY_ENV")
POSTGRES_PASSWORD=${POSTGRES_PASSWORD:-$(secret 32)}
umask 077
printf 'DOMAIN=%s\nPOSTGRES_PASSWORD=%s\n' "$DOMAIN" "$POSTGRES_PASSWORD" > "$DEPLOY_ENV"

# ---------------------------------------------------------------- firewall + start
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
fi
say "Starting the server (the first time takes a few minutes)…"
docker compose -f deploy/compose.prod.yml --env-file "$DEPLOY_ENV" up -d --build

say "Waiting for https://$DOMAIN to answer (getting the HTTPS certificate)…"
INSECURE=""; [ "$DOMAIN" = localhost ] && INSECURE="-k"   # local test: Caddy's own certificate
for _ in $(seq 1 60); do
  if curl -fsS $INSECURE --max-time 5 "https://$DOMAIN/health" >/dev/null 2>&1; then
    say "Ready."
    echo "  Server address for the app:  https://$DOMAIN"
    echo "  Admin sign-in:               $(setting TUTOR_BOOTSTRAP_ADMIN_EMAIL "$ENV_FILE")"
    echo "  Update later:                git pull && bash ai-tutor-platform/deploy/setup.sh"
    exit 0
  fi
  sleep 5
done
say "Not reachable yet. Check that ports 80 and 443 are open in the VPS firewall, then look at the logs:"
echo "  docker compose -f deploy/compose.prod.yml --env-file $DEPLOY_ENV logs --tail 50"
exit 1
