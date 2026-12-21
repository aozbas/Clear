import hashlib
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from backend.app.config import Settings
from backend.check_ready import NotReadyError, check, main, private_ipv4
from ml import manifest


class PrivateAddressTests(unittest.TestCase):
    def test_accepts_private_ipv4_addresses(self) -> None:
        for value in ("10.1.2.3", "172.16.0.9", "192.168.1.42"):
            with self.subTest(value=value):
                self.assertEqual(str(private_ipv4(value)), value)

    def test_rejects_public_ipv6_and_junk(self) -> None:
        for value in ("8.8.8.8", "172.32.0.1", "::1", "not-an-ip", ""):
            with self.subTest(value=value):
                with self.assertRaises(NotReadyError):
                    private_ipv4(value)


class CheckTests(unittest.TestCase):
    def test_preflight_honors_dotenv_and_environment_in_server_order(self) -> None:
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, clear=True):
            env = Path(folder) / ".env"
            env.write_text("MODEL_PATH=local/override.pt\nALLOWED_HOSTS=192.168.1.42\n")
            for override in (None, "local/from-environment.pt"):
                if override is not None:
                    os.environ["MODEL_PATH"] = override
                configured = Settings(_env_file=env)
                with (
                    self.subTest(override=override),
                    patch("backend.app.config.settings", configured),
                    patch("backend.check_ready.check") as verify,
                    redirect_stdout(StringIO()),
                ):
                    self.assertEqual(main(["--lan-ip", "192.168.1.42"]), 0)
                    verify.assert_called_once_with(
                        "192.168.1.42", configured.resolved_model_path, "192.168.1.42"
                    )
                    self.assertEqual(
                        configured.resolved_model_path.name, Path(override or "override.pt").name
                    )

    def test_bad_override_blocks_only_the_real_server(self) -> None:
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.dict(os.environ, clear=True),
            patch(
                "backend.app.config.settings",
                Settings(_env_file=None, model_path=str(Path(folder) / "missing.pt")),
            ),
            redirect_stderr(StringIO()),
            redirect_stdout(StringIO()),
        ):
            self.assertEqual(main(["--lan-ip", "192.168.1.42"]), 1)
            self.assertEqual(main(["--lan-ip", "192.168.1.42", "--mock"]), 0)
            self.assertEqual(main(["--lan-ip", "8.8.8.8", "--mock"]), 1)

    def test_a_missing_checkpoint_is_not_ready(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(NotReadyError):
                check("192.168.1.42", Path(folder) / "missing.pt", None)

    def test_a_checkpoint_with_the_wrong_bytes_is_not_ready(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            wrong = Path(folder) / "model.pt"
            wrong.write_bytes(b"not the checkpoint")
            with self.assertRaises(NotReadyError):
                check("192.168.1.42", wrong, None)

    def test_allowed_hosts_must_include_the_lan_address_and_have_no_wildcards(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "model.pt"
            for hosts in ("localhost,127.0.0.1", "*", "192.168.1.42,*"):
                with self.subTest(hosts=hosts):
                    with self.assertRaises(NotReadyError):
                        check("192.168.1.42", path, hosts)

    def test_a_named_photo_gate_must_be_present_and_exact(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            model = Path(folder) / "model.pt"
            model.write_bytes(b"model")
            gate_file = Path(folder) / "gate.pt"
            gate_file.write_bytes(b"gate")
            gate = manifest.PhotoGate(
                "efficientnet_b0",
                manifest.PREPROCESSING,
                "passed-gate-rule",
                "gate.pt",
                4,
                hashlib.sha256(b"gate").hexdigest(),
                0.0,
            )
            with patch("backend.check_ready.verify_checkpoint_file"):
                check("192.168.1.42", model, None, gate, gate_file)
                for wrong in (gate._replace(bytes=5), gate._replace(sha256="c" * 64)):
                    with self.subTest(wrong=wrong), self.assertRaises(NotReadyError):
                        check("192.168.1.42", model, None, wrong, gate_file)
                with self.assertRaises(NotReadyError):
                    check("192.168.1.42", model, None, gate, Path(folder) / "missing.pt")


if __name__ == "__main__":
    unittest.main()
