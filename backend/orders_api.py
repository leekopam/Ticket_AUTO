"""주문 검색 화면 로컬 API: 현재 행사 주문 목록·상세, 영수증 미리보기·재출력, 처리 기록 초기화.

재출력은 영수증만 다시 인쇄하고 수령 기록·집계는 바꾸지 않는다.
처리 기록 초기화는 운영(스캔)이 멈춘 상태에서만 허용한다.
"""
from __future__ import annotations

import logging
import threading
from datetime import datetime
from typing import Callable, Literal

from fastapi import APIRouter
from pydantic import BaseModel

from backend.events import EventHub
from backend.local_api import API_PREFIX, error_response
from models.order_model import Order
from models.receipt_settings_model import ReceiptSettings
from project_paths import ensure_managed_data_file
from services.device_presence import operator_label
from services.excel_service import ExcelService
from services.receipt_print_pipeline import print_order_receipt, render_receipt_preview_base64
from viewmodels.order_rules import (
    active_orders,
    build_ops_index,
    format_work_time,
    goods_counts,
    goods_quantity,
    matches_order_query,
    split_order_goods,
    work_log_time_key,
)

logger = logging.getLogger(__name__)

PREFIX = f"{API_PREFIX}/orders"
ORDERS_CHANGED = "orders.changed"
FILTERS = ("all", "pending", "received", "goods")
# 스캔이 돌고 있으면 기록 초기화와 수령 기록이 겹칠 수 있다.
RESET_ALLOWED_RUNTIME_STATES = {"IDLE", "ERROR"}
# 스캔 처리가 끝난 주문상태와 같게 남긴다(main.py 정상 처리 경로)
RECEIVED_STATUS = "거래종료"


class ResolveBody(BaseModel):
    """확인 필요 주문의 실제 결과 — PC 담당자만 정한다(PRD F17·F27). 휴대폰 API에는 이 경로가 없다."""

    result: Literal["received", "pending"]


def _matches(order: Order, general: list[str], tickets: list[str], device_text: str, query: str) -> bool:
    """주문번호 부분 일치 + 기존 티켓 업무 검색 규칙(이름·연락처 숫자·상품·처리 기기)."""
    q = query.strip()
    if q and q.upper() in (order.order_number or "").upper():
        return True
    return matches_order_query(order, tickets, general, device_text, q)


