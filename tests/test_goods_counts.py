"""상품별 수량 규칙: 주문 총수량 순 고정, 다 나간 상품 유지, 입장권 제외."""
from __future__ import annotations

from models.order_model import Order
from viewmodels.order_rules import goods_counts, goods_remaining


def _order(number: str, goods: list[str], received: bool) -> Order:
    return Order(order_number=number, name="", phone="", seat="", goods=goods,
                 received_at="2026-11-29 10:00:00" if received else "")


ORDERS = [
    _order("A", ["키링 x3", "포토카드 x1", "입장권 x1"], received=True),
    _order("B", ["키링 x1", "포토카드 x1"], received=False),
    _order("C", ["포스터 x2"], received=True),
]


def test_sorted_by_total_not_remaining_so_tiles_do_not_jump() -> None:
    # 남은 수량은 포토카드(1)가 키링(1)과 같고 포스터는 0이지만, 자리는 주문 총수량 순으로 고정된다
    assert goods_counts(ORDERS, ["입장권"]) == [("키링", 1, 4), ("포스터", 0, 2), ("포토카드", 1, 2)]


def test_remaining_view_still_hides_sold_out_for_work_log() -> None:
    assert goods_remaining(ORDERS, ["입장권"]) == [("키링", 1), ("포토카드", 1)]
