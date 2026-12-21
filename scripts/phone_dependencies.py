"""Verify Clear's installed packages against the pinned versions without contacting a registry."""

import argparse
import json
import os
import sys
import sysconfig
from importlib import import_module, metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def matches_selector(value: str | None, choices: list[str] | str | None) -> bool:
    """Match npm's os, cpu and libc lists, including exclusions such as !win32."""
    if choices is None:
        return True
    if isinstance(choices, str):
        choices = [choices]
    if value is None or f"!{value}" in choices:
        return False
    return choices == ["any"] or value in choices or all(c.startswith("!") for c in choices)


def compatible_build(key: str, entry: dict, cpu: str, libc: str | None) -> bool:
    if not matches_selector(sys.platform, entry.get("os")):
        return False
    if not matches_selector(cpu, entry.get("cpu")):
        return False
    # npm 10 omits libc from the lock. The Linux native packages in this lock
    # encode it in the package name, e.g. lightningcss-linux-x64-musl.
    selector = entry.get("libc")
    if libc and selector is None:
        if key.endswith(f"-linux-{cpu}-musl"):
            selector = "musl"
        elif key.endswith((f"-linux-{cpu}-gnu", f"-linux-{cpu}-glibc")):
            selector = "glibc"
    return matches_selector(libc, selector)


def app_matches(mobile: Path, cpu: str) -> bool:
    """Compare npm's actual inventory, including version and integrity, to this checkout."""
    inventory = mobile / "node_modules"
    windows = sys.platform == "win32"
    expo = inventory / ".bin" / ("expo.cmd" if windows else "expo")
    if not expo.is_file() or (not windows and not os.access(expo, os.X_OK)):
        return False
    libc = None
    if sys.platform == "linux":
        multiarch = sysconfig.get_config_var("MULTIARCH") or ""
        libc = "musl" if "musl" in multiarch else "glibc"
    app = load_json(mobile / "package.json")
    wanted = load_json(mobile / "package-lock.json")["packages"]
    installed = load_json(inventory / ".package-lock.json")["packages"]
    root = wanted.pop("")
    for section in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        if app.get(section) != root.get(section):
            return False
    if installed.keys() - wanted.keys():
        return False
    for key, entry in wanted.items():
        # npm skips optional native builds for other platforms. Check compatible builds too.
        if key not in installed:
            if entry.get("optional") and not compatible_build(key, entry, cpu, libc):
                continue
            return False
        # npm versions can rewrite descriptive metadata and dependency flags.
        # Require the exact locked package version and archive integrity.
        if any(installed[key].get(k) != entry.get(k) for k in ("version", "integrity")):
            return False
        if load_json(mobile / key / "package.json")["version"] != entry["version"]:
            return False
    return True


def check_backend(backend: Path, mock: bool) -> None:
    if sys.version_info[:2] != (3, 13):
        raise ValueError("The backend requires Python 3.13.")
    files = [backend / "requirements.txt"]
    if not mock:
        files.append(backend / "requirements-model.txt")
    for path in files:
        for line in path.read_text(encoding="utf-8").splitlines():
            spec = line.partition("#")[0].strip()
            if not spec:
                continue
            package, version = spec.split("==")
            actual = metadata.version(package)
            if actual != version and not (
                package in ("torch", "torchvision") and actual == version + "+cpu"
            ):
                raise ValueError(f"{package} {actual} is installed, expected {version}.")
            # Only the version matters for this build tool. Importing it changes distutils hooks.
            if package == "setuptools":
                continue
            module = "PIL" if package == "pillow" else package.replace("-", "_")
            try:
                import_module(module)
            except (ImportError, OSError) as exc:
                if sys.platform == "win32" and package in ("torch", "torchvision"):
                    raise ValueError(
                        f"Can't load {package}. If a DLL is missing, install Microsoft's "
                        f"Visual C++ x64 runtime (https://aka.ms/vs/17/release/vc_redist.x64.exe) "
                        f"and retry. {exc}"
                    ) from exc
                raise


def expected_identity(mock: bool) -> dict:
    # Use the same settings as the backend, including backend/.env and process overrides.
    sys.path.insert(0, str(ROOT))
    from backend.app.config import settings
    from ml.manifest import CHECKPOINT_SHA256, PHOTO_GATE

    return {
        "mode": "mock" if mock else "model",
        "model_version": "mock" if mock else settings.model_version,
        "min_prediction_confidence": settings.min_prediction_confidence,
        "model_checkpoint_present": not mock,
        "photo_gate_present": not mock,
        "classifier_sha256": None if mock else CHECKPOINT_SHA256,
        "gate_sha256": None if mock or PHOTO_GATE is None else PHOTO_GATE.sha256,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--app", metavar="NODE_ARCH", help="Check app packages for this Node.js architecture."
    )
    parser.add_argument("--mock", action="store_true", help="Check only mock server dependencies.")
    args = parser.parse_args()
    if args.app:
        return 0 if app_matches(ROOT / "mobile", args.app) else 1
    check_backend(ROOT / "backend", args.mock)
    print(json.dumps(expected_identity(args.mock)))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ImportError, ValueError, KeyError) as exc:
        print(f"Clear dependency check failed. {exc}", file=sys.stderr)
        sys.exit(1)
