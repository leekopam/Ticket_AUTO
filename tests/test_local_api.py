"""PC 화면용 로컬 API 계약 테스트: 검사 3종, 스냅샷, 이벤트, 종료."""
from __future__ import annotations

import threading
import unittest

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.events import RESYNC_EVENT, SUBSCRIBER_QUEUE_MAX, EventHub, _deliver, _Subscriber
from backend.local_api import (
    APP_ORIGIN,
    WS_CLOSE_FORBIDDEN,
    WS_CLOSE_UNAUTHORIZED,
    create_local_api_app,
)

TOKEN = "test-token"
PORT = 50123
BASE = f"http://127.0.0.1:{PORT}"
WS_BASE = f"ws://127.0.0.1:{PORT}"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
APP_HEADERS = {**AUTH, "Origin": APP_ORIGIN}


class LocalApiTestBase(unittest.TestCase):
    def setUp(self) -> None:
        self.hub = EventHub()
        self.shutdown_calls = 0

        def request_shutdown() -> None:
            self.shutdown_calls += 1

        app = create_local_api_app(
            token=TOKEN,
            port=PORT,
            hub=self.hub,
            snapshot_provider=lambda: {"runtime": {"state": "IDLE"}},
            request_shutdown=request_shutdown,
        )
        self.client = TestClient(app, base_url=BASE)


class RequestGuardTest(LocalApiTestBase):
    def test_health_with_token_from_app_origin(self) -> None:
        response = self.client.get("/local/v1/system/health", headers=APP_HEADERS)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True})

    def test_missing_or_wrong_token_is_rejected(self) -> None:
        for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": TOKEN}):
            response = self.client.get("/local/v1/system/health", headers=headers)
            self.assertEqual(response.status_code, 401, headers)
            self.assertEqual(response.json()["error"]["code"], "UNAUTHORIZED")

    def test_foreign_host_is_rejected_even_with_token(self) -> None:
        # DNS 재바인딩: 공격 도메인이 127.0.0.1을 가리켜도 Host 헤더는 공격 도메인이다.
        response = self.client.get(
            "/local/v1/system/health", headers={**AUTH, "Host": f"evil.example:{PORT}"}
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "FORBIDDEN_HOST")

    def test_web_page_origin_is_rejected_even_with_token(self) -> None:
        response = self.client.get(
            "/local/v1/system/health", headers={**AUTH, "Origin": "https://evil.example"}
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "FORBIDDEN_ORIGIN")

    def test_no_cors_headers_are_sent(self) -> None:
        response = self.client.get("/local/v1/system/health", headers=APP_HEADERS)
        self.assertNotIn("access-control-allow-origin", response.headers)


class SnapshotAndShutdownTest(LocalApiTestBase):
    def test_snapshot_carries_current_seq(self) -> None:
        self.hub.publish("runtime.state", {"state": "RUNNING"})
        response = self.client.get("/local/v1/snapshot", headers=APP_HEADERS)
        self.assertEqual(response.json(), {"seq": 1, "runtime": {"state": "IDLE"}})

    def test_shutdown_requests_server_exit(self) -> None:
        response = self.client.post("/local/v1/system/shutdown", headers=APP_HEADERS)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.shutdown_calls, 1)


class EventSocketTest(LocalApiTestBase):
    def _connect(self, origin: str = APP_ORIGIN):
        return self.client.websocket_connect(f"{WS_BASE}/local/v1/events", headers={"Origin": origin})

    def test_authenticated_socket_receives_published_events(self) -> None:
        with self._connect() as ws:
            ws.send_json({"token": TOKEN})
            self.assertEqual(ws.receive_json()["type"], "system.ready")
            threading.Thread(target=self.hub.publish, args=("runtime.state", {"state": "RUNNING"})).start()
            message = ws.receive_json()
        self.assertEqual(message, {"type": "runtime.state", "seq": 1, "data": {"state": "RUNNING"}})

    def test_wrong_first_message_token_closes_socket(self) -> None:
        with self._connect() as ws:
            ws.send_json({"token": "wrong"})
            with self.assertRaises(WebSocketDisconnect) as ctx:
                ws.receive_json()
        self.assertEqual(ctx.exception.code, WS_CLOSE_UNAUTHORIZED)

    def test_foreign_origin_socket_is_refused(self) -> None:
        with self.assertRaises(WebSocketDisconnect) as ctx:
            with self._connect(origin="https://evil.example") as ws:
                ws.receive_json()
        self.assertEqual(ctx.exception.code, WS_CLOSE_FORBIDDEN)


class EventHubOverflowTest(unittest.TestCase):
    def test_overflow_replaces_backlog_with_single_resync(self) -> None:
        # 전달 함수만 직접 호출해 이벤트 루프 실행 순서에 영향받지 않게 한다.
        subscriber = _Subscriber(loop=None)
        for seq in range(1, SUBSCRIBER_QUEUE_MAX + 6):
            _deliver(subscriber, {"type": "orders.changed", "seq": seq, "data": {}})

        messages = []
        while not subscriber.queue.empty():
            messages.append(subscriber.queue.get_nowait())
        self.assertEqual(messages[0]["type"], RESYNC_EVENT)
        self.assertEqual([m["seq"] for m in messages], list(range(SUBSCRIBER_QUEUE_MAX + 1, SUBSCRIBER_QUEUE_MAX + 6)))


if __name__ == "__main__":
    unittest.main()
