from __future__ import annotations

import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class BuildScriptContractTest(unittest.TestCase):
    def test_windows_build_script_automates_repeatable_release_build(self) -> None:
        script = ROOT / "scripts" / "build" / "build_windows.ps1"
        self.assertTrue(script.exists(), "scripts/build/build_windows.ps1 must exist.")

        source = script.read_text(encoding="utf-8-sig")
        required_fragments = [
            "$ErrorActionPreference = \"Stop\"",
            "$env:PLAYWRIGHT_BROWSERS_PATH = \"0\"",
            "-m\", \"playwright\", \"install\", \"--no-shell\", \"chromium\"",
            "chromium_headless_shell-*",
            "-m\", \"PyInstaller\", \"--clean\", \"--noconfirm\"",
            "build_support\\specs\\Ticket_AUTO_flat.spec",
            "playwright\\driver\\package\\.local-browsers",
            "Resources\\templates\\receipt_layout.json",
        ]
        for fragment in required_fragments:
            self.assertIn(fragment, source)
        self.assertNotIn("receipt_form.json", source)

    def test_windows_build_script_rejects_bundled_data_workbook(self) -> None:
        """data.xlsx는 개인정보를 포함하므로 빌드 산출물 번들이 금지된다."""
        spec = ROOT / "build_support" / "specs" / "Ticket_AUTO_flat.spec"
        spec_source = spec.read_text(encoding="utf-8-sig")
        self.assertNotIn("Resources\\data", spec_source)
        self.assertNotIn("Resources' / 'data", spec_source)

        script = ROOT / "scripts" / "build" / "build_windows.ps1"
        source = script.read_text(encoding="utf-8-sig")
        self.assertIn('Filter "*.xlsx"', source)

    def test_grouped_batch_wrapper_invokes_windows_build_script(self) -> None:
        wrapper = ROOT / "scripts" / "build" / "build_windows.bat"
        self.assertTrue(wrapper.exists(), "scripts/build/build_windows.bat must exist.")

        source = wrapper.read_text(encoding="utf-8-sig").lower()
        self.assertIn("powershell", source)
        self.assertIn('set "pythonpath="', source)
        self.assertIn("%~dp0build_windows.ps1", source)

    def test_root_pc_build_produces_electron_package(self) -> None:
        """루트 build_pc.bat는 새 Electron 설치본을, build_pc_flet.bat는 되돌리기용 Flet을 만든다."""
        source = (ROOT / "build_pc.bat").read_text(encoding="utf-8-sig")
        self.assertIn("build_support\\specs\\ticket_backend.spec", source)
        self.assertIn("npm run dist", source)
        self.assertIn("desktop\\dist\\win-unpacked\\Ticket_AUTO.exe", source)
        self.assertIn("resources\\backend\\ticket_backend.exe", source)
        # 빌드 끝에 설치본 백엔드로 자가 점검을 돌려 빠진 DLL·모듈을 잡는다
        self.assertIn("ticket_backend.exe\" --self-check", source)
        self.assertNotIn("Ticket_AUTO_flat", source)

        legacy = (ROOT / "build_pc_flet.bat").read_text(encoding="utf-8-sig")
        self.assertIn("scripts\\build\\build_windows.ps1", legacy)
        self.assertNotIn("-SpecPath", legacy)

    def test_setup_script_resolves_repository_root_before_installing(self) -> None:
        script = ROOT / "scripts" / "setup" / "setup_windows.bat"
        self.assertTrue(script.exists(), "scripts/setup/setup_windows.bat must exist.")

        source = script.read_text(encoding="utf-8-sig").lower()
        self.assertIn('cd /d "%~dp0..\\.."', source)
        self.assertIn("python -m venv .venv", source)
        self.assertIn("install -r requirements.txt", source)
        self.assertIn("playwright install chromium", source)


if __name__ == "__main__":
    unittest.main()
