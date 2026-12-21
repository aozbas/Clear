import math
from collections.abc import Mapping
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from ml.manifest import LABELS as MODEL_CATEGORY_LABELS

PredictionOutcome = Literal[
    "classification_available",
    "classifier_uncertain",
    "poor_image_quality",
    "unsupported_image",
]
PredictionMode = Literal["model", "mock"]
ResultType = Literal["experimental_classification", "simulated_classification"]

# Softmax outputs are float32 rounded through JSON, so exact equality is the wrong test.
CLASS_SCORE_SUM_TOLERANCE = 1e-3
CLASS_SCORE_MATCH_TOLERANCE = 1e-6


class ClassScoreError(ValueError):
    """Raised when an all-class score vector is malformed, incomplete, or inconsistent."""


def validated_class_scores(
    scores: Mapping[str, Any] | None,
    *,
    label: str | None,
    model_score: float | None,
) -> dict[str, float]:
    """Return the per-category score mapping only when it is complete and self-consistent.

    Every failure path raises, so a malformed or partial vector can never reach a client. The
    values are normalized uncalibrated model scores; they are not probabilities of disease, which
    is why nothing in this contract is named `probabilities`.
    """
    if not isinstance(scores, Mapping):
        raise ClassScoreError("Class scores must be an explicit label-to-score mapping.")
    if set(scores) != set(MODEL_CATEGORY_LABELS):
        raise ClassScoreError("Class scores must cover exactly the known model categories.")

    numeric: dict[str, float] = {}
    for category in MODEL_CATEGORY_LABELS:
        value = scores[category]
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ClassScoreError("Class scores must be numeric.")
        numeric_value = float(value)
        if not math.isfinite(numeric_value) or not 0.0 <= numeric_value <= 1.0:
            raise ClassScoreError("Class scores must be finite values between 0 and 1.")
        numeric[category] = numeric_value

    if abs(sum(numeric.values()) - 1.0) > CLASS_SCORE_SUM_TOLERANCE:
        raise ClassScoreError("Class scores must sum to approximately 1.")

    if label is None or model_score is None:
        raise ClassScoreError("Class scores require a displayed label and model score.")
    top_score = max(numeric.values())
    top_labels = {name for name, value in numeric.items() if value == top_score}
    if label not in top_labels:
        raise ClassScoreError("The displayed label must be the highest-scoring category.")
    if abs(top_score - model_score) > CLASS_SCORE_MATCH_TOLERANCE:
        raise ClassScoreError("The model score must equal the highest class score.")
    return numeric


class PredictorIdentity(BaseModel):
    mode: PredictionMode
    model_version: str

    @model_validator(mode="after")
    def validate_identity(self) -> "PredictorIdentity":
        version = self.model_version.strip()
        if self.mode == "mock":
            if self.model_version != "mock":
                raise ValueError("A simulated response must use the mock version.")
        elif not version or version.lower() == "mock":
            raise ValueError("A real response must identify its model.")
        return self


def result_type_for(mode: PredictionMode) -> ResultType:
    # Older clients check result_type but ignore mode. They must reject simulated replies.
    return "simulated_classification" if mode == "mock" else "experimental_classification"


class ExperimentalClassificationResponse(PredictorIdentity):
    """One transient research output; never a diagnosis or saved scan record."""

    result_type: ResultType = Field(default_factory=lambda data: result_type_for(data["mode"]))
    outcome: PredictionOutcome
    label: str | None = Field(
        description="Model category, present only when an experimental classification is shown."
    )
    model_score: float | None = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description="Uncalibrated top-class model score; not a probability of disease.",
    )
    class_scores: dict[str, float] | None = Field(
        default=None,
        description=(
            "Normalized uncalibrated model score for each known category, keyed by "
            "category. These are not calibrated probabilities of disease and not medical "
            "likelihoods. Null whenever the classifier abstains."
        ),
    )
    should_retry: bool
    message: str

    @model_validator(mode="after")
    def validate_outcome_fields(self) -> "ExperimentalClassificationResponse":
        if self.result_type != result_type_for(self.mode):
            raise ValueError("The result type must match the predictor mode.")
        classification_available = self.outcome == "classification_available"
        if classification_available:
            if self.label is None or self.model_score is None or self.should_retry:
                raise ValueError(
                    "A displayed classification requires a label, score, and no retry."
                )
            if self.label not in MODEL_CATEGORY_LABELS:
                raise ValueError("A displayed classification must name a known model category.")
            self.class_scores = validated_class_scores(
                self.class_scores, label=self.label, model_score=self.model_score
            )
            return self
        if self.label is not None or self.model_score is not None or not self.should_retry:
            raise ValueError("An abstention must omit the label and score and allow a retry.")
        if self.class_scores is not None:
            raise ValueError("An abstention must not expose per-category scores.")
        return self


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"


class ReadinessResponse(PredictorIdentity):
    status: Literal["ready", "not_ready"]
    model_checkpoint_present: bool
    photo_gate_present: bool
    classifier_sha256: str | None
    gate_sha256: str | None
    pid: int
    min_prediction_confidence: float
