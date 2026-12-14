"""Keep the headset and receiver versions in sync during development."""

import re
from pathlib import Path


def test_headset_and_receiver_versions_match():
    root = Path(__file__).resolve().parents[2]
    settings = (root / "ProjectSettings/ProjectSettings.asset").read_text(encoding="utf-8")
    project = (root / "pc_receiver/pyproject.toml").read_text(encoding="utf-8")
    version = re.search(r'^version = "([^"]+)"$', project, re.MULTILINE).group(1)
    assert f"  bundleVersion: {version}" in settings.splitlines()
