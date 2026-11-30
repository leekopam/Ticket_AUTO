from services.scan_outcome import (
    ALREADY_PROCESSED,
    CANCELLED,
    FAILED,
    NEEDS_CHECK,
    NOT_FOUND,
    NOT_PAID,
    PHONE_STATE,
    RECEIVED,
    classify_scan_outcome,
)


def judge(**overrides):
    base = dict(ready=True, order_found=True, received_now=True, received_before=False, missing=False, cancelled=False, not_paid=False, uncertain=False)
    base.update(overrides)
    return classify_scan_outcome(**base)


def test_새로_수령하면_수령_완료():
    assert judge() == RECEIVED


def test_스캔_전에_이미_수령됐으면_이미_처리됨():
    assert judge(received_before=True) == ALREADY_PROCESSED


def test_명단에_없으면_주문_없음():
    assert judge(order_found=False, received_now=False, missing=True, ready=False) == NOT_FOUND


def test_결제_완료가_아닌_주문은_결제_미완료():
    assert judge(order_found=False, received_now=False, not_paid=True) == NOT_PAID
    assert PHONE_STATE[NOT_PAID] == "failed"


def test_취소_주문은_취소():
    assert judge(order_found=False, received_now=False, cancelled=True) == CANCELLED


def test_위치폼_처리_여부를_모르는_실패만_확인_필요():
    # PRD F24·F41: 결과가 불확실할 때만 확인 필요, 확실한 실패는 처리 실패(다시 스캔 가능)
    assert judge(ready=False, received_now=False, uncertain=True) == NEEDS_CHECK
    assert judge(received_now=False, uncertain=True) == NEEDS_CHECK


def test_주문은_찾았지만_확실히_처리되지_않은_실패는_처리_실패():
    assert judge(ready=False, received_now=False) == FAILED


def test_주문을_찾지_못한_그_밖의_실패():
    assert judge(order_found=False, received_now=False, ready=False) == FAILED


def test_휴대폰_응답은_기존_상태값만_쓴다():
    assert set(PHONE_STATE.values()) == {"succeeded", "already_processed", "needs_reconciliation", "failed"}
    assert PHONE_STATE[NOT_FOUND] == PHONE_STATE[CANCELLED] == PHONE_STATE[FAILED] == "failed"
