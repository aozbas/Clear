"""Check a committed Clear revision and, optionally, its full release ZIP without extracting it."""

import argparse
import hashlib
import io
import json
import re
import subprocess
import sys
import zlib
from pathlib import Path
from typing import NamedTuple
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile


class Entry(NamedTuple):
    mode: int
    size: int
    sha256: str


def read_tree(repo: Path, ref: str) -> tuple[str, dict[str, tuple[int, bytes]]]:
    """Read Git objects directly, including in a bare repository. Ignore the working tree."""

    def git(*args: str, data: bytes | None = None) -> bytes:
        return subprocess.check_output(["git", "-C", str(repo), *args], input=data)

    commit = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()
    full_ref = git("rev-parse", "--symbolic-full-name", "--verify", "--end-of-options", ref)
    entries = {}
    for row in git("ls-tree", "-rz", "--full-tree", commit).split(b"\0"):
        if not row:
            continue
        meta, name = row.split(b"\t", 1)
        mode, kind, oid = meta.split()
        if kind != b"blob" or mode not in (b"100644", b"100755"):
            raise ValueError(f"Expected a regular file at {name.decode()}")
        entries[name.decode()] = (int(mode, 8), oid)

    # One Git process for all source files, including binary assets.
    ids = b"".join(oid + b"\n" for _, oid in entries.values())
    blobs = io.BytesIO(git("cat-file", "--batch", data=ids))
    files = {}
    for name, (mode, oid) in entries.items():
        actual, kind, size = blobs.readline().split()
        content = blobs.read(int(size))
        if actual != oid or kind != b"blob" or blobs.read(1) != b"\n":
            raise ValueError(f"Could not read {name} from Git")
        if name.endswith((".cmd", ".ps1")):
            content = content.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        files[name] = (mode, content)
    return full_ref.decode().strip(), files


def release_plan(ref: str, files: dict[str, tuple[int, bytes]]) -> tuple[str, dict[str, Entry]]:
    """Check release versions and describe the exact expected archive contents."""
    version = json.loads(files["mobile/package.json"][1])["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Invalid version in mobile/package.json")
    if ref.startswith("refs/tags/") and ref != f"refs/tags/v{version}":
        raise ValueError(f"Expected tag v{version}, got {ref}")
    lock = json.loads(files["mobile/package-lock.json"][1])
    api = re.search(rb"""\bversion\s*=\s*["']([^"']+)["']""", files["backend/app/main.py"][1])
    versions = {
        "mobile/app.json": json.loads(files["mobile/app.json"][1])["expo"]["version"],
        "mobile/package-lock.json": lock["version"],
        "mobile/package-lock.json root package": lock["packages"][""]["version"],
        "backend/app/main.py": api[1].decode() if api else None,
    }
    for name, value in versions.items():
        if value != version:
            raise ValueError(f"{name} version {value} differs from mobile/package.json ({version})")

    archive = f"Clear-{version}.zip"
    readme = files["README.md"][1].decode()
    setup = readme.partition("\n## Run it\n")[2].split("\n## ", 1)[0]
    page = "https://github.com/aozbas/Clear/releases/latest"
    if f"[Download Clear {version}]({page})" not in setup.partition("<details>")[0]:
        raise ValueError("README.md must link to the latest Clear release under Run it")
    if "/releases/download/" in readme:
        raise ValueError("README.md should link to the release page instead of individual files")
    for asset in (archive, archive + ".sha256"):
        if f"`{asset}`" not in setup:
            raise ValueError(f"README.md must identify {asset} under Run it")
    # A ZIP that matches a broken tag would still leave users unable to launch the app.
    for launcher in ("Start-Clear.command", "Start-Clear.desktop", "start-clear.sh"):
        if launcher not in files or files[launcher][0] != 0o100755:
            raise ValueError(f"Missing executable launcher {launcher}")
    if "Start-Clear.cmd" not in files:
        raise ValueError("Missing Windows launcher Start-Clear.cmd")
    expected = {}
    for name, (mode, data) in files.items():
        if name.startswith("ml/models/") or name.endswith((".pt", ".pth")):
            raise ValueError(f"Unexpected tracked model file {name}")
        if name.endswith((".md", ".cmd", ".command", ".sh", ".ps1")) or name in (
            "scripts/install_models.py",
            "scripts/test_install_models.py",
        ):
            pattern = rb"(?:Clear-|Download Clear |releases/tag/v)(\d+\.\d+\.\d+)"
            if any(match.decode() != version for match in re.findall(pattern, data)):
                raise ValueError(f"Stale download reference in {name}, expected {archive}")
        expected[f"Clear/{name}"] = Entry(mode, len(data), hashlib.sha256(data).hexdigest())

    manifest = json.loads(files["ml/model.json"][1])
    for model in (manifest["checkpoint"], manifest["photo_gate"]["checkpoint"]):
        filename = model["file"]
        path = f"Clear/ml/models/{filename}"
        if (
            path in expected
            or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*\.pt", filename)
            or model["bytes"] <= 0
            or not re.fullmatch(r"[0-9a-f]{64}", model["sha256"])
        ):
            raise ValueError(f"Invalid or duplicate checkpoint in ml/model.json: {filename}")
        expected[path] = Entry(0o100644, model["bytes"], model["sha256"])
    return archive, expected


def verify_archive(path: Path, expected: dict[str, Entry]) -> str:
    remaining = expected.copy()
    with path.open("rb") as stream:
        with ZipFile(stream) as package:
            for item in package.infolist():
                name = item.orig_filename
                entry = remaining.pop(name, None)
                if entry is None or name != item.filename:
                    raise ValueError(f"Unexpected or duplicate ZIP entry {name!r}")
                if item.create_system != 3 or item.external_attr >> 16 != entry.mode:
                    raise ValueError(f"Wrong file mode for {name}, expected {entry.mode:o}")
                if item.flag_bits & 1 or item.compress_type not in (ZIP_STORED, ZIP_DEFLATED):
                    raise ValueError(f"Unsupported ZIP format for {name}")
                if item.file_size != entry.size:
                    raise ValueError(f"Wrong size for {name}, expected {entry.size} bytes")
                with package.open(item) as content:
                    if hashlib.file_digest(content, "sha256").hexdigest() != entry.sha256:
                        raise ValueError(f"SHA-256 mismatch for {name}")
        if remaining:
            raise ValueError(f"Missing ZIP entry {next(iter(remaining))}")
        stream.seek(0)
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path("."), help="Git repository (default: .)")
    parser.add_argument("--ref", default="HEAD", help="Tag, branch or commit (default: HEAD)")
    parser.add_argument("--archive", type=Path, help="Verify the full ZIP against this revision")
    parser.add_argument("--write-checksum", action="store_true", help="Write a .zip.sha256 file")
    args = parser.parse_args(argv)
    if args.write_checksum and not args.archive:
        parser.error("--write-checksum requires --archive")
    try:
        ref, files = read_tree(args.repo, args.ref)
        name, expected = release_plan(ref, files)
        print(f"Checked {args.ref} ({len(files)} source files) for {name}.")
        if args.archive:
            if args.archive.name != name:
                raise ValueError(f"Expected archive name {name}")
            digest = verify_archive(args.archive, expected)
            checksum = f"{digest}  {name}\n"
            print(f"Verified the source and both models.\n{checksum}", end="")
            if args.write_checksum:
                output = args.archive.with_suffix(".zip.sha256")
                output.write_text(checksum, encoding="ascii", newline="\n")
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        BadZipFile,
        zlib.error,
        RuntimeError,
        subprocess.CalledProcessError,
    ) as exc:
        print(f"Release check failed. {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
