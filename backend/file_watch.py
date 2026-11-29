"""파일 변경 감시: 수정 시각이 바뀌면 알린다(기존 Flet 대시보드의 엑셀 감시와 같은 규칙).

휴대폰 연결 서버의 확인필요 기록이나 사람이 엑셀을 직접 고친 경우처럼
스캔 판정을 거치지 않는 변경도 화면이 다시 읽게 하려는 용도다.
"""
from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Callable

logger = logging.getLogger(__name__)

WATCH_INTERVAL_SEC = 2.0


def read_mtime_ns(path: Path) -> int | None:
    """파일 수정 시각(ns). 없거나 읽을 수 없으면 None."""
    try:
        return path.stat().st_mtime_ns
    except OSError:
        return None


def has_changed(previous: int | None, current: int | None) -> bool:
    """처음 본 뒤로 시각이 바뀌었는지. 파일이 생기거나(None→값) 바뀐 경우를 변경으로 본다."""
    return current is not None and current != previous


def watch_file(
    path_provider: Callable[[], Path],
    on_change: Callable[[], None],
    *,
    interval_sec: float = WATCH_INTERVAL_SEC,
    stop: threading.Event | None = None,
) -> threading.Thread:
    """path_provider가 가리키는 파일을 주기적으로 보고, 바뀌면 on_change를 부른다(데몬 스레드)."""
    stop_event = stop or threading.Event()

    def current_mtime() -> int | None:
        # 경로 계산이 실패해도 감시 스레드가 조용히 끝나지 않게 이번 회차만 건너뛴다.
        try:
            return read_mtime_ns(path_provider())
        except Exception:
            logger.warning("감시 파일 경로를 확인하지 못함", exc_info=True)
            return None

    def _loop() -> None:
        previous = current_mtime()
        while not stop_event.wait(interval_sec):
            current = current_mtime()
            if has_changed(previous, current):
                try:
                    on_change()
                except Exception:
                    logger.warning("파일 변경 알림 처리 실패", exc_info=True)
            if current is not None:
                previous = current

    thread = threading.Thread(target=_loop, name="file-watch", daemon=True)
    thread.start()
    return thread
