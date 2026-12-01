"""Electron 화면용 백엔드 진입점(화면 없는 Python 프로세스).

실행: python -m backend.app   (환경변수 TICKET_AUTO_LOCAL_TOKEN 필수)
- 127.0.0.1의 빈 포트에 로컬 API를 열고 표준출력에 `READY <port>` 한 줄을 쓴다.
- 표준입력이 닫히면(Electron 종료·비정상 종료) 스스로 정상 종료한다.
"""
from __future__ import annotations

import base64
import logging
import os
import socket
import sys
import threading
import time
from collections import deque
from datetime import datetime

import uvicorn

from backend.camera_stream import FrameBroadcaster, encode_frame
from backend.composition import create_phone_link_service, create_runtime_manager
from backend.events import EventHub
from backend.file_watch import watch_file
from backend.local_api import create_local_api_app
from backend.logging_setup import setup_file_logging
from backend.orders_api import create_orders_router
from backend.process_job import join_kill_on_close_job
from backend.receipt_api import create_receipt_router
from backend.scan_api import ORDERS_CHANGED, create_scan_router, order_result
from backend.settings_api import create_settings_router
from backend.setup_api import PAIRING_CHANGED, create_setup_router
from project_paths import (
    ensure_managed_data_file,
    ensure_managed_sound_dir,
    ensure_managed_templates_dir,
    migrate_frozen_portable_data,
    resolve_project_path,
)
from services.excel_service import ExcelService
from services.internet_quality_service import InternetQualityMonitor
from services.receipt_canvas_store import ReceiptCanvasStore
from services.receipt_settings_store import ReceiptSettingsStore
from services.renderer_audio_service import RendererAudioService
from services.scan_success_sound_service import ScanSuccessSoundService
from services.ticket_debug_settings_store import TicketDebugSettingsStore
from services.windows_audio_service import WindowsAudioService
from services.windows_camera_service import WindowsCameraService
from services.windows_printer_service import WindowsPrinterService

logger = logging.getLogger(__name__)

TOKEN_ENV = "TICKET_AUTO_LOCAL_TOKEN"
LOOPBACK_HOST = "127.0.0.1"
READY_PREFIX = "READY"
READY_POLL_SEC = 0.05
GRACEFUL_SHUTDOWN_SEC = 2


def bind_loopback_socket() -> socket.socket:
    """127.0.0.1의 빈 포트를 잡는다(0.0.0.0 금지)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind((LOOPBACK_HOST, 0))
    return sock


def watch_stdin_close(on_close) -> threading.Thread:
    """부모(Electron)가 사라져 표준입력이 끝나면 on_close를 부른다."""
    def _watch() -> None:
        # sys.stdin(버퍼) 대신 파일 디스크립터를 직접 읽는다. 버퍼 잠금을 쥔 채 막혀 있으면
        # 인터프리터 종료 시 "could not acquire lock for <stdin>" 치명 오류로 프로세스가 죽는다.
        try:
            fd = sys.stdin.fileno()
            while os.read(fd, 1024):
                pass
        except (OSError, ValueError, AttributeError):
            logger.warning("표준입력 감시 실패, 부모 종료 감지 불가", exc_info=True)
            return
        logger.info("표준입력 종료 감지: 백엔드 종료")
        on_close()

    thread = threading.Thread(target=_watch, name="stdin-watch", daemon=True)
    thread.start()
    return thread


class CurrentExcel:
    """현재 행사 명단 파일의 ExcelService. 파일이 바뀌면 새로 만들고, 같으면 조회 캐시를 재사용한다."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._path = ""
        self._service: ExcelService | None = None

    def __call__(self) -> ExcelService:
        path = str(ensure_managed_data_file())
        with self._lock:
            if self._service is None or path != self._path:
                self._service = ExcelService(path)
                self._path = path
            return self._service


def _use_utf8_stdio() -> None:
    """Electron이 표준출력·오류를 UTF-8로 읽으므로 Windows 기본 코드페이지(cp949)를 쓰지 않는다."""
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")


