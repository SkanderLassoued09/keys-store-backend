#!/usr/bin/env bash
# Keys Store: one-time install as a service that starts on boot (Linux / systemd).
# Run once from keys-store-backend:   bash ops/install-linux.sh
# Afterwards, every `git pull` (backend or frontend) goes live automatically within ~30 s.
set -euo pipefail

BE="$(cd "$(dirname "$0")/.." && pwd)"
FE="${KEYS_FE_DIR:-$(cd "$BE/.." && pwd)/keys-store-frontend}"
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "✖ Node.js not found (install Node 22)"; exit 1; }
[ -d "$FE" ] || { echo "✖ Frontend repo not found: $FE (clone keys-store-frontend next to keys-store-backend)"; exit 1; }
echo "Backend : $BE"; echo "Frontend: $FE"; echo "Node    : $NODE ($($NODE -v))"

# 1) .env.production (never overwritten; secrets generated)
ENVF="$BE/.env.production"
if [ ! -f "$ENVF" ]; then
  cp "$BE/.env.production.example" "$ENVF"
  JWT="$(head -c 48 /dev/urandom | base64 | tr -d '\n/+=')"
  PASS="$(head -c 12 /dev/urandom | base64 | tr -d '\n/+=')"
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$JWT|; s|^DEFAULT_ADMIN_PASSWORD=.*|DEFAULT_ADMIN_PASSWORD=$PASS|" "$ENVF"
  echo "✔ .env.production created. First login: admin / $PASS  (write it down, change it after login)"
fi

# 2) MongoDB in Docker (port 27018), restarted automatically by Docker on boot
if command -v docker >/dev/null 2>&1; then
  docker network create hostglobal >/dev/null 2>&1 || true
  (cd "$BE" && docker compose -f docker-compose-mongo.yml up -d)
  echo "✔ MongoDB container up (restart: unless-stopped)"
else
  echo "⚠ Docker not found: MongoDB must already run, and MONGO_URI in .env.production must point to it."
fi

# 3) systemd user service (no sudo needed to restart it later)
UNIT_DIR="$HOME/.config/systemd/user"
mkdir -p "$UNIT_DIR"
cat > "$UNIT_DIR/keys-store.service" <<EOF
[Unit]
Description=Keys Store (backend :3000 + frontend :4200, auto-update after git pull)
After=network-online.target docker.service

[Service]
WorkingDirectory=$BE
Environment=PATH=$(dirname "$NODE"):/usr/local/bin:/usr/bin:/bin
Environment=KEYS_FE_DIR=$FE
ExecStart=$NODE $BE/ops/keys-store.js
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now keys-store.service
# Start at boot even when nobody is logged in.
loginctl enable-linger "$USER" 2>/dev/null || sudo loginctl enable-linger "$USER" || \
  echo "⚠ Run once: sudo loginctl enable-linger $USER  (otherwise it only starts after login)"

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "✔ Installed. The first build takes a few minutes. Then open http://${IP:-localhost}:4200"
echo "  Status : systemctl --user status keys-store"
echo "  Logs   : tail -f $BE/ops/logs/keys-store.log"
