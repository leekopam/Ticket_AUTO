"""티켓 확인 화면 로컬 API 계약: 상태 조회, 시작·중지, 카메라·초점 저장, 명단 교체 조건과 처리 완료 복원."""
from __future__ import annotations

import io
import tempfile
from types import SimpleNamespace
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient
from openpyxl import Workbook

from backend.events import EventHub
from backend.local_api import APP_ORIGIN, create_local_api_app
from backend.scan_api import create_scan_router, order_result
from models.order_model import Order
from services.excel_service import ExcelService
from services.receipt_settings_store import ReceiptSettingsStore
from services.windows_camera_service import CameraDevice

PORT = 50600
HEADERS = {"Authorization": "Bearer t", "Origin": APP_ORIGIN}


def _roster_bytes(rows: list[tuple[str, str, str]]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(["번호", "주문번호", "주문자명", "수령확인"])
    for index, (order, name, received) in enumerate(rows, 1):
        ws.append([index, order, name, received])
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


class FakeRuntime:
    def __init__(self) -> None:
        self.state = "IDLE"
        self.calls: list[tuple] = []

    def start(self):
        self.calls.append(("start",))
        self.state = "RUNNING"
        return True

    def stop(self):
        self.calls.append(("stop",))
        self.state = "IDLE"
        return True

    def change_camera(self, index):
        self.calls.append(("camera", index))

    def apply_scanner_focus_settings(self, mode, value):
        self.calls.append(("focus", mode, value))
        if mode == "manual" and self.manual_unsupported:
            return "현재 카메라는 수동 초점을 지원하지 않습니다."
        return "초점 적용"

    manual_unsupported = False

    def get_scanner_focus_capability(self):
        if self.manual_unsupported:
            return SimpleNamespace(manual_focus_supported=False, focus_min=None, focus_max=None)
        return None

    def open_witchform_login_page(self):
        return self.state == "RUNNING"

    def relogin(self):
        return self.state == "RUNNING"

    def open_scanner_camera_settings(self):
        self.calls.append(("camera_settings",))
        return self.state == "RUNNING"


class FakeCameras:
    def __init__(self) -> None:
        self.calls = 0
        self.devices = [CameraDevice(0, "노트북 카메라"), CameraDevice(1, "USB 웹캠")]

    def list_cameras(self):
        self.calls += 1
        return list(self.devices)


class ScanApiTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        self.data_path = root / "data.xlsx"
        self.data_path.write_bytes(_roster_bytes([("ORDER-001", "김하늘", "2026-11-28 12:00:00"), ("ORDER-002", "박서준", "")]))
        self.settings_store = ReceiptSettingsStore(str(root / "receipt.json"))
        self.runtime = FakeRuntime()
        self.hub = EventHub()
        patcher = mock.patch("backend.scan_api.copy_data_file_to_managed_location",
                             side_effect=lambda src: self.data_path.write_bytes(Path(src).read_bytes()) and self.data_path)
        patcher.start()
        self.addCleanup(patcher.stop)
        # 명단 파일 위치를 임시 파일로 고정(실제 프로젝트 명단 유무와 무관하게)
        self.roster_path = self.data_path
        roster_patch = mock.patch("backend.scan_api.ensure_managed_data_file", side_effect=lambda: self.roster_path)
        roster_patch.start()
        self.addCleanup(roster_patch.stop)
        self.recent: list[dict] = []
        self.cameras = FakeCameras()
        router = create_scan_router(
            runtime_manager=self.runtime, camera_service=self.cameras, settings_store=self.settings_store,
            excel_provider=lambda: ExcelService(str(self.data_path)), last_result=lambda: None,
            recent_outcomes=lambda: self.recent, publish=self.hub.publish,
        )
        app = create_local_api_app(token="t", port=PORT, hub=self.hub, snapshot_provider=dict,
                                   request_shutdown=lambda: None, routers=(router,))
        self.client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_state_lists_cameras_roster_counts_and_runtime(self) -> None:
        data = self.client.get("/local/v1/scan", headers=HEADERS).json()
        self.assertEqual([c["name"] for c in data["cameras"]], ["노트북 카메라", "USB 웹캠"])
        self.assertEqual((data["roster"]["received"], data["roster"]["pending"]), (1, 1))
        self.assertEqual(data["runtime"], "IDLE")

    def test_state_reuses_last_camera_list_until_refresh(self) -> None:
        """화면 재진입마다 카메라를 다시 열어 보지 않는다(상태 조회 지연 방지). 새로고침만 다시 찾는다."""
        self.client.get("/local/v1/scan", headers=HEADERS)
        self.cameras.devices.append(CameraDevice(2, "새 카메라"))
        again = self.client.get("/local/v1/scan", headers=HEADERS).json()
        self.assertEqual(self.cameras.calls, 1)
        self.assertEqual(len(again["cameras"]), 2)
        refreshed = self.client.get("/local/v1/scan/cameras", headers=HEADERS).json()
        self.assertEqual([c["name"] for c in refreshed["cameras"]][-1], "새 카메라")
        after = self.client.get("/local/v1/scan", headers=HEADERS).json()
        self.assertEqual(len(after["cameras"]), 3)
        self.assertEqual(self.cameras.calls, 2)

    def test_camera_probe_failure_keeps_last_list(self) -> None:
        self.client.get("/local/v1/scan", headers=HEADERS)
        self.cameras.list_cameras = mock.Mock(side_effect=OSError("장치 오류"))
        refreshed = self.client.get("/local/v1/scan/cameras", headers=HEADERS).json()
        self.assertEqual(len(refreshed["cameras"]), 2)

    def test_state_includes_recent_outcomes(self) -> None:
        """화면을 다시 열어도 최근 처리 결과가 보이도록 상태에 함께 준다."""
        self.recent.append({"outcome": "received", "order_id": "A1_B1", "name": "김하늘", "message": "", "at": "12:00:00"})
        data = self.client.get("/local/v1/scan", headers=HEADERS).json()
        self.assertEqual([r["outcome"] for r in data["recent_outcomes"]], ["received"])

    def test_start_stop_and_camera_change_persist(self) -> None:
        self.client.post("/local/v1/scan/start", headers=HEADERS)
        self.client.post("/local/v1/scan/camera", headers=HEADERS, json={"index": 1})
        self.client.post("/local/v1/scan/stop", headers=HEADERS)
        self.assertEqual(self.runtime.calls, [("start",), ("camera", 1), ("stop",)])
        self.assertEqual(self.settings_store.load().camera_index, 1)

    def test_rejected_manual_focus_reverts_to_auto(self) -> None:
        self.runtime.manual_unsupported = True
        data = self.client.put("/local/v1/scan/focus", headers=HEADERS, json={"mode": "manual", "value": 8.5}).json()
        self.assertEqual(data["focus"]["mode"], "auto")
        self.assertIn("지원하지 않습니다", data["message"])
        saved = self.settings_store.load()
        self.assertEqual((saved.scanner_focus_mode, saved.scanner_manual_focus_value), ("auto", None))

    def test_manual_focus_requires_value(self) -> None:
        missing = self.client.put("/local/v1/scan/focus", headers=HEADERS, json={"mode": "manual"})
        ok = self.client.put("/local/v1/scan/focus", headers=HEADERS, json={"mode": "manual", "value": 120})
        self.assertEqual(missing.status_code, 422)
        self.assertEqual(ok.json()["message"], "초점 적용")
        self.assertEqual(self.settings_store.load().scanner_focus_mode, "manual")

    def test_camera_settings_open_only_while_running(self) -> None:
        url = "/local/v1/scan/camera/settings"
        self.assertEqual(self.client.post(url, headers=HEADERS).json()["error"]["code"], "CAMERA_SETTINGS_UNAVAILABLE")
        self.client.post("/local/v1/scan/start", headers=HEADERS)
        self.assertEqual(self.client.post(url, headers=HEADERS).json(), {"ok": True})

    def test_witchform_needs_running_runtime(self) -> None:
        self.assertEqual(self.client.post("/local/v1/scan/witchform/open", headers=HEADERS).status_code, 409)

    def test_roster_replace_blocked_while_running(self) -> None:
        self.runtime.state = "RUNNING"
        response = self.client.post("/local/v1/scan/roster", headers=HEADERS, params={"name": "new.xlsx"},
                                    content=_roster_bytes([("ORDER-009", "새 주문", "")]))
        self.assertEqual(response.json()["error"]["code"], "RUNTIME_ACTIVE")

    def test_roster_replace_restores_received_and_rejects_bad_files(self) -> None:
        new = _roster_bytes([("ORDER-001", "김하늘", ""), ("ORDER-003", "이도윤", "")])
        response = self.client.post("/local/v1/scan/roster", headers=HEADERS, params={"name": "new.xlsx"}, content=new)
        self.assertEqual(response.json()["restored"], 1)
        self.assertTrue(ExcelService(str(self.data_path)).find_order("ORDER-001").is_received)
        bad = self.client.post("/local/v1/scan/roster", headers=HEADERS, params={"name": "a.csv"}, content=b"x")
        self.assertEqual(bad.status_code, 415)

    def test_roster_replace_keeps_needs_check_time_and_processing_device(self) -> None:
        # PRD F03·F28: 준비 단계 명단 교체도 현재 행사 기록(확인필요 차단·처리 시각·처리 기기)을 보존한다
        excel = ExcelService(str(self.data_path))
        excel.ensure_app_columns()
        self.assertTrue(excel.mark_order_status("ORDER-002", "확인필요"))
        self.assertTrue(excel.mark_order_processing_time("ORDER-001", "2026-11-28 12:00:05"))
        self.assertTrue(excel.append_operation({
            "request_id": "r1", "order_id": "ORDER-001", "action": "scan_receipt", "device_id": "d1",
            "device_name": "S24", "state": "succeeded", "result_json": "{}",
            "created_at": "2026-11-28 12:00:00", "updated_at": "2026-11-28 12:00:05",
        }))
        new = _roster_bytes([("ORDER-001", "김하늘", ""), ("ORDER-002", "박서준", ""), ("ORDER-003", "이도윤", "")])
        response = self.client.post("/local/v1/scan/roster", headers=HEADERS, params={"name": "new.xlsx"}, content=new)
        self.assertEqual(response.status_code, 200, response.text)
        after = ExcelService(str(self.data_path))
        self.assertTrue(after.find_order("ORDER-001").is_received)
        self.assertEqual(after.find_order("ORDER-001").processing_time, "2026-11-28 12:00:05")
        self.assertTrue(after.find_order("ORDER-002").needs_check)
        self.assertEqual([op.get("device_name") for op in after.list_operations()], ["S24"])

    def test_new_install_without_roster_guides_selection_and_blocks_start(self) -> None:
        self.roster_path = Path(self._tmp.name) / "missing.xlsx"
        roster = self.client.get("/local/v1/scan", headers=HEADERS).json()["roster"]
        self.assertEqual((roster["present"], roster["total"]), (False, 0))
        start = self.client.post("/local/v1/scan/start", headers=HEADERS)
        self.assertEqual(start.json()["error"]["code"], "NO_ROSTER")
        self.assertEqual(self.runtime.calls, [])

    def test_order_result_splits_tickets(self) -> None:
        order = Order(order_number="O-1", name="가", phone="", seat="", goods=["입장권 x1", "키링 x2"])
        self.assertEqual(order_result(order, ["입장권"])["ticket_items"], ["입장권 x1"])
        self.assertEqual(order_result(order, ["입장권"])["goods_quantity"], 2)

    def test_order_result_includes_previous_receipt_time(self) -> None:
        # 이미 받은 주문을 다시 찍었을 때 화면에 수령 시각을 보여 준다
        order = Order(order_number="O-2", name="나", phone="", seat="", goods=[], received_at="2026-11-29 10:00:00")
        self.assertEqual(order_result(order, [])["received_at"], "2026-11-29 10:00:00")
        self.assertEqual(order_result(Order(order_number="O-3", name="다", phone="", seat="", goods=[]), [])["received_at"], "")


if __name__ == "__main__":
    unittest.main()
