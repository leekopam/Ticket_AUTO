"""주문·작업 기록 공용 규칙(화면 무관). PC 화면(Flet·Electron)과 백엔드가 함께 쓴다."""
from __future__ import annotations

import json
import re
from typing import Mapping

from models.order_model import Order


def split_order_goods(
    goods: list[str] | None,
    ticket_names: list[str] | set[str],
) -> tuple[list[str], list[str]]:
    """Split goods into general and ticket buckets with a shared matching rule."""
    normalized_ticket_names = {
        (name or "").strip().lower()
        for name in ticket_names
        if (name or "").strip()
    }
    general_goods: list[str] = []
    ticket_goods: list[str] = []

    for item in goods or []:
        clean_item = (item or "").strip()
        if not clean_item:
            continue
        normalized_item = clean_item.lower()
        if " x" in normalized_item:
            normalized_item = normalized_item.rsplit(" x", 1)[0].strip()

        is_ticket = normalized_item in normalized_ticket_names
        if not is_ticket and normalized_ticket_names:
            is_ticket = any(ticket_name in normalized_item for ticket_name in normalized_ticket_names)

        if is_ticket:
            ticket_goods.append(clean_item)
        else:
            general_goods.append(clean_item)

    return general_goods, ticket_goods


def ops_record_order_id(record: Mapping[str, str]) -> str:
    """작업 레코드의 주문번호를 읽는다 — 구형 기록은 result_json에만 남아 있다."""
    order_id = str(record.get("order_id") or "").strip()
    if order_id:
        return order_id.upper()
    try:
        result = json.loads(str(record.get("result_json") or "{}"))
    except (ValueError, TypeError):
        return ""
    return str(result.get("order_id") or "").strip().upper()


# 상품 문자열의 수량 접미사 — "상품명 x2" / "상품명 ×2"
_QTY_SUFFIX_RE = re.compile(r"^(?P<name>.*?)\s*[x×](?P<qty>\d+)\s*$", re.IGNORECASE)


def parse_goods_item(item: str) -> tuple[str, int]:
    """'상품명 xN'을 (상품명, 수량)으로 분리한다. 수량 접미사가 없으면 1."""
    match = _QTY_SUFFIX_RE.match((item or "").strip())
    if match:
        return match.group("name").strip(), int(match.group("qty"))
    return (item or "").strip(), 1


def build_ops_index(operations: list[dict[str, str]] | None) -> dict[str, dict[str, str]]:
    """order_id → 최근 작업 레코드 인덱스를 만든다 (입력은 오래된 순)."""
    index: dict[str, dict[str, str]] = {}
    for record in operations or []:
        order_id = ops_record_order_id(record)
        if order_id:
            index[order_id] = record
    return index


def work_log_time_key(order: Order, ops_index: dict[str, dict[str, str]]) -> str:
    """정렬·표시 기준 시각 — 실제 처리시간 컬럼 우선, 없으면 수령 시각, 둘 다 없으면 작업 레코드 갱신 시각."""
    processing_time = (order.processing_time or "").strip()
    if processing_time:
        return processing_time
    received = (order.received_at or "").strip()
    if received:
        return received
    record = ops_index.get((order.order_number or "").strip().upper())
    return str(record.get("updated_at") or "") if record else ""


def format_work_time(value: str) -> str:
    """'YYYY-MM-DD HH:MM:SS' 형태를 'MM-DD HH:MM:SS'로 줄인다."""
    text = (value or "").strip()
    if len(text) >= 19:
        return text[5:19]
    if len(text) >= 16:
        return text[5:16]
    return text or "-"


def matches_order_query(
    order: Order,
    ticket_goods: list[str],
    general_goods: list[str],
    device_text: str,
    query: str,
) -> bool:
    """이름·연락처·상품명·처리 기기 부분일치 검색. 연락처는 숫자만으로도 찾는다."""
    q = (query or "").strip().lower()
    if not q:
        return True
    texts = [order.name or "", device_text]
    texts.extend(parse_goods_item(item)[0] for item in [*ticket_goods, *general_goods])
    if any(q in text.lower() for text in texts):
        return True
    digits = re.sub(r"[-\s]", "", q)
    return bool(digits) and digits.isdigit() and digits in re.sub(r"[-\s]", "", order.phone or "")
