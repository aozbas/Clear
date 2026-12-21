import re
import unittest

from ml import manifest


class ModelJsonTests(unittest.TestCase):
    def test_labels_are_the_six_unique_categories(self) -> None:
        self.assertEqual(len(manifest.LABELS), 6)
        self.assertEqual(len(set(manifest.LABELS)), 6)
        for label in manifest.LABELS:
            self.assertRegex(label, r"^[a-z]+(_[a-z]+)*$")

    def test_checkpoint_identity_is_complete(self) -> None:
        self.assertTrue(manifest.CHECKPOINT_FILE.endswith(".pt"))
        self.assertGreater(manifest.CHECKPOINT_BYTES, 0)
        self.assertTrue(re.fullmatch(r"[0-9a-f]{64}", manifest.CHECKPOINT_SHA256))

    def test_gate_and_display_threshold_are_sensible(self) -> None:
        if manifest.GATE_METHOD == "logsumexp":
            self.assertGreater(manifest.GATE_THRESHOLD, 0)
        else:  # the probability of the "unsupported" output
            self.assertEqual(manifest.GATE_METHOD, "unsupported_output")
            self.assertTrue(0.0 < manifest.GATE_THRESHOLD < 1.0)
        self.assertTrue(0.0 < manifest.MIN_DISPLAY_SCORE < 1.0)

    def test_the_status_says_what_the_model_has_passed_and_never_claims_more(self) -> None:
        # "passed-ship-rule" records an engineering check. It conveys no clinical validation.
        self.assertIn(manifest.STATUS, {"placeholder", "passed-ship-rule"})

    def test_a_photo_gate_if_named_is_complete_and_shares_the_preprocessing(self) -> None:
        gate = manifest.PHOTO_GATE
        if gate is None:
            self.assertIsNone(manifest.photo_gate_path())
            return
        self.assertEqual(gate.preprocessing, manifest.PREPROCESSING)
        self.assertEqual(gate.status, "passed-gate-rule")

    def test_importing_the_manifest_does_not_load_torch(self) -> None:
        import sys

        self.assertNotIn("torch", sys.modules)


GATE_BLOCK = {
    "architecture": "efficientnet_b0",
    "preprocessing": manifest.PREPROCESSING,
    "status": "passed-gate-rule",
    "checkpoint": {"file": "gate.pt", "bytes": 10, "sha256": "a" * 64},
    "threshold_logit": -0.25,
}


class PhotoGateTests(unittest.TestCase):
    def test_no_block_means_no_gate(self) -> None:
        self.assertIsNone(manifest.parse_photo_gate(None))

    def test_a_complete_block_is_read(self) -> None:
        gate = manifest.parse_photo_gate(GATE_BLOCK)

        self.assertEqual(gate.file, "gate.pt")
        self.assertEqual(gate.threshold_logit, -0.25)

    def test_an_incomplete_or_wrong_block_is_an_error_not_no_gate(self) -> None:
        broken = [
            {k: v for k, v in GATE_BLOCK.items() if k != "threshold_logit"},
            {**GATE_BLOCK, "checkpoint": {"file": "gate.pt"}},
            {**GATE_BLOCK, "status": "validated"},
            {**GATE_BLOCK, "preprocessing": "resize_224_imagenet_normalization"},
            {**GATE_BLOCK, "threshold_logit": float("nan")},
            {**GATE_BLOCK, "checkpoint": {"file": "g.pt", "bytes": 10, "sha256": "short"}},
        ]
        for block in broken:
            with self.subTest(block=block), self.assertRaises(ValueError):
                manifest.parse_photo_gate(block)

    def test_a_gate_file_with_the_wrong_size_or_hash_is_refused(self) -> None:
        import hashlib
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "gate.pt"
            path.write_bytes(b"0123456789")
            good = manifest.parse_photo_gate(
                {
                    **GATE_BLOCK,
                    "checkpoint": {
                        "file": "gate.pt",
                        "bytes": 10,
                        "sha256": hashlib.sha256(b"0123456789").hexdigest(),
                    },
                }
            )
            manifest.verify_photo_gate_file(path, good)
            for wrong in (good._replace(bytes=11), good._replace(sha256="b" * 64)):
                with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                    manifest.verify_photo_gate_file(path, wrong)


if __name__ == "__main__":
    unittest.main()
