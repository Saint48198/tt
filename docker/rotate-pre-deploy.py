#!/usr/bin/python3
"""Retain the newest three restore-verified, database-only release archives."""

import argparse
import fcntl
import json
import re
from pathlib import Path

PREFIX = "monthly/pre-deploy/"
KEEP = 3


def verified_versions(s3, bucket):
    # Lightsail's ListBucketVersions grant requires exactly this parent prefix.
    pages = s3.get_paginator("list_object_versions").paginate(
        Bucket=bucket, Prefix="monthly/"
    )
    versions = []
    for page in pages:
        for entry in page.get("Versions", []):
            key = entry["Key"]
            if not re.fullmatch(
                r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z-[A-Za-z0-9._-]+\.tar\.gz",
                key.removeprefix(PREFIX),
            ) or not key.startswith(PREFIX):
                continue
            version = entry["VersionId"]
            if not version or version == "null":
                raise RuntimeError("Expected a versioned S3 archive")
            tags = s3.get_object_tagging(Bucket=bucket, Key=key, VersionId=version)
            labels = {tag["Key"]: tag["Value"] for tag in tags["TagSet"]}
            if labels.get("scope") == "database-only" and labels.get("restore") == "passed":
                versions.append(entry)
    # Use the time of the backup, not the time of a later copy or restore check.
    return sorted(
        versions,
        key=lambda v: (v["Key"][len(PREFIX):len(PREFIX)+18], v["LastModified"]),
        reverse=True,
    )


def rotate(s3, bucket, apply):
    versions = verified_versions(s3, bucket)
    keep = versions[:KEEP]
    for entry in keep:
        print("Retain:", entry["Key"], entry["VersionId"])
    for entry in versions[KEEP:]:
        print("Delete:" if apply else "Would delete:", entry["Key"], entry["VersionId"])
        if apply:
            s3.delete_object(Bucket=bucket, Key=entry["Key"], VersionId=entry["VersionId"])
    if apply and len(versions) > KEEP and verified_versions(s3, bucket) != keep:
        raise RuntimeError("Unexpected S3 version list after pre-deployment rotation")
    print("Verified pre-deployment backups:", len(versions), "to keep:", len(keep))


if __name__ == "__main__":
    import boto3

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bucket", required=True)
    parser.add_argument("--apply", action="store_true", help="Remove older verified versions")
    args = parser.parse_args()
    with open("/run/trip-tracker-pre-deploy-retention.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        config = Path("/etc/trip-tracker-backup/s3.json")
        client = boto3.client("s3", region_name="us-east-2", **json.loads(config.read_text()))
        rotate(client, args.bucket, args.apply)
