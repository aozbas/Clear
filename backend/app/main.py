import os
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from ml.manifest import (
    CHECKPOINT_SHA256,
    PHOTO_GATE,
    photo_gate_path,
    verify_checkpoint_file,
    verify_photo_gate_file,
)

from .config import settings
from .models.predictions import HealthResponse, ReadinessResponse
from .routers import predictions
from .services.inference import Predictor

app = FastAPI(
    title="CLEAR Experimental Classification API",
    description=(
        "CLEAR processes one image per request and returns an experimental skin lesion "
        "classification or explains why it cannot classify the image. The API does not "
        "store images or results. CLEAR is for educational use only. It is not a medical "
        "device and does not provide diagnoses."
    ),
    version="1.0.0",
)

app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.parsed_allowed_hosts)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.parsed_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def privacy_headers(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    response.headers["Strict-Transport-Security"] = "max-age=31536000"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    return response


app.include_router(predictions.router, prefix="/predictions", tags=["experimental classification"])


@app.get("/health", response_model=HealthResponse, summary="Liveness check")
def health() -> HealthResponse:
    return HealthResponse()


@app.get(
    "/ready",
    response_model=ReadinessResponse,
    summary="Static checkpoint readiness check",
    description=(
        "Checks that the configured checkpoint and the photo gate are the exact files named in "
        "model.json (size and SHA-256, hashed once per file version). The mock server reports "
        "its mode without inspecting any checkpoints."
    ),
)
def readiness(
    response: Response,
    predictor: Annotated[Predictor, Depends(predictions.get_predictor)],
) -> ReadinessResponse:
    simulated = predictor.mode == "mock"
    checkpoint_present = not simulated and _is_exact(
        lambda: settings.resolved_model_path, verify_checkpoint_file
    )
    gate_present = not simulated and _is_exact(photo_gate_path, verify_photo_gate_file)
    ready = simulated or (checkpoint_present and gate_present)
    if not ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return ReadinessResponse(
        status="ready" if ready else "not_ready",
        mode=predictor.mode,
        model_version=predictor.model_version,
        pid=os.getpid(),
        min_prediction_confidence=settings.min_prediction_confidence,
        model_checkpoint_present=checkpoint_present,
        photo_gate_present=gate_present,
        classifier_sha256=CHECKPOINT_SHA256 if checkpoint_present else None,
        gate_sha256=PHOTO_GATE.sha256 if gate_present and PHOTO_GATE else None,
    )


def _is_exact(resolve: Callable[[], Path | None], verify: Callable[[Path], None]) -> bool:
    """Return false if finding, inspecting or reading the configured file fails."""
    try:
        path = resolve()
        if path is None or not path.is_file():
            return False
        stat = path.stat()
        return _verified(
            path, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_ino, verify
        )
    except (OSError, ValueError):
        return False


@lru_cache(maxsize=8)
def _verified(
    path: Path, size: int, mtime_ns: int, ctime_ns: int, inode: int, verify: Callable[[Path], None]
) -> bool:
    verify(path)
    return True
