from services.scan_outcome import (
    ALREADY_PROCESSED,
    CANCELLED,
    FAILED,
    NEEDS_CHECK,
    NOT_FOUND,
    PHONE_STATE,
    RECEIVED,
    classify_scan_outcome,
)


def judge(**overrides):
    base = dict(ready=True, order_found=True, received_now=True, received_before=False, missing=False, cancelled=False)
    base.update(overrides)
    return classify_scan_outcome(**base)


def test_새로_수령하면_수령_완료():
    assert judge() == RECEIVED


def test_스캔_전에_이미_수령됐으면_이미_처리됨():
    assert judge(received_before=True) == ALREADY_PROCESSED


def test_명단에_없으면_주문_없음():
    assert judge(order_found=False, received_now=False, missing=True, ready=False) == NOT_FOUND


def test_취소_주문은_취소():
    assert judge(order_found=False, received_now=False, cancelled=True) == CANCELLED


def test_주문은_찾았지만_수령이_확정되지_않으면_확인_필요():
    assert judge(ready=False, received_now=False) == NEEDS_CHECK
    assert judge(received_now=False) == NEEDS_CHECK


def test_주문을_찾지_못한_그_밖의_실패():
    assert judge(order_found=False, received_now=False, ready=False) == FAILED


def test_휴대폰_응답은_기존_상태값만_쓴다():
    assert set(PHONE_STATE.values()) == {"succeeded", "already_processed", "needs_reconciliation", "failed"}
    assert PHONE_STATE[NOT_FOUND] == PHONE_STATE[CANCELLED] == PHONE_STATE[FAILED] == "failed"
