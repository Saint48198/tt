#!/usr/bin/python3
"""Capture the actual migration reply when retention exits unsuccessfully."""
import io
import runpy
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import Mock, patch

# Run without AWS credentials, a database, or the real retention executable.
s3 = Mock()
client = Mock(return_value=s3)
with patch.dict(sys.modules, {"boto3": Mock(client=client)}):
    approve = runpy.run_path(sys.argv[1])["approve_migration"]

snapshot = b"example snapshot"


def export(dump):
    dump.write_bytes(snapshot)
    return b"rows"


def upload(**params):
    s3.get_object.return_value = {
        "Body": io.BytesIO(params["Body"]),
        "ChecksumSHA256": params["ChecksumSHA256"],
    }
    return {"VersionId": "test-version"}


def restore(dump, expected):
    if dump.read_bytes() != snapshot or expected != b"rows":
        raise AssertionError("Wrong restore input")


def fail_rotation(command, **kwargs):
    verify.assert_called_once()
    s3.put_object_tagging.assert_called_once()
    if command != ["/usr/local/sbin/trip-tracker-pre-deploy-retention", "--bucket", "test", "--apply"]:
        raise AssertionError("Unexpected rotation command")
    raise subprocess.CalledProcessError(43, command)


s3.put_object.side_effect = upload
verify = Mock(side_effect=restore)
with tempfile.TemporaryDirectory() as directory, patch.dict(approve.__globals__, {
    "export": export,
    "restore": verify,
}), patch.object(Path, "read_text", return_value="{}"), patch.object(
    subprocess, "run", side_effect=fail_rotation
) as rotation:
    try:
        approve("test", Path(directory))
    except subprocess.CalledProcessError as failure:
        if failure.returncode != 43:
            raise
    else:
        sys.exit("Backup service ignored rotation failure")
    rotation.assert_called_once()
