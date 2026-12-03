"""스캔 단계별 시간 요약 단위 테스트."""
from services.scan_timing import ScanStageTimer


def test_summary_lists_each_stage_since_previous_mark():
    ticks = iter([10.0, 10.2, 10.25, 11.25])
    timer = ScanStageTimer(clock=lambda: next(ticks))
    timer.start()
    timer.mark("QR확인")
    timer.mark("주문조회")
    timer.mark("위치폼")
    assert timer.summary() == "총=1250ms QR확인=200ms 주문조회=50ms 위치폼=1000ms"


def test_start_resets_previous_scan():
    ticks = iter([0.0, 1.0, 5.0, 5.1])
    timer = ScanStageTimer(clock=lambda: next(ticks))
    timer.start()
    timer.mark("QR확인")
    timer.start()
    timer.mark("주문조회")
    assert timer.summary() == "총=100ms 주문조회=100ms"
