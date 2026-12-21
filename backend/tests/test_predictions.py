import asyncio
import base64
import os
import sys
import tempfile
import threading
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import Mock, patch

from httpx import ASGITransport, AsyncClient
from PIL import Image, ImageDraw
from pydantic import ValidationError

from backend.app.config import settings
from backend.app.main import app
from backend.app.models import predictions as models
from backend.app.routers import predictions
from backend.app.services.inference import Predictor
from backend.app.services.prediction_runtime import PredictionCapacity
from ml.manifest import CHECKPOINT_SHA256, LABELS, MODEL_ID, PHOTO_GATE

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def png_fixture(
    *,
    size: tuple[int, int] = (128, 128),
    color: tuple[int, int, int] | None = None,
) -> bytes:
    image = Image.new("RGB", size, color=color or (90, 90, 90))
    if color is None:
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 0, size[0] // 2, size[1]), fill=(60, 80, 100))
        draw.ellipse((size[0] // 3, size[1] // 3, size[0] - 8, size[1] - 8), fill=(180, 130, 90))
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def detail_outside_center_fixture() -> bytes:
    """Black with a checkerboard at the far left: fine as a whole, blank where the model looks."""
    image = Image.new("RGB", (600, 200), (0, 0, 0))
    draw = ImageDraw.Draw(image)
    for x in range(0, 150, 10):
        for y in range(0, 200, 10):
            if (x // 10 + y // 10) % 2:
                draw.rectangle((x, y, x + 9, y + 9), fill=(230, 230, 230))
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def sixteen_bit_gray_fixture() -> bytes:
    image = Image.new("I;16", (128, 128))
    image.putdata([(x * 512 + y * 8) % 65536 for y in range(128) for x in range(128)])
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


NEVUS_CLASS_SCORES = {
    "actinic_keratosis": 0.02,
    "basal_cell_carcinoma": 0.02,
    "melanoma": 0.02,
    "nevus": 0.90,
    "squamous_cell_carcinoma": 0.02,
    "seborrheic_keratosis": 0.02,
}
UNCERTAIN_CLASS_SCORES = {
    "actinic_keratosis": 0.14,
    "basal_cell_carcinoma": 0.14,
    "melanoma": 0.30,
    "nevus": 0.14,
    "squamous_cell_carcinoma": 0.14,
    "seborrheic_keratosis": 0.14,
}


def fake_predictor(_: Image.Image) -> dict[str, object]:
    return {
        "label": "nevus",
        "confidence": 0.90,
        "class_scores": dict(NEVUS_CLASS_SCORES),
        "input_supported": True,
    }


class PublicApiTests(unittest.IsolatedAsyncioTestCase):
    def use_predictor(self, classify) -> None:
        app.dependency_overrides[predictions.get_predictor] = lambda: Predictor("model", classify)

    async def asyncSetUp(self) -> None:
        self.use_predictor(fake_predictor)
        self.client = AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://testserver",
        )

    async def asyncTearDown(self) -> None:
        app.dependency_overrides.clear()
        await self.client.aclose()

    async def post_image(
        self,
        body: bytes | None = None,
        content_type: str = "image/png",
    ):
        return await self.client.post(
            "/predictions/demo",
            content=body if body is not None else png_fixture(),
            headers={"Content-Type": content_type},
        )

    async def test_api_and_fake_request_do_not_import_torch_or_the_model_code(self) -> None:
        response = await self.post_image()

        self.assertEqual(response.status_code, 200)
        forbidden = ("torch", "torchvision", "ml.infer", "ml.classifier", "ml.preprocessing")
        for name in sys.modules:
            self.assertFalse(
                any(name == module or name.startswith(module + ".") for module in forbidden),
                f"{name} was imported by the API-only path",
            )

    async def test_demo_returns_only_one_transient_experimental_result(self) -> None:
        response = await self.post_image()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(
            response.headers["strict-transport-security"],
            "max-age=31536000",
        )
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        self.assertEqual(response.headers["x-frame-options"], "DENY")
        self.assertEqual(
            response.json(),
            {
                "result_type": "experimental_classification",
                "outcome": "classification_available",
                "label": "nevus",
                "model_score": 0.9,
                "class_scores": NEVUS_CLASS_SCORES,
                "should_retry": False,
                "message": (
                    "Experimental result only. The Clear backend does not save the image or result."
                ),
                "model_version": settings.model_version,
                "mode": "model",
            },
        )

    async def test_low_score_hides_the_category_and_score(self) -> None:
        self.use_predictor(
            lambda _: {
                "label": "melanoma",
                "confidence": 0.30,
                "class_scores": dict(UNCERTAIN_CLASS_SCORES),
                "input_supported": True,
            }
        )

        response = await self.post_image()

        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["label"])
        self.assertIsNone(response.json()["model_score"])
        self.assertTrue(response.json()["should_retry"])
        self.assertEqual(response.json()["outcome"], "classifier_uncertain")
        self.assertNotIn("stored", response.json())

    async def test_every_abstention_redacts_the_class_score_vector(self) -> None:
        abstentions = {
            "classifier_uncertain": {
                "label": "melanoma",
                "confidence": 0.30,
                "class_scores": dict(UNCERTAIN_CLASS_SCORES),
                "input_supported": True,
            },
            "unsupported_image": {
                "label": None,
                "confidence": None,
                "class_scores": None,
                "input_supported": False,
            },
        }
        for outcome, result in abstentions.items():
            with self.subTest(outcome=outcome):
                self.use_predictor(Mock(return_value=result))

                response = await self.post_image()

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["outcome"], outcome)
                self.assertIsNone(response.json()["class_scores"])
                for category in models.MODEL_CATEGORY_LABELS:
                    self.assertNotIn(category, response.text)

        self.use_predictor(fake_predictor)
        quality = await self.post_image(body=png_fixture(color=(0, 0, 0)))

        self.assertEqual(quality.json()["outcome"], "poor_image_quality")
        self.assertIsNone(quality.json()["class_scores"])

    async def test_class_scores_cover_exactly_the_six_known_categories(self) -> None:
        response = await self.post_image()

        class_scores = response.json()["class_scores"]

        self.assertEqual(set(class_scores), set(models.MODEL_CATEGORY_LABELS))
        self.assertEqual(len(class_scores), 6)
        self.assertAlmostEqual(sum(class_scores.values()), 1.0, places=3)
        self.assertTrue(all(0.0 <= value <= 1.0 for value in class_scores.values()))
        self.assertNotIn("probabilit", response.text.lower())

    async def test_top_class_score_must_agree_with_the_label_and_model_score(self) -> None:
        disagreements = {
            "label_is_not_the_top_class": {
                "label": "melanoma",
                "confidence": 0.90,
                "class_scores": dict(NEVUS_CLASS_SCORES),
            },
            "model_score_is_not_the_top_class_score": {
                "label": "nevus",
                "confidence": 0.75,
                "class_scores": dict(NEVUS_CLASS_SCORES),
            },
        }
        for name, result in disagreements.items():
            with self.subTest(name=name):
                await self.assert_predictor_fails_closed(result)

    async def test_malformed_or_incomplete_class_scores_fail_closed(self) -> None:
        incomplete = {key: value for key, value in NEVUS_CLASS_SCORES.items() if key != "melanoma"}
        renamed = {**incomplete, "unknown_category": 0.02}
        malformed_vectors = {
            "missing": None,
            "unlabeled_array": list(NEVUS_CLASS_SCORES.values()),
            "incomplete": incomplete,
            "unknown_label": renamed,
            "non_numeric": {**NEVUS_CLASS_SCORES, "melanoma": "0.02"},
            "out_of_range": {**NEVUS_CLASS_SCORES, "melanoma": -0.02},
            "not_finite": {**NEVUS_CLASS_SCORES, "melanoma": float("nan")},
            "does_not_sum_to_one": {**NEVUS_CLASS_SCORES, "melanoma": 0.40},
        }
        for name, vector in malformed_vectors.items():
            with self.subTest(name=name):
                await self.assert_predictor_fails_closed(
                    {"label": "nevus", "confidence": 0.90, "class_scores": vector}
                )

    async def assert_predictor_fails_closed(self, result: dict[str, object]) -> None:
        self.use_predictor(
            lambda _: {
                **result,
                "input_supported": True,
            }
        )

        response = await self.post_image()

        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.json()["detail"],
            "The experimental classification could not be completed.",
        )

    async def test_backend_category_list_comes_from_model_json(self) -> None:
        self.assertEqual(models.MODEL_CATEGORY_LABELS, LABELS)
        self.assertEqual(settings.model_version, MODEL_ID)

    async def test_unsupported_image_hides_the_category_and_internal_gate_score(self) -> None:
        self.use_predictor(
            lambda _: {
                "label": None,
                "confidence": None,
                "input_supported": False,
            }
        )

        response = await self.post_image()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["outcome"], "unsupported_image")
        self.assertIn("could not classify this photo", response.json()["message"])
        self.assertIsNone(response.json()["label"])
        self.assertIsNone(response.json()["model_score"])
        self.assertTrue(response.json()["should_retry"])
        self.assertNotIn("threshold", response.text.lower())
        self.assertNotIn("gate", response.text.lower())

    async def test_inconsistent_predictor_results_fail_closed(self) -> None:
        invalid_results = (
            {"label": "nevus", "confidence": 0.9},
            {"label": "nevus", "confidence": 0.9, "input_supported": True},
            {"label": "nevus", "confidence": 0.9, "input_supported": False},
        )
        for result in invalid_results:
            with self.subTest(result=result):
                self.use_predictor(Mock(return_value=result))

                response = await self.post_image()

                self.assertEqual(response.status_code, 500)
                self.assertEqual(
                    response.json()["detail"],
                    "The experimental classification could not be completed.",
                )

    async def test_poor_quality_images_abstain_without_prediction(self) -> None:
        fixtures = {
            "too_small": png_fixture(size=(32, 128)),
            "black": png_fixture(color=(0, 0, 0)),
            "white": png_fixture(color=(255, 255, 255)),
            "uniform": png_fixture(color=(120, 120, 120)),
            "blank_center": detail_outside_center_fixture(),
        }
        for name, body in fixtures.items():
            with self.subTest(name=name):
                predictor = Mock(return_value={"label": "nevus", "confidence": 0.90})
                self.use_predictor(predictor)

                response = await self.post_image(body=body)

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["outcome"], "poor_image_quality")
                self.assertIsNone(response.json()["label"])
                self.assertIsNone(response.json()["model_score"])
                self.assertTrue(response.json()["should_retry"])
                predictor.assert_not_called()

    async def test_a_sixteen_bit_gray_photo_is_read_not_refused(self) -> None:
        predictor = Mock(side_effect=fake_predictor)
        self.use_predictor(predictor)

        response = await self.post_image(body=sixteen_bit_gray_fixture())

        self.assertEqual(response.status_code, 200)
        self.assertNotEqual(response.json()["outcome"], "poor_image_quality")
        predictor.assert_called_once()

    async def test_rejects_partly_or_fully_transparent_pixels_before_prediction(self) -> None:
        predictor = Mock(side_effect=fake_predictor)
        self.use_predictor(predictor)
        with Image.open(BytesIO(png_fixture())) as source:
            for mode in ("RGBA", "LA", "P", "RGB"):
                with self.subTest(mode=mode):
                    image = source.convert(mode)
                    if mode == "RGBA":
                        image.putalpha(0)
                    elif mode == "LA":
                        image.putpixel((0, 0), (100, 200))
                    else:
                        image.info["transparency"] = image.getpixel((0, 0))
                    encoded = BytesIO()
                    image.save(encoded, "PNG")
                    response = await self.post_image(encoded.getvalue())
                    self.assertEqual(response.status_code, 415)
                    self.assertIn("without transparency", response.json()["detail"])
        predictor.assert_not_called()

    async def test_png_missing_end_or_with_invalid_crc_never_reaches_predictor(self) -> None:
        predictor = Mock(side_effect=fake_predictor)
        self.use_predictor(predictor)
        photo = png_fixture()
        for offset in (12, 4, 1, 0):
            with self.subTest(offset=offset):
                if offset == 0:
                    # Corrupt the IDAT checksum while leaving all pixels decodable.
                    body = photo[:-13] + bytes([photo[-13] ^ 1]) + photo[-12:]
                else:
                    body = photo[:-offset]
                response = await self.post_image(body)
                self.assertEqual(response.status_code, 415)
        predictor.assert_not_called()

    async def test_api_passes_validated_rgb_directly_to_the_model_adapter(self) -> None:
        app.dependency_overrides.clear()
        adapter = Mock()
        adapter.predict_rgb.side_effect = lambda image, model_path: fake_predictor(image)
        with patch.dict(sys.modules, {"ml.infer": adapter}):
            for fmt, mime in (("PNG", "image/png"), ("JPEG", "image/jpeg")):
                with self.subTest(fmt=fmt):
                    encoded = BytesIO()
                    with Image.open(BytesIO(png_fixture())) as source:
                        source.convert("RGBA" if fmt == "PNG" else "RGB").save(encoded, fmt)
                    response = await self.post_image(encoded.getvalue(), mime)
                    self.assertEqual(response.status_code, 200)
                    image = adapter.predict_rgb.call_args.args[0]
                    self.assertEqual(
                        adapter.predict_rgb.call_args.kwargs["model_path"],
                        settings.resolved_model_path,
                    )
                    self.assertEqual(image.mode, "RGB")
                    self.assertEqual(image.size, (128, 128))
        self.assertEqual(adapter.predict_rgb.call_count, 2)
        adapter.predict.assert_not_called()

    async def test_missing_import_only_matters_after_successful_validation(self) -> None:
        app.dependency_overrides.clear()
        with patch.dict(sys.modules, {"ml.infer": None}):
            bad_type = await self.post_image(content_type="image/heic")
            malformed = await self.post_image(body=b"broken")
            poor = await self.post_image(body=png_fixture(color=(0, 0, 0)))
            valid = await self.post_image()
        self.assertEqual(bad_type.status_code, 415)
        self.assertEqual(malformed.status_code, 415)
        self.assertEqual(poor.json()["outcome"], "poor_image_quality")
        self.assertEqual(valid.status_code, 503)
        self.assertEqual(valid.json()["detail"], "The experimental classifier is unavailable.")
        for response in (bad_type, malformed, poor, valid):
            self.assertEqual(response.headers["cache-control"], "no-store")

    async def test_decode_occupies_capacity_without_blocking_health_or_other_requests(self) -> None:
        entered = threading.Event()
        release = threading.Event()
        threads = []
        original = predictions.decode_image

        def blocked(*args, **kwargs):
            threads.append(threading.get_ident())
            entered.set()
            release.wait(timeout=3)
            return original(*args, **kwargs)

        with (
            patch.object(predictions, "decode_image", side_effect=blocked),
            patch.object(predictions, "prediction_capacity", PredictionCapacity(1)),
            patch.object(settings, "prediction_queue_timeout_seconds", 0.02),
        ):
            request = asyncio.create_task(self.post_image())
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 1))
                self.assertNotEqual(threads[0], threading.get_ident())
                self.assertEqual((await self.client.get("/health")).status_code, 200)
                self.assertEqual((await self.post_image()).status_code, 503)
                self.assertEqual(len(threads), 1)
            finally:
                release.set()
                response = await request
            self.assertEqual(response.status_code, 200)

    async def test_legacy_persistence_routes_are_not_exposed(self) -> None:
        scans = await self.client.get("/scans")
        saved_prediction = await self.client.post(
            "/predictions", content=png_fixture(), headers={"Content-Type": "image/png"}
        )

        self.assertEqual(scans.status_code, 404)
        self.assertEqual(saved_prediction.status_code, 404)
        self.assertEqual(scans.headers["cache-control"], "no-store")

    async def test_rejects_unsupported_declared_type_before_prediction(self) -> None:
        predictor = Mock(return_value={"label": "nevus", "confidence": 0.90})
        self.use_predictor(predictor)

        response = await self.post_image(content_type="image/heic")

        self.assertEqual(response.status_code, 415)
        self.assertEqual(response.json()["detail"], "Submit a JPEG or PNG image.")
        predictor.assert_not_called()

    async def test_rejects_type_mismatch_and_malformed_image(self) -> None:
        mismatch = await self.post_image(body=PNG_1X1, content_type="image/jpeg")
        malformed = await self.post_image(body=b"not-an-image")

        self.assertEqual(mismatch.status_code, 415)
        self.assertIn("do not match", mismatch.json()["detail"])
        self.assertEqual(malformed.status_code, 415)
        self.assertEqual(malformed.json()["detail"], "The image is malformed or incomplete.")

    async def test_rejects_oversize_body_without_prediction(self) -> None:
        predictor = Mock(return_value={"label": "nevus", "confidence": 0.90})
        self.use_predictor(predictor)
        with patch.object(settings, "max_upload_bytes", 8):
            response = await self.post_image()

        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["detail"], "The image exceeds the upload size limit.")
        predictor.assert_not_called()

    async def test_pillow_warning_limit_is_enforced_even_if_warnings_are_ignored(self) -> None:
        import warnings

        predictor = Mock()
        self.use_predictor(predictor)
        with warnings.catch_warnings(), patch.object(Image, "MAX_IMAGE_PIXELS", 12_000):
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            response = await self.post_image()
        self.assertEqual(response.status_code, 413)
        predictor.assert_not_called()

    async def test_rejects_image_over_pixel_limit_without_prediction(self) -> None:
        predictor = Mock(return_value={"label": "nevus", "confidence": 0.90})
        self.use_predictor(predictor)
        with patch.object(settings, "max_image_pixels", 0):
            response = await self.post_image()

        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["detail"], "The image exceeds the pixel limit.")
        predictor.assert_not_called()

    async def test_model_failure_returns_stable_error_without_internal_detail(self) -> None:
        def unavailable(_: Image.Image):
            raise FileNotFoundError("C:/private/checkpoints/model.pt")

        self.use_predictor(unavailable)
        response = await self.post_image()

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"], "The experimental classifier is unavailable.")
        self.assertNotIn("private", response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")

    async def test_health_is_live_and_readiness_does_not_load_a_model(self) -> None:
        health = await self.client.get("/health")
        with patch.object(settings, "model_path", "missing-test-checkpoint.pt"):
            ready = await self.client.get("/ready")

        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json(), {"status": "ok"})
        self.assertEqual(ready.status_code, 503)
        self.assertEqual(ready.json()["status"], "not_ready")
        self.assertFalse(ready.json()["model_checkpoint_present"])

    async def test_a_missing_photo_gate_is_not_ready(self) -> None:
        with patch("backend.app.main.photo_gate_path", return_value=Path("missing-gate.pt")):
            ready = await self.client.get("/ready")

        self.assertEqual(ready.status_code, 503)
        self.assertEqual(ready.json()["status"], "not_ready")
        self.assertFalse(ready.json()["photo_gate_present"])

    async def test_ready_identifies_the_verified_model_gate_and_process(self) -> None:
        with (
            patch.object(settings, "model_path", __file__),
            patch("backend.app.main.verify_checkpoint_file") as classifier,
            patch("backend.app.main.photo_gate_path", return_value=Path(__file__)),
            patch("backend.app.main.verify_photo_gate_file") as gate,
        ):
            ready = await self.client.get("/ready")
        classifier.assert_called_once()
        gate.assert_called_once()
        self.assertEqual(ready.status_code, 200)
        body = ready.json()
        self.assertEqual(body["model_version"], settings.model_version)
        self.assertEqual(body["mode"], "model")
        self.assertEqual(body["pid"], os.getpid())
        self.assertEqual(body["min_prediction_confidence"], settings.min_prediction_confidence)
        self.assertEqual(body["classifier_sha256"], CHECKPOINT_SHA256)
        self.assertEqual(body["gate_sha256"], PHOTO_GATE.sha256)

    async def test_unreadable_checkpoint_and_gate_are_retriable_unavailability(self) -> None:
        denial = PermissionError("private path")
        with (
            patch.object(settings, "model_path", __file__),
            patch("backend.app.main.verify_checkpoint_file", side_effect=[denial, None]),
            patch("backend.app.main.photo_gate_path", side_effect=[denial, Path(__file__)]),
            patch("backend.app.main.verify_photo_gate_file"),
        ):
            failed = await self.client.get("/ready")
            retry = await self.client.get("/ready")
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(failed.json()["status"], "not_ready")
        self.assertFalse(failed.json()["model_checkpoint_present"])
        self.assertFalse(failed.json()["photo_gate_present"])
        self.assertIsNone(failed.json()["classifier_sha256"])
        self.assertIsNone(failed.json()["gate_sha256"])
        self.assertNotIn("private", failed.text)
        self.assertEqual(failed.headers["cache-control"], "no-store")
        self.assertEqual(retry.status_code, 200)

    async def test_a_wrong_checkpoint_or_photo_gate_file_is_not_ready(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            wrong = Path(folder) / "wrong.pt"
            wrong.write_bytes(b"not the file model.json names")
            with patch.object(settings, "model_path", str(wrong)):
                checkpoint = (await self.client.get("/ready")).json()
            with patch("backend.app.main.photo_gate_path", return_value=wrong):
                gate = (await self.client.get("/ready")).json()

        self.assertFalse(checkpoint["model_checkpoint_present"])
        self.assertEqual(checkpoint["status"], "not_ready")
        self.assertFalse(gate["photo_gate_present"])
        self.assertEqual(gate["status"], "not_ready")

    async def test_openapi_documents_raw_images_and_stateless_response(self) -> None:
        response = await self.client.get("/openapi.json")

        operation = response.json()["paths"]["/predictions/demo"]["post"]
        content = operation["requestBody"]["content"]
        schema_name = operation["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        schemas = response.json()["components"]["schemas"]

        self.assertEqual(set(content), {"image/jpeg", "image/png"})
        self.assertTrue(schema_name.endswith("ExperimentalClassificationResponse"))
        self.assertNotIn("scan_id", str(schemas))
        self.assertNotIn("image_url", str(schemas))
        self.assertNotIn("stored", str(schemas))

    async def test_openapi_documents_class_scores_as_uncalibrated_and_never_as_probabilities(
        self,
    ) -> None:
        response = await self.client.get("/openapi.json")

        schema = response.json()["components"]["schemas"]["ExperimentalClassificationResponse"]
        field = schema["properties"]["class_scores"]

        self.assertIn("not calibrated probabilities of disease", field["description"])
        self.assertIn("Null whenever the classifier abstains", field["description"])
        self.assertNotIn("probabilities", str(schema["properties"].keys()))

    async def test_host_and_cors_defaults_are_narrow(self) -> None:
        untrusted_client = AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://untrusted.example",
        )
        try:
            untrusted = await untrusted_client.get("/health")
        finally:
            await untrusted_client.aclose()

        allowed = await self.client.options(
            "/predictions/demo",
            headers={
                "Origin": "http://localhost:8081",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type",
            },
        )
        blocked = await self.client.options(
            "/predictions/demo",
            headers={
                "Origin": "https://untrusted.example",
                "Access-Control-Request-Method": "POST",
            },
        )

        self.assertEqual(untrusted.status_code, 400)
        self.assertEqual(allowed.headers["access-control-allow-origin"], "http://localhost:8081")
        self.assertNotIn("access-control-allow-origin", blocked.headers)


class ClassScoreContractTests(unittest.TestCase):
    """The response model is the last gate, so it is exercised without the HTTP layer too."""

    def test_simulated_and_real_versions_are_distinct(self) -> None:
        for mode, version in (("mock", MODEL_ID), ("model", "mock"), ("model", " ")):
            with self.subTest(mode=mode, version=version), self.assertRaises(ValidationError):
                models.PredictorIdentity(mode=mode, model_version=version)

    def test_result_type_cannot_contradict_mode(self) -> None:
        for mode, version, result_type in (
            ("mock", "mock", "experimental_classification"),
            ("model", MODEL_ID, "simulated_classification"),
        ):
            with self.subTest(mode=mode), self.assertRaisesRegex(ValidationError, "result type"):
                models.ExperimentalClassificationResponse(
                    mode=mode,
                    model_version=version,
                    result_type=result_type,
                    outcome="classifier_uncertain",
                    label=None,
                    should_retry=True,
                    message="No result is shown.",
                )

    def test_an_abstention_may_not_carry_a_class_score_vector(self) -> None:
        with self.assertRaises(ValidationError):
            models.ExperimentalClassificationResponse(
                mode="model",
                outcome="classifier_uncertain",
                label=None,
                model_score=None,
                class_scores=dict(NEVUS_CLASS_SCORES),
                should_retry=True,
                message="No result is shown.",
                model_version="test",
            )

    def test_a_displayed_classification_requires_the_vector(self) -> None:
        with self.assertRaises(ValidationError):
            models.ExperimentalClassificationResponse(
                mode="model",
                outcome="classification_available",
                label="nevus",
                model_score=0.9,
                should_retry=False,
                message="Experimental result only.",
                model_version="test",
            )

    def test_validated_class_scores_accepts_a_consistent_vector(self) -> None:
        validated = models.validated_class_scores(
            dict(NEVUS_CLASS_SCORES), label="nevus", model_score=0.90
        )

        self.assertEqual(validated, NEVUS_CLASS_SCORES)

    def test_a_tie_is_valid_only_while_the_label_is_among_the_top_categories(self) -> None:
        tied = dict.fromkeys(models.MODEL_CATEGORY_LABELS, 1 / 6)
        outranked = {**tied, "nevus": 0.0, "melanoma": 2 / 6}

        self.assertEqual(
            models.validated_class_scores(tied, label="nevus", model_score=1 / 6),
            tied,
        )
        with self.assertRaises(models.ClassScoreError):
            models.validated_class_scores(outranked, label="nevus", model_score=0.0)


if __name__ == "__main__":
    unittest.main()
