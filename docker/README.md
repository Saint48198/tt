# Trip Tracker local Compose setup

Run from the repository root with Docker Compose v2. The images build from source
using the root npm lockfile. Angular needs access to Google Fonts at build time.
For the Ohio Lightsail instance, build both images for linux/amd64 off-server.
This local configuration serves HTTP on loopback only. Public deployment still
requires HTTPS, a domain, and a tested backup and restore procedure.

## Local configuration

Copy docker/compose.env.example to docker/compose.env and docker/api.env.example
to docker/api.env. Keep both private. Generate three independent values with
`openssl rand -hex 32` for the database administrator, application role and JWT
secret. Hex avoids URL escaping in DATABASE_URL. Use the shared app-tt-photos bucket with separate credentials per environment. Use test credentials for
Cloudinary and Gemini if testing those features. The root development .env is
excluded from the build. Always pass the Compose env file as shown below.

## First start

```sh
docker compose --env-file docker/compose.env config --quiet
docker compose --env-file docker/compose.env build
docker compose --env-file docker/compose.env up -d --wait db
```

The SQL initializer creates a non-superuser application role on a **new** volume.
It does not import application data. Changing the env file later does not change
existing PostgreSQL passwords. Use a sanitized custom-format PostgreSQL dump
with schema and data, compatible with PostgreSQL 16, for the first restore.
Run this once against the empty local database, replacing the dump path.

```sh
docker compose --env-file docker/compose.env exec -T db pg_restore --exit-on-error --single-transaction --no-owner --no-privileges -U postgres --role=trip_tracker -d trip_tracker < /path/to/test.dump
```

For a new database without a restore, the first deployment creates the schema
and default attraction types. Import reference data and provision accounts separately.
Restore a full dump **before** running migrations on a new volume.

## Database migrations and releases

For a [worked dbmate example](../db/README.md), see how to add a column, test it locally and verify a release.

The API image contains the pinned dbmate binary and `db/migrations/*.sql`.
Compose runs `migrate` as a one-shot job on the PostgreSQL network using only the
application database URL. It waits for PostgreSQL and runs `migrate --strict`.
The API depends on that job exiting successfully. The web service depends on the API.
A normal Compose up runs the job again; applied versions are skipped. Restarting
an existing container or using `up --no-deps` bypasses this check.

For a local build use `docker compose --env-file docker/compose.env build`.
For Lightsail, build the API and web images for linux/amd64 off-server and load
them before proceeding. Ship the matching Compose configuration with the first
dbmate release. Keep the server's loopback port, existing volume names, private
env files and other production settings. When using separately pinned image
tags, both **migrate and api must reference the same API image** (see the
`api-image` anchor in compose.yaml). Check with `config --images`. Use unique,
immutable release tags. Frontend-only releases can keep the current API tag.

On Lightsail keep [compose.production.yaml](compose.production.yaml) installed
as `compose.override.yaml` beside the base file. The production base file
uses `extends` to require this file even with `-f compose.yaml`. Compose
rejects a missing file before it starts containers. Preserve this reference
when updating image tags. The repository base file is for local development.
When staging a replacement base file, run the following in the staging
directory with the production override and environment files present before
installing the validated file on Lightsail:

```sh
sudo python3 docker/require-production-backup.py
# The installer validates the staged configuration internally.
```

Use the default migration command for releases. An explicit command such as
`run --rm migrate dbmate migrate` replaces the gate.

