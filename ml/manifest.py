"""Read the model definitions, file hashes and thresholds from model.json.

This module never imports torch, so the API can use it without loading any ML libraries.
"""

import hashlib
import json
import math
import os
from pathlib import Path
from typing import Any, NamedTuple

from ml.decision import output_count

ML_DIR = Path(__file__).resolve().parent
REPO_DIR = ML_DIR.parent

with (ML_DIR / "model.json").open(encoding="utf-8") as _file:
    MANIFEST = json.load(_file)

MODEL_ID: str = MANIFEST["id"]
STATUS: str = MANIFEST["status"]
ARCHITECTURE: str = MANIFEST["architecture"]
PREPROCESSING: str = MANIFEST["preprocessing"]
LABELS: tuple[str, ...] = tuple(MANIFEST["labels"])
CHECKPOINT_FILE: str = MANIFEST["checkpoint"]["file"]
CHECKPOINT_BYTES: int = MANIFEST["checkpoint"]["bytes"]
CHECKPOINT_SHA256: str = MANIFEST["checkpoint"]["sha256"]
GATE_METHOD: str = MANIFEST["input_gate"]["method"]
GATE_THRESHOLD: float = MANIFEST["input_gate"]["threshold"]
OUTPUT_COUNT: int = output_count(LABELS, GATE_METHOD)
MIN_DISPLAY_SCORE: float = MANIFEST["min_display_score"]


class PhotoGate(NamedTuple):
    """A separate model that runs first and says whether the photo is a skin-lesion photo at all."""

    architecture: str
    preprocessing: str
    status: str
    file: str
    bytes: int
    sha256: str
    threshold_logit: float  # the photo is a lesion photo when the gate's logit is at least this


PHOTO_GATE_STATUSES = ("passed-gate-rule",)


def parse_photo_gate(block: dict[str, Any] | None) -> PhotoGate | None:
    """The photo gate in model.json, or None. An incomplete block is an error, not "no gate"."""
    if block is None:
        return None
    try:
        gate = PhotoGate(
            architecture=str(block["architecture"]),
            preprocessing=str(block["preprocessing"]),
            status=str(block["status"]),
            file=str(block["checkpoint"]["file"]),
            bytes=int(block["checkpoint"]["bytes"]),
            sha256=str(block["checkpoint"]["sha256"]),
            threshold_logit=float(block["threshold_logit"]),
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError(f"model.json has an incomplete photo_gate: {exc}") from exc
    if gate.status not in PHOTO_GATE_STATUSES:
        raise ValueError(f"photo_gate status must be one of {PHOTO_GATE_STATUSES}.")
    if gate.preprocessing != PREPROCESSING:
        raise ValueError("photo_gate must use the same preprocessing as the lesion model.")
    if gate.bytes <= 0 or len(gate.sha256) != 64 or not math.isfinite(gate.threshold_logit):
        raise ValueError("photo_gate needs a size, a SHA-256 and a finite threshold.")
    return gate


PHOTO_GATE: PhotoGate | None = parse_photo_gate(MANIFEST.get("photo_gate"))
if PHOTO_GATE is None:  # fail closed: without the gate every photo would reach the lesion model
    raise ValueError("model.json must name a photo_gate.")


def _configured_data_dir() -> str | None:
    # Existing installations can still have the original all-caps variable.
    key = "Clear_DATA_DIR"
    return os.environ.get(key, os.environ.get(key.upper()))


def data_dir() -> Path:
    """Use the configured directory or the sibling Clear-data folder."""
    configured = _configured_data_dir()
    if configured:
        return Path(configured)
    preferred = REPO_DIR.parent / "Clear-data"
    legacy = REPO_DIR.parent / ("Clear".upper() + "-data")
    return legacy if not preferred.exists() and legacy.is_dir() else preferred


def _find(file_name: str) -> Path:
    """Check the data directory and bundled files before the shared Windows cache."""
    for folder in (data_dir() / "models", ML_DIR / "models"):
        candidate = folder / file_name
        if candidate.is_file():
            return candidate
    local = os.environ.get("LOCALAPPDATA")
    if local and not _configured_data_dir():
        return Path(local) / "Clear" / "models" / file_name
    return data_dir() / "models" / file_name


def default_checkpoint_path() -> Path:
    return _find(CHECKPOINT_FILE)


def photo_gate_path(gate: PhotoGate | None = None) -> Path | None:
    """Where the file of `gate` (default: model.json's) is, or None when there is no gate."""
    gate = gate or PHOTO_GATE
    return None if gate is None else _find(gate.file)


def _verify(path: Path, size: int, sha256: str, what: str) -> None:
    if path.stat().st_size != size:
        raise ValueError(f"The {what} has the wrong file size for model.json.")
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != sha256:
        raise ValueError(f"The {what} does not match the SHA-256 in model.json.")


def verify_checkpoint_file(path: Path) -> None:
    """Fail closed unless the file is byte-for-byte the checkpoint named in model.json."""
    _verify(path, CHECKPOINT_BYTES, CHECKPOINT_SHA256, "checkpoint")


def verify_photo_gate_file(path: Path, gate: PhotoGate | None = None) -> None:
    """Fail closed unless the file is byte-for-byte the photo gate named in model.json."""
    gate = gate or PHOTO_GATE
    if gate is None:
        raise ValueError("model.json names no photo gate.")
    _verify(path, gate.bytes, gate.sha256, "photo gate")
