"""Electron 화면용 백엔드 진입점(화면 없는 Python 프로세스).

실행: python -m backend.app   (환경변수 TICKET_AUTO_LOCAL_TOKEN 필수)
- 127.0.0.1의 빈 포트에 로컬 API를 열고 표준출력에 `READY <port>` 한 줄을 쓴다.
- 표준입력이 닫히면(Electron 종료·비정상 종료) 스스로 정상 종료한다.
"""
from __future__ import annotations

import logging
import os
import socket
import sys
import threading
import time

import uvicorn

from backend.composition import create_runtime_manager
from backend.events import EventHub
from backend.local_api import create_local_api_app
from backend.logging_setup import setup_file_logging
from backend.process_job import join_kill_on_close_job
from project_paths import resolve_project_path
from services.receipt_settings_store import ReceiptSettingsStore

logger = logging.getLogger(__name__)

TOKEN_ENV = "TICKET_AUTO_LOCAL_TOKEN"
LOOPBACK_HOST = "127.0.0.1"
READY_PREFIX = "READY"
READY_POLL_SEC = 0.05


def bind_loopback_socket() -> socket.socket:
    """127.0.0.1의 빈 포트를 잡는다(0.0.0.0 금지)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind((LOOPBACK_HOST, 0))
    return sock


def watch_stdin_close(on_close) -> threading.Thread:
    """부모(Electron)가 사라져 표준입력이 끝나면 on_close를 부른다."""
    def _watch() -> None:
        try:
            while sys.stdin.buffer.read(1024):
                pass
        except (OSError, ValueError, AttributeError):
            logger.warning("표준입력 감시 실패, 부모 종료 감지 불가", exc_info=True)
            return
        logger.info("표준입력 종료 감지: 백엔드 종료")
        on_close()

    thread = threading.Thread(target=_watch, name="stdin-watch", daemon=True)
    thread.start()
    return thread


def _use_utf8_stdio() -> None:
    """Electron이 표준출력·오류를 UTF-8로 읽으므로 Windows 기본 코드페이지(cp949)를 쓰지 않는다."""
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")


def main() -> int:
    _use_utf8_stdio()
    setup_file_logging()
    # 이후 띄우는 Chromium 등 자식은 백엔드가 어떻게 끝나든 함께 끝난다(핸들은 끝까지 유지).
    job_joined = join_kill_on_close_job()
    token = os.environ.get(TOKEN_ENV, "")
    if not token:
        print(f"{TOKEN_ENV} 환경변수가 필요합니다.", file=sys.stderr)
        return 2

    settings = ReceiptSettingsStore(str(resolve_project_path(".runtime/receipt_settings.json"))).load()
    runtime_manager = create_runtime_manager(camera_index=settings.camera_index)
    hub = EventHub()
    runtime_manager.subscribe(
        lambda state, message, timestamp: hub.publish(
            "runtime.state", {"state": state, "message": message, "timestamp": timestamp}
        )
    )

    sock = bind_loopback_socket()
    port = sock.getsockname()[1]
    server_holder: dict[str, uvicorn.Server] = {}

    def request_shutdown() -> None:
        server = server_holder.get("server")
        if server is not None:
            server.should_exit = True

    app = create_local_api_app(
        token=token,
        port=port,
        hub=hub,
        snapshot_provider=lambda: {"runtime": {"state": runtime_manager.state}},
        request_shutdown=request_shutdown,
    )
    config = uvicorn.Config(app, log_level="warning", access_log=False, log_config=None)
    server = uvicorn.Server(config)
    server_holder["server"] = server

    watch_stdin_close(request_shutdown)

    def announce_ready() -> None:
        # 서버가 실제로 받기 시작한 뒤에 준비 줄을 쓴다.
        while not server.started and not server.should_exit:
            time.sleep(READY_POLL_SEC)
        if server.started:
            print(f"{READY_PREFIX} {port}", flush=True)

    threading.Thread(target=announce_ready, name="ready-announce", daemon=True).start()
    try:
        server.run(sockets=[sock])
    finally:
        runtime_manager.stop()
        logger.info("백엔드 종료 완료 job=%s", "on" if job_joined else "off")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
