from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from project_paths import (
    copy_data_file_to_managed_location,
    ensure_managed_data_file,
    ensure_managed_templates_dir,
    make_project_relative_path,
    resolve_runtime_file_path,
)


class ProjectPathsDataFileTest(unittest.TestCase):
    def test_ensure_managed_data_file_migrates_legacy_root_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            legacy = root / "data.xlsx"
            legacy.write_bytes(b"legacy-data")

            with patch("project_paths.PROJECT_ROOT", root):
                managed = ensure_managed_data_file()

            self.assertEqual(managed, root / "Resources" / "data" / "data.xlsx")
            self.assertTrue(managed.exists())
            self.assertEqual(managed.read_bytes(), b"legacy-data")

    def test_copy_data_file_to_managed_location_copies_selected_excel(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            source = root / "selected.xlsx"
            source.write_bytes(b"selected-data")

            with patch("project_paths.PROJECT_ROOT", root):
                managed = copy_data_file_to_managed_location(source)

            self.assertEqual(managed, root / "Resources" / "data" / "data.xlsx")
            self.assertTrue(managed.exists())
            self.assertEqual(managed.read_bytes(), b"selected-data")

    def test_ensure_managed_templates_dir_migrates_legacy_template_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            legacy_dir = root / "templates"
            legacy_dir.mkdir(parents=True, exist_ok=True)
            (legacy_dir / "receipt_layout.json").write_text("{}", encoding="utf-8")
            (legacy_dir / "product_receipt_layout.json").write_text("{}", encoding="utf-8")

            with patch("project_paths.PROJECT_ROOT", root):
                managed_dir = ensure_managed_templates_dir()

            self.assertEqual(managed_dir, root / "Resources" / "templates")
            self.assertTrue((managed_dir / "receipt_layout.json").exists())
            self.assertTrue((managed_dir / "product_receipt_layout.json").exists())

    def test_make_project_relative_path_converts_managed_resource_to_portable_relative_path(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            managed_sound = root / "Resources" / "sound" / "success.wav"
            managed_sound.parent.mkdir(parents=True, exist_ok=True)
            managed_sound.write_bytes(b"wav")

            with patch("project_paths.PROJECT_ROOT", root), patch("project_paths.BUNDLE_ROOT", root):
                portable = make_project_relative_path(managed_sound)

            self.assertEqual(portable, "Resources/sound/success.wav")

    def test_resolve_runtime_file_path_expands_portable_relative_path_under_runtime_root(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            with patch("project_paths.PROJECT_ROOT", root), patch("project_paths.BUNDLE_ROOT", root):
                resolved = resolve_runtime_file_path("Resources/sound/success.wav")

            self.assertEqual(resolved, root / "Resources" / "sound" / "success.wav")


if __name__ == "__main__":
    unittest.main()


class FrozenDataRootTest(unittest.TestCase):
    """설치본 데이터 폴더는 빌드 폴더 밖이어야 재빌드·업데이트 때 명단·기록·기기 등록이 남는다."""

    def _frozen_root(self, exe_dir: Path, env: dict[str, str]) -> Path:
        import project_paths

        with patch.object(project_paths.sys, "frozen", True, create=True), \
                patch.object(project_paths.sys, "executable", str(exe_dir / "ticket_backend.exe")), \
                patch.dict(project_paths.os.environ, env, clear=True):
            return project_paths._resolve_runtime_root()

    def test_frozen_root_is_appdata_not_executable_folder(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            exe_dir = Path(tmpdir) / "win-unpacked" / "resources" / "backend"
            appdata = Path(tmpdir) / "Roaming"
            root = self._frozen_root(exe_dir, {"APPDATA": str(appdata)})
            self.assertEqual(root, appdata / "Ticket_AUTO")
            self.assertNotEqual(root, exe_dir)

    def test_frozen_root_follows_override_env(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            override = Path(tmpdir) / "smoke-data"
            root = self._frozen_root(Path(tmpdir) / "exe", {"APPDATA": tmpdir, "TICKET_AUTO_DATA_DIR": str(override)})
            self.assertEqual(root, override.resolve())


class PortableDataMigrationTest(unittest.TestCase):
    def test_copies_legacy_data_once_without_overwriting(self) -> None:
        from project_paths import migrate_portable_data

        with tempfile.TemporaryDirectory() as tmpdir:
            legacy = Path(tmpdir) / "backend"
            data_root = Path(tmpdir) / "Ticket_AUTO"
            (legacy / "Resources" / "data").mkdir(parents=True)
            (legacy / "Resources" / "data" / "data.xlsx").write_bytes(b"roster")
            (legacy / ".runtime" / "api_cert").mkdir(parents=True)
            (legacy / ".runtime" / "api_devices.json").write_text("{}", encoding="utf-8")

            copied = migrate_portable_data(legacy, data_root)
            self.assertEqual(sorted(copied), [".runtime", "Resources"])
            self.assertEqual((data_root / "Resources" / "data" / "data.xlsx").read_bytes(), b"roster")
            self.assertTrue((data_root / ".runtime" / "api_devices.json").exists())
            self.assertTrue((legacy / "Resources" / "data" / "data.xlsx").exists())  # 원본 보존

            (legacy / "Resources" / "data" / "data.xlsx").write_bytes(b"older")
            self.assertEqual(migrate_portable_data(legacy, data_root), [])
            self.assertEqual((data_root / "Resources" / "data" / "data.xlsx").read_bytes(), b"roster")

    def test_same_folder_is_noop(self) -> None:
        from project_paths import migrate_portable_data

        with tempfile.TemporaryDirectory() as tmpdir:
            self.assertEqual(migrate_portable_data(Path(tmpdir), Path(tmpdir)), [])
