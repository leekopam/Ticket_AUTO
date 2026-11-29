"""영수증 편집 화면 로컬 API: 일반·상품 양식 불러오기·저장, 출력 설정, 미리보기, 보관 양식.

양식은 기존 ReceiptCanvasDocument v1 JSON을 그대로 쓴다(화면 편집기의 receipt-format.js가 같은 형식을 읽고 쓴다).
이미지는 data URL로 내장해 주고받고, 저장할 때 런타임 애셋으로 복원한다.
"""
from __future__ import annotations

import json
import logging
import re
import tempfile
import threading
from pathlib import Path
from typing import Callable, Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from backend.local_api import API_PREFIX, error_response
from models.receipt_settings_model import (
    DEFAULT_PRODUCT_TEMPLATE_PATH,
    DEFAULT_RECEIPT_TEMPLATE_PATH,
)
from services.excel_service import ExcelService
from services.receipt_canvas_store import ReceiptCanvasStore
from services.receipt_print_pipeline import (
    preview_sample_order,
    print_test_receipt,
    render_order_receipt,
    render_receipt_preview_base64,
)
from services.receipt_settings_store import ReceiptSettingsStore

logger = logging.getLogger(__name__)

PREFIX = f"{API_PREFIX}/receipt"
LayoutKind = Literal["general", "product"]
LAYOUT_BODY_MAX_BYTES = 5 * 1024 * 1024  # 내장 로고 포함 양식 한 개 상한
LIBRARY_LIMIT = 10
LIBRARY_NAME_MAX = 100
_UNSAFE_FILENAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]')


class OutputSettingsBody(BaseModel):
    """두 양식이 함께 쓰는 출력 설정. 보낸 항목만 바꾼다."""

    printer_name: str | None = Field(default=None, max_length=256)
    # 실제 출력이 쓰는 용지 폭. 양식 저장 때 편집기 용지 폭을 함께 보낸다(기존 앱과 같음).
    paper_width: Literal["58", "80"] | None = None
    printer_dpi: int | None = Field(default=None, ge=72, le=600)
    margin_top: int | None = Field(default=None, ge=0, le=200)
    margin_bottom: int | None = Field(default=None, ge=0, le=200)
    event_title: str | None = Field(default=None, max_length=80)
    qr_payload_template: str | None = Field(default=None, max_length=512)
    print_product_receipt: bool | None = None
    qr_scan_auto_print_enabled: bool | None = None
    show_logo: bool | None = None
    show_qr: bool | None = None
    ticket_product_names: list[str] | None = Field(default=None, max_length=200)


SETTINGS_FIELDS = tuple(OutputSettingsBody.model_fields)


def _layout_path(settings, kind: LayoutKind) -> str:
    """양식 파일 경로. 예전 .tpl 등 JSON이 아니면 기본 JSON 경로에 저장한다."""
    path = settings.product_template_path if kind == "product" else settings.template_path
    default = DEFAULT_PRODUCT_TEMPLATE_PATH if kind == "product" else DEFAULT_RECEIPT_TEMPLATE_PATH
    return path if str(path).lower().endswith(".json") else default


