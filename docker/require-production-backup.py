#!/usr/bin/env python3
"""Require the backup override in the Lightsail base Compose file."""
from pathlib import Path
import json
import os
import subprocess
import tempfile

base = Path("compose.yaml")
source = base.read_text()
command = '    command: ["dbmate", "--wait", "--no-dump-schema", "migrate", "--strict"]'
required = """    extends:
      file: compose.override.yaml
      service: migrate"""
if source.count(command) == 1:
    source = source.replace(command, required)
elif source.count(required) != 1:
    raise SystemExit("Unexpected migration configuration")

guard = 'x-release-check: "${TT_RELEASE_CHECKED:?Use sudo trip-tracker-deploy}"'
if guard not in source:
    source = guard + "\n" + source

with tempfile.NamedTemporaryFile(dir=".", delete=False, suffix=".yaml") as temp:
    candidate = Path(temp.name)
try:
    candidate.write_text(source)
    compose = ["docker", "compose", "--env-file", "docker/compose.env", "-f", str(candidate)]
    # Resolve the real paths and check the migration command without logging secrets.
    config = json.loads(subprocess.check_output(
        [*compose, "--project-directory", os.getcwd(), "config", "--format", "json"],
        env={**os.environ, "TT_RELEASE_CHECKED": "1"},
    ))
    migration = config["services"]["migrate"]
    if "/backup-gate/request" not in migration["command"][2]:
        raise SystemExit("Missing backup gate")
    candidate.chmod(base.stat().st_mode & 0o777)
    os.replace(candidate, base)
finally:
    candidate.unlink(missing_ok=True)

