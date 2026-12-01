"""설정 화면 로컬 API 계약: 사운드 규칙·음원 추가 검사·미리 듣기·카운트·테스트 도구·테스트 QR.

실제 프로젝트 음원 폴더·설정 파일을 건드리지 않도록 모두 임시 폴더로 격리한다.
"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from backend.events import EventHub
from backend.local_api import APP_ORIGIN, create_local_api_app
from backend.settings_api import SOUND_FILE_MAX_BYTES, create_settings_router
from services.receipt_settings_store import ReceiptSettingsStore
from services.scan_success_sound_service import ScanSuccessSoundService, ScanSuccessSoundStateStore
from services.ticket_debug_settings_store import TicketDebugSettingsStore

PORT = 50400
HEADERS = {"Authorization": "Bearer t", "Origin": APP_ORIGIN}


class FakeAudio:
    def __init__(self) -> None:
        self.played: list[str] = []
        self.stopped = 0

    def play_file(self, path: str) -> bool:
        self.played.append(path)
        return path.endswith(".mp3")

    def stop(self) -> None:
        self.stopped += 1


class SettingsApiTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        self.sound_dir = root / "sound"
        self.sound_dir.mkdir()
        (self.sound_dir / "bell.mp3").write_bytes(b"ID3")
        patches = [
            mock.patch("backend.settings_api.ensure_managed_sound_dir", return_value=self.sound_dir),
            mock.patch("backend.settings_api.make_project_relative_path", side_effect=lambda p: f"Resources/sound/{Path(p).name}"),
        ]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)
        self.hub = EventHub()
        self.published: list[tuple[str, dict]] = []
        self.audio = FakeAudio()
        self.revealed: list[Path] = []
        self.sound_service = ScanSuccessSoundService(state_store=ScanSuccessSoundStateStore(str(root / "count.json")))
        router = create_settings_router(
            settings_store=ReceiptSettingsStore(str(root / "receipt.json")),
            debug_store=TicketDebugSettingsStore(str(root / "debug.json")),
            sound_service=self.sound_service,
            audio_player=self.audio,
            publish=lambda kind, data: (self.published.append((kind, data)), self.hub.publish(kind, data))[1],
            reveal=self.revealed.append,
        )
        app = create_local_api_app(token="t", port=PORT, hub=self.hub, snapshot_provider=dict,
                                   request_shutdown=lambda: None, routers=(router,))
        self.client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def upload(self, name: str, data: bytes):
        return self.client.post("/local/v1/settings/sound/files", headers=HEADERS, params={"name": name}, content=data)

    def test_initial_state_lists_project_sounds_and_debug_defaults_off(self) -> None:
        data = self.client.get("/local/v1/settings", headers=HEADERS).json()
        self.assertEqual(data["sound"]["bundled"], ["Resources/sound/bell.mp3"])
        self.assertEqual(data["sound"]["rules"], [])
        self.assertEqual(set(data["debug"].values()), {False})

    def test_upload_adds_rule_without_overwriting_same_name(self) -> None:
        self.assertEqual(self.upload("bell.mp3", b"new").status_code, 200)
        self.assertEqual((self.sound_dir / "bell.mp3").read_bytes(), b"ID3")
        self.assertTrue((self.sound_dir / "bell (2).mp3").exists())
        rules = self.client.get("/local/v1/settings", headers=HEADERS).json()["sound"]["rules"]
        self.assertEqual([r["sound_path"] for r in rules], ["Resources/sound/bell (2).mp3"])

    def test_upload_rejects_wrong_type_empty_and_oversized(self) -> None:
        self.assertEqual(self.upload("evil.exe", b"x").json()["error"]["code"], "UNSUPPORTED_SOUND")
        self.assertEqual(self.upload("../../a.mp3", b"").json()["error"]["code"], "EMPTY_SOUND")
        self.assertEqual(self.upload("big.wav", b"0" * (SOUND_FILE_MAX_BYTES + 1)).status_code, 413)
        self.assertFalse((self.sound_dir.parent / "a.mp3").exists())

    def test_saving_rules_normalizes_general_weights_and_publishes(self) -> None:
        seq_before = self.hub.seq
        body = {"rules": [
            {"name": "A", "sound_path": "Resources/sound/a.mp3", "weight": 30},
            {"name": "B", "sound_path": "Resources/sound/b.mp3", "weight": 30},
            {"name": "특수", "sound_path": "Resources/sound/c.mp3", "trigger_type": "every_n", "trigger_value": "10"},
        ]}
        rules = self.client.put("/local/v1/settings/sound/rules", headers=HEADERS, json=body).json()["rules"]
        general = [r["weight"] for r in rules if r["trigger_type"] == "always"]
        self.assertAlmostEqual(sum(general), 100.0)
        self.assertEqual(self.hub.seq, seq_before + 1)  # settings.changed 한 번

    def put_rules(self, rules: list[dict], **extra) -> list[dict]:
        response = self.client.put("/local/v1/settings/sound/rules", headers=HEADERS, json={"rules": rules, **extra})
        return response.json()["rules"]

    def test_weight_edit_keeps_entered_value_and_splits_rest(self) -> None:
        # 기존 화면과 같게: 50% 입력은 그대로, 나머지 50%를 다른 음원이 기존 비율대로 나눈다
        rules = [{"name": n, "sound_path": f"Resources/sound/{n}.mp3", "weight": w} for n, w in (("A", 50), ("B", 30), ("C", 20))]
        saved = self.put_rules(rules, rebalance="edit", edited_index=0)
        self.assertEqual([r["weight"] for r in saved], [50.0, 30.0, 20.0])
        rules[1]["weight"] = 60
        saved = self.put_rules(rules, rebalance="edit", edited_index=1)
        self.assertEqual(saved[1]["weight"], 60.0)
        self.assertAlmostEqual(saved[0]["weight"] + saved[2]["weight"], 40.0)
        self.assertGreater(saved[0]["weight"], saved[2]["weight"])

    def test_toggle_and_add_split_general_weights_equally(self) -> None:
        rules = [{"name": n, "sound_path": f"Resources/sound/{n}.mp3", "weight": w} for n, w in (("A", 70), ("B", 30))]
        saved = self.put_rules(rules, rebalance="equal")
        self.assertEqual([r["weight"] for r in saved], [50.0, 50.0])
        added = self.client.post("/local/v1/settings/sound/bundled", headers=HEADERS,
                                 json={"sound_path": "Resources/sound/bell.mp3"}).json()["rules"]
        self.assertAlmostEqual(sum(r["weight"] for r in added), 100.0)
        self.assertLess(max(r["weight"] for r in added) - min(r["weight"] for r in added), 0.02)

    def test_reveal_opens_only_registered_existing_sound(self) -> None:
        sound = self.sound_dir / "bell.mp3"
        self.put_rules([{"name": "bell", "sound_path": str(sound)}])
        ok = self.client.post("/local/v1/settings/sound/reveal", headers=HEADERS, json={"sound_path": str(sound)})
        other = self.client.post("/local/v1/settings/sound/reveal", headers=HEADERS,
                                 json={"sound_path": "C:/Windows/notepad.exe"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(self.revealed, [sound])
        self.assertEqual(other.json()["error"]["code"], "SOUND_NOT_FOUND")

    def test_preview_reports_playback_failure(self) -> None:
        ok = self.client.post("/local/v1/settings/sound/preview", headers=HEADERS, json={"sound_path": "a.mp3"})
        bad = self.client.post("/local/v1/settings/sound/preview", headers=HEADERS, json={"sound_path": "a.wav"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(bad.json()["error"]["code"], "PLAY_FAILED")

    def test_count_reset_and_debug_flags_persist(self) -> None:
        self.sound_service.save_success_count(7)
        self.assertEqual(self.client.post("/local/v1/settings/sound/count-reset", headers=HEADERS).json()["count"], 0)
        saved = self.client.put("/local/v1/settings/debug", headers=HEADERS, json={"offline_scan_mode": True}).json()
        self.assertTrue(saved["offline_scan_mode"])
        self.assertFalse(saved["count_scan_success_as_processed"])
        # 변경 알림에 테스트 옵션 상태가 실려 모든 화면 머리줄 배지가 바로 갱신된다
        kind, data = self.published[-1]
        self.assertEqual(kind, "settings.changed")
        self.assertTrue(data["debug"]["offline_scan_mode"])

    def test_sound_options_save_enabled_and_boost(self) -> None:
        state = self.client.get("/local/v1/settings", headers=HEADERS).json()["sound"]
        self.assertEqual((state["enabled"], state["boost"], state["boost_levels"]), (True, 100, [100, 150, 200, 300]))
        saved = self.client.put("/local/v1/settings/sound/options", headers=HEADERS, json={"boost": 200}).json()
        self.assertEqual((saved["enabled"], saved["boost"]), (True, 200))
        saved = self.client.put("/local/v1/settings/sound/options", headers=HEADERS, json={"enabled": False}).json()
        self.assertEqual((saved["enabled"], saved["boost"]), (False, 200))
        self.assertEqual(self.audio.stopped, 1)  # 끄면 재생 중인 소리도 멈춘다
        bad = self.client.put("/local/v1/settings/sound/options", headers=HEADERS, json={"boost": 250})
        self.assertEqual(bad.status_code, 422)

    def test_sound_file_serves_only_managed_sounds(self) -> None:
        ok = self.client.get("/local/v1/settings/sound/file", headers=HEADERS, params={"path": str(self.sound_dir / "bell.mp3")})
        self.assertEqual((ok.status_code, ok.content), (200, b"ID3"))
        outside = Path(self._tmp.name) / "secret.mp3"
        outside.write_bytes(b"x")
        denied = self.client.get("/local/v1/settings/sound/file", headers=HEADERS, params={"path": str(outside)})
        self.assertEqual(denied.status_code, 404)

    def test_test_qr_contains_uppercased_test_order(self) -> None:
        data = self.client.post("/local/v1/settings/test-qr", headers=HEADERS, json={"order_number": "demo-002"}).json()
        self.assertTrue(data["payload"].endswith("test_order=DEMO-002"))
        self.assertTrue(data["png_base64"])


if __name__ == "__main__":
    unittest.main()
