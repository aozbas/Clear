"""Turns a model's raw outputs (logits) into the answer the API gives. Plain Python, no torch.

Two ways of deciding that a photo is not something the model can assess, set by `input_gate` in
model.json:
- "logsumexp": the model has one output per label. A photo is unsupported when the log-sum-exp of
  the logits is below the threshold (the placeholder model works this way).
- "unsupported_output": the model has one extra output at the end that means "unsupported". A photo
  is unsupported when the probability of that output is at or above the threshold.

An unsupported photo exposes no label, no score and no per-class scores. For a supported photo the
per-class scores always cover exactly the labels, sum to 1 and are uncalibrated model scores, not
chances of disease.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

METHODS = ("logsumexp", "unsupported_output")


def logsumexp(values: Sequence[float]) -> float:
    top = max(values)
    return top + math.log(sum(math.exp(value - top) for value in values))


def softmax(values: Sequence[float]) -> list[float]:
    top = max(values)
    exps = [math.exp(value - top) for value in values]
    total = sum(exps)
    return [value / total for value in exps]


def output_count(labels: Sequence[str], method: str) -> int:
    """How many outputs the model has: one per label, plus one for the "unsupported" gate."""
    if method not in METHODS:
        raise ValueError(f"Unknown input gate method: {method!r}")
    return len(labels) + (1 if method == "unsupported_output" else 0)


def unsupported_answer() -> dict[str, Any]:
    return {"label": None, "confidence": None, "class_scores": None, "input_supported": False}


def decide(
    logits: Sequence[float], labels: Sequence[str], *, method: str, threshold: float
) -> dict[str, Any]:
    """Return label, confidence, class_scores and input_supported for one photo."""
    expected = output_count(labels, method)
    if len(logits) != expected:
        raise ValueError(f"Expected {expected} logits for method {method!r}, got {len(logits)}.")
    if not all(math.isfinite(value) for value in logits):
        return unsupported_answer()  # a broken output must never show a result

    if method == "logsumexp":
        if logsumexp(logits) < threshold:
            return unsupported_answer()
        class_logits = list(logits)
    else:
        if softmax(logits)[-1] >= threshold:
            return unsupported_answer()
        class_logits = list(logits[:-1])

    scores = softmax(class_logits)
    best = max(range(len(labels)), key=scores.__getitem__)
    return {
        "label": labels[best],
        "confidence": scores[best],
        "class_scores": dict(zip(labels, scores, strict=True)),
        "input_supported": True,
    }
