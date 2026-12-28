# PostgreSQL migrations with dbmate

Use `db/migrations/` for new schema changes. The API image includes dbmate and the
SQL files, so the migration job and the API use the same release. PostgreSQL
records applied versions in `public.schema_migrations`. The first migration
creates an empty installation or validates an existing installation before
recording its baseline. Leave the historical scripts in `api/data/migrations/`
out of the automatic deployment sequence.

## Example: add packing notes to trips

Run these commands from the repository root on your development machine.
This example is for practice on a disposable database. It does not add a
column to the app until you create and ship the migration.

1. Install dbmate 2.28.0 locally for generating files. The deployment container
   already has it. Generate a new migration:

   ```sh
   dbmate new add_trip_packing_notes
   ```

2. Open the generated `db/migrations/<timestamp>_add_trip_packing_notes.sql`
   and put the change and its reversal in the same file:

   ```sql
   -- migrate:up
   ALTER TABLE public.trips ADD COLUMN packing_notes text;

   -- migrate:down
   ALTER TABLE public.trips DROP COLUMN packing_notes;
   ```

   A nullable column lets the previous API keep writing trips. The down
   migration deletes any saved notes. Use it only on disposable data.

   Every new migration needs a working up and a working down: the up makes the
   change and the down undoes it. When the down removes rows, remove only the rows
   the up added and keep any that people have since used. Say in a comment what the
   down cannot restore. The baseline is the only migration whose down raises an
   exception, because undoing it would drop the whole database.

3. Build the API image and test it with Docker running. This script uses its
   own disposable PostgreSQL project and removes its test volumes on exit.

   ```sh
   docker compose --env-file docker/compose.env build api
   docker/test-migrations.sh
   ```

   These commands assume the local settings in [the Compose guide](../docker/README.md#local-configuration)
   and the default `local` image tag. For another tag, pass it to the test
   script, for example `docker/test-migrations.sh my-release`. The script checks
   fresh setup, repeat runs, legacy adoption, incomplete schemas and failure rollback.
   It does not run your down section. Test up, down and up again on a disposable
   database with the rollback commands in step 4.

4. To apply and inspect the change on your local development database, first
   confirm that your Compose project and environment point to the intended database.

   ```sh
   dc() { docker compose --env-file docker/compose.env "$@"; }
   dc up -d --wait db
   dc run --rm -T --no-deps migrate dbmate status
   dc run --rm -T --no-deps migrate
   dc run --rm -T --no-deps migrate dbmate status --exit-code
   dc exec -T db psql -X -v ON_ERROR_STOP=1 -U trip_tracker -d trip_tracker \
     -c 'SELECT packing_notes FROM public.trips LIMIT 0;'
   ```

   Expect the new version to change from `[ ]` to `[X]` and the final status
   to report `Pending: 0`. For a local rollback exercise, confirm the example
   is the latest applied version and the database is disposable, then run:

   ```sh
   dc run --rm -T --no-deps migrate dbmate --no-dump-schema rollback
   dc run --rm -T --no-deps migrate dbmate status
   dc run --rm -T --no-deps migrate
   ```

## Deploy a release on Lightsail

1. Commit the new SQL with the API changes. Never edit or rename a migration
   after it has been applied. Use a new timestamp for each change.
2. Build the Linux amd64 API image off-server, including SQL-only releases.
   Load the image on Lightsail and update the API image tag in the server's
   Compose file. The `migrate` and `api` services must use the same image.
   Follow the [release checklist](../docker/README.md#database-migrations-and-releases).
3. Confirm `sudo systemctl is-active tt-release.socket` reports active and
   the production override is present. Pause
   writes for incompatible changes. Run only one deployment at a time.
4. From the Lightsail Compose directory, use the server's existing env file:

   ```sh
   cd ~/trip-tracker
   sudo trip-tracker-deploy api
   sudo docker logs --tail 30 trip-tracker-migrate-1
   sudo docker ps -a --filter label=com.docker.compose.project=trip-tracker
   ```

   Use the API-only command above when the web image is unchanged. For a
   combined release, use `sudo trip-tracker-deploy all`. For web-only
   deployments use `sudo trip-tracker-deploy web`.
   The Lightsail base file requires `compose.override.yaml` through `extends`.
   If it is missing, Compose stops before starting the deployment. Restore
   [the production override](../docker/compose.production.yaml) before retrying. The
   deployment command runs the [tests](../docker/test-production-backup.sh)
   once before Compose changes any containers. A failure leaves the site running.
   The migration job uses the release's single-use approval and waits for a
   verified S3 restore before invoking `dbmate migrate --strict`. A missing
   socket, timeout or failed verification stops the job. Inspect
   `sudo journalctl -u 'tt-release@*' -n 30` and retry the deployment after
   correcting the failure. Compose starts the
   API after the migration job succeeds. A successful `migrate` container
   shows `Exited (0)`. Confirm **Pending: 0**, check the API is running, and
   exercise the affected page. A plain `restart` or `up --no-deps api` skips
   this deployment gate.

## Pre-deployment backup storage

Use the private backup bucket. Give each database-only archive a unique key
under `monthly/pre-deploy/`, for example
`monthly/pre-deploy/2026-12-28T133347Z-pre-dbmate.tar.gz`. The Lightsail writer
is scoped to the monthly prefix. The nested folder has independent retention.

- Package the database dump, its SHA-256 checksum and the restore verification record.
  Use a conditional upload (`If-None-Match: *`) with AES-256 server-side encryption
  and a SHA-256 checksum. Record the returned S3 version ID.
- Download that version, verify the archive and contained dump, and restore to
  an isolated database. Compare the table counts with the export snapshot.
  Tag a successful version `scope=database-only` and `restore=passed`.
- The Lightsail monthly job selects only keys matching
  `monthly/YYYY-MM-DDTHHMMSSZ.tar.gz` exactly. Keep this check for both the
  already-backed-up check and the three-backup cleanup. A database-only archive
  must never replace a full monthly backup or consume one of its three slots.
  The monthly job keeps the newest three verified full backups independently.

The [pre-deployment retention script](../docker/rotate-pre-deploy.py) runs
hourly on Lightsail. It keeps the newest three database backups by UTC filename
timestamp under `monthly/pre-deploy/YYYY-MM-DDTHHMMSSZ-<release>.tar.gz`.
Only versions tagged both `scope=database-only` and `restore=passed` count.
Failed or pending uploads are skipped. Older qualifying versions are permanently
deleted by version ID. After verifying a restore and tagging that exact version,
run the check immediately with:

```sh
sudo systemctl start trip-tracker-pre-deploy-retention.service
sudo journalctl -u trip-tracker-pre-deploy-retention.service -n 8 --no-pager
```

## If a migration fails

Stop the release and inspect `dc logs migrate`. Check `dbmate status` against
the same image. By default each file runs in its own transaction, so earlier
successful versions remain applied. A strict ordering error means a pending
version predates an applied version. Reconcile the release history before retrying.
Never insert versions by hand to bypass a failure.

For a production correction, prefer a forward migration. Reverting the API
image leaves database changes in place. The initial baseline refuses rollback.
For recovery, restore the verified dump into an isolated database first, validate
the application and row counts, then plan the cutover. A dump taken before
dbmate adoption has no migration history; restore it **before** the first
migration run. A newer full dump should include `schema_migrations`.
