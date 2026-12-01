"""설정 화면(스캔 사운드·테스트 도구) 로컬 API.

사운드 규칙은 기존 영수증 설정(ReceiptSettings.qr_scan_success_sound_rules)에 저장하고,
가중치 정규화는 기존 사운드 서비스 규칙을 그대로 쓴다. 미리 듣기는 PC 스피커로 재생한다.
음원 파일은 원본 바이트를 요청 본문으로 받는다(추가 의존성 없이 크기·형식을 직접 검사).
"""
from __future__ import annotations

import dataclasses
import logging
import subprocess
import urllib.parse
from pathlib import Path
from typing import Callable, Literal

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from backend.local_api import API_PREFIX, error_response
from models.receipt_settings_model import SOUND_BOOST_LEVELS, ScanSuccessSoundRule
from models.ticket_debug_settings_model import TicketDebugSettings
from project_paths import ensure_managed_sound_dir, make_project_relative_path, resolve_runtime_file_path
from services.qr_generator_service import make_test_order_qr_base64
from services.receipt_settings_store import ReceiptSettingsStore
from services.scan_success_sound_service import (
    ScanSuccessSoundService,
    rebalance_scan_success_rules,
)
from services.ticket_debug_settings_store import TicketDebugSettingsStore

logger = logging.getLogger(__name__)

PREFIX = f"{API_PREFIX}/settings"
SETTINGS_CHANGED = "settings.changed"
SOUND_EXTENSIONS = {".mp3", ".wav", ".m4a"}
SOUND_FILE_MAX_BYTES = 10 * 1024 * 1024
SOUND_RULES_MAX = 20
TEST_ORDER_MAX_LENGTH = 16


class SoundRuleBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sound_path: str = Field(min_length=1, max_length=500)
    enabled: bool = True
    weight: float = Field(default=100.0, ge=0, le=100)
    trigger_type: str = "always"
    trigger_value: str = Field(default="", max_length=160)


class SoundRulesBody(BaseModel):
    rules: list[SoundRuleBody] = Field(max_length=SOUND_RULES_MAX)
    # 확률 재분배 방식(기존 설정 화면과 같음): 켜기·조건 변경은 equal, 확률 입력은 edit
    rebalance: Literal["normalize", "equal", "edit"] = "normalize"
    edited_index: int | None = Field(default=None, ge=0)


class SoundPathBody(BaseModel):
    sound_path: str = Field(min_length=1, max_length=500)


class SoundOptionsBody(BaseModel):
    enabled: bool | None = None
    boost: int | None = None


class DebugBody(BaseModel):
    count_scan_success_as_processed: bool = False
    play_sound_for_duplicate_received_qr: bool = False
    offline_scan_mode: bool = False


class TestQrBody(BaseModel):
    order_number: str = Field(min_length=1, max_length=TEST_ORDER_MAX_LENGTH)


def _unique_destination(directory: Path, filename: str) -> Path:
    """같은 이름이 있으면 '이름 (2).mp3'처럼 비켜 저장한다(기존 음원을 덮어쓰지 않음)."""
    target = directory / filename
    stem, suffix = target.stem, target.suffix
    index = 2
    while target.exists():
        target = directory / f"{stem} ({index}){suffix}"
        index += 1
    return target


def reveal_in_explorer(path: Path) -> None:
    """파일 탐색기에서 음원 파일을 선택한 채로 연다."""
    subprocess.Popen(["explorer", f"/select,{path}"])


