"""Verify the local ZIP installer with synthetic model bytes and no ML dependencies."""

import hashlib
import io
import os
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from scripts import install_models as models

CLASSIFIER = "Clear/ml/models/classifier.pt"
FILTER = "Clear/ml/models/filter.pt"


class ModelSetupTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(redirect_stdout(io.StringIO()))
        self.errors = self.enterContext(redirect_stderr(io.StringIO()))
        self.enterContext(patch.dict(os.environ, Clear_DATA_DIR=str(self.root)))
        self.enterContext(
            patch.multiple(
                models.manifest,
                ML_DIR=self.root / "ml",
                CHECKPOINT_FILE="classifier.pt",
                CHECKPOINT_BYTES=5,
                CHECKPOINT_SHA256=hashlib.sha256(b"first").hexdigest(),
                PHOTO_GATE=models.manifest.PHOTO_GATE._replace(
                    file="filter.pt", bytes=6, sha256=hashlib.sha256(b"second").hexdigest()
                ),
            )
        )
        self.classifier = self.root / "models" / "classifier.pt"
        self.gate = self.root / "models" / "filter.pt"
        self.package = self.root / "Clear release.zip"
        config = SimpleNamespace(
            settings=SimpleNamespace(resolved_model_path=self.classifier, model_path="")
        )
        self.enterContext(patch.dict(sys.modules, {"backend.app.config": config}))

    def make_package(self, *entries):
        with ZipFile(self.package, "w", compression=ZIP_DEFLATED) as package:
            for name, data in entries or [(CLASSIFIER, b"first"), (FILTER, b"second")]:
                package.writestr(name, data)

    def install(self):
        models.ensure_models(
            models.manifest.default_checkpoint_path(), custom=False, archive=self.package
        )

    def test_extracts_only_the_two_expected_weights_and_reuses_them(self):
        self.make_package(
            (CLASSIFIER, b"first"),
            (FILTER, b"second"),
            ("Clear/ml/models/extra.pt", b"ignore"),
            ("Clear/ml/models/../../../outside", b"ignore"),
            ("Clear/Start-Clear.cmd", b"ignore"),
        )
        self.assertEqual(models.main(["--archive", str(self.package)]), 0)
        self.assertEqual(self.classifier.read_bytes(), b"first")
        self.assertEqual(self.gate.read_bytes(), b"second")
        self.assertEqual(
            set(self.root.rglob("*")),
            {self.package, self.classifier.parent, self.classifier, self.gate},
        )
        with patch.object(models, "ZipFile", side_effect=AssertionError):
            self.assertEqual(models.main([]), 0)
            self.install()

    def test_source_checkout_without_archive_has_recovery_steps_and_writes_nothing(self):
        self.assertEqual(models.main([]), 1)
        self.assertIn("README.md", self.errors.getvalue())
        self.assertIn("scripts/install_models.py --archive", self.errors.getvalue())
        self.assertIn("Clear-1.0.0.zip", self.errors.getvalue())
        self.assertEqual(list(self.root.iterdir()), [])

    def test_existing_manual_file_is_kept_and_only_missing_model_installed(self):
        local = self.root / "ml" / "models" / "classifier.pt"
        local.parent.mkdir(parents=True)
        local.write_bytes(b"first")
        self.make_package((FILTER, b"second"))
        self.install()
        self.assertEqual(local.read_bytes(), b"first")
        self.assertFalse(self.classifier.exists())
        self.assertEqual(self.gate.read_bytes(), b"second")

    def test_existing_data_directories_still_work_after_rename(self):
        project = self.root / "project"
        key = "Clear_DATA_DIR"
        with (
            patch.object(models.manifest, "REPO_DIR", project),
            patch.dict(os.environ, {key.upper(): str(self.root)}, clear=True),
        ):
            self.assertEqual(models.manifest.data_dir(), self.root)
            os.environ[key] = str(project)
            self.assertEqual(models.manifest.data_dir(), project)
            os.environ.pop(key)
            os.environ.pop(key.upper(), None)
            legacy = self.root / ("Clear".upper() + "-data")
            legacy.mkdir()
            preferred = self.root / "Clear-data"
            self.assertTrue(models.manifest.data_dir().samefile(legacy))
            preferred.mkdir(exist_ok=True)
            self.assertEqual(models.manifest.data_dir(), preferred)

    def test_windows_cache_is_shared_but_existing_and_explicit_locations_win(self):
        project = self.root / "project"
        local = self.root / "Local App Data"
        cache = local / "Clear" / "models"
        with (
            patch.object(models.manifest, "REPO_DIR", project),
            patch.dict(os.environ, Clear_DATA_DIR="", LOCALAPPDATA=str(local)),
        ):
            self.make_package()
            self.install()
            self.assertEqual((cache / "classifier.pt").read_bytes(), b"first")
            self.assertEqual((cache / "filter.pt").read_bytes(), b"second")
            local_copy = self.root / "Clear-data" / "models" / "classifier.pt"
            local_copy.parent.mkdir(parents=True)
            local_copy.write_bytes(b"first")
            self.assertEqual(models.manifest.default_checkpoint_path(), local_copy)
            os.environ["Clear_DATA_DIR"] = str(self.root)
            self.assertEqual(models.manifest.default_checkpoint_path(), self.classifier)
            self.assertEqual(models.manifest.photo_gate_path(), self.gate)

    def test_invalid_existing_filter_stops_before_classifier_installation(self):
        self.gate.parent.mkdir()
        self.gate.write_bytes(b"broken")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.install()
        self.assertFalse(self.classifier.exists())
        self.assertEqual(self.gate.read_bytes(), b"broken")

    def test_custom_path_never_becomes_an_installation_destination(self):
        custom = self.root / "custom.pt"
        self.make_package()
        with self.assertRaisesRegex(ValueError, "MODEL_PATH"):
            models.ensure_models(custom, custom=True, archive=self.package)
        self.assertFalse(custom.exists())
        custom.write_bytes(b"other")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            models.ensure_models(custom, custom=True, archive=self.package)
        self.assertEqual(custom.read_bytes(), b"other")
        custom.write_bytes(b"first")
        models.ensure_models(custom, custom=True, archive=self.package)
        self.assertEqual(self.gate.read_bytes(), b"second")
        self.assertFalse(self.classifier.exists())

    def test_invalid_second_file_prevents_publication_of_either_weight(self):
        for data in (b"broken", b"short", b"oversized"):
            self.make_package((CLASSIFIER, b"first"), (FILTER, data))
            with self.subTest(data=data), self.assertRaises(ValueError):
                self.install()
            self.assertEqual(list(self.classifier.parent.iterdir()), [])

    def test_rejects_missing_misplaced_and_duplicate_entries(self):
        for path in ("ml/models/filter.pt", "Clear/ml/models/../models/filter.pt", "filter.pt"):
            self.make_package((CLASSIFIER, b"first"), (path, b"second"))
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "exactly one"):
                self.install()
        with self.assertWarns(UserWarning):
            self.make_package((CLASSIFIER, b"first"), (FILTER, b"second"), (FILTER, b"second"))
        with self.assertRaisesRegex(ValueError, "exactly one"):
            self.install()
        self.assertEqual(list(self.classifier.parent.iterdir()), [])

    def test_rejects_a_zip_symlink_even_when_its_bytes_match(self):
        link = ZipInfo(FILTER)
        link.external_attr = 0o120777 << 16
        self.make_package((CLASSIFIER, b"first"), (link, b"second"))
        with self.assertRaisesRegex(ValueError, "regular file"):
            self.install()
        self.assertEqual(list(self.classifier.parent.iterdir()), [])

    def test_missing_and_damaged_archives_return_clean_errors(self):
        args = ["--archive", str(self.package)]
        self.assertEqual(models.main(args), 1)
        self.assertIn("existing full Clear ZIP", self.errors.getvalue())
        self.package.write_bytes(b"not a zip")
        self.assertEqual(models.main(args), 1)
        self.assertIn("damaged ZIP", self.errors.getvalue())
        self.assertFalse(self.classifier.exists())

    def test_interrupted_install_leaves_no_staging_files_and_can_retry(self):
        self.make_package()
        with patch.object(models.manifest, "verify_photo_gate_file", side_effect=KeyboardInterrupt):
            self.assertEqual(models.main(["--archive", str(self.package)]), 130)
        self.assertEqual(list(self.classifier.parent.iterdir()), [])
        self.install()
        self.assertEqual(self.gate.read_bytes(), b"second")

    def test_a_competing_installation_is_never_replaced(self):
        self.make_package()
        verify = models.manifest.verify_checkpoint_file

        def competing_install(path):
            verify(path)
            if path != self.classifier:
                self.classifier.write_bytes(b"other")

        with (
            patch.object(models.manifest, "verify_checkpoint_file", side_effect=competing_install),
            self.assertRaisesRegex(ValueError, "SHA-256"),
        ):
            self.install()
        self.assertEqual(self.classifier.read_bytes(), b"other")
        self.assertFalse(self.gate.exists())
