"""연결 화면(휴대폰 연결 서버·등록 휴대폰·인터넷 품질) 로컬 API.

표시 상태 계산은 viewmodels.network_viewmodel을 그대로 쓴다(Flet 네트워크 관리 탭과 같은 규칙).
휴대폰의 승인 요청은 LAN API가 받으므로 변경 알림이 없어, 화면이 3초마다 다시 조회한다
(기존 Flet 탭과 같은 주기).
"""
from __future__ import annotations

import dataclasses
import logging
import time
from typing import Callable

from fastapi import APIRouter
from pydantic import BaseModel, Field

from backend.events import EventHub
from backend.local_api import API_PREFIX, error_response
from services.excel_service import ExcelService
from services.internet_quality_service import InternetQualityMonitor
from services import firewall_service
from services.phone_link_service import PhoneLinkService, pairing_qr_png_base64
from viewmodels.network_viewmodel import QUALITY_STATE_LABELS, build_device_history, build_network_view_state

logger = logging.getLogger(__name__)

PREFIX = f"{API_PREFIX}/setup"
DEVICES_CHANGED = "devices.changed"
# 처리 기기 표기에서 PC를 가리키는 이름(휴대폰 별칭으로 쓸 수 없음)
PC_DEVICE_NAME = "PC 본체"
# 화면에 필요 없는 Flet 색 값은 응답에서 뺀다(Electron은 status_key·quality_key로 색을 정한다).
_FLET_ONLY_FIELDS = {"status_bgcolor", "status_color"}
# 요청 본문 상한(실제 저장 길이는 pairing_service.sanitize_alias가 자른다).
ALIAS_INPUT_MAX = 200
# '휴대폰 추가' 팝업의 QR 유효 시간(초). 짧게 두고 팝업이 만료 때 자동으로 새로 받는다.
PAIRING_SESSION_TTL_SEC = 180
PAIRING_CHANGED = "pairing.changed"
FIREWALL_CACHE_SEC = 300  # 방화벽 확인은 PowerShell로 8~9초 걸려 결과를 잠시 기억한다


class RenameBody(BaseModel):
    alias: str = Field(max_length=ALIAS_INPUT_MAX)


def _device_row(row) -> dict:
    return {k: v for k, v in dataclasses.asdict(row).items() if k not in _FLET_ONLY_FIELDS}


