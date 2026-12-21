"""Thin wrapper around the ML inference layer."""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from PIL import Image

from ..config import settings
from ..models.predictions import PredictionMode


@dataclass(frozen=True)
class Predictor:
    """Keep the identity of a prediction tied to the function that produces it."""

    mode: PredictionMode
    classify: Callable[[Image.Image], Mapping[str, Any]]

    @property
    def model_version(self) -> str:
        return "mock" if self.mode == "mock" else settings.model_version


def predict_lesion(image: Image.Image) -> dict[str, Any]:
    # Import torch only in the bounded worker, after the image passed validation.
    from ml.infer import predict_rgb

    return predict_rgb(image, model_path=settings.resolved_model_path)
