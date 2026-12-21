"""Run the Clear API with scripted predictions and no model weights.

Uploads pass through the usual image checks. Each accepted upload advances the response
sequence. The simulated scores are independent of the image content.

Usage: python -m backend.mock_server --host 192.168.1.42
Set MOCK_OUTCOME to nevus, uncertain, unsupported, seborrheic_keratosis, melanoma or
basal_cell_carcinoma to repeat one response. The default is cycle.
MOCK_DELAY_SECONDS controls simulated latency (default 1.5 seconds).
"""

from __future__ import annotations

import argparse
import itertools
import os
import time
from typing import Any

from PIL import Image

from ml.manifest import LABELS


def _classification(scores: dict[str, float]) -> dict[str, Any]:
    label = max(scores, key=scores.__getitem__)
    return {
        "label": label,
        "confidence": scores[label],
        "class_scores": scores,
        "input_supported": True,
    }


def _example(top: str, top_score: float) -> dict[str, Any]:
    rest = (1.0 - top_score) / (len(LABELS) - 1)
    return _classification({label: (top_score if label == top else rest) for label in LABELS})


# The uncertain response exercises the API's display threshold.
ANSWERS: dict[str, dict[str, Any]] = {
    # Distinct low scores exercise ranking even when displayed percentages round to a tie.
    "nevus": _classification(
        {
            "actinic_keratosis": 0.009,
            "basal_cell_carcinoma": 0.006,
            "melanoma": 0.003,
            "nevus": 0.97,
            "squamous_cell_carcinoma": 0.001,
            "seborrheic_keratosis": 0.011,
        }
    ),
    "uncertain": _example("melanoma", 0.35),
    "unsupported": {
        "label": None,
        "confidence": None,
        "class_scores": None,
        "input_supported": False,
    },
    "seborrheic_keratosis": _example("seborrheic_keratosis", 0.74),
    "melanoma": _example("melanoma", 0.67),
    "basal_cell_carcinoma": _example("basal_cell_carcinoma", 0.91),
}
CYCLE = (
    "nevus",
    "uncertain",
    "unsupported",
    "seborrheic_keratosis",
    "melanoma",
    "basal_cell_carcinoma",
)

_next_in_cycle = itertools.cycle(CYCLE)


def mock_predictor(_image: Image.Image) -> dict[str, Any]:
    time.sleep(float(os.environ.get("MOCK_DELAY_SECONDS", "1.5")))
    chosen = os.environ.get("MOCK_OUTCOME", "cycle")
    key = next(_next_in_cycle) if chosen == "cycle" else chosen
    if key not in ANSWERS:
        raise RuntimeError(f"Unknown MOCK_OUTCOME: {key}")
    return dict(ANSWERS[key])


async def get_mock_predictor():
    # Imported here so the CLI can set the LAN host before loading API settings.
    from backend.app.services.inference import Predictor

    return Predictor("mock", mock_predictor)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args(argv)

    # The API reads its allowed hosts when it is first imported, so set them before importing it.
    hosts = {"localhost", "127.0.0.1", "testserver"}
    if args.host != "0.0.0.0":
        hosts.add(args.host)
    os.environ["ALLOWED_HOSTS"] = ",".join(sorted(hosts))

    import uvicorn

    from backend.app.main import app
    from backend.app.routers import predictions

    app.dependency_overrides[predictions.get_predictor] = get_mock_predictor
    print(f"Clear mock API at http://{args.host}:{args.port}. Press Ctrl+C to stop.")
    uvicorn.run(app, host=args.host, port=args.port, access_log=False, server_header=False)


if __name__ == "__main__":
    main()
