import ast
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
# The ML modules the backend loads. Everything they import from ml must be in the image too.
RUNTIME_ROOTS = ("manifest", "infer")


def copied_ml_files() -> set[str]:
    for line in (REPO / "backend" / "Dockerfile").read_text(encoding="utf-8").splitlines():
        if line.startswith("COPY") and line.rstrip().endswith("./ml/"):
            return {Path(part).name for part in line.split() if part.startswith("ml/")}
    raise AssertionError("The Dockerfile has no COPY line for the ml folder.")


def ml_imports(module: str) -> set[str]:
    tree = ast.parse((REPO / "ml" / f"{module}.py").read_text(encoding="utf-8"))
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "ml":
            found.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("ml."):
            found.add(node.module.split(".")[1])
        elif isinstance(node, ast.Import):
            found.update(a.name.split(".")[1] for a in node.names if a.name.startswith("ml."))
    return found


class DockerfileTests(unittest.TestCase):
    def test_setuptools_is_pinned_before_the_cpu_index_is_used(self) -> None:
        backend = REPO / "backend"
        pins = (backend / "requirements.txt").read_text(encoding="utf-8").splitlines()
        versions = [
            line.removeprefix("setuptools==") for line in pins if line.startswith("setuptools==")
        ]
        self.assertEqual(len(versions), 1)
        self.assertGreaterEqual(tuple(map(int, versions[0].split("."))), (84, 2, 1))

        dockerfile = (backend / "Dockerfile").read_text(encoding="utf-8")
        self.assertLess(
            dockerfile.index("-r /tmp/requirements.txt"),
            dockerfile.index("--index-url https://download.pytorch.org/whl/cpu"),
        )

    def test_every_ml_module_the_backend_needs_is_copied_into_the_image(self) -> None:
        needed: set[str] = set()
        todo = list(RUNTIME_ROOTS)
        while todo:
            name = todo.pop()
            if name not in needed:
                needed.add(name)
                todo.extend(ml_imports(name))

        wanted = {f"{name}.py" for name in needed} | {"__init__.py", "model.json"}

        self.assertEqual(wanted - copied_ml_files(), set())
        self.assertIn("decision", needed)  # the walk really follows imports
