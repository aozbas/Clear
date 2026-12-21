"""Loads the served checkpoint and classifies one image.

Needs torch. The backend imports this module only when a real prediction is requested.
"""

from __future__ import annotations

import json
import math
import threading
from io import BytesIO
from pathlib import Path
from typing import Any

import torch
from PIL import Image, UnidentifiedImageError

from ml.classifier import build_model
from ml.decision import decide, unsupported_answer
from ml.decode import to_rgb
from ml.manifest import (
    ARCHITECTURE,
    GATE_METHOD,
    GATE_THRESHOLD,
    LABELS,
    OUTPUT_COUNT,
    PHOTO_GATE,
    PREPROCESSING,
    REPO_DIR,
    PhotoGate,
    default_checkpoint_path,
    photo_gate_path,
    verify_checkpoint_file,
    verify_photo_gate_file,
)
from ml.preprocessing import inference_transform

_MODEL: torch.nn.Module | None = None
_MODEL_PATH: Path | None = None
_DEVICE: torch.device | None = None
TORCHSCRIPT_GATE = "clip_b32_torchscript"
_GATE: torch.nn.Module | None = None
_GATE_KEY: tuple | None = None  # (gate, path, device) the cached gate was loaded for
_GATE_LOCK = threading.Lock()  # predictions run in a thread pool: load the 350 MB file once


class InvalidImageError(ValueError):
    """Raised when Pillow cannot decode the image bytes."""


def load_image(image_bytes: bytes) -> Image.Image:
    try:
        with Image.open(BytesIO(image_bytes)) as image:
            return to_rgb(image)
    except (UnidentifiedImageError, OSError) as exc:
        raise InvalidImageError("Unsupported image format (only PNG and JPEG allowed)") from exc


def resolve_model_path(model_path: str | Path | None) -> Path:
    if model_path is None:
        return default_checkpoint_path()
    path = Path(model_path)
    return path if path.is_absolute() else REPO_DIR / path


def get_device(device: str | torch.device | None = None) -> torch.device:
    if isinstance(device, torch.device):
        return device
    if device == "cuda":
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA was requested but is not available.")
        return torch.device("cuda")
    if device is None and torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def check_checkpoint_metadata(checkpoint: Any) -> dict[str, Any]:
    if not isinstance(checkpoint, dict):
        raise ValueError("The checkpoint must be a dictionary with metadata.")
    if checkpoint.get("architecture") != ARCHITECTURE:
        raise ValueError("The checkpoint architecture does not match model.json.")
    if checkpoint.get("preprocessing") != PREPROCESSING:
        raise ValueError("The checkpoint preprocessing does not match model.json.")
    if checkpoint.get("labels") != list(LABELS):
        raise ValueError("The checkpoint labels do not match model.json.")
    state_dict = checkpoint.get("model_state_dict")
    if not isinstance(state_dict, dict) or not state_dict:
        raise ValueError("The checkpoint is missing its model_state_dict.")
    return state_dict


def load_model(
    model_path: str | Path | None = None, device: str | torch.device | None = None
) -> torch.nn.Module:
    global _MODEL, _MODEL_PATH, _DEVICE

    resolved_path = resolve_model_path(model_path).resolve()
    resolved_device = get_device(device)
    if _MODEL is not None and _MODEL_PATH == resolved_path and _DEVICE == resolved_device:
        return _MODEL

    if not resolved_path.is_file():
        raise FileNotFoundError(f"Missing model checkpoint: {resolved_path}")
    verify_checkpoint_file(resolved_path)

    checkpoint = torch.load(resolved_path, map_location=resolved_device, weights_only=True)
    state_dict = check_checkpoint_metadata(checkpoint)
    model = build_model(OUTPUT_COUNT, architecture=ARCHITECTURE).to(resolved_device)
    model.load_state_dict(state_dict, strict=True)
    model.eval()

    _MODEL, _MODEL_PATH, _DEVICE = model, resolved_path, resolved_device
    return model