def create_setup_router(
    *,
    phone_link: PhoneLinkService,
    firewall=firewall_service,
    excel_provider: Callable[[], ExcelService],
    ticket_names_provider: Callable[[], list[str]],
    quality_monitor: InternetQualityMonitor,
    hub: EventHub,
) -> APIRouter:
    router = APIRouter(prefix=PREFIX)

    def changed() -> None:
        hub.publish(DEVICES_CHANGED, {})

    def pairing_changed() -> None:
        # 모든 화면 머리줄의 '연결 요청 N' 알림이 바로 바뀌게 대기 건수를 함께 보낸다
        hub.publish(PAIRING_CHANGED, {"pending": len(phone_link.pending_approvals())})

    def safe_operations() -> list[dict[str, str]]:
        try:
            return excel_provider().list_operations()
        except Exception:
            # 처리 건수만 비고 연결 관리는 계속 쓸 수 있어야 한다.
            logger.warning("작업 기록을 읽지 못해 처리 건수 없이 표시", exc_info=True)
            return []

    def pairing_qr() -> dict | None:
        payload = phone_link.payload if phone_link.running else None
        if not payload:
            return None
        return {"png_base64": pairing_qr_png_base64(payload), "addr": payload.get("addr", "")}

    @router.get("")
    def setup_state() -> dict:
        payload = phone_link.payload or {}
        state = build_network_view_state(
            phone_link.list_devices(),
            phone_link.pending_approvals(),
            safe_operations(),
            server_running=phone_link.running,
            server_addr=str(payload.get("addr") or ""),
            now=time.time(),
        )
        return {
            "server": {"running": state.server_running, "address": state.server_addr_text},
            "counts": {
                "online": state.online_count,
                "offline": state.offline_count,
                "pending": state.pending_count,
                "blocked": state.blocked_count,
            },
            "pending": [dataclasses.asdict(row) for row in state.pending_rows],
            "devices": [_device_row(row) for row in state.device_rows],
            "pairing_qr": pairing_qr(),
        }

    def run(action: Callable[[], object], fail_code: str, fail_message: str):
        try:
            result = action()
        except Exception as exc:
            logger.warning("%s: %s", fail_message, exc, exc_info=True)
            return error_response(fail_code, f"{fail_message} {exc}".strip(), 409)
        changed()
        return {"ok": True, "result": result if isinstance(result, (bool, int)) else None}

    @router.post("/server/start")
    def start_server():
        return run(phone_link.start, "SERVER_START_FAILED", "휴대폰 연결 서버를 시작하지 못했어요.")

    @router.post("/server/stop")
    def stop_server():
        return run(phone_link.stop, "SERVER_STOP_FAILED", "휴대폰 연결 서버를 중지하지 못했어요.")

    @router.post("/pairing/qr")
    def issue_pairing_qr():
        # 서버가 꺼져 있으면 시작하고, 켜져 있으면 새 참가 코드로 다시 발급한다.
        return run(phone_link.reissue_join_code, "PAIRING_QR_FAILED", "연결 QR을 발급하지 못했어요.")

    @router.post("/pairing/session")
    def open_pairing_session():
        try:
            payload = phone_link.open_pairing_session(PAIRING_SESSION_TTL_SEC)
        except Exception as exc:
            logger.warning("연결 QR 발급 실패: %s", exc, exc_info=True)
            return error_response("PAIRING_QR_FAILED", f"연결 QR을 발급하지 못했어요. {exc}".strip(), 409)
        changed()
        return {"png_base64": pairing_qr_png_base64(payload), "addr": payload.get("addr", ""), "expires_in": PAIRING_SESSION_TTL_SEC}

    firewall_cache: dict[str, float | bool | None] = {"at": 0.0, "blocked": None}

    @router.get("/firewall")
    def firewall_state(fresh: bool = False) -> dict:
        # '휴대폰 추가' 팝업이 QR을 먼저 보인 뒤 부른다. 공용 망(핫스팟·공용 Wi-Fi)에서 휴대폰 접속이 막혔는지.
        now = time.time()
        if fresh or firewall_cache["blocked"] is None or now - float(firewall_cache["at"] or 0) > FIREWALL_CACHE_SEC:
            firewall_cache.update(at=now, blocked=firewall.public_inbound_blocked())
        return {"public_blocked": firewall_cache["blocked"] is True}

    @router.post("/firewall/allow")
    def allow_firewall():
        # 사용자가 누를 때만: 관리자 확인(UAC) 뒤 차단 규칙을 지우고 모든 망 허용 규칙을 추가한다.
        if not firewall.allow_public_inbound():
            firewall_cache.update(at=0.0, blocked=None)
            return error_response("FIREWALL_NOT_ALLOWED", "방화벽 허용이 취소되었거나 실패했어요.", 409)
        firewall_cache.update(at=time.time(), blocked=False)
        return {"public_blocked": False}

    @router.post("/pairing/session/close")
    def close_pairing_session():
        return run(phone_link.close_pairing_session, "PAIRING_CLOSE_FAILED", "연결 QR을 닫지 못했어요.")

    @router.get("/pairing/pending")
    def pending_requests() -> dict:
        now = time.time()
        return {"pending": [
            {"pair_ticket": p.pair_ticket, "device_name": p.device_name, "known_device": p.known_device, "age_sec": max(0, int(now - p.requested_at))}
            for p in sorted(phone_link.pending_approvals(), key=lambda p: p.requested_at)
        ]}

    @router.post("/cert/regenerate")
    def regenerate_cert():
        return run(phone_link.regenerate_cert, "CERT_FAILED", "인증서를 다시 만들지 못했어요.")

    @router.post("/devices/block-all")
    def block_all():
        return run(phone_link.revoke_all, "BLOCK_ALL_FAILED", "전체 기기를 차단하지 못했어요.")

    @router.post("/pairing/{pair_ticket}/approve")
    def approve(pair_ticket: str):
        try:
            approved = phone_link.approve(pair_ticket)
        except OSError:
            logger.exception("휴대폰 연결 승인 정보 저장 실패")
            return error_response("APPROVE_SAVE_FAILED", "승인 실패: 기기 정보 저장에 실패했어요.", 409)
        if not approved:
            pairing_changed()  # 만료된 요청은 목록·알림에서 빠지게
            return error_response("APPROVE_EXPIRED", "승인 실패: 요청이 만료됐어요. 휴대폰에서 다시 스캔하세요.", 409)
        changed()
        pairing_changed()
        return {"ok": True}

    @router.post("/pairing/{pair_ticket}/reject")
    def reject(pair_ticket: str):
        result = run(lambda: phone_link.reject(pair_ticket), "REJECT_FAILED", "연결 요청을 거절하지 못했어요.")
        pairing_changed()
        return result

    # 이름 변경은 아래 일반 기기 작업 경로보다 먼저 등록해야 action=rename으로 잡히지 않는다.
    @router.post("/devices/{record_id}/rename")
    def rename(record_id: str, body: RenameBody):
        alias = body.alias.strip()
        if not alias:
            return error_response("INVALID_ALIAS", "기기 이름을 입력하세요.", 422)
        # 처리 내역에서 기기를 구분할 수 있게 PC 이름·다른 휴대폰 이름과 겹치지 않게 한다(대소문자 무관, 기존 앱과 같음).
        taken = any(
            d.record_id != record_id and (d.custom_name or d.reported_name or "").strip().lower() == alias.lower()
            for d in phone_link.list_devices()
        )
        if alias == PC_DEVICE_NAME or taken:
            return error_response("DUPLICATE_ALIAS", "이미 사용 중인 이름이에요. 다른 이름을 입력하세요.", 422)
        if not phone_link.rename_device(record_id, body.alias):
            return error_response("RENAME_FAILED", "기기 이름을 저장하지 못했어요.", 409)
        changed()
        return {"ok": True}

    device_actions: dict[str, tuple[Callable[[str], bool], str]] = {
        "disconnect": (phone_link.disconnect_device, "연결을 해제하지 못했어요."),
        "block": (phone_link.revoke_device, "차단하지 못했어요."),
        "unblock": (phone_link.unrevoke_device, "차단을 해제하지 못했어요."),
        "forget": (phone_link.forget_device, "등록을 제거하지 못했어요."),
    }

    @router.post("/devices/{record_id}/{action}")
    def device_action(record_id: str, action: str):
        entry = device_actions.get(action)
        if entry is None:
            return error_response("UNKNOWN_ACTION", "알 수 없는 기기 작업이에요.", 404)
        handler, fail_message = entry
        try:
            done = handler(record_id)
        except Exception:
            logger.warning("기기 작업 실패 action=%s", action, exc_info=True)
            done = False
        if not done:
            return error_response("DEVICE_ACTION_FAILED", fail_message + " 목록을 새로고침해 상태를 확인하세요.", 409)
        changed()
        return {"ok": True}

    @router.get("/devices/{record_id}/history")
    def device_history(record_id: str):
        info = next((d for d in phone_link.list_devices() if d.record_id == record_id), None)
        if info is None:
            return error_response("DEVICE_NOT_FOUND", "등록된 기기를 찾지 못했어요.", 404)
        excel = excel_provider()
        rows = build_device_history(info, safe_operations(), excel.search_orders_all(""), ticket_names_provider())
        return {"items": [dataclasses.asdict(row) for row in rows]}

    @router.post("/internet-quality")
    def measure_internet_quality() -> dict:
        state = quality_monitor.measure()
        title, hint = QUALITY_STATE_LABELS.get(state.status, ("확인 중", ""))
        return {**dataclasses.asdict(state), "title": title, "hint": hint}

    return router
