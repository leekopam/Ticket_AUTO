"""함수 안에서 늦게 하는 import(순환 회피용)가 실제로 존재하는 이름을 가리키는지 검사한다.

모듈을 불러올 때는 실행되지 않아 import 검사에 안 잡히고, 화면을 만들 때 처음 터지는 회귀를 막는다.
"""
from __future__ import annotations

import ast
import importlib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCANNED_DIRS = ("views", "viewmodels", "backend", "services")
PROJECT_PACKAGES = ("views", "viewmodels", "backend", "services", "models")


def _deferred_imports():
    for directory in SCANNED_DIRS:
        for path in sorted((ROOT / directory).glob("*.py")):
            tree = ast.parse(path.read_text(encoding="utf-8-sig"))
            for func in ast.walk(tree):
                if not isinstance(func, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    continue
                for node in ast.walk(func):
                    if isinstance(node, ast.ImportFrom) and node.module and node.module.split(".")[0] in PROJECT_PACKAGES:
                        yield path.relative_to(ROOT), node.lineno, node.module, [alias.name for alias in node.names]


class DeferredImportTest(unittest.TestCase):
    def test_every_deferred_project_import_resolves(self) -> None:
        missing = []
        for path, line, module_name, names in _deferred_imports():
            module = importlib.import_module(module_name)
            missing += [f"{path}:{line} {module_name}.{name}" for name in names if not hasattr(module, name)]
        self.assertEqual(missing, [])


if __name__ == "__main__":
    unittest.main()
