#!/usr/bin/env bash
# Deploy or update the site on the VPS. Run as the deploy user from the repository root (~/kaai):
#
#   bash deploy/deploy.sh                  pull the current branch, build, migrate, restart
#   bash deploy/deploy.sh --no-pull        rebuild what's checked out (e.g. after editing .env.production)
#   bash deploy/deploy.sh --rollback       go back to the image that ran before the last deploy
#
# Migrations run before the new app starts and are forward-only; a rollback keeps the newer
# schema, which older code tolerates because every migration is additive.
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-deploy/.env.production}"
kc() { docker compose -f deploy/docker-compose.prod.yml --env-file "$ENV_FILE" "$@"; }

[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE. Copy deploy/.env.production.example and fill it in." >&2; exit 1; }

wait_healthy() {
  echo "==> Waiting for the app to pass its health check"
  for _ in $(seq 1 40); do
    if kc exec -T app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
      echo "App is healthy."
      kc ps
      return 0
    fi
    sleep 3
  done
  echo "App did not become healthy. Recent logs:" >&2
  kc logs --tail 60 app >&2
  echo "To go back: bash deploy/deploy.sh --rollback" >&2
  return 1
}

case "${1:-}" in
  --rollback)
    docker image inspect kaai-platform:prev >/dev/null 2>&1 || { echo "No previous image (kaai-platform:prev)." >&2; exit 1; }
    docker tag kaai-platform:prev kaai-platform:latest
    kc up -d --no-build app
    wait_healthy
    echo "Rolled back. Check out the matching commit before the next deploy (git log, deploy-* tags)."
    exit 0
    ;;
  --no-pull) ;;
  "")
    echo "==> Pulling $(git rev-parse --abbrev-ref HEAD)"
    git pull --ff-only
    ;;
  *) echo "Unknown option $1" >&2; exit 1 ;;
esac

echo "==> Deploying $(git rev-parse --short HEAD): $(git log -1 --format=%s)"
if docker image inspect kaai-platform:latest >/dev/null 2>&1; then
  docker tag kaai-platform:latest kaai-platform:prev
fi
kc build app migrate
kc up -d
wait_healthy
git tag -f "deploy-$(date +%Y%m%d-%H%M)" >/dev/null
docker image prune -f >/dev/null
echo "Deployed."
