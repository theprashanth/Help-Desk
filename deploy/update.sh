#!/usr/bin/env bash
# Builds both parts, publishes the dashboard and restarts the server. First deploy and every update:
#   cd /opt/help-desk && sudo ./deploy/update.sh
# In a git clone it first pulls the latest main. From an unpacked zip it builds the files that are there.
# Needs: VITE_API_URL in client/agent-dashboard/.env.production (or in the environment)
set -euo pipefail
cd "$(dirname "$0")/.."
WEB_ROOT="${WEB_ROOT:-/var/www/help-desk}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run it with sudo: sudo ./deploy/update.sh" >&2
  exit 1
fi
if [ -z "${VITE_API_URL:-}" ] && [ ! -f client/agent-dashboard/.env.production ]; then
  echo "Set VITE_API_URL (e.g. https://help.yourco.com) or create client/agent-dashboard/.env.production," >&2
  echo "otherwise the dashboard would try to reach the server at localhost." >&2
  exit 1
fi

# Download and build as the user that owns the code (helpdesk), not as root
OWNER="$(stat -c %U .)"
as_owner() { sudo -H -u "$OWNER" ${VITE_API_URL:+VITE_API_URL="$VITE_API_URL"} "$@"; }

if [ -d .git ]; then
  echo "› Latest code"
  as_owner git pull --ff-only origin main
else
  echo "› No git here (unpacked zip): building the files as they are"
fi

echo "› Server"
as_owner npm --prefix server ci --include=dev
as_owner npm --prefix server run build

echo "› Dashboard"
# --legacy-peer-deps: without it npm stops on a version conflict between two of the dashboard's packages
as_owner npm --prefix client/agent-dashboard ci --include=dev --legacy-peer-deps
as_owner npm --prefix client/agent-dashboard run build
mkdir -p "$WEB_ROOT"
rsync -a --delete --chown=root:root client/agent-dashboard/dist/ "$WEB_ROOT/"

echo "› Restart"
systemctl restart help-desk
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3000/health 2>/dev/null; then echo; echo "Deployed."; exit 0; fi
  sleep 1
done
echo "The server didn't answer within 30 seconds. See why: journalctl -u help-desk -n 50" >&2
exit 1
