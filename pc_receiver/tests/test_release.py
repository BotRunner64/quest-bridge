"""The headset and receiver ship together under one release tag."""

import re
from pathlib import Path


def test_release_versions_and_downloads_match():
    root = Path(__file__).resolve().parents[2]
    settings = (root / "ProjectSettings/ProjectSettings.asset").read_text(encoding="utf-8")
    project = (root / "pc_receiver/pyproject.toml").read_text(encoding="utf-8")
    version = re.search(r'^version = "([^"]+)"$', project, re.MULTILINE).group(1)
    assert f"  bundleVersion: {version}" in settings.splitlines()

    release = f"releases/download/v{version}"
    wheel = f"quest_bridge-{version}-py3-none-any.whl"
    readme = (root / "README.md").read_text(encoding="utf-8")
    assert f"{release}/quest-bridge.apk" in readme
    assert f"{release}/{wheel}" in readme
    sdk = (root / "pc_receiver/README.md").read_text(encoding="utf-8")
    assert f"releases/tag/v{version}" in sdk
    assert wheel in sdk
