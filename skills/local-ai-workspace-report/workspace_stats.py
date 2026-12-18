#!/usr/bin/env python3
"""Read-only workspace stats for the Local AI sample skill. Prints JSON to stdout."""
import json
import os
import sys
from collections import Counter
from datetime import datetime

SKIP_DIRS = {".git", "node_modules", ".venv", "dist", "__pycache__"}


def main(root: str) -> None:
    root = os.path.abspath(root)
    files = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        for name in filenames:
            path = os.path.join(dirpath, name)
            try:
                st = os.stat(path)
            except OSError:
                continue
            files.append((os.path.relpath(path, root), st.st_size, st.st_mtime))

    by_ext = Counter(os.path.splitext(p)[1].lower() or "(none)" for p, _, _ in files)
    largest = sorted(files, key=lambda f: f[1], reverse=True)[:5]
    recent = sorted(files, key=lambda f: f[2], reverse=True)[:5]
    print(json.dumps({
        "root": root,
        "skipped_dirs": sorted(SKIP_DIRS),
        "total_files": len(files),
        "total_size_kb": round(sum(f[1] for f in files) / 1024, 1),
        "files_by_extension": dict(by_ext.most_common(10)),
        "largest_files": [{"path": p, "size_kb": round(s / 1024, 1)} for p, s, _ in largest],
        "recently_changed": [{"path": p, "modified": datetime.fromtimestamp(m).isoformat(timespec="minutes")} for p, _, m in recent],
    }, indent=2))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
