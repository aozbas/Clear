import asyncio
import logging
from collections.abc import Callable, Mapping
from typing import Any

PredictionCallable = Callable[[bytes], Mapping[str, Any]]
logger = logging.getLogger(__name__)


class PredictionBusyError(RuntimeError):
    """Raised when no prediction worker becomes available before the queue timeout."""


class PredictionTimeoutError(RuntimeError):
    """Raised when the predictor does not finish within the request deadline."""


class PredictionCapacity:
    def __init__(self, maximum: int) -> None:
        self._semaphore = asyncio.Semaphore(maximum)

    async def run(
        self,
        predictor: PredictionCallable,
        image_bytes: bytes,
        *,
        queue_timeout_seconds: float,
        prediction_timeout_seconds: float,
    ) -> Mapping[str, Any]:
        try:
            await asyncio.wait_for(self._semaphore.acquire(), timeout=queue_timeout_seconds)
        except TimeoutError as exc:
            raise PredictionBusyError("Prediction capacity is busy.") from exc

        loop = asyncio.get_running_loop()
        try:
            prediction = loop.run_in_executor(None, predictor, image_bytes)
        except Exception:
            self._semaphore.release()
            raise
        try:
            done, _ = await asyncio.wait({prediction}, timeout=prediction_timeout_seconds)
        except asyncio.CancelledError:
            prediction.add_done_callback(self._finish_abandoned)
            raise
        if not done:
            prediction.add_done_callback(self._finish_abandoned)
            raise PredictionTimeoutError("Prediction exceeded its deadline.")
        self._semaphore.release()
        return prediction.result()

    def _finish_abandoned(self, prediction: asyncio.Future) -> None:
        # A detached worker can still fail after a timeout or cancellation. Consume the
        # failure here so asyncio cannot print the exception text or its traceback.
        try:
            if not prediction.cancelled() and prediction.exception() is not None:
                logger.warning("Prediction worker failed after request ended")
        finally:
            self._semaphore.release()
