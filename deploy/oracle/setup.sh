#!/usr/bin/env bash
# One-command setup for a fresh Ubuntu server (Oracle Cloud Always Free).
#   curl -fsSL https://raw.githubusercontent.com/armaankhan45-cmd/glob-erp/main/deploy/oracle/setup.sh | bash
# Safe to run again: it keeps your existing .env and data.
set -euo pipefail
REPO="${REPO:-https://github.com/armaankhan45-cmd/glob-erp.git}"
BRANCH="${BRANCH:-main}"
DIR="${DIR:-$HOME/glob-erp}"

echo "▶ 1/6  Installing Docker (if needed)"
if ! command -v docker >/dev/null 2>&1; then curl -fsSL https://get.docker.com | sudo sh; fi
sudo usermod -aG docker "$USER" || true
sudo apt-get install -y git curl >/dev/null

echo "▶ 2/6  Opening web ports 80 and 443 in the server firewall"
# Oracle's Ubuntu images block everything except SSH until you add rules (also open them in the Oracle console!)
for p in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 5 -p tcp --dport "$p" -j ACCEPT
done
sudo sh -c 'command -v netfilter-persistent >/dev/null && netfilter-persistent save || iptables-save > /etc/iptables/rules.v4' 2>/dev/null || true

echo "▶ 3/6  Getting the code"
if [ -d "$DIR/.git" ]; then git -C "$DIR" fetch -q origin && git -C "$DIR" checkout -q "$BRANCH" && git -C "$DIR" pull -q origin "$BRANCH"
else git clone -q --branch "$BRANCH" "$REPO" "$DIR"; fi
cd "$DIR/deploy/oracle"

echo "▶ 4/6  Creating settings (.env)"
if [ ! -f .env ]; then
  IP="$(curl -fsS https://api.ipify.org)"
  rand() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
  cat > .env <<ENV
API_DOMAIN=${IP//./-}.sslip.io
POSTGRES_PASSWORD=$(rand 28)
JWT_SECRET=$(rand 64)
SETUP_SECRET=$(rand 24)
CORS_ORIGIN=https://glob-erp.vercel.app
ALLOW_PUBLIC_REGISTRATION=false
GEMINI_API_KEY=
ENV
  chmod 600 .env
fi

echo "▶ 5/6  Building and starting (first time takes 5–10 minutes)"
sudo docker compose up -d --build

echo "▶ 6/6  Nightly database backup (kept 14 days in ~/glob-erp-backups)"
mkdir -p "$HOME/glob-erp-backups"
chmod +x backup.sh migrate-from-render.sh 2>/dev/null || true
( crontab -l 2>/dev/null | grep -v glob-erp-backup ; echo "30 2 * * * $DIR/deploy/oracle/backup.sh # glob-erp-backup" ) | crontab -

DOMAIN="$(grep '^API_DOMAIN=' .env | cut -d= -f2)"
echo
echo "✅ Done. Your API will be at:  https://$DOMAIN/api/ping"
echo "   (HTTPS certificate is issued automatically; allow a minute, then open that link.)"
echo "   Next: set VITE_API_URL=https://$DOMAIN/api in Vercel and redeploy — see deploy/oracle/README.md"
