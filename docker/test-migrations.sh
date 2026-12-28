#!/bin/sh
# Exercise the real Compose dependency graph in a disposable, isolated project.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d "$PWD/tt-migration-test-XXXXXXXX")
project=$(basename "$work" | tr "[:upper:]" "[:lower:]")
unset RELEASE POSTGRES_PASSWORD APP_DB_PASSWORD JWT_SECRET
cleanup() {
  if [ -f "$work/compose.yaml" ]; then
    dc down -v --remove-orphans --timeout 1
  fi
  rm -rf "$work"
}
dc() {
  docker compose -p "$project" --env-file "$work/docker/compose.env" -f "$work/compose.yaml" -f "$work/test.yaml" "$@"
}
sql() {
  dc exec -T db psql -X -v ON_ERROR_STOP=1 -U trip_tracker -d trip_tracker -Atc "$1"
}
trap cleanup EXIT
mkdir "$work/docker"
cp docker/init-db.sql "$work/docker/"
touch "$work/docker/api.env"
cat > "$work/docker/compose.env" <<ENV
POSTGRES_PASSWORD=test_superuser
APP_DB_PASSWORD=test_app
JWT_SECRET=unused
RELEASE=${1:-local}
ENV
cat > "$work/test.yaml" <<'YAML'
services:
  db:
    healthcheck:
      interval: 1s
      retries: 30
  migrate:
    environment:
      GOMAXPROCS: "1"
  api:
    command: ["node", "-e", "setInterval(() => {}, 10000)"]
    restart: "no"
YAML
cp compose.yaml "$work/"
start_api() {
  dc up -d --no-build --pull never --wait api || {
    dc logs --tail=10 db migrate
    exit 1
  }
}
# Fresh install and a second run should record each packaged migration once.
start_api
applied=$(sql 'SELECT count(*) FROM schema_migrations')
test "$applied" -gt 0
dc run --rm -T --no-deps migrate dbmate --no-dump-schema migrate --strict
test "$(sql 'SELECT count(*) FROM schema_migrations')" = "$applied"

# Start from the pre-dbmate tables, even after new migrations are added.
dc exec -T db createdb -U postgres -O trip_tracker legacy
legacy() {
  dc exec -T db psql -X -v ON_ERROR_STOP=1 -U trip_tracker -d legacy -At "$@"
}
sed '/^-- migrate:down/,$d' db/migrations/*_initial_schema.sql | legacy
legacy -c "INSERT INTO roles (name) VALUES ('migration-test'); DELETE FROM attraction_types;"
migrate_legacy() {
  dc run --rm -T --no-deps migrate sh -ec '
    export DATABASE_URL="${DATABASE_URL%/*}/legacy?sslmode=disable"
    dbmate --no-dump-schema migrate --strict
    dbmate status --exit-code
  '
}
migrate_legacy
test "$(legacy -c "SELECT count(*) FROM roles WHERE name='migration-test'")" = 1
test "$(legacy -c 'SELECT count(*) FROM attraction_types')" = 0
test "$(legacy -c 'SELECT count(*) FROM schema_migrations')" = "$applied"
dc run --rm -T --no-deps migrate dbmate status --exit-code

# A partial restore must never be marked as a complete installation.
legacy -c "TRUNCATE schema_migrations; ALTER TABLE trips RENAME COLUMN user_id TO missing_owner;"
if migrate_legacy; then
  echo "Adopted an incomplete schema" >&2
  exit 1
fi
test "$(legacy -c "SELECT count(*) FROM roles WHERE name='migration-test'")" = 1
test "$(legacy -c 'SELECT count(*) FROM schema_migrations')" = 0

# A failed migration must roll back its own DDL and block the API.
dc stop api
cat > "$work/failure.sql" <<'SQL'
-- migrate:up
CREATE TABLE should_rollback (id integer);
SELECT 1/0;
-- migrate:down
DROP TABLE should_rollback;
SQL
cat > "$work/error.yaml" <<'YAML'
services:
  migrate:
    volumes:
      - ./failure.sql:/app/db/migrations/20990101000000_failure.sql:ro
YAML
if dc -f "$work/error.yaml" up -d --no-build --pull never --wait api; then
  echo "Unexpected deployment success" >&2
  exit 1
fi
dc -f "$work/error.yaml" logs migrate | grep -q 'division by zero'
test -z "$(dc ps -q --status running api)"
test "$(sql "SELECT to_regclass('public.should_rollback') IS NULL")" = t
test "$(sql 'SELECT count(*) FROM schema_migrations')" = "$applied"
echo "Migration checks passed"
