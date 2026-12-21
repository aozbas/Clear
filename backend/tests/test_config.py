import unittest

from pydantic import ValidationError

from backend.app.config import Settings
from ml.manifest import CHECKPOINT_FILE, MIN_DISPLAY_SCORE, MODEL_ID


class SettingsTests(unittest.TestCase):
    def test_defaults_come_from_model_json(self) -> None:
        configured = Settings(_env_file=None)

        self.assertEqual(configured.model_version, MODEL_ID)
        self.assertEqual(configured.min_prediction_confidence, MIN_DISPLAY_SCORE)
        self.assertEqual(configured.resolved_model_path.name, CHECKPOINT_FILE)

    def test_a_relative_model_path_is_resolved_from_the_project_root(self) -> None:
        configured = Settings(_env_file=None, model_path="somewhere/model.pt")

        self.assertTrue(configured.resolved_model_path.is_absolute())
        self.assertEqual(configured.resolved_model_path.name, "model.pt")

    def test_rejects_wildcard_cors_origin(self) -> None:
        with self.assertRaises(ValidationError):
            Settings(_env_file=None, cors_origins="*")

    def test_real_model_version_cannot_be_blank_or_simulated(self) -> None:
        for value in ("", "  ", "\n\t", "mock", " MOcK "):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                Settings(_env_file=None, model_version=value)

    def test_rejects_wildcard_allowed_host(self) -> None:
        with self.assertRaises(ValidationError):
            Settings(_env_file=None, allowed_hosts="*")

    def test_parses_explicit_origin_and_host_lists(self) -> None:
        configured = Settings(
            _env_file=None,
            cors_origins="https://demo.example, https://preview.example",
            allowed_hosts="api.example,preview-api.example",
        )

        self.assertEqual(
            configured.parsed_cors_origins,
            ["https://demo.example", "https://preview.example"],
        )
        self.assertEqual(
            configured.parsed_allowed_hosts,
            ["api.example", "preview-api.example"],
        )


if __name__ == "__main__":
    unittest.main()
