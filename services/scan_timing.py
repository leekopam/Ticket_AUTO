"""스캔 한 건의 단계별 소요 시간 기록(처리 지연 원인을 현장 로그로 확인하기 위함)."""
from __future__ import annotations

import time
from typing import Callable


class ScanStageTimer:
    """start 뒤 mark(단계 이름)마다 직전 표시부터 걸린 시간을 모아 한 줄 요약을 만든다."""

    def __init__(self, clock: Callable[[], float] = time.perf_counter) -> None:
        self._clock = clock
        self._started = 0.0
        self._last = 0.0
        self._stages: list[tuple[str, float]] = []

    def start(self) -> None:
        self._started = self._last = self._clock()
        self._stages = []

    def mark(self, stage: str) -> None:
        now = self._clock()
        self._stages.append((stage, now - self._last))
        self._last = now

    def summary(self) -> str:
        """예: '총=1234ms QR확인=210ms 주문조회=12ms ...'"""
        total_ms = round((self._last - self._started) * 1000)
        parts = [f"{name}={round(seconds * 1000)}ms" for name, seconds in self._stages]
        return " ".join([f"총={total_ms}ms", *parts])