The host uses [pre-deploy.py](pre-deploy.py) installed root-owned at
`/usr/local/sbin/trip-tracker-pre-deploy` with mode 0750. Install
[tt-release.socket](tt-release.socket) and [tt-release@.service](tt-release@.service)
in `/etc/systemd/system/`. Set `BACKUP_BUCKET` in
`/etc/trip-tracker-backup/release.env` to the private monthly bucket name.
The service uses the existing monthly writer's s3.json and system Python boto3.
Run `sudo systemctl daemon-reload` and `sudo systemctl enable --now tt-release.socket`.
Each migration job requires a successful [restore check](../db/README.md#pre-deployment-backup-storage).

The deployment command holds the release lock and runs the suite once before
calling Compose. A failed check or five-minute timeout exits before any live
container changes. API and combined releases grant one migration approval
while the lock is held. The backup service consumes it before exporting the
database. The wrapper clears unused approval on exit. Install the runner
alongside the backup script whenever updating the release service:

```sh
sudo install -m 0750 docker/test-rotation-failure.py /usr/local/sbin/trip-tracker-test-rotation
sudo install -m 0750 docker/test-production-backup.sh /usr/local/sbin/trip-tracker-test-backup
sudo install -m 0750 docker/pre-deploy.py /usr/local/sbin/trip-tracker-pre-deploy
```

For local development run `sh docker/test-production-backup.sh local` from the repository root
with a locally built `trip-tracker-api:local` image and Compose 2.24.4+
with support for `!override`. The disposable project tests missing overrides,
failed and malformed backup replies, and delayed verification using a fake
backup socket and a recording dbmate substitute. The rotation failure case
forces the retention command to exit 43 after a simulated restore and feeds
the backup service's reply to the migration job. It checks that dbmate and
the replacement API never start. This case runs once inside the backup suite
for every release mode. It requires no AWS credentials.

Use the Lightsail release command for every production update. It runs the
suite once before Compose can replace containers. Web-only releases skip
database backups and migrations. The production base file requires a process-local
release flag set by the wrapper only after tests pass. Never persist this flag
in the shell or environment files. The Lightsail Compose plugin forwards
read-only commands such as `sudo docker compose ps` and
`sudo docker compose logs --tail 30 web` without running tests. Run these
from `~/trip-tracker`. The plugin delegates to Ubuntu's packaged Compose at
`/usr/libexec/docker/cli-plugins/docker-compose`. Install it with
`sudo install -D -m 0755 docker/compose-readonly.sh /usr/local/lib/docker/cli-plugins/docker-compose`.
Run `sudo sh docker/test-compose-access.sh` in the Lightsail project directory
to check read access and blocked deployment dry runs.
Run `sh docker/test-deploy-production.sh`
to test failure handling for all three release modes locally.

Install the release command from the repository root:

```sh
sudo install -m 0750 docker/test-compose-access.sh /usr/local/sbin/trip-tracker-test-compose-access
sudo install -m 0750 docker/deploy-production.sh /usr/local/sbin/trip-tracker-deploy
```

From the Compose directory choose one release mode:

```sh
sudo trip-tracker-deploy all  # or: sudo trip-tracker-deploy web / sudo trip-tracker-deploy api
sudo docker logs --tail 30 trip-tracker-migrate-1
sudo docker ps -a --filter label=com.docker.compose.project=trip-tracker
```

Serialize releases. Keep changes compatible with the previous API while it is
serving requests. If a migration requires downtime, pause writes and stop the API
first. Each migration is transactional by default. If the job fails, stop the
release, inspect the migration logs and correct the failing SQL before retrying.
Earlier successful migrations remain applied. Rolling back an image does not
roll back data. Keep a verified backup for changes that cannot be reversed.

### First adoption and restores

The baseline recognizes the current schema, including user-owned visits and trips.
It checks existing tables and columns before dbmate records the baseline version in
`public.schema_migrations`. It does not replay the historical SQL, assign owners or
modify existing application rows. Partial or older schemas must be reconciled on
a copy before deployment. Keep pre-dbmate SQL and environment-specific imports
in `api/data/migrations` outside the release directory. Never manually mark
a failed migration applied.

### Adding a change

With dbmate 2.28.0 installed locally, run `dbmate new descriptive_name` at the
repository root. Keep the generated timestamped SQL under `db/migrations/`.
Every new migration needs a working `-- migrate:up` section and a working
`-- migrate:down` section that undoes it. Test up, down and up again on a
disposable database. Never edit a deployed migration.
Rebuild the API image even for SQL-only changes. Run `docker/test-migrations.sh`
with a local build (or pass its release tag) to exercise disposable PostgreSQL
databases and the Compose startup gate.

## Restore and deployment checklist

1. Pause writes and take a fresh database dump and separate upload backup.
   Restore into a clean volume with only the database running. Compare row
   counts, indexes and sequences with the source.
2. With the API stopped, check the restored schema and migrate it before the
   release. For databases predating the baseline, apply the required historical
   changes on the restored copy first. See [legacy SQL](../api/data/migrations/).

```sh
docker compose --env-file docker/compose.env run --rm -T migrate
```

3. Keep the API stopped. Verify the **source photos'** bucket and region
   against the release API configuration. All environments share app-tt-photos. Use unique prefixes for test objects.
   Set the two shell variables below to the verified values. Run these blocks
   in the same shell against the restored copy only. Review the counts before
   proceeding. The rehearsal had 4,497 photos, 4,305 stale URLs and 192 current
   URLs. Reconcile any differences with the latest source snapshot first.

```sh
photo_base_url="https://${S3_PHOTO_BUCKET:?Set the verified bucket}.s3.${AWS_REGION:?Set the verified region}.amazonaws.com/"
photo_sql() {
  docker compose --env-file docker/compose.env exec -T db psql -X -v ON_ERROR_STOP=1 \
    -U trip_tracker -d trip_tracker -v photo_base_url="$photo_base_url"
}
photo_sql <<'SQL'
SELECT count(*) AS total,
       count(*) FILTER (WHERE photo_id ~ '^([^/]+/)?uploads/'
                        AND url IS DISTINCT FROM :'photo_base_url' || photo_id) AS to_update,
       count(*) FILTER (WHERE url = :'photo_base_url' || photo_id) AS current_urls,
       count(*) FILTER (WHERE photo_id IS NULL OR photo_id !~ '^([^/]+/)?uploads/') AS outside_scope
FROM public.photos;
SQL
```

4. Apply the [photo URL backfill](../api/data/migrations/backfill-photo-urls.sql)
   before starting the API. It changes only the stored URL for keys in
   an `uploads/` folder, including disabled photos. It makes no S3 requests. Confirm
   the first UPDATE count matches the preview and the second reports zero.
   Stop on any error, unexpected count, missing row, or change outside the URL
   column. The temporary comparison table disappears when psql exits.

```sh
{
  cat <<'SQL'
CREATE TEMP TABLE before_photos AS
  SELECT id, url, to_jsonb(p) - 'url' AS other_fields FROM public.photos p;
SQL
  cat api/data/migrations/backfill-photo-urls.sql
  cat <<'SQL'
SELECT count(*) AS total,
       count(*) FILTER (WHERE b.url IS DISTINCT FROM p.url) AS changed,
       count(*) FILTER (WHERE p.url IS DISTINCT FROM :'photo_base_url' || p.photo_id) AS stale,
       count(*) FILTER (WHERE b.other_fields IS DISTINCT FROM (to_jsonb(p) - 'url')) AS other_changes
FROM before_photos b FULL JOIN public.photos p USING (id);
SQL
  cat api/data/migrations/backfill-photo-urls.sql
} | photo_sql
```

5. Start the stack with the release procedure above.
6. Before opening traffic, verify database access with the API credentials.
   Check that /api/users, /api/countries, /api/states, /api/cities and
   /api/attractions return HTTP 200 and expected data. Verify login and avatar
   persistence. For public launch, verify HTTPS and backup recovery first.
7. If a check fails, keep traffic on the previous installation and resume
   writes there. Preserve the failed copy for diagnosis. Use a fresh volume
   for another restore attempt.

## Verify and stop

Visit http://127.0.0.1:8080/ and http://127.0.0.1:8080/admin/. Check a direct
refresh of /admin/photos, login, /api/ requests, and an avatar upload. Nginx
allows 64 MiB per request including multipart overhead. Larger GPX batches
need to be split. Verify the avatar still loads after recreating the API.

```sh
docker compose --env-file docker/compose.env logs --tail=50 api
docker compose --env-file docker/compose.env down
```

The pgdata and uploads volumes survive ordinary shutdown. Back up both separately.
Photos in S3 remain external. The web service alone publishes a port.

## Photo folders in S3

New photos are stored as `{username}/uploads/{country}/{file}`. Older photos use
`uploads/{country}/{file}` until [the move script](../api/data/move-photos-to-user-folders.cjs)
has run. The app reads both. The AWS policies must allow the new folders before
the API that writes to them is deployed. The script explains its steps at the top.
