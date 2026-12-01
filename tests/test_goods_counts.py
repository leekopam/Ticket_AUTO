"""상품별 수량 규칙: 주문 총수량 순 고정, 다 나간 상품 유지, 입장권 제외."""
from __future__ import annotations

from models.order_model import Order
from viewmodels.order_rules import goods_counts, goods_quantity, goods_remaining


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


def test_cancelled_and_refunded_orders_are_left_out_of_goods_counts() -> None:
    # PRD F04·F05: 취소·환불 주문은 상품별 수량(남은·전체)에 넣지 않는다
    orders = [
        _order("A", ["키링 x2"], received=True),
        _order("B", ["키링 x1"], received=False),
        Order(order_number="C", goods=["키링 x3"], order_status="주문취소"),
        Order(order_number="D", goods=["키링 x4"], order_status="자동주문취소"),
        Order(order_number="E", goods=["키링 x5"], order_status="환불완료"),
    ]
    assert goods_counts(orders, []) == [("키링", 1, 3)]


def test_order_cancelled_status_matches_prd_markers_only_for_cancel_and_refund() -> None:
    for status in ("주문취소", "자동주문취소", "환불완료", " 주문취소 "):
        assert Order(order_status=status).is_cancelled, status
    for status in ("결제완료", "거래종료", "확인필요", ""):
        assert not Order(order_status=status).is_cancelled, status


def test_order_needs_check_only_for_app_marker() -> None:
    assert Order(order_status="확인필요").needs_check
    for status in ("결제완료", "거래종료", "주문취소", ""):
        assert not Order(order_status=status).needs_check, status


def test_only_paid_orders_are_eligible_when_roster_has_payment_status() -> None:
    # PRD F05: 진행상태가 결제완료인 주문만 수령 대상. 빈 값·처음 보는 값은 대상이 아니다
    assert Order(payment_status="결제완료", payment_status_known=True).is_eligible
    for status in ("입금대기", "", "주문취소", "환불완료"):
        assert not Order(payment_status=status, payment_status_known=True).is_eligible, status
    # 상태 열이 아예 없는 명단은 판단 근거가 없어 취소 표시만 거른다(기존 동작)
    assert Order().is_eligible
    assert not Order(order_status="주문취소").is_eligible


def test_goods_counts_leave_out_unpaid_orders() -> None:
    orders = [
        Order(order_number="A", goods=["키링 x1"], payment_status="결제완료", payment_status_known=True),
        Order(order_number="B", goods=["키링 x5"], payment_status="입금대기", payment_status_known=True),
    ]
    assert goods_counts(orders, []) == [("키링", 1, 1)]


def test_goods_quantity_sums_units_not_kinds() -> None:
    # 화면의 '굿즈 N'은 종류 수가 아니라 수량 합(수량 접미사가 없으면 1개)
    assert goods_quantity(["키링 x3", "포토카드", "포스터 ×2"]) == 6
    assert goods_quantity([]) == 0
