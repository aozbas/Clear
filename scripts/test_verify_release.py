"""Verify the release checks with a tiny synthetic tree and two inert checkpoint files."""

import hashlib
import io
import json
import re
import unittest
import warnings
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

from scripts import verify_release as release


def checkpoint(name: str, data: bytes) -> dict:
    return {"file": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.archive = self.root / "Clear-1.2.3.zip"
        self.sidecar = self.root / "Clear-1.2.3.zip.sha256"
        self.manifest = {
            "checkpoint": checkpoint("student.pt", b"first"),
            "photo_gate": {"checkpoint": checkpoint("filter.pt", b"second")},
        }
        source = {
            "mobile/package.json": b'{"version":"1.2.3"}',
            "mobile/package-lock.json": b'{"version":"1.2.3","packages":{"":{"version":"1.2.3"}}}',
            "mobile/app.json": b'{"expo":{"version":"1.2.3"}}',
            "backend/app/main.py": b'app = FastAPI(version="1.2.3")',
            "README.md": (
                b"# Clear\n\n## Run it\n\n"
                b"[Download Clear 1.2.3](https://github.com/aozbas/Clear/releases/latest)\n"
                b"Choose `Clear-1.2.3.zip` and `Clear-1.2.3.zip.sha256`.\n"
                b"[Retry](https://github.com/aozbas/Clear/releases/tag/v1.2.3)"
            ),
            "ml/model.json": json.dumps(self.manifest).encode(),
            "Start-Clear.cmd": b"echo Clear-1.2.3.zip\r\n",
        }
        self.files = {name: (0o100644, data) for name, data in source.items()}
        for launcher in ("Start-Clear.command", "Start-Clear.desktop", "start-clear.sh"):
            self.files[launcher] = (0o100755, b"echo hello\n")
        self.entries = {f"Clear/{name}": item for name, item in self.files.items()}
        self.entries["Clear/ml/models/student.pt"] = (0o100644, b"first")
        self.entries["Clear/ml/models/filter.pt"] = (0o100644, b"second")
        self.expected = release.release_plan("refs/tags/v1.2.3", self.files)[1]

    def make_zip(self, duplicate=False):
        with ZipFile(self.archive, "w") as package:
            for name, (mode, content) in self.entries.items():
                item = ZipInfo(name)
                item.create_system = 3
                item.external_attr = mode << 16
                package.writestr(item, content)
            if duplicate:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)
                    package.writestr("Clear/README.md", b"second")

    def test_git_uses_committed_blobs_and_converts_only_windows_scripts(self):
        replies = [
            b"commit\n",
            b"refs/heads/release\n",
            b"100644 blob a\tone.cmd\x00100644 blob a\ttwo.ps1\x00100755 blob a\tthree.sh\0",
            b"a blob 2\nx\n\n" * 3,
        ]
        with patch.object(release.subprocess, "check_output", side_effect=replies):
            ref, files = release.read_tree(self.root, "release")
        self.assertEqual(ref, "refs/heads/release")
        self.assertEqual(files["one.cmd"], (0o100644, b"x\r\n"))
        self.assertEqual(files["two.ps1"], (0o100644, b"x\r\n"))
        self.assertEqual(files["three.sh"], (0o100755, b"x\n"))

    def test_source_only_and_verified_checksum(self):
        with (
            patch.object(release, "read_tree", return_value=("HEAD", self.files)),
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(release.main([]), 0)
            self.assertFalse(self.sidecar.exists())
            self.make_zip()
            self.assertEqual(release.main(["--archive", str(self.archive), "--write-checksum"]), 0)
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        self.assertEqual(self.sidecar.read_bytes(), f"{digest}  {self.archive.name}\n".encode())

    def test_bad_zip_never_creates_checksum(self):
        self.archive.write_bytes(b"bad")
        with (
            patch.object(release, "read_tree", return_value=("HEAD", self.files)),
            redirect_stdout(io.StringIO()),
            redirect_stderr(io.StringIO()) as errors,
        ):
            self.assertEqual(release.main(["--archive", str(self.archive), "--write-checksum"]), 1)
            self.assertEqual(release.main(["--archive", str(self.root / "other.zip")]), 1)
            self.assertIn("Expected archive name", errors.getvalue())
        self.assertFalse(self.sidecar.exists())

    def test_stale_versions_links_and_launcher_messages(self):
        with self.assertRaisesRegex(ValueError, "tag"):
            release.release_plan("refs/tags/v1.2.2", self.files)
        for name, (mode, data) in self.files.items():
            for match in re.finditer(rb"1\.2\.3", data):
                index = match.start()
                stale = data[:index] + b"1.2.2" + data[match.end() :]
                with self.subTest(name=name, index=index), self.assertRaisesRegex(ValueError, name):
                    release.release_plan("HEAD", {**self.files, name: (mode, stale)})

    def test_download_belongs_in_run_it_and_opens_the_release_page(self):
        mode, readme = self.files["README.md"]
        link = next(line for line in readme.splitlines() if line.startswith(b"[Download"))
        direct = b"[Download Clear 1.2.3](../../releases/download/v1.2.3/Clear-1.2.3.zip)"
        for invalid in (
            link + b"\n" + readme.replace(link, b""),
            readme.replace(link, b"<details>" + link + b"</details>"),
            readme.replace(b"releases/latest", b"releases/tag/v1.2.3"),
            readme.replace(link, direct),
            readme + direct,
            readme.replace(b"`Clear-1.2.3.zip.sha256`", b"the checksum"),
        ):
            with self.subTest(readme=invalid), self.assertRaisesRegex(ValueError, "README.md"):
                release.release_plan("HEAD", {**self.files, "README.md": (mode, invalid)})

    def test_missing_or_nonexecutable_launchers_in_git(self):
        missing = self.files.copy()
        del missing["Start-Clear.cmd"]
        with self.assertRaisesRegex(ValueError, "Windows launcher"):
            release.release_plan("HEAD", missing)
        changed = {**self.files, "Start-Clear.command": (0o100644, b"echo hello\n")}
        with self.assertRaisesRegex(ValueError, "executable launcher"):
            release.release_plan("HEAD", changed)

    def test_two_distinct_model_files_must_come_from_the_manifest(self):
        for name in ("student.pt", "../etc.pt"):
            self.manifest["photo_gate"]["checkpoint"]["file"] = name
            self.files["ml/model.json"] = (0o100644, json.dumps(self.manifest).encode())
            with self.assertRaisesRegex(ValueError, "checkpoint"):
                release.release_plan("HEAD", self.files)

    def test_missing_extra_and_duplicate_files(self):
        self.make_zip(duplicate=True)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            release.verify_archive(self.archive, self.expected)
        self.entries["Clear/.env"] = (0o100644, b"extra")
        self.make_zip()
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            release.verify_archive(self.archive, self.expected)
        del self.entries["Clear/.env"], self.entries["Clear/ml/models/filter.pt"]
        self.make_zip()
        with self.assertRaisesRegex(ValueError, "Missing"):
            release.verify_archive(self.archive, self.expected)

    def test_wrong_permissions_line_endings_or_contents(self):
        for name, mode, content, error in (
            ("start-clear.sh", 0o100644, b"echo hello\n", "mode"),
            ("start-clear.sh", 0o120755, b"echo hello\n", "mode"),
            ("start-clear.sh", 0o100755, b"echo world\n", "SHA-256"),
            ("Start-Clear.cmd", 0o100644, b"echo Clear-1.2.3.zip\n", "size"),
            ("ml/models/student.pt", 0o100644, b"other", "SHA-256"),
            ("ml/models/filter.pt", 0o100644, b"tiny", "size"),
        ):
            with (
                self.subTest(name=name),
                patch.dict(self.entries, {f"Clear/{name}": (mode, content)}),
            ):
                self.make_zip()
                with self.assertRaisesRegex(ValueError, error):
                    release.verify_archive(self.archive, self.expected)


if __name__ == "__main__":
    unittest.main()
