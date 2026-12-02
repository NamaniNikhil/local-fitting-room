#!/usr/bin/env python3
"""Build a deterministic ZIP of the extension's runtime files.

Stdlib only: no `zip` CLI and no third-party packages. Run from anywhere:

    python3 scripts/package_extension.py

Output: dist/local-fitting-room-v<version>.zip
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"

# Fixed timestamp so repeated builds of the same tree are byte-identical.
FIXED_DATE_TIME = (1980, 1, 1, 0, 0, 0)


def collect() -> list[Path]:
    """Return runtime files, relative to ROOT, sorted for reproducibility."""
    required = [
        "manifest.json",
        "background.js",
        "content.js",
        "popup.html",
        "popup.js",
        "setup.html",
        "setup.js",
        "ui.css",
    ]
    files: list[Path] = []

    missing = [name for name in required if not (ROOT / name).is_file()]
    if missing:
        raise SystemExit(f"package_extension: missing required file(s): {', '.join(missing)}")
    files.extend(Path(name) for name in required)

    content_dir = ROOT / "content"
    content_js = sorted(p for p in content_dir.glob("*.js") if p.is_file())
    if not content_js:
        raise SystemExit("package_extension: content/ contains no .js files")
    files.extend(Path("content") / p.name for p in content_js)

    icons_dir = ROOT / "icons"
    icon_files = sorted(p for p in icons_dir.iterdir() if p.is_file())
    if not icon_files:
        raise SystemExit("package_extension: icons/ contains no files")
    files.extend(Path("icons") / p.name for p in icon_files)

    return sorted(set(files), key=lambda p: p.as_posix())


def main() -> int:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]

    DIST.mkdir(exist_ok=True)
    archive = DIST / f"local-fitting-room-v{version}.zip"

    entries = collect()
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in entries:
            info = zipfile.ZipInfo(rel.as_posix(), date_time=FIXED_DATE_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            info.create_system = 3
            zf.writestr(info, (ROOT / rel).read_bytes())

    size = archive.stat().st_size
    print(f"package_extension: {archive.relative_to(ROOT)}")
    print(f"  version: {version}")
    print(f"  entries: {len(entries)}")
    print(f"  bytes:   {size}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
