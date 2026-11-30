"""주문 정보 데이터 모델."""
from __future__ import annotations

from dataclasses import dataclass, field

# 수령 대상에서 빼는 주문상태 낱말(PRD F05: 자동주문취소·주문취소·환불완료). 부분 일치라 같은 계열 표기도 막는다.
CANCELLED_STATUS_KEYWORDS = ("취소", "환불")
# 위치폼 처리 여부를 모르는 주문에 앱이 남기는 주문상태(PRD F24). PC 담당자가 확정할 때까지 다시 처리하지 않는다.
NEEDS_CHECK_STATUS = "확인필요"


@dataclass
class Order:
    """엑셀/QR 처리 결과로 사용하는 주문 엔터티."""

    order_number: str = ""
    name: str = ""
    phone: str = ""
    seat: str = ""
    goods: list[str] = field(default_factory=list)
    url: str = ""
    received_at: str = ""
    processing_time: str = ""
    order_status: str = ""

    @property
    def goods_display(self) -> str:
        """상품 목록을 화면 출력용 줄바꿈 문자열로 반환한다."""
        return "\n".join(self.goods)

    @property
    def is_valid(self) -> bool:
        """주문 데이터의 최소 유효성을 확인한다."""
        return bool(self.order_number and self.name)

    @property
    def is_cancelled(self) -> bool:
        """취소·환불된 주문인지 — 자동 수령·기본 목록·상품 집계에서 뺀다."""
        status = self.order_status or ""
        return any(keyword in status for keyword in CANCELLED_STATUS_KEYWORDS)

    @property
    def needs_check(self) -> bool:
        """처리 결과 확인이 필요한 주문인지(PC 확정 전까지 재처리 차단)."""
        return NEEDS_CHECK_STATUS in (self.order_status or "")

    @property
    def is_received(self) -> bool:
        """수령 완료 여부를 반환한다."""
        return bool((self.received_at or "").strip())


def active_orders(orders: list[Order] | None) -> list[Order]:
    """기본 운영 목록·집계 대상 주문 — 취소·환불 주문을 뺀다(PRD F04)."""
    return [order for order in orders or [] if not order.is_cancelled]
