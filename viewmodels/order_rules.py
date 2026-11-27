"""주문·작업 기록 공용 규칙(화면 무관). PC 화면(Flet·Electron)과 백엔드가 함께 쓴다."""
from __future__ import annotations

import json
from typing import Mapping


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