def create_receipt_router(
    *,
    settings_store: ReceiptSettingsStore,
    canvas_store: ReceiptCanvasStore,
    printer_service,
    excel_provider: Callable[[], ExcelService],
    library_dir: Path,
) -> APIRouter:
    router = APIRouter(prefix=PREFIX)
    print_lock = threading.Lock()

    async def read_layout_body(request: Request):
        raw = await request.body()
        if len(raw) > LAYOUT_BODY_MAX_BYTES:
            return None, error_response("LAYOUT_TOO_LARGE", "양식이 너무 커요. 로고 이미지를 줄여 주세요.", 413)
        try:
            return canvas_store.from_portable_dict(json.loads(raw)), None
        except (ValueError, TypeError, KeyError) as exc:
            return None, error_response("INVALID_LAYOUT", f"양식 형식이 올바르지 않아요. {exc}", 422)

    def product_names() -> list[str]:
        try:
            return excel_provider().get_product_names()
        except Exception:
            logger.warning("명단에서 상품 목록을 읽지 못함", exc_info=True)
            return []

    def printers() -> dict:
        try:
            return {"names": printer_service.list_printers(), "default": printer_service.get_default_printer()}
        except Exception:
            logger.warning("프린터 목록을 읽지 못함", exc_info=True)
            return {"names": [], "default": ""}

    @router.get("")
    def receipt_state(kind: LayoutKind = "general") -> dict:
        settings = settings_store.load()
        doc = canvas_store.load_layout(_layout_path(settings, kind))
        return {
            "kind": kind,
            "layout": canvas_store.to_portable_dict(doc),
            "settings": {name: getattr(settings, name) for name in SETTINGS_FIELDS},
            "printers": printers(),
            "products": product_names(),
        }

    @router.put("/layout")
    async def save_layout(request: Request, kind: LayoutKind = "general"):
        doc, error = await read_layout_body(request)
        if error:
            return error
        settings = settings_store.load()
        path = _layout_path(settings, kind)
        try:
            canvas_store.save_layout(path, doc)
            if kind == "product":
                settings.product_template_path = path
            else:
                settings.template_path = path
            settings_store.save(settings)
        except OSError:
            logger.warning("양식 저장 실패 path=%s", path, exc_info=True)
            return error_response("SAVE_FAILED", "양식을 저장하지 못했어요. 저장 공간과 권한을 확인하세요.", 409)
        return {"ok": True, "layout": canvas_store.to_portable_dict(doc)}

    @router.put("/settings")
    def save_settings(body: OutputSettingsBody):
        settings = settings_store.load()
        for name, value in body.model_dump(exclude_none=True).items():
            setattr(settings, name, [n.strip() for n in value if n.strip()] if name == "ticket_product_names" else value)
        try:
            settings_store.save(settings)
        except OSError:
            return error_response("SAVE_FAILED", "출력 설정을 저장하지 못했어요.", 409)
        return {"settings": {name: getattr(settings, name) for name in SETTINGS_FIELDS}}

    @router.post("/preview")
    async def preview(request: Request, kind: LayoutKind = "general"):
        doc, error = await read_layout_body(request)
        if error:
            return error
        # 편집기가 저장 전 출력 설정(로고·QR 표시, 여백, 행사명, 용지 폭)을 output_settings로 함께 보내면
        # 저장된 설정 위에 덮어서 그린다(설정 파일은 바꾸지 않음).
        settings = settings_store.load()
        try:
            overrides = OutputSettingsBody.model_validate(json.loads(await request.body()).get("output_settings") or {})
        except (ValueError, AttributeError) as exc:
            return error_response("INVALID_SETTINGS", f"출력 설정 값이 올바르지 않아요. {exc}", 422)
        for name, value in overrides.model_dump(exclude_none=True).items():
            setattr(settings, name, value)
        # 저장 전 배치도 실제 렌더러로 보이도록 임시 파일에 써서 그린다.
        with tempfile.TemporaryDirectory() as tmp:
            temp_path = str(Path(tmp) / f"{kind}.json")
            canvas_store.save_layout(temp_path, doc)
            try:
                images = render_receipt_preview_base64(preview_sample_order(), settings, template_path=temp_path)
            except Exception as exc:
                logger.warning("영수증 미리보기 실패", exc_info=True)
                return error_response("PREVIEW_FAILED", f"미리보기를 만들지 못했어요. {exc}", 409)
        return {"images": [{"label": label, "png_base64": data} for label, data in images[:1]]}

    @router.post("/test-print")
    def test_print(kind: LayoutKind = "general"):
        # 저장된 양식·출력 설정으로 가상 주문을 실제 프린터에 낸다(기존 앱 '테스트 출력'과 같음).
        # 상품 양식 편집기에서는 편집한 상품 양식 1장만 낸다(상품 영수증 출력 설정과 무관하게 확인 가능).
        if not print_lock.acquire(blocking=False):
            return error_response("PRINT_BUSY", "테스트 출력 중이에요. 끝난 뒤 다시 시도하세요.", 409)
        try:
            settings = settings_store.load()
            if kind == "product":
                rendered = render_order_receipt(preview_sample_order(), settings, template_path=_layout_path(settings, "product"))
                printer_service.print_image(image=rendered.image, printer_name=settings.printer_name or None, job_name="ProductReceipt_Test")
            else:
                print_test_receipt(settings, printer_service=printer_service)
        except Exception as exc:
            logger.warning("테스트 출력 실패", exc_info=True)
            return error_response("PRINT_FAILED", f"테스트 출력에 실패했어요. 프린터 연결을 확인하세요. {exc}", 409)
        finally:
            print_lock.release()
        return {"ok": True}

    def library_file(name: str) -> Path | None:
        clean = _UNSAFE_FILENAME.sub("_", name.strip())[:LIBRARY_NAME_MAX]
        return library_dir / f"{clean}.json" if clean.strip(" ._") else None

    def library_entries() -> list[dict]:
        if not library_dir.exists():
            return []
        files = sorted(library_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        return [{"name": p.stem, "saved_at": p.stat().st_mtime} for p in files[:LIBRARY_LIMIT]]

    @router.get("/library")
    def list_library() -> dict:
        return {"items": library_entries(), "limit": LIBRARY_LIMIT}

    @router.put("/library/{name}")
    async def save_library(name: str, request: Request):
        target = library_file(name)
        if target is None:
            return error_response("INVALID_NAME", "보관할 이름을 입력하세요.", 422)
        if not target.exists() and len(library_entries()) >= LIBRARY_LIMIT:
            return error_response("LIBRARY_FULL", f"최대 {LIBRARY_LIMIT}개까지 보관해요. 쓰지 않는 양식을 먼저 삭제하세요.", 409)
        doc, error = await read_layout_body(request)
        if error:
            return error
        library_dir.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(canvas_store.to_portable_dict(doc), ensure_ascii=False), encoding="utf-8")
        return {"items": library_entries(), "limit": LIBRARY_LIMIT}

    @router.get("/library/{name}")
    def open_library(name: str):
        target = library_file(name)
        if target is None or not target.exists():
            return error_response("NOT_FOUND", "보관 양식을 찾지 못했어요. 목록을 다시 열어 주세요.", 404)
        try:
            doc = canvas_store.from_portable_dict(json.loads(target.read_text(encoding="utf-8")))
        except (ValueError, TypeError, KeyError):
            return error_response("BROKEN_LAYOUT", "이 보관 양식은 손상되어 열 수 없어요. 목록에서 삭제해 주세요.", 422)
        return {"layout": canvas_store.to_portable_dict(doc)}

    @router.post("/library/{name}/delete")
    def delete_library(name: str):
        target = library_file(name)
        if target is not None and target.exists():
            target.unlink()
        return {"items": library_entries(), "limit": LIBRARY_LIMIT}

    return router
