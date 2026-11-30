"""스캔 1건의 처리 결과 판정. PC 화면과 휴대폰 응답이 같은 판정을 쓴다."""
from __future__ import annotations

RECEIVED = "received"
ALREADY_PROCESSED = "already_processed"
NOT_FOUND = "not_found"
CANCELLED = "cancelled"
NOT_PAID = "not_paid"
NEEDS_CHECK = "needs_check"
FAILED = "failed"

# 휴대폰 API(v1) 응답 상태. 기존 계약을 바꾸지 않도록 주문 없음·취소는 실패로 보낸다.
PHONE_STATE = {
    RECEIVED: "succeeded",
    ALREADY_PROCESSED: "already_processed",
    NEEDS_CHECK: "needs_reconciliation",
    NOT_FOUND: "failed",
    CANCELLED: "failed",
    NOT_PAID: "failed",
    FAILED: "failed",
}


def classify_scan_outcome(
    *,
    ready: bool,
    order_found: bool,
    received_now: bool,
    received_before: bool,
    missing: bool,
    cancelled: bool,
    not_paid: bool,
    uncertain: bool,
) -> str:
    """처리가 끝난 뒤의 상태로 결과를 정한다.

    ready: 런타임이 준비 상태로 돌아왔는지, received_now: 엑셀의 현재 수령 여부,
    received_before: 스캔 시점에 이미 수령돼 있었는지(엑셀 또는 위치폼).
    uncertain: 위치폼 처리 여부를 모르는 실패(또는 이미 확인필요인 주문)인지. 아니면 확실한 처리 실패다.
    """
    if ready and order_found and received_now:
        return ALREADY_PROCESSED if received_before else RECEIVED
    if missing:
        return NOT_FOUND
    if cancelled:
        return CANCELLED
    if not_paid:
        return NOT_PAID
    return NEEDS_CHECK if order_found and uncertain else FAILED