def create_settings_router(
    *,
    settings_store: ReceiptSettingsStore,
    debug_store: TicketDebugSettingsStore,
    sound_service: ScanSuccessSoundService,
    audio_player,
    publish: Callable[[str, dict], int],
    reveal: Callable[[Path], None] = reveal_in_explorer,
) -> APIRouter:
    router = APIRouter(prefix=PREFIX)

    def sound_state() -> dict:
        settings = settings_store.load()
        count = sound_service.load_success_count()
        progress = sound_service.describe_special_rule_progresses(settings, current_count=count)
        return {
            "rules": [rule.to_dict() for rule in settings.qr_scan_success_sound_rules],
            "enabled": settings.qr_scan_sound_enabled,
            "boost": settings.qr_scan_sound_boost,
            "boost_levels": list(SOUND_BOOST_LEVELS),
            "count": count,
            "progress": [dataclasses.asdict(item) for item in progress],
            "bundled": sorted(
                make_project_relative_path(path)
                for path in ensure_managed_sound_dir().iterdir()
                if path.is_file() and path.suffix.lower() in SOUND_EXTENSIONS
            ),
            "limits": {"file_mb": SOUND_FILE_MAX_BYTES // (1024 * 1024), "rules": SOUND_RULES_MAX},
        }

    def changed() -> None:
        # 테스트 옵션 상태를 함께 보낸다: 모든 화면 머리줄의 '테스트 중' 배지가 다시 조회하지 않고 갱신한다.
        publish(SETTINGS_CHANGED, {"debug": debug_store.load().to_dict()})

    def add_rule_for(sound_path: str, name: str) -> dict:
        settings = settings_store.load()
        rules = list(settings.qr_scan_success_sound_rules)
        rules.append(ScanSuccessSoundRule(name=name, sound_path=sound_path, enabled=True, weight=100.0))
        settings.qr_scan_success_sound_rules = rebalance_scan_success_rules(rules, mode="equal")
        settings_store.save(settings)
        changed()
        return sound_state()

    @router.get("")
    def settings_state() -> dict:
        return {"sound": sound_state(), "debug": debug_store.load().to_dict()}

    @router.put("/sound/rules")
    def save_rules(body: SoundRulesBody):
        rules = [ScanSuccessSoundRule.from_dict(rule.model_dump()) for rule in body.rules]
        settings = settings_store.load()
        settings.qr_scan_success_sound_rules = rebalance_scan_success_rules(
            rules, mode=body.rebalance, edited_index=body.edited_index
        )
        try:
            settings_store.save(settings)
        except OSError:
            logger.warning("사운드 규칙 저장 실패", exc_info=True)
            return error_response("SAVE_FAILED", "사운드 규칙을 저장하지 못했어요. 설정 파일 권한을 확인하세요.", 409)
        changed()
        return sound_state()

    @router.post("/sound/files")
    async def add_sound_file(request: Request, name: str = ""):
        filename = Path(urllib.parse.unquote(name)).name.strip()
        if Path(filename).suffix.lower() not in SOUND_EXTENSIONS:
            return error_response("UNSUPPORTED_SOUND", "MP3·WAV·M4A 파일만 추가할 수 있어요.", 415)
        if len(settings_store.load().qr_scan_success_sound_rules) >= SOUND_RULES_MAX:
            return error_response("TOO_MANY_SOUNDS", f"음원은 최대 {SOUND_RULES_MAX}개까지 등록할 수 있어요.", 409)
        data = await request.body()
        if not data:
            return error_response("EMPTY_SOUND", "빈 파일은 추가할 수 없어요.", 422)
        if len(data) > SOUND_FILE_MAX_BYTES:
            return error_response("SOUND_TOO_LARGE", "파일당 10MB까지 추가할 수 있어요.", 413)
        target = _unique_destination(ensure_managed_sound_dir(), filename)
        try:
            target.write_bytes(data)
        except OSError:
            logger.warning("음원 저장 실패 file=%s", target, exc_info=True)
            return error_response("SAVE_FAILED", "음원 파일을 저장하지 못했어요. 저장 공간과 권한을 확인하세요.", 409)
        return add_rule_for(make_project_relative_path(target), target.stem)

    @router.post("/sound/bundled")
    def add_bundled(body: SoundPathBody):
        state = sound_state()
        if body.sound_path not in state["bundled"]:
            return error_response("SOUND_NOT_FOUND", "프로젝트 음원 목록에 없는 파일이에요.", 404)
        if len(state["rules"]) >= SOUND_RULES_MAX:
            return error_response("TOO_MANY_SOUNDS", f"음원은 최대 {SOUND_RULES_MAX}개까지 등록할 수 있어요.", 409)
        return add_rule_for(body.sound_path, Path(body.sound_path).stem)

    @router.post("/sound/preview")
    def preview(body: SoundPathBody):
        if not audio_player.play_file(body.sound_path):
            return error_response("PLAY_FAILED", "음원을 재생하지 못했어요. 파일이 있는지와 PC 스피커를 확인하세요.", 409)
        return {"ok": True}

    @router.put("/sound/options")
    def save_sound_options(body: SoundOptionsBody):
        # 자동 효과음 켜기·끄기, 음량 키우기(%)
        if body.boost is not None and body.boost not in SOUND_BOOST_LEVELS:
            return error_response("INVALID_BOOST", "음량은 100·150·200·300% 중 하나여야 해요.", 422)
        settings = settings_store.load()
        if body.enabled is not None:
            settings.qr_scan_sound_enabled = body.enabled
        if body.boost is not None:
            settings.qr_scan_sound_boost = body.boost
        try:
            settings_store.save(settings)
        except OSError:
            logger.warning("효과음 설정 저장 실패", exc_info=True)
            return error_response("SAVE_FAILED", "효과음 설정을 저장하지 못했어요.", 409)
        if body.enabled is False:
            audio_player.stop()
        changed()
        return sound_state()

    @router.get("/sound/file")
    def sound_file(path: str):
        # 화면 재생기(Web Audio)가 받아 가는 음원. 등록된 음원과 관리 음원 폴더 안의 파일만 내준다(임의 경로 차단).
        target = resolve_runtime_file_path(path).expanduser()
        registered = {rule.sound_path for rule in settings_store.load().qr_scan_success_sound_rules}
        sound_dir = ensure_managed_sound_dir().resolve()
        allowed = path in registered or sound_dir in target.resolve().parents
        if not allowed or not target.is_file() or target.suffix.lower() not in SOUND_EXTENSIONS:
            return error_response("SOUND_NOT_FOUND", "음원 파일을 찾지 못했어요.", 404)
        return FileResponse(target)

    @router.post("/sound/reveal")
    def reveal_sound(body: SoundPathBody):
        # 등록된 규칙의 음원만 연다(임의 경로를 탐색기로 열지 않음).
        registered = {rule.sound_path for rule in settings_store.load().qr_scan_success_sound_rules}
        target = resolve_runtime_file_path(body.sound_path)
        if body.sound_path not in registered or not target.is_file():
            return error_response("SOUND_NOT_FOUND", "음원 파일을 찾지 못했어요. 파일이 옮겨졌는지 확인하세요.", 404)
        try:
            reveal(target)
        except OSError:
            logger.warning("음원 위치 열기 실패 file=%s", target, exc_info=True)
            return error_response("REVEAL_FAILED", "파일 탐색기를 열지 못했어요.", 409)
        return {"ok": True}

    @router.post("/sound/stop")
    def stop_preview():
        audio_player.stop()
        return {"ok": True}

    @router.post("/sound/count-reset")
    def reset_count():
        sound_service.save_success_count(0)
        changed()
        return sound_state()

    @router.post("/sound/rules-reset")
    def reset_rules():
        settings = settings_store.load()
        settings.qr_scan_success_sound_rules = []
        settings_store.save(settings)
        changed()
        return sound_state()

    @router.put("/debug")
    def save_debug(body: DebugBody):
        debug_store.save(TicketDebugSettings(**body.model_dump()))
        changed()
        return debug_store.load().to_dict()

    @router.post("/test-qr")
    def test_qr(body: TestQrBody):
        png_base64, payload = make_test_order_qr_base64(body.order_number)
        return {"png_base64": png_base64, "payload": payload}

    return router
