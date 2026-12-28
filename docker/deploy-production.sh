#!/bin/sh
set -eu
cd /home/ubuntu/trip-tracker
exec 9>/run/trip-tracker-release.lock
flock -n 9
unset TT_RELEASE_CHECKED COMPOSE_FILE COMPOSE_PROFILES
case "${1:-all}" in
  all) set -- ;;
  web) set -- --no-deps web ;;
  api) set -- api ;;
  *) echo "Usage: trip-tracker-deploy [all|web|api]" >&2; exit 2 ;;
esac
approval=/run/trip-tracker-release.approved
rm -f "$approval"
trap 'rm -f "$approval"' EXIT
timeout 60 /usr/local/sbin/trip-tracker-test-compose-access
timeout 300 /usr/local/sbin/trip-tracker-test-backup --production
if [ "${1:-}" != --no-deps ]; then
  touch "$approval"
fi
TT_RELEASE_CHECKED=1 docker compose --env-file docker/compose.env up -d --no-build --pull never --wait "$@"
