#!/usr/bin/env bash
# Runs the app locally the way share_web runs it. See README.md in this folder.
set -euo pipefail

NAME=tp-local
IMAGE=localhost/tp-local
# An existing container keeps the port it was created with.
PORT=$(podman port "$NAME" 80/tcp 2>/dev/null | cut -d: -f2 || true)
[ -n "$PORT" ] || PORT=$(podman inspect "$NAME" --format '{{range .HostConfig.PortBindings}}{{range .}}{{.HostPort}}{{end}}{{end}}' 2>/dev/null || true)
PORT=${PORT:-${TP_LOCAL_PORT:-10001}}
URL=http://localhost:$PORT
APP=/opt/task-protocoller
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)

in_c() { podman exec "$NAME" "$@"; }
sh_c() { podman exec -i "$NAME" bash -euo pipefail -s -- "$@"; }
need() { podman container exists "$NAME" || { echo "No $NAME container yet. Run: $0 up" >&2; exit 1; }; }

wait_for() { # <what> <command...>
  local what=$1; shift
  for _ in $(seq 60); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done
  echo "$what did not come up in 60 s. See: $0 logs" >&2; exit 1
}

start() {
  podman start "$NAME" >/dev/null
  wait_for MariaDB podman exec "$NAME" mariadb -e 'SELECT 1'
}

create() {
  podman image exists "$IMAGE" || podman build -t "$IMAGE" "$HERE"
  # SYS_ADMIN: systemd needs it to sandbox MariaDB and the backend (ProtectSystem=...).
  # Under rootless podman it only counts inside the container's user namespace.
  # 127.0.0.1, only on this computer: the seeded logins have a public password.
  podman create --name "$NAME" --hostname "$NAME" --systemd=always --cap-add=SYS_ADMIN \
    -p "127.0.0.1:$PORT:80" \
    -v tp-local-db:/var/lib/mysql -v tp-local-data:/srv/task-protocoller \
    "$IMAGE" >/dev/null
}

# Database user and .env, as in docs/container_deployment.md. Runs once per container.
configure() {
  sh_c "$URL" "http://127.0.0.1:$PORT" <<'IN'
cd /opt/task-protocoller/backend
[ -f .env ] && exit 0
DBPW=$(openssl rand -hex 24); JWT=$(openssl rand -hex 48)
mariadb <<SQL
CREATE DATABASE IF NOT EXISTS task_protocoller CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'taskprot'@'localhost' IDENTIFIED BY '$DBPW';
ALTER USER 'taskprot'@'localhost' IDENTIFIED BY '$DBPW';
GRANT ALL PRIVILEGES ON task_protocoller.* TO 'taskprot'@'localhost';
SQL
umask 077
cat > .env <<ENV
DB_HOST=127.0.0.1
DB_USER=taskprot
DB_PASSWORD=$DBPW
DB_NAME=task_protocoller
PORT=3000
I18N_PATH=/opt/task-protocoller/locales
ASSET_BASE_URL=$1
FRONTEND_BASE_URL=$1
PUBLIC_BASE_URL=$1
CORS_ORIGIN=$1,$2
JWT_SECRET=$JWT
JWT_EXPIRES_IN=8h
DATA_PATH=/srv/task-protocoller/data
UPLOAD_MAX_BYTES=4294967296
MCP_ENABLED=true
ENV
IN
}

# Puts the working tree (uncommitted changes included) into the container.
deploy() {
  need; start
  local build; build=$(mktemp -d); chmod 755 "$build"; trap 'rm -rf "$build"' RETURN
  (cd "$REPO/frontend" && { [ -d node_modules ] || npm ci; } && npx vite build --mode production --outDir "$build" --emptyOutDir --logLevel warn)

  in_c systemctl stop task-protocoller 2>/dev/null || true
  in_c bash -c "cd $APP && find backend -mindepth 1 -maxdepth 1 ! -name node_modules ! -name logs ! -name '.env*' -exec rm -rf {} + && rm -rf frontend locales && mkdir -p frontend locales backend/logs /srv/task-protocoller/data"
  tar -C "$REPO/backend" --exclude=./node_modules --exclude=./logs --exclude='./.env*' --exclude=./uploads --exclude=./.data --exclude=./locales -cf - . | podman exec -i "$NAME" tar -xf - --no-same-owner -C "$APP/backend"
  tar -C "$build" -cf - . | podman exec -i "$NAME" tar -xf - --no-same-owner -C "$APP/frontend"
  tar -C "$REPO/frontend/src/i18n" -cf - . | podman exec -i "$NAME" tar -xf - --no-same-owner -C "$APP/locales"

  # As the app's user: as root, npm tries to set file owners that rootless podman cannot map.
  in_c chown -R taskprot:taskprot "$APP"
  podman exec -u taskprot -w "$APP/backend" -e HOME="$APP" "$NAME" npm ci --omit=dev --no-audit --no-fund
  configure
  in_c chown -R taskprot:taskprot "$APP" /srv/task-protocoller
  if [ -z "$(in_c mariadb -N -e "SHOW TABLES FROM task_protocoller LIKE 'users'")" ]; then seed; fi
  in_c systemctl daemon-reload
  in_c systemctl enable task-protocoller 2>/dev/null
  in_c systemctl restart task-protocoller nginx
  wait_for "The app" curl -fs -o /dev/null "$URL/" -o /dev/null "$URL/api/test"
  echo "Running at $URL  (master@test.com / 1234)"
}

seed() { podman exec -u taskprot -w "$APP/backend" "$NAME" node src/runInit.js | tail -2; }

case "${1:-}" in
  up)
    if podman container exists "$NAME"; then
      start
      wait_for "The app" curl -fs -o /dev/null "$URL/" -o /dev/null "$URL/api/test"
      echo "Running at $URL  (code as of the last deploy)"
    else create; deploy; fi ;;
  deploy) deploy ;;
  down) need; podman stop "$NAME" >/dev/null; echo "Stopped. Data is kept." ;;
  reset-db) need; start; in_c systemctl stop task-protocoller; seed; in_c systemctl start task-protocoller ;;
  logs) need; podman exec "$NAME" journalctl -u task-protocoller -n "${2:-50}" --no-pager -o cat ;;
  shell) need; podman exec -it "$NAME" bash ;;
  destroy)
    podman rm -f -t 10 "$NAME" >/dev/null 2>&1 || true
    podman volume rm -f tp-local-db tp-local-data >/dev/null
    echo "Removed the container and its data. The image is kept ($IMAGE)." ;;
  *) echo "Usage: $0 up | deploy | down | reset-db | logs [lines] | shell | destroy" >&2; exit 2 ;;
esac
