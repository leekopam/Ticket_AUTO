"""휴대폰 QR은 PC 스캔 루프에서만 성공으로 확정한다."""
from __future__ import annotations

import queue
import threading
import time
from types import SimpleNamespace

from main import AppState, Application


class _Scanner:
    running = True

    def is_running(self) -> bool:
        return self.running

    def get_next_qr(self, timeout_sec: float = 0.1) -> None:
        time.sleep(0.01)
        return None

    def set_scanning_enabled(self, value: bool) -> None:
        pass

    def set_status_message(self, message: str) -> None:
        pass

    def set_auth_ready(self, value: bool) -> None:
        pass


def test_phone_qr_uses_pc_loop_and_excel_result():
    app = Application.__new__(Application)
    app._state = AppState.READY
    app._stop_requested = False
    app._relogin_requested = False
    app._control_lock = threading.Lock()
    app._phone_scans = queue.Queue()
    app._active_phone_scan = None
    app._last_scan_order = None
    app._scan_was_received = False
    app._scan_web_already_received = False
    app._last_status_message = ""
    app._status_listener = None
    app._order_listener = None
    app._scanner_view = _Scanner()
    app._excel_service = SimpleNamespace(find_order=lambda number: SimpleNamespace(is_received=True))
    app._load_ticket_debug_settings = lambda: SimpleNamespace(offline_scan_mode=False)

    def process(qr_url: str, allow_auth_retry: bool) -> None:
        assert qr_url == "https://witchform.com/qrcode_link.php?ticket=1"
        app._emit_order(SimpleNamespace(order_number="AAAA_BBBB", name="", is_received=False))
        app._enter_ready("수령 완료")
        app._scanner_view.running = False

    app._process_qr = process
    worker = threading.Thread(target=app._main_loop)
    worker.start()
    result = app.process_phone_qr("https://witchform.com/qrcode_link.php?ticket=1")
    worker.join(timeout=2)
    assert not worker.is_alive()
    assert result == {"state": "succeeded", "order_id": "AAAA_BBBB", "message": "수령 완료"}


def test_phone_qr_allowed_in_offline_scan_mode():
    """오프라인 스캔 테스트 모드에서도 휴대폰 수령 처리를 허용한다."""
    app = Application.__new__(Application)
    app._state = AppState.READY
    app._stop_requested = False
    app._relogin_requested = False
    app._control_lock = threading.Lock()
    app._phone_scans = queue.Queue()
    app._active_phone_scan = None
    app._last_scan_order = None
    app._scan_was_received = False
    app._scan_web_already_received = False
    app._last_status_message = ""
    app._status_listener = None
    app._order_listener = None
    app._scanner_view = _Scanner()
    app._excel_service = SimpleNamespace(find_order=lambda number: SimpleNamespace(is_received=True))
    app._load_ticket_debug_settings = lambda: SimpleNamespace(offline_scan_mode=True)

    def process(qr_url: str, allow_auth_retry: bool) -> None:
        app._emit_order(SimpleNamespace(order_number="AAAA_BBBB", name="", is_received=False))
        app._enter_ready("수령 완료")
        app._scanner_view.running = False

    app._process_qr = process
    worker = threading.Thread(target=app._main_loop)
    worker.start()
    result = app.process_phone_qr("https://witchform.com/qrcode_link.php?test_order=AAAA_BBBB")
    worker.join(timeout=2)
    assert not worker.is_alive()
    assert result["state"] == "succeeded"


def test_phone_qr_accepted_after_previous_error_state():
    """직전 스캔이 ERROR로 끝나도 다음 휴대폰 스캔은 처리된다."""
    app = Application.__new__(Application)
    app._state = AppState.ERROR
    app._stop_requested = False
    app._relogin_requested = False
    app._control_lock = threading.Lock()
    app._phone_scans = queue.Queue()
    app._active_phone_scan = None
    app._last_scan_order = None
    app._scan_was_received = False
    app._scan_web_already_received = False
    app._last_status_message = ""
    app._status_listener = None
    app._order_listener = None
    app._scanner_view = _Scanner()
    app._excel_service = SimpleNamespace(find_order=lambda number: SimpleNamespace(is_received=True))
    app._load_ticket_debug_settings = lambda: SimpleNamespace(offline_scan_mode=False)

    def process(qr_url: str, allow_auth_retry: bool) -> None:
        app._emit_order(SimpleNamespace(order_number="AAAA_BBBB", name="", is_received=False))
        app._enter_ready("수령 완료")
        app._scanner_view.running = False

    app._process_qr = process
    worker = threading.Thread(target=app._main_loop)
    worker.start()
    result = app.process_phone_qr("https://witchform.com/qrcode_link.php?ticket=1")
    worker.join(timeout=2)
    assert not worker.is_alive()
    assert result["state"] == "succeeded"


def test_phone_qr_rejected_when_offline_runtime_not_started():
    """오프라인 모드에서도 런타임 미시작이면 안내 메시지로 거절한다."""
    app = Application.__new__(Application)
    app._state = AppState.AUTH_WAIT
    app._stop_requested = False
    app._control_lock = threading.Lock()
    app._phone_scans = queue.Queue()
    app._load_ticket_debug_settings = lambda: SimpleNamespace(offline_scan_mode=True)

    result = app.process_phone_qr("https://witchform.com/qrcode_link.php?test_order=AAAA_BBBB")
    assert result == {
        "state": "rejected",
        "message": "PC 티켓 확인을 먼저 시작해주세요.",
    }


