"""연결 화면 로컬 API 계약: 상태 조회, 서버·QR, 승인, 기기 작업, 이름 변경, 변경 알림."""
from __future__ import annotations

import time
import unittest

from fastapi.testclient import TestClient

from backend.events import EventHub
from backend.local_api import APP_ORIGIN, create_local_api_app
from backend.setup_api import DEVICES_CHANGED, create_setup_router
from services.internet_quality_service import InternetQualityState
from services.pairing_service import DeviceInfo, PendingApproval

TOKEN = "t"
PORT = 50200
HEADERS = {"Authorization": f"Bearer {TOKEN}", "Origin": APP_ORIGIN}


def _now_text() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


class FakePhoneLink:
    def __init__(self) -> None:
        self.running = False
        self.payload: dict | None = None
        self.devices = [
            DeviceInfo("uid:a", "a", "Galaxy A", "창구 1", "", _now_text(), False, ("h-a",), 18, 3.0, 0),
            DeviceInfo("uid:b", "b", "Galaxy B", "", "", "", True, ("h-b",)),
        ]
        self.pending = [PendingApproval("ticket-1", "Galaxy C", time.time())]
        self.calls: list[tuple] = []

    def list_devices(self):
        return list(self.devices)

    def pending_approvals(self):
        return list(self.pending)

    def start(self):
        self.running = True
        self.payload = {"addr": "https://192.168.0.10:8765", "join_code": "j1"}
        return self.payload

    def reissue_join_code(self):
        return self.start()
    def open_pairing_session(self, ttl_sec):
        self.calls.append(("open", ttl_sec))
        return self.start()
    def close_pairing_session(self):
        self.calls.append(("close",))

    def stop(self):
        self.running, self.payload = False, None

    def approve(self, ticket):
        self.calls.append(("approve", ticket))
        return ticket == "ticket-1"

    def reject(self, ticket):
        self.calls.append(("reject", ticket))

    def rename_device(self, record_id, alias):
        self.calls.append(("rename", record_id, alias))
        return record_id == "uid:a"

    def revoke_device(self, record_id):
        self.calls.append(("block", record_id))
        return True

    def disconnect_device(self, record_id):
        return False

    def unrevoke_device(self, record_id):
        return True

    def forget_device(self, record_id):
        return True

    def revoke_all(self):
        return 1

    def regenerate_cert(self):
        return None


class FakeExcel:
    def list_operations(self):
        return [{"device_id": "h-a", "state": "succeeded", "order_id": "ORDER-1", "updated_at": "2026-11-28 12:00:00"}]

    def search_orders_all(self, keyword=""):
        return []


class FakeQuality:
    def measure(self):
        return InternetQualityState("good", 24, 3, 0.0, (21, 26, 24), "12:00:00")


class FakeFirewall:
    def __init__(self) -> None:
        self.blocked: bool | None = True
        self.checks = 0
        self.allow_ok = True

    def public_inbound_blocked(self):
        self.checks += 1
        return self.blocked

    def allow_public_inbound(self):
        if self.allow_ok:
            self.blocked = False
        return self.allow_ok


