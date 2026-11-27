"""주문 상품을 입장권과 일반 상품으로 나누는 도메인 규칙(PC 화면·백엔드·휴대폰 API 공용)."""
from __future__ import annotations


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