def main() -> int:
    _use_utf8_stdio()
    if "--self-check" in sys.argv:
        # 설치본 자가 점검: 화면 없이 주요 의존성(QR·카메라·엑셀·프린터·소리·브라우저·LAN 서버)을 한 번씩 거친다.
        from services.self_check_service import run_self_check_cli

        return run_self_check_cli(sys.argv[1:], required_modules=("fastapi", "uvicorn"))
    # 예전 설치본은 빌드 폴더 안에 데이터를 뒀다. 로그·설정을 열기 전에 새 데이터 폴더로 한 번 옮긴다.
    migrated = migrate_frozen_portable_data()
    setup_file_logging()
    if migrated:
        logger.info("예전 설치본 데이터를 새 데이터 폴더로 복사: %s", ", ".join(migrated))
    # 설치본은 번들 자원(소리·영수증 서식)과 데이터 폴더가 다르므로 없는 파일만 데이터 폴더로 채운다.
    ensure_managed_sound_dir()
    ensure_managed_templates_dir()
    # 이후 띄우는 Chromium 등 자식은 백엔드가 어떻게 끝나든 함께 끝난다(핸들은 끝까지 유지).
    job_joined = join_kill_on_close_job()
    token = os.environ.get(TOKEN_ENV, "")
    if not token:
        print(f"{TOKEN_ENV} 환경변수가 필요합니다.", file=sys.stderr)
        return 2

    settings_store = ReceiptSettingsStore(str(resolve_project_path(".runtime/receipt_settings.json")))
    hub = EventHub()
    # 효과음은 화면(Electron)이 Web Audio로 재생해 음량 키우기를 적용한다. 화면이 없으면 Windows MCI로 재생.
    audio_player = RendererAudioService(
        publish=hub.publish,
        has_listener=lambda: hub.has_subscribers,
        boost_provider=lambda: settings_store.load().qr_scan_sound_boost,
        fallback=WindowsAudioService(),
    )
    runtime_manager = create_runtime_manager(camera_index=settings_store.load().camera_index, audio_service=audio_player)
    phone_link = create_phone_link_service(
        runtime_manager, ticket_names_provider=lambda: list(settings_store.load().ticket_product_names or [])
    )
    current_excel = CurrentExcel()
    frames = FrameBroadcaster()
    last_result: dict[str, dict | None] = {"value": None}
    # 최근 처리 결과 5건: 화면을 다시 열어도 유지된다(프로세스 메모리, 재시작하면 비움).
    recent_outcomes: deque[dict] = deque(maxlen=5)

    def on_order(order) -> None:
        # 스캔한 주문을 화면에 알린다. 처리 결과 문구는 runtime.state 메시지로 이어서 온다.
        result = order_result(order, list(settings_store.load().ticket_product_names or []))
        last_result["value"] = result
        hub.publish("scan.result", result)

    def on_frame(b64_jpeg: str) -> None:
        if frames.has_viewers:  # 보는 화면이 없으면 디코딩하지 않는다
            frames.publish(encode_frame(base64.b64decode(b64_jpeg)))

    def scanned_goods_quantity(result: dict) -> int:
        """판정한 주문이 직전에 화면에 알린 주문과 같으면 그 굿즈 수량(최근 처리 표시용), 아니면 0."""
        shown = last_result["value"] or {}
        same_order = str(result.get("order_id") or "").upper() == str(shown.get("order_number") or "").upper() != ""
        return int(shown.get("goods_quantity") or 0) if same_order else 0

    def on_result(result: dict) -> None:
        outcome = {**result, "at": datetime.now().strftime("%H:%M:%S"), "goods_quantity": scanned_goods_quantity(result)}
        recent_outcomes.appendleft(outcome)
        hub.publish("scan.outcome", outcome)
        # 판정은 엑셀 기록이 끝난 뒤에 온다. 수령 집계·주문 목록을 이때 다시 읽게 한다.
        hub.publish(ORDERS_CHANGED, {})

    runtime_manager.set_order_listener(on_order)
    runtime_manager.set_result_listener(on_result)
    runtime_manager.set_camera_frame_listener(on_frame)
    runtime_manager.set_camera_status_listener(lambda message: hub.publish("camera.status", {"message": message or ""}))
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

    debug_store = TicketDebugSettingsStore()
    # 휴대폰 연결 요청이 들어오면 모든 화면에 바로 알린다(연결 화면 3초 조회를 기다리지 않게)
    phone_link.set_pending_listener(lambda: hub.publish(PAIRING_CHANGED, {"pending": len(phone_link.pending_approvals())}))
    app = create_local_api_app(
        token=token,
        port=port,
        hub=hub,
        # 테스트 옵션(오프라인 스캔 등)은 재연결 때도 머리줄 배지에 바로 보이게 스냅샷에 함께 담는다
        snapshot_provider=lambda: {
            "runtime": {"state": runtime_manager.state},
            "debug": debug_store.load().to_dict(),
            "pairing_pending": len(phone_link.pending_approvals()),  # 머리줄 연결 요청 알림
        },
        request_shutdown=request_shutdown,
        camera=frames,
        routers=(
            create_scan_router(
                runtime_manager=runtime_manager,
                camera_service=WindowsCameraService(),
                settings_store=settings_store,
                excel_provider=current_excel,
                last_result=lambda: last_result["value"],
                recent_outcomes=lambda: list(recent_outcomes),
                publish=hub.publish,
            ),
            create_orders_router(
                excel_provider=current_excel,
                settings_provider=settings_store.load,
                device_lookup=phone_link.device_for_device_id,
                runtime_state=lambda: runtime_manager.state,
                hub=hub,
            ),
            create_receipt_router(
                settings_store=settings_store,
                canvas_store=ReceiptCanvasStore(),
                printer_service=WindowsPrinterService(),
                excel_provider=current_excel,
                library_dir=resolve_project_path(".runtime/receipt_library"),
            ),
            create_settings_router(
                settings_store=settings_store,
                debug_store=debug_store,
                sound_service=ScanSuccessSoundService(),
                audio_player=audio_player,
                publish=hub.publish,
            ),
            create_setup_router(
                phone_link=phone_link,
                excel_provider=current_excel,
                ticket_names_provider=lambda: list(settings_store.load().ticket_product_names or []),
                quality_monitor=InternetQualityMonitor(
                    log_path=str(resolve_project_path(".runtime/internet_quality_log.jsonl"))
                ),
                hub=hub,
            ),
        ),
    )
    # 열린 이벤트·카메라 WebSocket 때문에 종료가 늘어지지 않게 정상 종료 대기에 상한을 둔다.
    config = uvicorn.Config(
        app, log_level="warning", access_log=False, log_config=None,
        timeout_graceful_shutdown=GRACEFUL_SHUTDOWN_SEC,
    )
    server = uvicorn.Server(config)
    server_holder["server"] = server

    watch_stdin_close(request_shutdown)
    # 스캔 판정을 거치지 않는 명단 변경(휴대폰 서버의 확인필요 기록, 엑셀 직접 수정)도 화면이 다시 읽게 한다.
    watch_file(ensure_managed_data_file, lambda: hub.publish(ORDERS_CHANGED, {}))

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
        phone_link.stop()
        runtime_manager.stop()
        logger.info("백엔드 종료 완료 job=%s", "on" if job_joined else "off")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
