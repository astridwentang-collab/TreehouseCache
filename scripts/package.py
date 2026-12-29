"""Build or verify the four-file distribution. Python 3.10+ standard library."""
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile, ZipInfo, ZIP_STORED
import sys
import json

root = Path(__file__).resolve().parents[1]
version = json.loads((root / "package.json").read_text(encoding="utf8"))["version"]
out = root / "download" / f"TreehouseCache-v{version}.zip"
members = ("kit/TreehouseCache.mjs", "kit/start.mjs", "kit/START.md", "LICENSE")
buf = BytesIO()
with ZipFile(buf, "w", compression=ZIP_STORED) as z:
    for name in members:
        p = root / name
        if p.resolve() != p or p.is_symlink() or not p.is_file():
            raise ValueError("Unexpected release path")
        data = p.read_bytes().replace(b"\r\n", b"\n")
        info = ZipInfo("TreehouseCache/" + p.name, (2026, 12, 30, 0, 0, 0))
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        z.writestr(info, data)
if "--check" in sys.argv:
    if out.read_bytes() != buf.getvalue():
        sys.exit("Distribution is stale")
else:
    out.parent.mkdir(exist_ok=True)
    out.write_bytes(buf.getvalue())
print(f"{len(members)} files, {len(buf.getvalue())} bytes")
