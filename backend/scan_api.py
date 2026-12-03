"""티켓 확인 화면 로컬 API: 운영 시작·중지, 카메라·초점, 위치폼 로그인, 행사 명단 교체.

QR 인식·위치폼 수령·엑셀 기록·인쇄·사운드는 기존 런타임(main.Application)이 그대로 처리한다(자동 수령 계약 유지).
화면은 runtime.state·scan.result·camera.status 이벤트와 카메라 WebSocket으로 결과를 받는다.
"""
from __future__ import annotations

import logging
import tempfile
import threading
from pathlib import Path
from typing import Callable, Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from backend.local_api import API_PREFIX, error_response
from models.order_model import Order
from project_paths import copy_data_file_to_managed_location, ensure_managed_data_file
from services.excel_service import ExcelService
from services.receipt_settings_store import ReceiptSettingsStore
from viewmodels.order_rules import active_orders, goods_quantity, split_order_goods

logger = logging.getLogger(__name__)

PREFIX = f"{API_PREFIX}/scan"
ORDERS_CHANGED = "orders.changed"
ROSTER_MAX_BYTES = 30 * 1024 * 1024
ROSTER_EXTENSIONS = {".xlsx", ".xlsm"}
# 명단 교체는 스캔과 엑셀 기록이 겹치지 않게 런타임이 멈춰 있을 때만 허용한다.
ROSTER_ALLOWED_RUNTIME_STATES = {"IDLE", "ERROR"}


class CameraBody(BaseModel):
    index: int = Field(ge=0, le=9)


class FocusBody(BaseModel):
    mode: Literal["auto", "manual"]
    value: float | None = Field(default=None, ge=0, le=1000)


def order_result(order: Order, ticket_names: list[str]) -> dict:
    """스캔된 주문을 화면 표시용으로 바꾼다(일반 상품과 입장권을 나눈다)."""
    general, tickets = split_order_goods(order.goods, ticket_names)
    return {
        "order_number": order.order_number,
        "name": order.name,
        "phone": order.phone,
        "seat": order.seat or "",
        "received": order.is_received,
        # 이미 받은 주문을 다시 찍었을 때 언제 받았는지 보여 준다(새로 받는 주문은 기록 전이라 빈 값).
        "received_at": order.received_at or "",
        "ticket_items": tickets,
        "goods_items": general,
        "goods_quantity": goods_quantity(general),
    }