def create_orders_router(
    *,
    excel_provider: Callable[[], ExcelService],
    settings_provider: Callable[[], ReceiptSettings],
    device_lookup: Callable[[str], object | None],
    runtime_state: Callable[[], str],
    hub: EventHub,
) -> APIRouter:
    router = APIRouter(prefix=PREFIX)
    print_lock = threading.Lock()

    def find(order_number: str) -> Order | None:
        return excel_provider().find_order(order_number)

    @router.get("")
    def list_orders(q: str = "", filter: str = "all") -> dict:  # noqa: A002 - 쿼리 이름이 화면 계약
        if filter not in FILTERS:
            return error_response("INVALID_FILTER", "알 수 없는 수령 상태 필터예요.", 422)
        if not ensure_managed_data_file().exists():
            # 새 설치 PC: 명단이 아직 없으면 오류 대신 빈 목록(화면이 명단 선택을 안내한다)
            return {"total": 0, "counts": {"received": 0, "pending": 0}, "orders": [], "goods_summary": [], "products": [], "ticket_names": []}
        excel = excel_provider()
        # 취소·환불 주문은 기본 운영 목록·건수·상품 집계에서 뺀다(PRD F04)
        orders = active_orders(excel.search_orders_all(""))
        try:
            ops_index = build_ops_index(excel.list_operations())
        except Exception:
            logger.warning("작업 기록을 읽지 못해 처리 기기 없이 표시", exc_info=True)
            ops_index = {}
        ticket_names = settings_provider().ticket_product_names or []

        rows = []
        sort_keys: list[str] = []
        for order in orders:
            hidden_by_filter = (filter == "pending" and order.is_received) or (filter == "received" and not order.is_received)
            if hidden_by_filter:
                continue
            general, tickets = split_order_goods(order.goods, ticket_names)
            if filter == "goods" and not general:
                continue
            record = ops_index.get(order.order_number.upper())
            # 처리 기기는 수령된 주문에만 의미가 있다.
            device_text = operator_label(record, device_lookup, order_received=True) if order.is_received else ""
            if not _matches(order, general, tickets, device_text, q):
                continue
            time_key = work_log_time_key(order, ops_index) if order.is_received else ""
            sort_keys.append(time_key)
            rows.append({
                "order_number": order.order_number,
                "name": order.name,
                "phone": order.phone,
                "seat": order.seat or "",
                "received": order.is_received,
                "needs_check": order.needs_check,
                "time_text": format_work_time(time_key) if time_key else "",
                "device_text": device_text,
                "ticket_items": tickets,
                "goods_items": general,
                "goods_quantity": goods_quantity(general),
            })
        if filter == "received":
            # 수령 완료 목록은 방금 처리한 주문이 맨 위(기존 작업 기록 화면과 같음). 나머지는 명단 순서.
            rows = [row for _key, row in sorted(zip(sort_keys, rows), key=lambda pair: pair[0], reverse=True)]
        received = sum(1 for order in orders if order.is_received)
        return {
            "total": len(orders),
            "counts": {"received": received, "pending": len(orders) - received},
            "orders": rows,
            # 검색·필터와 무관하게 행사 전체 기준 상품별 남은·전체 수량(주문 총수량 순 고정, 다 나간 상품 포함)
            "goods_summary": [
                {"name": name, "remaining": left, "total": total}
                for name, left, total in goods_counts(orders, ticket_names)
            ],
            # 입장권 분류 팝업: 명단의 상품 열 전체와 현재 입장권으로 고른 이름
            "products": excel.get_product_names(),
            "ticket_names": list(ticket_names),
        }

    @router.get("/{order_number}/receipt-preview")
    def receipt_preview(order_number: str):
        order = find(order_number)
        if order is None:
            return error_response("ORDER_NOT_FOUND", "주문을 찾지 못했어요. 명단을 다시 확인하세요.", 404)
        try:
            images = render_receipt_preview_base64(order, settings_provider())
        except Exception as exc:
            logger.warning("영수증 미리보기 실패 order=%s", order_number, exc_info=True)
            return error_response("PREVIEW_FAILED", f"영수증 미리보기를 만들지 못했어요. {exc}", 409)
        return {"images": [{"label": label, "png_base64": data} for label, data in images]}

    @router.post("/{order_number}/reprint")
    def reprint(order_number: str):
        order = find(order_number)
        if order is None:
            return error_response("ORDER_NOT_FOUND", "주문을 찾지 못했어요. 명단을 다시 확인하세요.", 404)
        if not print_lock.acquire(blocking=False):
            return error_response("PRINT_BUSY", "다른 영수증을 출력 중이에요. 끝난 뒤 다시 시도하세요.", 409)
        try:
            copies = print_order_receipt(order, settings_provider())
        except Exception as exc:
            logger.error("영수증 재출력 실패 order=%s", order_number, exc_info=True)
            return error_response("PRINT_FAILED", f"영수증 출력에 실패했어요. 프린터 연결을 확인하세요. {exc}", 409)
        finally:
            print_lock.release()
        return {"ok": True, "copies": copies}

    @router.post("/{order_number}/resolve")
    def resolve(order_number: str, body: ResolveBody):
        order = find(order_number)
        if order is None:
            return error_response("ORDER_NOT_FOUND", "주문을 찾지 못했어요. 명단을 다시 확인하세요.", 404)
        if not order.needs_check:
            return error_response("NOT_NEEDS_CHECK", "처리 결과 확인이 필요한 주문이 아니에요.", 409)
        excel = excel_provider()
        try:
            if body.result == "received":
                now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                saved = excel.mark_order_received(order.order_number, now) and excel.mark_order_status(
                    order.order_number, RECEIVED_STATUS
                )
                if saved:
                    excel.mark_order_processing_time(order.order_number, now)
            else:
                # 앱이 쓴 '확인필요'를 지워 원본 진행상태로 돌린다(처리 기록 초기화와 같은 방식)
                saved = excel.rollback_order_received(order.order_number, "") and excel.mark_order_status(
                    order.order_number, ""
                )
        except Exception:
            logger.warning("확인 필요 확정 실패 order=%s", order_number, exc_info=True)
            saved = False
        if not saved:
            return error_response(
                "RESOLVE_FAILED", "명단 파일에 저장하지 못했어요. 다른 프로그램에서 열려 있는지 확인하세요.", 409
            )
        logger.info("확인 필요 확정 order=%s result=%s", order.order_number, body.result)
        hub.publish(ORDERS_CHANGED, {})
        return {"ok": True}

    @router.post("/reset-processing")
    def reset_processing():
        state = runtime_state()
        if state not in RESET_ALLOWED_RUNTIME_STATES:
            return error_response("RUNTIME_ACTIVE", "운영(스캔)을 중지한 뒤 초기화하세요.", 409)
        try:
            result = excel_provider().reset_processing_state()
        except Exception:
            logger.warning("처리 데이터 초기화 실패", exc_info=True)
            return error_response(
                "RESET_FAILED", "처리 기록을 초기화하지 못했어요. 명단 파일이 다른 프로그램에서 열려 있는지 확인하세요.", 409
            )
        hub.publish(ORDERS_CHANGED, {})
        return {"ok": True, **result}

    return router
