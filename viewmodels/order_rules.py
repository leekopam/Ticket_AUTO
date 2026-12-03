"""주문·작업 기록 공용 규칙(화면 무관). PC 화면(Flet·Electron)과 백엔드가 함께 쓴다."""
from __future__ import annotations

import json
import re
from typing import Mapping

from models.order_goods import split_order_goods  # noqa: F401 - 화면 코드의 기존 import 경로 유지
from models.order_model import Order, active_orders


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


def goods_quantity(general_goods: list[str]) -> int:
    """입장권을 뺀 일반 상품의 수량 합(화면의 '굿즈 N' 표시용)."""
    return sum(qty for name, qty in map(parse_goods_item, general_goods) if name)


def goods_counts(orders: list[Order], ticket_names: list[str] | set[str]) -> list[tuple[str, int, int]]:
    """상품별 (이름, 남은 수량, 주문 총수량). 입장권으로 분류한 상품은 뺀다.

    주문 총수량 많은 순(같으면 이름순)으로 고정한다. 행사 중 거의 바뀌지 않아 스캔으로 남은 수량이 바뀌어도
    화면의 상품 칸 자리가 움직이지 않는다. 다 나간 상품(남은 0)도 남긴다.
    """
    totals: dict[str, int] = {}
    received: dict[str, int] = {}
    for order in active_orders(orders):
        general_goods, _ticket_goods = split_order_goods(order.goods, ticket_names)
        for item in general_goods:
            name, qty = parse_goods_item(item)
            if not name:
                continue
            totals[name] = totals.get(name, 0) + qty
            if order.is_received:
                received[name] = received.get(name, 0) + qty
    rows = [(name, total - received.get(name, 0), total) for name, total in totals.items()]
    return sorted(rows, key=lambda row: (-row[2], row[0]))


def goods_remaining(orders: list[Order], ticket_names: list[str] | set[str]) -> list[tuple[str, int]]:
    """상품별 남은 배부 수량(남은 것만). 많은 순·같으면 이름순(기존 작업 기록 화면용)."""
    left = [(name, remaining) for name, remaining, _total in goods_counts(orders, ticket_names) if remaining > 0]
    return sorted(left, key=lambda pair: (-pair[1], pair[0]))


def build_ops_index(operations: list[dict[str, str]] | None) -> dict[str, dict[str, str]]:
    """order_id → 최근 작업 레코드 인덱스를 만든다 (입력은 오래된 순)."""
    index: dict[str, dict[str, str]] = {}
    for record in operations or []:
        # '중복'(이미 처리된 주문을 다시 찍음)은 처리한 기록이 아니다 — 실제 처리 기기·시각을 덮지 않게 뺀다
        if record.get("state") == "already_processed":
            continue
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