def create_scan_router(
    *,
    runtime_manager,
    camera_service,
    settings_store: ReceiptSettingsStore,
    excel_provider: Callable[[], ExcelService],
    last_result: Callable[[], dict | None],
    recent_outcomes: Callable[[], list[dict]] = lambda: [],
    publish: Callable[[str, dict], int],
) -> APIRouter:
    router = APIRouter(prefix=PREFIX)
    control_lock = threading.Lock()  # 시작·중지·카메라 변경이 겹치지 않게

    # 카메라 찾기는 장치를 실제로 열어 보느라 2~4초 걸린다. 상태 조회(화면 진입마다)는 마지막 목록을 쓰고,
    # 다시 찾기는 처음 한 번과 '카메라 목록 새로고침'(GET /cameras)에서만 한다. 새로 꽂은 카메라는 새로고침으로 보인다.
    camera_cache: dict[str, list[dict]] = {}

    def cameras(*, refresh: bool = False) -> list[dict]:
        cached = camera_cache.get("list")
        if cached is not None and not refresh:
            return cached
        try:
            found = [{"index": c.index, "name": c.name} for c in camera_service.list_cameras()]
        except Exception:
            logger.warning("카메라 목록을 읽지 못함", exc_info=True)
            return cached or []
        camera_cache["list"] = found
        return found

    def focus_state(settings) -> dict:
        try:
            capability = runtime_manager.get_scanner_focus_capability()
        except Exception:
            capability = None
        manual_supported = getattr(capability, "manual_focus_supported", None)
        return {
            "mode": settings.scanner_focus_mode,
            "value": settings.scanner_manual_focus_value,
            "manual_supported": manual_supported,
            "min": getattr(capability, "focus_min", None),
            "max": getattr(capability, "focus_max", None),
        }

    def roster_state() -> dict:
        # present: 명단 파일이 있음(새 설치 PC는 없음), readable: 열어서 주문을 읽음
        if not ensure_managed_data_file().exists():
            return {"total": 0, "received": 0, "pending": 0, "present": False, "readable": False}
        try:
            # 명단 건수도 기본 운영 대상(취소·환불 제외) 기준(PRD F04)
            orders = active_orders(excel_provider().search_orders_all(""))
        except Exception:
            logger.warning("명단을 읽지 못함", exc_info=True)
            return {"total": 0, "received": 0, "pending": 0, "present": True, "readable": False}
        received = sum(1 for o in orders if o.is_received)
        return {"total": len(orders), "received": received, "pending": len(orders) - received,
                "present": True, "readable": True}

    @router.get("")
    def scan_state() -> dict:
        settings = settings_store.load()
        return {
            "runtime": runtime_manager.state,
            "cameras": cameras(),
            "camera_index": settings.camera_index,
            "focus": focus_state(settings),
            "roster": roster_state(),
            "auto_print": settings.qr_scan_auto_print_enabled,
            "last_result": last_result(),
            "recent_outcomes": recent_outcomes(),
        }

    @router.post("/start")
    def start():
        if not ensure_managed_data_file().exists():
            return error_response("NO_ROSTER", "행사 명단 파일을 먼저 선택하세요.", 409)
        with control_lock:
            if not runtime_manager.start():
                return error_response("START_FAILED", "운영을 시작하지 못했어요. 카메라 연결과 명단 파일을 확인하세요.", 409)
        return {"ok": True}

    @router.post("/stop")
    def stop():
        with control_lock:
            if not runtime_manager.stop():
                return error_response("STOP_TIMEOUT", "운영이 아직 멈추지 않았어요. 잠시 뒤 다시 확인하세요.", 409)
        return {"ok": True}

    @router.post("/camera")
    def change_camera(body: CameraBody):
        settings = settings_store.load()
        settings.camera_index = body.index
        settings_store.save(settings)
        with control_lock:
            runtime_manager.change_camera(body.index)
        return {"ok": True, "camera_index": body.index}

    @router.get("/cameras")
    def refresh_cameras() -> dict:
        return {"cameras": cameras(refresh=True)}

    @router.put("/focus")
    def save_focus(body: FocusBody):
        if body.mode == "manual" and body.value is None:
            return error_response("FOCUS_VALUE_REQUIRED", "수동 초점 값을 정하세요.", 422)
        settings = settings_store.load()
        settings.scanner_focus_mode = body.mode
        settings.scanner_manual_focus_value = body.value
        settings_store.save(settings)
        message = runtime_manager.apply_scanner_focus_settings(body.mode, body.value)
        state = focus_state(settings)
        if body.mode == "manual" and state["manual_supported"] is False:
            # 카메라가 수동 초점을 거부하면 자동으로 되돌려 저장한다(기존 앱과 같음). 화면과 실제 동작이 어긋나지 않게.
            settings.scanner_focus_mode = "auto"
            settings.scanner_manual_focus_value = None
            settings_store.save(settings)
            state = focus_state(settings)
        return {"ok": True, "message": message or "초점 설정을 저장했어요.", "focus": state}

    @router.post("/witchform/open")
    def open_witchform():
        if not runtime_manager.open_witchform_login_page():
            return error_response("WITCHFORM_UNAVAILABLE", "운영을 시작한 뒤 위치폼을 열 수 있어요.", 409)
        return {"ok": True}

    @router.post("/camera/settings")
    def open_camera_settings():
        # 노출·초점이 안 맞을 때 카메라 드라이버(Windows/제조사) 설정 창을 연다. 운영 중 카메라에만 열린다.
        if not runtime_manager.open_scanner_camera_settings():
            return error_response("CAMERA_SETTINGS_UNAVAILABLE", "운영 중인 카메라의 설정 창을 열지 못했어요. 운영을 시작했는지 확인하세요.", 409)
        return {"ok": True}

    @router.post("/witchform/relogin")
    def relogin():
        if not runtime_manager.relogin():
            return error_response("RELOGIN_FAILED", "위치폼 재로그인을 시작하지 못했어요. 운영 중인지 확인하세요.", 409)
        return {"ok": True}

    @router.post("/roster")
    async def replace_roster(request: Request, name: str = ""):
        if Path(name).suffix.lower() not in ROSTER_EXTENSIONS:
            return error_response("UNSUPPORTED_ROSTER", "위치폼에서 받은 .xlsx 명단 파일을 선택하세요.", 415)
        if runtime_manager.state not in ROSTER_ALLOWED_RUNTIME_STATES:
            return error_response("RUNTIME_ACTIVE", "스캔을 중지한 뒤 명단을 바꾸세요.", 409)
        data = await request.body()
        if not data or len(data) > ROSTER_MAX_BYTES:
            return error_response("ROSTER_SIZE", "명단 파일이 비어 있거나 30MB를 넘어요.", 413)
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / Path(name).name
            source.write_bytes(data)
            try:
                if not ExcelService(str(source)).has_order_column():
                    return error_response("NO_ORDER_COLUMN", "가져올 파일에 '주문번호' 헤더가 없어 적용하지 않았어요.", 422)
            except Exception as exc:
                return error_response("UNREADABLE_ROSTER", f"명단 파일을 읽지 못했어요. {exc}", 422)
            current = excel_provider()
            event_records = current.get_event_records()  # 교체 전 현재 행사 기록(처리·확인필요·작업 이력) 보존
            copy_data_file_to_managed_location(source)
        excel = excel_provider()
        excel.ensure_app_columns()
        restored = excel.restore_event_records(event_records)
        publish(ORDERS_CHANGED, {})
        return {"ok": True, "restored": restored, "roster": roster_state()}

    return router
