#!/bin/sh
# Run from the Lightsail Compose directory. Never apply an update during this test.
set -eu
unset TT_RELEASE_CHECKED COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES
docker compose ps --services | grep -qx web
docker compose logs --tail 0 web >/dev/null
docker compose --env-file docker/compose.env -f compose.yaml config --quiet
echo 'PASS read-only Compose commands'
blocked() {
  if output=$(docker compose --env-file docker/compose.env --dry-run "$@" 2>&1); then
    echo "Unexpectedly allowed $*" >&2
    exit 1
  fi
  echo "$output" | grep -q 'Use sudo trip-tracker-deploy'
  echo "PASS blocked $*"
}
blocked up -d
blocked up -d --no-deps web
blocked -f compose.yaml up -d --no-deps web
blocked restart web
blocked run --rm migrate
blocked -p logs up -d web
