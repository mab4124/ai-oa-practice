"""Compile every Python file under a directory without writing bytecode.

Exit status 0 when every file parses, 1 otherwise. Used by the AI OA Practice Python runner
because the source tree is mounted read-only, which rules out ``compileall``.
"""

import os
import sys

SKIP_DIRS = {".git", "__pycache__", ".venv", "venv", "env", "node_modules", "build", "dist", ".tox", ".mypy_cache"}
MAX_FILES = 2000


def main(root: str) -> int:
    failures = 0
    checked = 0
    for directory, subdirs, files in os.walk(root):
        subdirs[:] = sorted(d for d in subdirs if d not in SKIP_DIRS)
        for name in sorted(files):
            if not name.endswith(".py"):
                continue
            if checked >= MAX_FILES:
                print(f"syntax check stopped after {MAX_FILES} files")
                return 1 if failures else 0
            checked += 1
            path = os.path.join(directory, name)
            rel = os.path.relpath(path, root)
            try:
                with open(path, "rb") as handle:
                    source = handle.read()
                compile(source, rel, "exec", dont_inherit=True)
            except SyntaxError as error:
                failures += 1
                print(f"{rel}:{error.lineno or 0}: SyntaxError: {error.msg}")
            except (OSError, ValueError) as error:
                failures += 1
                print(f"{rel}: {error}")
    print(f"checked {checked} Python file(s), {failures} with syntax errors")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "."))
