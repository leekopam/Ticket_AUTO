"""주문 정보 데이터 모델."""
from __future__ import annotations

from dataclasses import dataclass, field

# 수령 대상에서 빼는 주문상태 낱말(PRD F05: 자동주문취소·주문취소·환불완료). 부분 일치라 같은 계열 표기도 막는다.
CANCELLED_STATUS_KEYWORDS = ("취소", "환불")
# 위치폼 처리 여부를 모르는 주문에 앱이 남기는 주문상태(PRD F24). PC 담당자가 확정할 때까지 다시 처리하지 않는다.
NEEDS_CHECK_STATUS = "확인필요"
# 앱이 주문상태 열에 쓰는 값 — 원본 결제 상태가 아니다(처리 기록 초기화·명단 교체 복원도 같은 기준)
APP_ORDER_STATUSES = frozenset({"거래종료", NEEDS_CHECK_STATUS})
# 수령 대상인 원본 진행상태(PRD F05). 계좌이체 명단은 결제 완료를 '입금확인'으로 적는다. 이 밖의 값·빈 값은 결제 완료로 보지 않는다.
PAID_STATUSES = frozenset({"결제완료", "입금확인"})
# 위치폼에서 수령까지 끝나 닫힌 원본 진행상태 — 결제 완료이면서 이미 처리된 주문으로 본다
SOURCE_CLOSED_STATUS = "거래종료"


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
    # 원본 결제 상태(명단의 진행상태). 진행상태 열이 없는 명단은 known=False로 취소·환불만 거른다.
    payment_status: str = ""
    payment_status_known: bool = False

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
    def is_eligible(self) -> bool:
        """정상 결제가 끝난 수령 대상인지(PRD F04·F05) — 기본 목록·집계·자동 수령에 쓴다."""
        if self.is_cancelled:
            return False
        if not self.payment_status_known:
            return True
        return self._source_status in PAID_STATUSES or self._is_closed_at_source

    @property
    def _source_status(self) -> str:
        return (self.payment_status or "").strip()

    @property
    def _is_closed_at_source(self) -> bool:
        """위치폼에서 이미 거래종료된 주문인지(원본 진행상태 기준)."""
        return self.payment_status_known and self._source_status == SOURCE_CLOSED_STATUS

    @property
    def needs_check(self) -> bool:
        """처리 결과 확인이 필요한 주문인지(PC 확정 전까지 재처리 차단)."""
        return NEEDS_CHECK_STATUS in (self.order_status or "")

    @property
    def is_received(self) -> bool:
        """수령 완료 여부 — 앱 수령확인이 있거나 위치폼에서 이미 거래종료된 주문."""
        return bool((self.received_at or "").strip()) or self._is_closed_at_source


def active_orders(orders: list[Order] | None) -> list[Order]:
    """기본 운영 목록·집계 대상 주문 — 결제완료·입금확인이 아니거나 취소·환불된 주문을 뺀다(PRD F04·F05)."""
    return [order for order in orders or [] if order.is_eligible]


def mask_order_number(value: object) -> str:
    """로그용 주문번호. 끝 4자리와 길이만 남긴다(같은 주문 추적·잘린 번호 판별은 가능, 원문 노출 없음)."""
    text = str(value or "").strip()
    if not text:
        return "-"
    return f"***{text[-4:]}({len(text)})"
