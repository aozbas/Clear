import logging
from collections.abc import Mapping
from typing import Annotated, Any, NamedTuple

from fastapi import APIRouter, Depends, HTTPException, Request, status

from ..config import settings
from ..models.predictions import (
    ClassScoreError,
    ExperimentalClassificationResponse,
    PredictionOutcome,
    validated_class_scores,
)
from ..services.image_validation import (
    ImageRequestError,
    ImageTooLargeError,
    MalformedImageError,
    PoorImageQualityError,
    UnsupportedImageTypeError,
    decode_image,
    read_image_body,
)
from ..services.inference import Predictor, predict_lesion
from ..services.prediction_runtime import (
    PredictionBusyError,
    PredictionCapacity,
    PredictionTimeoutError,
)

router = APIRouter()
logger = logging.getLogger(__name__)
prediction_capacity = PredictionCapacity(settings.max_concurrent_predictions)

RAW_IMAGE_REQUEST = {
    "requestBody": {
        "required": True,
        "content": {
            "image/jpeg": {"schema": {"type": "string", "format": "binary"}},
            "image/png": {"schema": {"type": "string", "format": "binary"}},
        },
    }
}


async def get_predictor() -> Predictor:
    return Predictor("model", predict_lesion)


class _ValidatedPrediction(NamedTuple):
    input_supported: bool
    label: str | None
    score: float | None
    class_scores: dict[str, float] | None


def _validated_prediction(result: Mapping[str, Any]) -> _ValidatedPrediction:
    input_supported = result.get("input_supported")
    if not isinstance(input_supported, bool):
        raise RuntimeError("Predictor returned an invalid supported-input decision")
    label = result.get("label")
    score = result.get("confidence")
    class_scores = result.get("class_scores")
    if not input_supported:
        if label is not None or score is not None or class_scores is not None:
            raise RuntimeError("An unsupported input must not expose a label, score, or vector")
        return _ValidatedPrediction(False, None, None, None)
    if not isinstance(label, str) or not label:
        raise RuntimeError("Predictor returned an invalid label")
    if not isinstance(score, (int, float)) or isinstance(score, bool):
        raise RuntimeError("Predictor returned an invalid score")
    numeric_score = float(score)
    if not 0.0 <= numeric_score <= 1.0:
        raise RuntimeError("Predictor returned an out-of-range score")
    try:
        validated_scores = validated_class_scores(
            class_scores, label=label, model_score=numeric_score
        )
    except ClassScoreError as exc:
        # Fail closed: a partial, inconsistent, or unlabeled vector is never repaired or dropped
        # silently, because either would misrepresent what the model actually produced.
        raise RuntimeError("Predictor returned an invalid class score vector") from exc
    return _ValidatedPrediction(True, label, numeric_score, validated_scores)


def _abstention(
    predictor: Predictor,
    outcome: PredictionOutcome,
    message: str,
) -> ExperimentalClassificationResponse:
    return ExperimentalClassificationResponse(
        outcome=outcome,
        label=None,
        model_score=None,
        should_retry=True,
        message=message,
        mode=predictor.mode,
        model_version=predictor.model_version,
    )


@router.post(
    "/demo",
    response_model=ExperimentalClassificationResponse,
    summary="Return one transient experimental outcome",
    description=(
        "Accepts one raw JPEG or PNG request body. Clear processes it transiently and returns "
        "one experimental classification or an explicit abstention without storing the image or "
        "result. This is not a diagnosis."
    ),
    openapi_extra=RAW_IMAGE_REQUEST,
)
async def create_demo_prediction(
    request: Request,
    predictor: Annotated[Predictor, Depends(get_predictor)],
) -> ExperimentalClassificationResponse:
    try:
        image_bytes, expected_format = await read_image_body(
            request, max_bytes=settings.max_upload_bytes
        )

        def classify(body: bytes) -> Mapping[str, Any]:
            with decode_image(
                body, expected_format=expected_format, max_pixels=settings.max_image_pixels
            ) as image:
                return predictor.classify(image)

        raw_result = await prediction_capacity.run(
            classify,
            image_bytes,
            queue_timeout_seconds=settings.prediction_queue_timeout_seconds,
            prediction_timeout_seconds=settings.prediction_timeout_seconds,
        )
        prediction = _validated_prediction(raw_result)
    except PoorImageQualityError:
        return _abstention(
            predictor,
            "poor_image_quality",
            (
                "No result is shown because the image does not contain enough visible detail. "
                "Try a clear, close-up photo of one visible skin spot."
            ),
        )
    except ImageTooLargeError as exc:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=str(exc)) from exc
    except (UnsupportedImageTypeError, MalformedImageError) as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail=str(exc)
        ) from exc
    except ImageRequestError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except PredictionBusyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The experimental classifier is busy. Try again shortly.",
            headers={"Retry-After": "2"},
        ) from exc
    except PredictionTimeoutError as exc:
        logger.warning("Experimental classification timed out")
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="The experimental classification timed out. Try again.",
        ) from exc
    except (FileNotFoundError, ImportError) as exc:
        logger.error("Prediction model or dependency is unavailable")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The experimental classifier is unavailable.",
        ) from exc
    except Exception as exc:
        logger.error("Experimental classification request failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The experimental classification could not be completed.",
        ) from exc

    if not prediction.input_supported:
        return _abstention(
            predictor,
            "unsupported_image",
            (
                "No result is shown because this image does not match the photo types evaluated "
                "for this experiment. Try a clear, close-up photo of one visible skin spot."
            ),
        )

    if prediction.label is None or prediction.score is None or prediction.class_scores is None:
        raise RuntimeError("A supported input is missing its experimental classification")

    if prediction.score < settings.min_prediction_confidence:
        # An abstention carries no per-category scores, so the categories the model was weighing
        # stay hidden rather than leaking through the vector.
        return _abstention(
            predictor,
            "classifier_uncertain",
            (
                "No result is shown because the experimental classifier was uncertain. "
                "Try a clear, close-up photo of one visible skin spot."
            ),
        )

    return ExperimentalClassificationResponse(
        outcome="classification_available",
        label=prediction.label,
        model_score=prediction.score,
        class_scores=prediction.class_scores,
        should_retry=False,
        message=(
            "Simulated result. No model was run."
            if predictor.mode == "mock"
            else "Experimental result only. The Clear backend does not save the image or result."
        ),
        mode=predictor.mode,
        model_version=predictor.model_version,
    )