def load_photo_gate(
    device: torch.device, gate: PhotoGate | None, path: Path | None = None
) -> torch.nn.Module | None:
    """The photo gate named in model.json (verified like the lesion model), or None if none is."""
    global _GATE, _GATE_KEY

    if gate is None:
        return None
    path = path or photo_gate_path(gate)
    key = (gate, path, device)
    with _GATE_LOCK:
        if _GATE is not None and _GATE_KEY == key:
            return _GATE
        if path is None or not path.is_file():
            raise FileNotFoundError(f"Missing photo gate: {path}")
        verify_photo_gate_file(path, gate)
        if gate.architecture == TORCHSCRIPT_GATE:
            model = _load_torchscript_gate(path, device, gate)
        else:
            model = _load_torchvision_gate(path, device, gate)
        _GATE, _GATE_KEY = model, key
        return model


def _load_torchscript_gate(path: Path, device: torch.device, gate: PhotoGate) -> torch.nn.Module:
    """A gate saved whole as TorchScript (CLIP), so the backend needs no other ML library."""
    extra = {"meta.json": ""}
    model = torch.jit.load(str(path), map_location=device, _extra_files=extra)
    try:
        meta = json.loads(extra["meta.json"])
    except ValueError as exc:
        raise ValueError("The photo gate has no readable metadata.") from exc
    if meta.get("architecture") != gate.architecture:
        raise ValueError("The photo gate architecture does not match model.json.")
    if meta.get("preprocessing") != gate.preprocessing:
        raise ValueError("The photo gate preprocessing does not match model.json.")
    return model.eval()


def _load_torchvision_gate(path: Path, device: torch.device, gate: PhotoGate) -> torch.nn.Module:
    saved = torch.load(path, map_location=device, weights_only=True)
    if not isinstance(saved, dict) or saved.get("architecture") != gate.architecture:
        raise ValueError("The photo gate architecture does not match model.json.")
    if saved.get("preprocessing") != gate.preprocessing:
        raise ValueError("The photo gate preprocessing does not match model.json.")
    model = build_model(1, architecture=gate.architecture).to(device)
    model.load_state_dict(saved["model_state_dict"], strict=True)
    return model.eval()


def is_lesion_photo(gate: torch.nn.Module, tensor: torch.Tensor, threshold_logit: float) -> bool:
    """True when the gate lets the photo through. A broken output never does."""
    with torch.inference_mode():
        logit = float(gate(tensor).reshape(-1)[0])
    return math.isfinite(logit) and logit >= threshold_logit


def predict(
    image_bytes: bytes,
    model_path: str | Path | None = None,
    device: str | torch.device | None = None,
) -> dict[str, Any]:
    with load_image(image_bytes) as image:
        return predict_rgb(image, model_path, device)


def predict_rgb(
    image: Image.Image,
    model_path: str | Path | None = None,
    device: str | torch.device | None = None,
) -> dict[str, Any]:
    """Classify already decoded sRGB pixels, including those validated by the API."""
    resolved_device = get_device(device)
    model = load_model(model_path, resolved_device)
    tensor = inference_transform(PREPROCESSING)(image).unsqueeze(0).to(resolved_device)

    # The photo gate, when model.json names one, runs first: not a lesion photo, no lesion answer.
    gate = load_photo_gate(resolved_device, PHOTO_GATE)
    if gate is not None and not is_lesion_photo(gate, tensor, PHOTO_GATE.threshold_logit):
        return unsupported_answer()

    with torch.inference_mode():
        logits = model(tensor).squeeze(0).tolist()

    # An unsupported input exposes no category, no score and no per-class scores.
    try:
        return decide(logits, LABELS, method=GATE_METHOD, threshold=GATE_THRESHOLD)
    except ValueError as exc:  # the model's outputs do not match model.json
        raise RuntimeError(f"The model produced unusable outputs: {exc}") from exc
