#!/usr/bin/python3
"""Answer a migration request only after restoring the exact S3 version."""
import base64
import boto3
import datetime
import fcntl
import hashlib
import json
from pathlib import Path
import secrets
import subprocess
import sys
import tarfile
import tempfile
import time

DB = "trip-tracker-db-1"
DATABASE = "trip_tracker"


def docker(*args, **kwargs):
    return subprocess.check_output(["docker", *args], **kwargs).strip()


def sql(container, statement):
    return docker("exec", container, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                  "-U", "postgres", "-d", DATABASE, "-c", statement)


def counts(container, snapshot=""):
    return sql(container, snapshot + """
        CREATE TEMP TABLE totals (relation text, rows bigint);
        DO $$ DECLARE r regclass;
        BEGIN
          FOR r IN SELECT oid::regclass FROM pg_class
                   WHERE relnamespace='public'::regnamespace AND relkind='r'
          LOOP
            EXECUTE format('INSERT INTO totals SELECT %L, count(*) FROM %s', r, r);
          END LOOP;
        END $$;
        SELECT relation, rows FROM totals ORDER BY relation;
    """)


def export(dump):
    with subprocess.Popen(
        ["docker", "exec", "-i", DB, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
         "-U", "postgres", "-d", DATABASE],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
    ) as session:
        try:
            session.stdin.write("BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT pg_export_snapshot();\n")
            session.stdin.flush()
            snapshot = session.stdout.readline().strip()
            if not snapshot:
                raise RuntimeError("No database snapshot")
            expected = counts(DB, f"BEGIN ISOLATION LEVEL REPEATABLE READ; SET TRANSACTION SNAPSHOT '{snapshot}';")
            with dump.open("wb") as output:
                subprocess.run(["docker", "exec", DB, "pg_dump", "-U", "postgres",
                                "-Fc", "--snapshot", snapshot, DATABASE], stdout=output, check=True)
            return expected
        finally:
            session.stdin.close()


def restore(dump, expected):
    name = "verify-release-" + secrets.token_hex(8)
    image = docker("inspect", "-f", "{{.Image}}", DB).decode()
    docker("run", "--rm", "-d", "--network", "none", "--name", name,
           "--memory", "480m", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
           "-e", "POSTGRES_DB=" + DATABASE, image)
    try:
        for _ in range(60):
            if subprocess.call(["docker", "exec", name, "pg_isready", "-h", "127.0.0.1",
                                "-U", "postgres"], stdout=subprocess.DEVNULL) == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Restore database unavailable")
        with dump.open("rb") as source:
            docker("exec", "-i", name, "pg_restore", "-U", "postgres", "--no-owner",
                   "--no-acl", "--exit-on-error", "-d", DATABASE, stdin=source)
        if counts(name) != expected:
            raise RuntimeError("Restored table counts differ")
    finally:
        docker("rm", "-f", name)


def backup(bucket, root):
    s3 = boto3.client("s3", region_name="us-east-2",
                      **json.loads(Path("/etc/trip-tracker-backup/s3.json").read_text()))
    # Ubuntu's packaged botocore predates the IfNoneMatch parameter.
    def require_new_key(request, **kwargs):
        request.headers["If-None-Match"] = "*"

    s3.meta.events.register("before-sign.s3.PutObject", require_new_key)
    stamp = datetime.datetime.utcnow().strftime("%Y-%m-%dT%H%M%SZ")
    key = f"monthly/pre-deploy/{stamp}-{secrets.token_hex(6)}.tar.gz"
    dump = root / "database.dump"
    expected = export(dump)
    digest = hashlib.sha256(dump.read_bytes()).hexdigest()
    (root / "SHA256SUMS").write_text(f"{digest}  database.dump\n")
    (root / "counts.tsv").write_bytes(expected)
    archive = root / "backup.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        for path in [dump, root / "SHA256SUMS", root / "counts.tsv"]:
            tar.add(path, arcname=path.name)
    data = archive.read_bytes()
    checksum = base64.b64encode(hashlib.sha256(data).digest()).decode()
    version = s3.put_object(Bucket=bucket, Key=key, Body=data,
                            ServerSideEncryption="AES256", ChecksumSHA256=checksum)["VersionId"]
    if not version or version == "null":
        raise RuntimeError("Missing backup version")
    target = dict(Bucket=bucket, Key=key, VersionId=version)
    response = s3.get_object(**target, ChecksumMode="ENABLED")
    if response["ChecksumSHA256"] != checksum or (download := response["Body"].read()) != data:
        raise RuntimeError("S3 checksum mismatch")
    archive.write_bytes(download)
    with tarfile.open(archive) as tar:
        dump.write_bytes(tar.extractfile(dump.name).read())
    if hashlib.sha256(dump.read_bytes()).hexdigest() != digest:
        raise RuntimeError("Dump checksum mismatch")
    restore(dump, expected)
    s3.put_object_tagging(**target, Tagging={"TagSet": [
        {"Key": "restore", "Value": "passed"}, {"Key": "scope", "Value": "database-only"}
    ]})
    print("Verified", key, version, file=sys.stderr)
    # Reserve stdout for the migration socket's final OK.
    subprocess.run(
        ["/usr/local/sbin/trip-tracker-pre-deploy-retention", "--bucket", bucket, "--apply"],
        check=True, stdout=sys.stderr,
    )


def approve_migration(bucket, root):
    backup(bucket, root)
    print("OK", flush=True)


if __name__ == "__main__":
    with open("/run/trip-tracker-deploy.lock", "a") as lock, tempfile.TemporaryDirectory() as tmp:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Consume the single migration approval while the release lock is held.
        with open("/run/trip-tracker-release.lock", "a") as release:
            try:
                fcntl.flock(release, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                Path("/run/trip-tracker-release.approved").unlink()
            else:
                raise RuntimeError("Use trip-tracker-deploy for production migrations")
        approve_migration(sys.argv[1], Path(tmp))

