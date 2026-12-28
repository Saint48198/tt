#!/bin/sh
# Exercise production Compose wiring with a fake backup socket and dbmate.
set -eu
if [ "${1:-}" = --production ]; then
  scratch=/tmp
else
  cd "$(dirname "$0")/.."
  scratch=$PWD
fi
work=$(mktemp -d "$scratch/tt-gate-XXXXXXXX")
project=$(basename "$work" | tr '[:upper:]' '[:lower:]')
unset COMPOSE_FILE COMPOSE_PROFILES TT_RELEASE_CHECKED
export RELEASE=${1:-local} APP_DB_PASSWORD=test POSTGRES_PASSWORD=test JWT_SECRET=test
dc() {
  docker compose -p "$project" --env-file "$work/docker/compose.env" "$@"
}
stack() {
  dc -f "$work/compose.yaml" -f "$work/fixtures.yaml" "$@"
}
cleanup() {
  if [ -f "$work/fixtures.yaml" ]; then
    stack down -v --timeout 1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT
mkdir "$work/docker"
touch "$work/docker/api.env" "$work/docker/compose.env"
if [ "$RELEASE" = --production ]; then
  # Test the installed files as-is, without copying production env files.
  cp compose.yaml compose.override.yaml "$work/"
  rotation_test=/usr/local/sbin/trip-tracker-test-rotation
  backup_script=/usr/local/sbin/trip-tracker-pre-deploy
else
  cp compose.yaml "$work/"
  cp docker/compose.production.yaml "$work/compose.override.yaml"
  installer="$PWD/docker/require-production-backup.py"
  rotation_test="$PWD/docker/test-rotation-failure.py"
  backup_script="$PWD/docker/pre-deploy.py"
  (cd "$work" && python3 "$installer")
fi
for mode in automatic explicit; do
  for target in all api web; do
    set --
    if [ "$mode" = explicit ]; then set -- -f "$work/compose.yaml"; fi
    set -- "$@" --dry-run up -d
    if [ "$target" != all ]; then set -- "$@" --no-deps "$target"; fi
    if dc --project-directory "$work" "$@" 2>"$work/error"; then
      echo "Accepted direct deployment ($mode $target)" >&2
      exit 1
    fi
    grep -q 'Use sudo trip-tracker-deploy' "$work/error"
  done
done
echo 'PASS direct Compose releases blocked'
# Only the isolated project may proceed past the guard during testing.
export TT_RELEASE_CHECKED=1
dc -f "$work/compose.yaml" config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
job = services["migrate"]
if job["image"] != services["api"]["image"] or not any(
    v["source"] == "/run/trip-tracker-backup" and v["target"] == "/backup-gate"
    for v in job.get("volumes", [])
):
    sys.exit("Incorrect migration image or backup socket mount")
'
mv "$work/compose.override.yaml" "$work/saved"
for mode in automatic explicit; do
  set --
  if [ "$mode" = explicit ]; then set -- -f "$work/compose.yaml"; fi
  if dc --project-directory "$work" "$@" config --quiet 2>"$work/error"; then
    echo "Accepted missing override ($mode)" >&2
    exit 1
  fi
  grep -q 'compose.override.yaml' "$work/error"
done
mv "$work/saved" "$work/compose.override.yaml"
echo 'PASS missing override blocks both Compose invocation styles'

# Feed the service's actual stdout to the migration socket after a forced failure.
python3 "$rotation_test" "$backup_script" > "$work/rotation-reply"
chmod 644 "$work/rotation-reply"
cat > "$work/fixtures.yaml" <<'YAML'
services:
  db:
    image: ${TEST_IMAGE}
    user: root
    environment:
      SCENARIO: ${SCENARIO}
    volumes: !override
      - gate:/backup-gate
      - ./rotation-reply:/rotation-reply:ro
    command:
      - node
      - -e
      - |
        const fs = require('fs');
        require('net').createServer(socket => {
          console.log('requested');
          if (process.env.SCENARIO === 'rotation-failed') return socket.end(fs.readFileSync('/rotation-reply'));
          if (process.env.SCENARIO === 'failed') return socket.end();
          if (process.env.SCENARIO === 'invalid') return socket.end('NOT OK');
          socket.write('OK');
          setTimeout(() => {
            fs.writeFileSync('/backup-gate/verified', 'yes');
            socket.end();
          }, 500);
        }).listen('/backup-gate/request', () => fs.chmodSync('/backup-gate/request', 0o666));
    healthcheck:
      test: ["CMD-SHELL", "test -S /backup-gate/request"]
      interval: 1s
      timeout: 2s
      retries: 10
  migrate:
    environment:
      PATH: /spy:/usr/local/bin:/usr/bin:/bin
    volumes: !override
      - gate:/backup-gate:ro
      - ./dbmate:/spy/dbmate:ro
  api:
    command: ["sh", "-c", "echo api-started && sleep 120"]
    restart: "no"
volumes:
  gate:
YAML
cat > "$work/dbmate" <<'SPY'
#!/bin/sh
echo "dbmate $*"
test -f /backup-gate/verified || exit 42
SPY
chmod 755 "$work" "$work/dbmate"
TEST_IMAGE=$(dc -f "$work/compose.yaml" config --format json | python3 -c 'import json,sys;print(json.load(sys.stdin)["services"]["migrate"]["image"])')
export TEST_IMAGE
for SCENARIO in failed invalid rotation-failed verified; do
  export SCENARIO
  result=0
  stack up -d --no-build --pull never --wait --wait-timeout 45 api || result=$?
  stack logs --no-log-prefix migrate > "$work/log"
  cat "$work/log"
  test "$(stack logs --no-log-prefix db | grep -c '^requested')" = 1
  if [ "$SCENARIO" = verified ]; then
    test "$result" = 0
    test "$(grep -c '^dbmate ' "$work/log")" = 1
    grep -qx 'dbmate --wait --no-dump-schema migrate --strict' "$work/log"
    stack ps --status running --services | grep -qx api
  else
    test "$result" != 0
    grep -q 'Backup verification failed' "$work/log"
    if grep -q '^dbmate ' "$work/log" || stack logs api | grep -q api-started; then
      echo "Deployment continued after backup failure" >&2
      exit 1
    fi
  fi
  echo "PASS $SCENARIO"
  stack down -v --timeout 1
done
