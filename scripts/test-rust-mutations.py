"""Run cargo-mutants only on a disposable copy of the Rust project."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile


def main():
    root = Path(__file__).resolve().parents[1]
    # The repository uses a default-deny .gitignore with root-relative exceptions.
    # Ask Git which files belong in the crate, keeping gen/android and keys out.
    paths = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "src-tauri"],
        cwd=root,
    ).split(b"\0")
    scratch = root / ".cache" / "mutants"
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as temporary:
        for name in filter(None, paths):
            source = root / os.fsdecode(name)
            if source.is_file() and not source.is_symlink():
                dest = Path(temporary) / source.relative_to(root)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, dest)
        os.environ.setdefault("CARGO_BUILD_JOBS", "3")
        # --in-place applies only inside the disposable directory.
        return subprocess.run(
            [
                "cargo", "mutants", "--in-place", "--output", str(root / "src-tauri"),
                "--file", "src/insights.rs",
                "--re", r"replace (> with >= in history|< with <= in median)$",
                "--cargo-arg=--locked", "--cargo-arg=--lib", "--", "insights::tests",
            ],
            cwd=Path(temporary) / "src-tauri",
            check=False,
        ).returncode


if __name__ == "__main__":
    raise SystemExit(main())