class SetupApiTest(unittest.TestCase):
    def setUp(self) -> None:
        self.hub = EventHub()
        self.phone = FakePhoneLink()
        self.firewall = FakeFirewall()
        router = create_setup_router(
            phone_link=self.phone, excel_provider=FakeExcel, ticket_names_provider=list,
            quality_monitor=FakeQuality(), hub=self.hub, firewall=self.firewall,
        )
        app = create_local_api_app(
            token=TOKEN, port=PORT, hub=self.hub, snapshot_provider=dict,
            request_shutdown=lambda: None, routers=(router,),
        )
        self.client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")

    def get_state(self) -> dict:
        response = self.client.get("/local/v1/setup", headers=HEADERS)
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_state_reports_counts_rows_without_flet_colors(self) -> None:
        state = self.get_state()
        self.assertEqual(state["server"], {"running": False, "address": "서버가 꺼져 있습니다"})
        self.assertEqual(state["counts"], {"online": 1, "offline": 0, "pending": 1, "blocked": 1})
        first = state["devices"][0]
        self.assertEqual((first["display_name"], first["status_key"], first["processed_text"]), ("창구 1", "online", "처리 1건"))
        self.assertNotIn("status_bgcolor", first)
        self.assertIsNone(state["pairing_qr"])

    def test_requires_token_like_every_local_route(self) -> None:
        response = self.client.get("/local/v1/setup", headers={"Origin": APP_ORIGIN})
        self.assertEqual(response.status_code, 401)

    def test_issuing_qr_starts_server_and_returns_png(self) -> None:
        seq_before = self.hub.seq
        self.assertEqual(self.client.post("/local/v1/setup/pairing/qr", headers=HEADERS).status_code, 200)
        state = self.get_state()
        self.assertTrue(state["server"]["running"])
        self.assertTrue(state["pairing_qr"]["png_base64"])
        self.assertEqual(self.hub.seq, seq_before + 1)

    def test_pairing_popup_session_issues_short_qr_and_close_invalidates(self) -> None:
        # '휴대폰 추가' 팝업: 열 때 새 QR(유효 시간 포함), 닫으면 무효
        data = self.client.post("/local/v1/setup/pairing/session", headers=HEADERS).json()
        self.assertTrue(data["png_base64"])
        self.assertEqual((data["addr"], data["expires_in"]), ("https://192.168.0.10:8765", 180))
        self.assertIn(("open", 180), self.phone.calls)
        self.assertEqual(self.client.post("/local/v1/setup/pairing/session/close", headers=HEADERS).status_code, 200)
        self.assertIn(("close",), self.phone.calls)

    def test_pending_requests_list_and_approve_publishes_pairing_count(self) -> None:
        self.phone.pending.append(PendingApproval("ticket-2", "Galaxy D", time.time() - 30, known_device=True))
        rows = self.client.get("/local/v1/setup/pairing/pending", headers=HEADERS).json()["pending"]
        self.assertEqual([(r["pair_ticket"], r["known_device"]) for r in rows], [("ticket-2", True), ("ticket-1", False)])
        self.assertGreaterEqual(rows[0]["age_sec"], 29)
        seq_before = self.hub.seq
        self.assertEqual(self.client.post("/local/v1/setup/pairing/ticket-1/approve", headers=HEADERS).status_code, 200)
        self.assertEqual(self.hub.seq, seq_before + 2)  # devices.changed + pairing.changed

    def test_firewall_state_is_cached_and_allow_updates_it(self) -> None:
        # 확인은 8~9초라 기억해 두고, 허용하면 바로 풀린 상태를 돌려준다
        self.assertEqual(self.client.get("/local/v1/setup/firewall", headers=HEADERS).json(), {"public_blocked": True})
        self.client.get("/local/v1/setup/firewall", headers=HEADERS)
        self.assertEqual(self.firewall.checks, 1)
        self.firewall.allow_ok = False
        denied = self.client.post("/local/v1/setup/firewall/allow", headers=HEADERS)
        self.assertEqual(denied.status_code, 409)
        self.firewall.allow_ok = True
        self.assertEqual(self.client.post("/local/v1/setup/firewall/allow", headers=HEADERS).json(), {"public_blocked": False})
        self.assertEqual(self.client.get("/local/v1/setup/firewall", headers=HEADERS).json(), {"public_blocked": False})

    def test_unknown_firewall_state_does_not_warn(self) -> None:
        self.firewall.blocked = None
        self.assertEqual(self.client.get("/local/v1/setup/firewall", headers=HEADERS).json(), {"public_blocked": False})

    def test_approve_expired_ticket_reports_reason(self) -> None:
        ok = self.client.post("/local/v1/setup/pairing/ticket-1/approve", headers=HEADERS)
        expired = self.client.post("/local/v1/setup/pairing/old/approve", headers=HEADERS)
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(expired.json()["error"]["code"], "APPROVE_EXPIRED")

    def test_rename_rejects_pc_name_and_other_phone_names(self) -> None:
        url = "/local/v1/setup/devices/uid:a/rename"
        for alias in ("PC 본체", "galaxy b"):
            response = self.client.post(url, headers=HEADERS, json={"alias": alias})
            self.assertEqual(response.json()["error"]["code"], "DUPLICATE_ALIAS", alias)
        # 자기 자신의 현재 이름은 다시 저장할 수 있다
        self.assertEqual(self.client.post(url, headers=HEADERS, json={"alias": "창구 1"}).status_code, 200)

    def test_rename_is_not_swallowed_by_generic_device_action(self) -> None:
        response = self.client.post("/local/v1/setup/devices/uid:a/rename", headers=HEADERS, json={"alias": "창구 2"})
        self.assertEqual(response.status_code, 200)
        self.assertIn(("rename", "uid:a", "창구 2"), self.phone.calls)

    def test_blank_rename_and_unknown_action_are_rejected(self) -> None:
        blank = self.client.post("/local/v1/setup/devices/uid:a/rename", headers=HEADERS, json={"alias": "  "})
        unknown = self.client.post("/local/v1/setup/devices/uid:a/explode", headers=HEADERS)
        self.assertEqual(blank.json()["error"]["code"], "INVALID_ALIAS")
        self.assertEqual(unknown.status_code, 404)

    def test_failed_device_action_explains_next_step_and_publishes_nothing(self) -> None:
        seq_before = self.hub.seq
        response = self.client.post("/local/v1/setup/devices/uid:a/disconnect", headers=HEADERS)
        self.assertEqual(response.status_code, 409)
        self.assertIn("새로고침", response.json()["error"]["message"])
        self.assertEqual(self.hub.seq, seq_before)

    def test_block_publishes_devices_changed(self) -> None:
        received: list[str] = []
        original = self.hub.publish
        self.hub.publish = lambda event_type, data: received.append(event_type) or original(event_type, data)
        self.client.post("/local/v1/setup/devices/uid:a/block", headers=HEADERS)
        self.assertEqual(received, [DEVICES_CHANGED])

    def test_internet_quality_measure(self) -> None:
        response = self.client.post("/local/v1/setup/internet-quality", headers=HEADERS)
        self.assertEqual(response.json()["latency_ms"], 24)
        self.assertEqual(response.json()["title"], "양호")


if __name__ == "__main__":
    unittest.main()
