import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import phone_dependencies as checks


class PhoneDependenciesTests(unittest.TestCase):
    def setUp(self):
        self.app = Path("mobile")
        self.entry = {"version": "1.2.3", "integrity": "abc"}
        self.optional = {"version": "2.0.0", "optional": True, "os": ["linux"], "cpu": ["x64"]}
        self.expected = {
            "": {"dependencies": {"demo": "1.2.3"}},
            "node_modules/demo": self.entry,
            "node_modules/linux": self.optional,
        }
        self.installed = {"node_modules/demo": self.entry.copy()}
        self.actual = {"version": "1.2.3"}

    def matches(
        self, platform="win32", *, binary=None, executable=True, arch="x86_64-linux-gnu", cpu="x64"
    ):
        binary = binary or ("expo.cmd" if platform == "win32" else "expo")
        expo = self.app / "node_modules/.bin" / binary
        files = {
            self.app / "package.json": {"dependencies": {"demo": "1.2.3"}},
            self.app / "package-lock.json": {"packages": self.expected.copy()},
            self.app / "node_modules/.package-lock.json": {"packages": self.installed},
            self.app / "node_modules/demo/package.json": self.actual,
        }
        for key, entry in self.installed.items():
            files.setdefault(self.app / key / "package.json", {"version": entry["version"]})
        with (
            patch.object(checks.sys, "platform", platform),
            patch.object(checks.sysconfig, "get_config_var", return_value=arch),
            patch.object(checks.os, "access", return_value=executable),
            patch.object(checks, "load_json", side_effect=files.__getitem__),
            patch.object(Path, "is_file", lambda path: path == expo),
        ):
            return checks.app_matches(self.app, cpu)

    def test_macos_requires_the_matching_native_build(self):
        self.optional.update(os=["darwin"], cpu=["arm64"])
        self.assertTrue(self.matches("darwin", cpu="x64"))
        self.assertFalse(self.matches("darwin", cpu="arm64"))
        self.installed["node_modules/linux"] = self.optional.copy()
        self.assertTrue(self.matches("darwin", cpu="arm64"))
        self.assertFalse(self.matches("darwin", cpu="arm64", executable=False))

    def test_platform_specific_expo_command(self):
        self.assertFalse(self.matches("win32", binary="expo"))
        self.assertTrue(self.matches("win32", executable=False))
        self.installed["node_modules/linux"] = self.optional.copy()
        self.assertFalse(self.matches("linux", binary="expo.cmd"))
        self.assertFalse(self.matches("linux", executable=False))
        self.assertTrue(self.matches("linux"))

    def test_inventory_ignores_timestamps_and_other_platforms(self):
        self.assertTrue(self.matches())
        self.assertFalse(self.matches("linux"))
        self.optional["os"] = ["win32"]
        self.assertFalse(self.matches())
        self.assertTrue(self.matches("linux"))
        self.optional["cpu"] = ["arm64"]
        self.assertTrue(self.matches())

    def test_linux_builds_respect_npm_selectors(self):
        self.optional.update(os=["!win32"], cpu="x64", libc=["musl"])
        self.assertTrue(self.matches("linux"))
        self.optional["libc"] = ["!musl"]
        self.assertFalse(self.matches("linux"))
        self.optional["cpu"] = ["any"]
        self.assertFalse(self.matches("linux"))
        self.optional["cpu"] = ["x64", "!x64"]
        self.assertTrue(self.matches("linux"))

    def test_linux_libc_variants_without_explicit_selectors(self):
        del self.expected["node_modules/linux"]
        musl = "node_modules/lightningcss-linux-x64-musl"
        gnu = "node_modules/lightningcss-linux-x64-gnu"
        glibc = "node_modules/@parcel/watcher-linux-x64-glibc"
        for key in (musl, gnu, glibc):
            self.expected[key] = self.optional.copy()
        self.installed[gnu] = self.optional.copy()
        self.assertFalse(self.matches("linux"))
        self.installed[glibc] = self.optional.copy()
        self.assertTrue(self.matches("linux"))
        self.assertFalse(self.matches("linux", arch="x86_64-linux-musl"))
        self.installed[musl] = self.optional.copy()
        self.assertTrue(self.matches("linux"))
        del self.installed[gnu], self.installed[glibc]
        self.assertTrue(self.matches("linux", arch="x86_64-linux-musl"))
        self.assertFalse(self.matches("linux"))

    def test_npm_metadata_can_vary_but_the_installed_packages_must_match(self):
        demo = self.installed["node_modules/demo"]
        demo.update(peer=True, license="MIT")
        self.assertTrue(self.matches())
        demo["version"] = "1.2.4"
        self.assertFalse(self.matches())
        demo["version"] = self.entry["version"]
        self.installed["node_modules/unexpected"] = demo.copy()
        self.assertFalse(self.matches())

    def test_installed_metadata_and_actual_package_must_agree(self):
        self.installed["node_modules/demo"]["integrity"] = "changed"
        self.assertFalse(self.matches())
        self.installed["node_modules/demo"] = self.entry.copy()
        self.actual["version"] = "1.2.4"
        self.assertFalse(self.matches())
        self.installed.clear()
        self.assertFalse(self.matches())

    def test_manifest_and_lock_must_agree(self):
        self.expected[""]["dependencies"]["demo"] = "1.2.5"
        self.assertFalse(self.matches())

    def test_mock_needs_only_api_pins_and_real_mode_requires_correct_model_versions(self):
        files = {"requirements.txt": "pillow==1.0", "requirements-model.txt": "torch==2.0"}
        versions = {"pillow": "1.0", "torch": "2.0+cpu"}
        with (
            patch.object(Path, "read_text", lambda path, encoding: files[path.name]),
            patch.object(checks.metadata, "version", side_effect=versions.__getitem__),
            patch.object(checks, "import_module") as imported,
        ):
            checks.check_backend(Path("backend"), mock=True)
            imported.assert_called_once_with("PIL")
            checks.check_backend(Path("backend"), mock=False)
            imported.assert_called_with("torch")
            versions["torch"] = "2.1+cpu"
            with self.assertRaisesRegex(ValueError, "torch"):
                checks.check_backend(Path("backend"), mock=False)
            versions["pillow"] = "0.9"
            with self.assertRaisesRegex(ValueError, "pillow"):
                checks.check_backend(Path("backend"), mock=True)

    def test_wrong_interpreter_is_rejected(self):
        with patch.object(checks.sys, "version_info", (3, 12)):
            with self.assertRaisesRegex(ValueError, "3.13"):
                checks.check_backend(Path("backend"), mock=True)

    def test_stale_setuptools_requires_an_upgrade_without_importing_it(self):
        with (
            patch.object(Path, "read_text", return_value="setuptools==84.2.1"),
            patch.object(checks.metadata, "version", return_value="78.1.0") as version,
            patch.object(checks, "import_module") as imported,
        ):
            with self.assertRaisesRegex(ValueError, "setuptools"):
                checks.check_backend(Path("backend"), mock=False)
            version.return_value = "84.2.1"
            checks.check_backend(Path("backend"), mock=True)
            imported.assert_not_called()

    def test_missing_windows_runtime_has_a_fix(self):
        with (
            patch.object(checks.sys, "platform", "win32"),
            patch.object(Path, "read_text", return_value="torch==2.0"),
            patch.object(checks.metadata, "version", return_value="2.0+cpu"),
            patch.object(checks, "import_module", side_effect=OSError("missing DLL")),
            self.assertRaisesRegex(ValueError, "vc_redist.x64.exe"),
        ):
            checks.check_backend(Path("backend"), mock=False)
