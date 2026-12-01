"""주문 검색 화면 로컬 API 계약: 목록·검색·필터, 재출력(기록 불변), 초기화 조건."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient
from openpyxl import Workbook

from backend.events import EventHub
from backend.local_api import APP_ORIGIN, create_local_api_app
from backend.orders_api import ORDERS_CHANGED, create_orders_router
from models.receipt_settings_model import ReceiptSettings
from services.excel_service import ExcelService

PORT = 50300
HEADERS = {"Authorization": "Bearer t", "Origin": APP_ORIGIN}


def _roster(path: Path) -> None:
    wb = Workbook()
    ws = wb.active
    ws.append(["번호", "주문번호", "주문자명", "주문자연락처", "좌석번호", "[상품1] 일반 입장권", "[상품2] 키링", "수령확인"])
    ws.append([1, "ORDER-001", "김하늘", "010-1111-2222", "A-1", 1, 2, "2026-11-28 12:00:00"])
    ws.append([2, "ORDER-002", "박서준", "010-3333-4444", "B-2", 1, 0, ""])
    wb.save(path)
    wb.close()


class OrdersApiTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        path = Path(self._tmp.name) / "data.xlsx"
        _roster(path)
        self.excel = ExcelService(str(path))
        self.hub = EventHub()
        self.runtime_state = "IDLE"
        settings = ReceiptSettings()
        settings.ticket_product_names = ["일반 입장권"]
        roster_patch = mock.patch("backend.orders_api.ensure_managed_data_file", return_value=path)
        roster_patch.start()
        self.addCleanup(roster_patch.stop)
        router = create_orders_router(
            excel_provider=lambda: self.excel, settings_provider=lambda: settings,
            device_lookup=lambda _id: None, runtime_state=lambda: self.runtime_state, hub=self.hub,
        )
        app = create_local_api_app(token="t", port=PORT, hub=self.hub, snapshot_provider=dict,
                                   request_shutdown=lambda: None, routers=(router,))
        self.client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def get(self, **params) -> dict:
        response = self.client.get("/local/v1/orders", headers=HEADERS, params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_lists_all_orders_with_ticket_goods_split_and_counts(self) -> None:
        data = self.get()
        self.assertEqual((data["total"], data["counts"]), (2, {"received": 1, "pending": 1}))
        first = data["orders"][0]
        self.assertEqual(first["ticket_items"], ["일반 입장권 x1"])
        self.assertEqual(first["goods_items"], ["키링 x2"])
        self.assertEqual((first["device_text"], first["time_text"]), ("PC", "11-28 12:00:00"))
        self.assertEqual(data["orders"][1]["device_text"], "")

    def test_cancelled_and_refunded_orders_left_out_of_list_counts_and_goods(self) -> None:
        # PRD F04·F05: 취소·환불 주문은 기본 운영 목록·건수·상품별 수량에 넣지 않는다
        path = Path(self._tmp.name) / "status.xlsx"
        wb = Workbook()
        ws = wb.active
        ws.append(["주문번호", "주문자명", "주문자연락처", "주문상태", "[상품1] 일반 입장권", "[상품2] 키링"])
        ws.append(["ORDER-001", "김하늘", "010-1111-2222", "결제완료", 1, 2])
        ws.append(["ORDER-003", "이취소", "010-5555-6666", "주문취소", 1, 3])
        ws.append(["ORDER-004", "최환불", "010-7777-8888", "환불완료", 1, 4])
        wb.save(path)
        wb.close()
        self.excel = ExcelService(str(path))
        data = self.get()
        self.assertEqual([o["order_number"] for o in data["orders"]], ["ORDER-001"])
        self.assertEqual((data["total"], data["counts"]), (1, {"received": 0, "pending": 1}))
        self.assertEqual([(g["name"], g["remaining"], g["total"]) for g in data["goods_summary"]], [("키링", 2, 2)])

    def _needs_check_roster(self) -> None:
        path = Path(self._tmp.name) / "check.xlsx"
        wb = Workbook()
        ws = wb.active
        ws.append(["주문번호", "주문자명", "주문자연락처", "진행상태", "주문상태", "[상품1] 일반 입장권", "[상품2] 키링", "수령확인"])
        ws.append(["ORDER-001", "김하늘", "010-1111-2222", "결제완료", "확인필요", 1, 2, ""])
        ws.append(["ORDER-002", "박서준", "010-3333-4444", "결제완료", "", 1, 1, ""])
        wb.save(path)
        wb.close()
        self.excel = ExcelService(str(path))

    def resolve(self, number: str, result: str):
        return self.client.post(f"/local/v1/orders/{number}/resolve", headers=HEADERS, json={"result": result})

    def test_list_marks_needs_check_orders_as_pending_with_flag(self) -> None:
        # PRD F42·AC11: 확인 필요는 미처리에 포함되고 사유로만 구분한다
        self._needs_check_roster()
        data = self.get()
        flags = {o["order_number"]: (o["received"], o["needs_check"]) for o in data["orders"]}
        self.assertEqual(flags, {"ORDER-001": (False, True), "ORDER-002": (False, False)})
        self.assertEqual(data["goods_summary"], [{"name": "키링", "remaining": 3, "total": 3}])

    def test_pc_resolves_needs_check_as_received(self) -> None:
        # PRD F17: 처리로 확정하면 수령 상태와 상품 집계가 함께 바뀐다
        self._needs_check_roster()
        res = self.resolve("ORDER-001", "received")
        self.assertEqual(res.status_code, 200, res.text)
        order = self.excel.find_order("ORDER-001")
        self.assertTrue(order.is_received)
        self.assertEqual(order.order_status, "거래종료")
        self.assertEqual(self.get()["goods_summary"], [{"name": "키링", "remaining": 1, "total": 3}])

    def test_pc_resolves_needs_check_as_pending_restores_original_status(self) -> None:
        self._needs_check_roster()
        res = self.resolve("ORDER-001", "pending")
        self.assertEqual(res.status_code, 200, res.text)
        order = self.excel.find_order("ORDER-001")
        self.assertFalse(order.is_received)
        self.assertEqual(order.order_status, "결제완료")
        self.assertFalse(order.needs_check)

    def test_resolve_rejects_orders_without_needs_check_and_unknown_values(self) -> None:
        self._needs_check_roster()
        self.assertEqual(self.resolve("ORDER-002", "received").status_code, 409)
        self.assertEqual(self.resolve("ORDER-404", "received").status_code, 404)
        self.assertEqual(self.resolve("ORDER-001", "maybe").status_code, 422)
        self.assertFalse(self.excel.find_order("ORDER-002").is_received)

    def test_unpaid_orders_left_out_of_list_counts_and_goods(self) -> None:
        # PRD F05: 진행상태가 결제완료가 아닌 주문(빈 값·입금대기)은 기본 목록·건수·상품 수량에서 뺀다
        path = Path(self._tmp.name) / "paid.xlsx"
        wb = Workbook()
        ws = wb.active
        ws.append(["주문번호", "주문자명", "주문자연락처", "진행상태", "주문상태", "[상품1] 일반 입장권", "[상품2] 키링"])
        ws.append(["ORDER-001", "김하늘", "010-1111-2222", "결제완료", "", 1, 2])
        ws.append(["ORDER-005", "정입금", "010-9999-0000", "입금대기", "", 1, 5])
        ws.append(["ORDER-006", "빈상태", "010-9999-0001", "", "", 1, 7])
        wb.save(path)
        wb.close()
        self.excel = ExcelService(str(path))
        data = self.get()
        self.assertEqual([o["order_number"] for o in data["orders"]], ["ORDER-001"])
        self.assertEqual([(g["name"], g["remaining"], g["total"]) for g in data["goods_summary"]], [("키링", 2, 2)])

    def test_received_filter_lists_latest_processed_first(self) -> None:
        self.excel.mark_order_received("ORDER-002", "2026-11-29 09:00:00")
        self.excel.mark_order_received("ORDER-001", "2026-11-28 12:00:00")
        rows = self.get(filter="received")["orders"]
        self.assertEqual([row["order_number"] for row in rows], ["ORDER-002", "ORDER-001"])

    def test_goods_summary_counts_whole_event_and_keeps_sold_out(self) -> None:
        # 입장권 제외, 검색·필터와 무관한 행사 전체 기준. 다 나간 상품도 남은 0으로 남는다(칸 자리 고정)
        self.excel.mark_order_received("ORDER-001", "")
        self.assertEqual(self.get(filter="received")["goods_summary"], [{"name": "키링", "remaining": 2, "total": 2}])
        self.excel.mark_order_received("ORDER-001", "2026-11-29 10:00:00")
        self.assertEqual(self.get()["goods_summary"], [{"name": "키링", "remaining": 0, "total": 2}])

    def test_search_by_order_number_name_phone_digits_and_goods(self) -> None:
        for query, expected in (("order-002", ["ORDER-002"]), ("하늘", ["ORDER-001"]), ("01033334444", ["ORDER-002"]), ("키링", ["ORDER-001"])):
            with self.subTest(query=query):
                self.assertEqual([o["order_number"] for o in self.get(q=query)["orders"]], expected)

    def test_phone_processed_order_shows_and_searches_device_name(self) -> None:
        # 휴대폰이 처리한 주문은 그 휴대폰 이름, 작업 기록 없는 수령은 PC로 표시하고 기기 이름으로 찾을 수 있다
        self.excel.append_operation({"request_id": "req-1", "order_id": "ORDER-001", "device_id": "abcdef123", "device_name": "창구 폰", "status": "succeeded"})
        rows = {o["order_number"]: o["device_text"] for o in self.get()["orders"]}
        self.assertEqual(rows["ORDER-001"], "창구 폰")
        self.assertEqual([o["order_number"] for o in self.get(q="창구")["orders"]], ["ORDER-001"])

    def test_filters_and_rejects_unknown_filter(self) -> None:
        self.assertEqual([o["order_number"] for o in self.get(filter="pending")["orders"]], ["ORDER-002"])
        bad = self.client.get("/local/v1/orders", headers=HEADERS, params={"filter": "x"})
        self.assertEqual(bad.status_code, 422)

    def test_goods_filter_quantity_and_ticket_classification_choices(self) -> None:
        # 굿즈 구매 필터는 입장권만 산 주문을 빼고, 굿즈 수량은 입장권을 뺀 수량 합이다
        data = self.get(filter="goods")
        self.assertEqual([o["order_number"] for o in data["orders"]], ["ORDER-001"])
        self.assertEqual(data["orders"][0]["goods_quantity"], 2)
        self.assertEqual(self.get()["orders"][1]["goods_quantity"], 0)
        # 입장권 분류 팝업: 명단의 상품 열 전체와 현재 고른 입장권
        self.assertEqual((data["products"], data["ticket_names"]), (["일반 입장권", "키링"], ["일반 입장권"]))

    def test_new_install_without_roster_returns_empty_list(self) -> None:
        missing = Path(self._tmp.name) / "missing.xlsx"
        with mock.patch("backend.orders_api.ensure_managed_data_file", return_value=missing):
            data = self.get()
        self.assertEqual((data["total"], data["orders"]), (0, []))

    def test_reprint_does_not_change_receipt_record(self) -> None:
        with mock.patch("backend.orders_api.print_order_receipt", return_value=1) as printer:
            response = self.client.post("/local/v1/orders/ORDER-002/reprint", headers=HEADERS)
        self.assertEqual(response.json(), {"ok": True, "copies": 1})
        printer.assert_called_once()
        self.assertEqual(self.excel.find_order("ORDER-002").received_at, "")

    def test_reprint_failure_and_missing_order_explain_next_step(self) -> None:
        with mock.patch("backend.orders_api.print_order_receipt", side_effect=RuntimeError("offline")):
            failed = self.client.post("/local/v1/orders/ORDER-001/reprint", headers=HEADERS)
        missing = self.client.post("/local/v1/orders/NOPE/reprint", headers=HEADERS)
        self.assertIn("프린터", failed.json()["error"]["message"])
        self.assertEqual(missing.status_code, 404)

    def test_reset_requires_stopped_runtime_and_publishes_change(self) -> None:
        self.runtime_state = "RUNNING"
        blocked = self.client.post("/local/v1/orders/reset-processing", headers=HEADERS)
        self.assertEqual(blocked.json()["error"]["code"], "RUNTIME_ACTIVE")
        self.assertTrue(self.excel.find_order("ORDER-001").is_received)

        self.runtime_state = "IDLE"
        published: list[str] = []
        original = self.hub.publish
        self.hub.publish = lambda event_type, data: published.append(event_type) or original(event_type, data)
        done = self.client.post("/local/v1/orders/reset-processing", headers=HEADERS)
        self.assertEqual(done.json()["receipts"], 1)
        self.assertFalse(self.excel.find_order("ORDER-001").is_received)
        self.assertEqual(published, [ORDERS_CHANGED])


if __name__ == "__main__":
    unittest.main()
