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

api/data/init.ts creates the tables in an empty database, but no
application data. The images do not include or run it. No database files,
local avatars or credentials are copied into the images.

## Restore and deployment checklist

1. Before cutover, pause writes and take a fresh database dump and a separate
   copy of the uploads directory. Keep the source intact. Verify the restore
   against the source snapshot, including row counts, indexes and sequences.
2. With the API stopped, run the following from the repository root against
   the restored database. The profile migration adds three nullable text
   columns. It skips existing columns. The second command checks that the
   application role can read all three, even on an empty users table.

```sh
docker compose --env-file docker/compose.env exec -T db psql -X -v ON_ERROR_STOP=1 --single-transaction -U trip_tracker -d trip_tracker < api/data/migrations/add-profile-icon.sql
docker compose --env-file docker/compose.env exec -T db psql -X -v ON_ERROR_STOP=1 -U trip_tracker -d trip_tracker -c 'SELECT profile_icon, instagram, portfolio_url FROM public.users LIMIT 0'
```

Then apply the last-visited trigger fix and the photo content hash. Both are
safe to repeat. The API needs the content_hash column to save photos. The third
gives visited dates and trips an owner: the only active admin gets the existing
ones. It copies dates once, so keep the API stopped until the new release runs.

```sh
docker compose --env-file docker/compose.env exec -T db psql -X -v ON_ERROR_STOP=1 --single-transaction -U trip_tracker -d trip_tracker < api/data/migrations/fix-last-visited-triggers.sql
docker compose --env-file docker/compose.env exec -T db psql -X -v ON_ERROR_STOP=1 --single-transaction -U trip_tracker -d trip_tracker < api/data/migrations/add-photo-content-hash.sql
docker compose --env-file docker/compose.env exec -T db psql -X -v ON_ERROR_STOP=1 --single-transaction -U trip_tracker -d trip_tracker < api/data/migrations/add-user-visits.sql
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

5. Start the stack only after the migration checks succeed. For a server release,
   load the tested linux/amd64 images with matching RELEASE tags first.

```sh
docker compose --env-file docker/compose.env up -d --no-build --wait
docker compose --env-file docker/compose.env ps
```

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
