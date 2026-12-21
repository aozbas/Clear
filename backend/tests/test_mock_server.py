import os
import sys
import unittest
from io import BytesIO
from unittest.mock import Mock, patch

from httpx import ASGITransport, AsyncClient
from PIL import Image, ImageDraw

from backend import mock_server
from backend.app.main import app
from backend.app.routers import predictions


def photo() -> bytes:
    image = Image.new("RGB", (128, 128), (90, 90, 90))
    ImageDraw.Draw(image).ellipse((30, 30, 100, 100), fill=(180, 130, 90))
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


class MockServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        app.dependency_overrides[predictions.get_predictor] = mock_server.get_mock_predictor
        self.client = AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")

    async def asyncTearDown(self) -> None:
        app.dependency_overrides.clear()
        await self.client.aclose()

    async def ask(self) -> dict:
        response = await self.client.post(
            "/predictions/demo", content=photo(), headers={"Content-Type": "image/png"}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["result_type"], "simulated_classification")
        self.assertEqual(response.json()["mode"], "mock")
        self.assertEqual(response.json()["model_version"], "mock")
        return response.json()

    async def test_cli_binds_the_mock_dependency(self) -> None:
        app.dependency_overrides.clear()
        server = Mock()
        with patch.dict(sys.modules, {"uvicorn": server}), patch.dict(os.environ):
            mock_server.main([])
            server.run.assert_called_once()
            self.assertIs(server.run.call_args.args[0], app)
            self.assertIs(
                app.dependency_overrides[predictions.get_predictor], mock_server.get_mock_predictor
            )

    async def test_mock_readiness_never_looks_for_model_files(self) -> None:
        with patch("backend.app.main._is_exact", side_effect=AssertionError):
            response = await self.client.get("/ready")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["mode"], "mock")
        self.assertEqual(data["model_version"], "mock")
        self.assertEqual(data["status"], "ready")
        self.assertEqual(data["pid"], os.getpid())
        self.assertFalse(data["model_checkpoint_present"])
        self.assertFalse(data["photo_gate_present"])
        self.assertIsNone(data["classifier_sha256"])
        self.assertIsNone(data["gate_sha256"])

    async def test_quality_abstention_keeps_mock_identity(self) -> None:
        buffer = BytesIO()
        Image.new("RGB", (128, 128)).save(buffer, "PNG")
        response = await self.client.post(
            "/predictions/demo", content=buffer.getvalue(), headers={"Content-Type": "image/png"}
        )
        self.assertEqual(response.json()["outcome"], "poor_image_quality")
        self.assertEqual(response.json()["result_type"], "simulated_classification")
        self.assertEqual(response.json()["mode"], "mock")
        self.assertEqual(response.json()["model_version"], "mock")

    async def test_default_cycle_returns_ranked_scores_then_abstains(self) -> None:
        with (
            patch.dict(os.environ, {"MOCK_DELAY_SECONDS": "0"}),
            patch.object(mock_server, "_next_in_cycle", iter(mock_server.CYCLE)),
        ):
            os.environ.pop("MOCK_OUTCOME", None)
            first = await self.ask()
            second = await self.ask()

        self.assertEqual(first["label"], "nevus")
        self.assertEqual(first["model_score"], 0.97)
        bars = sorted(first["class_scores"].items(), key=lambda item: -item[1])
        self.assertEqual(
            [(label, round(100 * score)) for label, score in bars],
            [
                ("nevus", 97),
                ("seborrheic_keratosis", 1),
                ("actinic_keratosis", 1),
                ("basal_cell_carcinoma", 1),
                ("melanoma", 0),
                ("squamous_cell_carcinoma", 0),
            ],
        )
        self.assertEqual(second["outcome"], "classifier_uncertain")
        self.assertIsNone(second["class_scores"])

    async def test_all_scripted_responses_match_the_api_contract(self) -> None:
        with patch.dict(os.environ, {"MOCK_DELAY_SECONDS": "0"}):
            outcomes = [(await self.ask())["outcome"] for _ in mock_server.CYCLE]

        self.assertEqual(
            set(outcomes),
            {"classification_available", "classifier_uncertain", "unsupported_image"},
        )

    async def test_a_fixed_outcome_repeats(self) -> None:
        with patch.dict(os.environ, {"MOCK_DELAY_SECONDS": "0", "MOCK_OUTCOME": "melanoma"}):
            first = await self.ask()
            second = await self.ask()

        self.assertEqual(first["label"], "melanoma")
        self.assertEqual(second["label"], "melanoma")

    async def test_scores_follow_the_model_json_labels_and_sum_to_one(self) -> None:
        with patch.dict(os.environ, {"MOCK_DELAY_SECONDS": "0", "MOCK_OUTCOME": "nevus"}):
            result = await self.ask()

        self.assertEqual(list(result["class_scores"]), list(mock_server.LABELS))
        self.assertAlmostEqual(sum(result["class_scores"].values()), 1.0, places=6)

    async def test_an_unknown_outcome_is_an_error_not_a_guess(self) -> None:
        with patch.dict(os.environ, {"MOCK_DELAY_SECONDS": "0", "MOCK_OUTCOME": "nope"}):
            with self.assertRaises(RuntimeError):
                mock_server.mock_predictor(Image.new("RGB", (128, 128)))


if __name__ == "__main__":
    unittest.main()