def test_duplicate_qr_cooldown_covers_alternating_scans():
    """A→B→A 교대 스캔도 쿨다운 내 동일 QR은 중복으로 판정한다."""
    app = Application.__new__(Application)
    app._recent_qr = {}
    app._qr_repeat_cooldown_sec = 2.0

    assert app._is_duplicate_qr("qr-a") is False
    assert app._is_duplicate_qr("qr-b") is False
    assert app._is_duplicate_qr("qr-a") is True
    # 쿨다운 경과 후에는 정상 스캔으로 통과한다
    app._recent_qr["qr-a"] -= 3.0
    assert app._is_duplicate_qr("qr-a") is False


class _OneQrScanner(_Scanner):
    """PC 카메라가 QR 하나를 읽고 멈춘다."""

    def __init__(self, qr_url: str) -> None:
        self._queue = [qr_url]

    def get_next_qr(self, timeout_sec: float = 0.1):
        if self._queue:
            return self._queue.pop()
        self.running = False
        return None


def _pc_scan_app(process, find_order):
    app = Application.__new__(Application)
    app._state = AppState.READY
    app._stop_requested = False
    app._relogin_requested = False
    app._control_lock = threading.Lock()
    app._phone_scans = queue.Queue()
    app._active_phone_scan = None
    app._last_status_message = ""
    app._status_listener = None
    app._order_listener = None
    app._recent_qr = {}
    app._qr_repeat_cooldown_sec = 3.0
    app._scanner_view = _OneQrScanner("https://witchform.com/qrcode_link.php?ticket=9")
    app._excel_service = SimpleNamespace(find_order=find_order)
    app._process_qr = lambda qr_url, allow_auth_retry: process(app)
    results: list[dict] = []
    app.set_result_listener(results.append)
    return app, results


def test_pc_scan_reports_already_processed_outcome():
    """PC 스캔도 휴대폰과 같은 판정으로 '이미 처리됨'을 화면에 알린다."""
    def process(app):
        app._emit_order(SimpleNamespace(order_number="AAAA_BBBB", name="김하늘", is_received=True))
        app._enter_ready("이미 수령완료된 주문입니다 (주문정보만 표시)")

    app, results = _pc_scan_app(process, lambda number: SimpleNamespace(is_received=True))
    app._main_loop()
    assert [r["outcome"] for r in results] == ["already_processed"]
    assert results[0]["order_id"] == "AAAA_BBBB" and results[0]["name"] == "김하늘"


def test_pc_scan_reports_not_found_with_order_number():
    """명단에 없는 주문은 '주문 없음'과 QR의 주문번호를 알린다."""
    def process(app):
        app._scan_order_missing = "ZZZZ_9999"
        app._enter_error("주문번호를 찾을 수 없습니다: ZZZZ_9999")

    app, results = _pc_scan_app(process, lambda number: None)
    app._main_loop()
    assert results == [{"outcome": "not_found", "order_id": "ZZZZ_9999", "name": "", "message": "주문번호를 찾을 수 없습니다: ZZZZ_9999"}]


def test_pc_scan_exception_keeps_runtime_and_marks_needs_check():
    """카메라 스캔 처리 중 예외(엑셀 잠금 등)가 나도 런타임을 끝내지 않고 확인필요를 남긴다."""
    status_calls: list[tuple[str, str]] = []

    def process(app):
        app._emit_order(SimpleNamespace(order_number="AAAA_BBBB", name="", is_received=False))
        raise PermissionError("data.xlsx 잠김")

    app, _results = _pc_scan_app(process, find_order=lambda number: None)
    app._excel_service.mark_order_status = lambda number, status: status_calls.append((number, status)) or True

    app._main_loop()

    assert app._state == AppState.ERROR
    assert status_calls == [("AAAA_BBBB", "확인필요")]


def test_phone_request_cancelled_before_start_is_not_processed(monkeypatch):
    """대기 한도를 넘긴 폰 요청은 취소되고, 런타임이 나중에 꺼내도 위치폼 처리를 하지 않는다."""
    import main as app_main

    monkeypatch.setattr(app_main, "PHONE_SCAN_QUEUE_WAIT_SEC", 0.01)
    app = Application.__new__(Application)
    app._state = AppState.READY
    app._stop_requested = False
    app._control_lock = threading.Lock()
    app._phone_scans = queue.Queue()
    app._load_ticket_debug_settings = lambda: SimpleNamespace(offline_scan_mode=False)

    result = app.process_phone_qr("https://witchform.com/qrcode_link.php?ticket=1")

    assert result["state"] == "rejected"
    assert app._phone_scans.get_nowait().try_start() is False


def test_stop_rejects_queued_phone_requests():
    """중지 시 큐에 남은 폰 요청은 바로 '처리 안 함'으로 끝나 슬롯을 붙잡지 않는다."""
    from main import _PhoneScan

    app = Application.__new__(Application)
    app._phone_scans = queue.Queue()
    request = _PhoneScan("https://witchform.com/qrcode_link.php?ticket=1")
    app._phone_scans.put(request)

    app._reject_pending_phone_scans()

    assert request.done.is_set()
    assert request.result["state"] == "rejected"
    assert request.try_start() is False
