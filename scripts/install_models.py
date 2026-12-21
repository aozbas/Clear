"""Verify CLEAR's models or install missing weights from a local release ZIP."""

import argparse
import os
import re
import stat
import sys
import zlib
from collections.abc import Callable
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ml import manifest  # noqa: E402


def verify_existing(path: Path, verify: Callable[[Path], None]) -> None:
    if not path.is_file():
        raise ValueError(f"Expected a model file at {path}.")
    try:
        verify(path)
    except ValueError as exc:
        raise ValueError(f"{exc} Move {path} aside and try again.") from exc


def stage_weight(package: ZipFile, target: Path, size: int) -> None:
    # Construct both paths locally. Never extract paths or restore permissions from the ZIP.
    name = f"CLEAR/ml/models/{target.name}"
    entries = [item for item in package.infolist() if item.orig_filename == name]
    if len(entries) != 1:
        raise ValueError(f"Expected exactly one {name} in the full CLEAR ZIP.")
    entry = entries[0]
    if stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG):
        raise ValueError(f"Expected a regular file for {name}.")
    if entry.flag_bits & 1 or entry.compress_type not in (ZIP_STORED, ZIP_DEFLATED):
        raise ValueError(f"Unsupported ZIP entry for {name}. Use the original release ZIP.")
    if entry.file_size != size:
        raise ValueError(f"{name} has the wrong file size for ml/model.json.")
    print(f"Checking {target.name} ({size / 1_000_000:.1f} MB)...", flush=True)
    with package.open(entry) as source, target.open("xb") as output:
        total = 0
        while chunk := source.read(1024 * 1024):
            total += len(chunk)
            if total > size:
                raise ValueError(f"{name} exceeds the expected size.")
            output.write(chunk)


def ensure_models(checkpoint: Path, *, custom: bool, archive: Path | None = None) -> None:
    gate = manifest.PHOTO_GATE
    gate_path = manifest.photo_gate_path()
    if gate is None or gate_path is None:
        raise ValueError("No photo filter specified in ml/model.json.")
    missing = []
    for path, name, size, verify in (
        (
            checkpoint,
            manifest.CHECKPOINT_FILE,
            manifest.CHECKPOINT_BYTES,
            manifest.verify_checkpoint_file,
        ),
        (gate_path, gate.file, gate.bytes, manifest.verify_photo_gate_file),
    ):
        if path.exists() or path.is_symlink():
            verify_existing(path, verify)
        elif custom and path == checkpoint:
            raise ValueError(f"MODEL_PATH points to a missing file. Supply {path} or unset it.")
        elif (
            path.name != name
            or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*\.pt", name)
            or size <= 0
        ):
            raise ValueError("Invalid model filename or size. Check ml/model.json.")
        else:
            missing.append((path, size, verify))
    if not missing:
        return
    if archive is None:
        raise ValueError(
            "Missing model files. See README.md to get CLEAR-1.0.0.zip with both models. "
            "Extract the ZIP to use the launcher, or run this command from the project root.\n"
            'python -B scripts/install_models.py --archive "path/to/CLEAR-1.0.0.zip"'
        )
    if not archive.is_file():
        raise ValueError(f"Choose an existing full CLEAR ZIP with --archive. Missing {archive}.")

    # Verify all missing weights before making any available. Stage on the destination
    # filesystem so publication never exposes a partially written file.
    with ExitStack() as staging:
        prepared = []
        with ZipFile(archive) as package:
            for path, size, verify in missing:
                path.parent.mkdir(parents=True, exist_ok=True)
                work = staging.enter_context(TemporaryDirectory(dir=path.parent, prefix=".clear-"))
                staged = Path(work) / path.name
                stage_weight(package, staged, size)
                verify(staged)
                prepared.append((staged, path, verify))
        for staged, path, verify in prepared:
            try:
                if os.name == "nt":
                    staged.rename(path)  # Windows refuses to replace an existing destination.
                else:
                    os.link(staged, path)
            except FileExistsError:
                verify_existing(path, verify)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--archive", type=Path, metavar="ZIP", help="Install missing models from CLEAR-1.0.0.zip."
    )
    args = parser.parse_args(argv)
    try:
        from backend.app.config import settings
    except (ImportError, ValueError):
        print("Install backend/requirements.txt and check backend/.env.", file=sys.stderr)
        return 1
    try:
        ensure_models(
            settings.resolved_model_path, custom=bool(settings.model_path), archive=args.archive
        )
    except KeyboardInterrupt:
        print("Model setup cancelled. Run again to finish.", file=sys.stderr)
        return 130
    except (BadZipFile, EOFError, zlib.error):
        print(
            "Invalid or damaged ZIP. See README.md for a fresh copy of CLEAR-1.0.0.zip.",
            file=sys.stderr,
        )
        return 1
    except (OSError, ValueError) as exc:
        print(f"Model setup failed. {exc}", file=sys.stderr)
        return 1
    print("Both CLEAR model files verified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
