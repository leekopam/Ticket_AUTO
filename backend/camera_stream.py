"""카메라 미리보기 전달: 연결마다 가장 최근 프레임 하나만 보관한다(밀린 프레임은 버림).

프레임 메시지 = 8바이트 촬영 시각(유닉스 ms, little-endian float64) + JPEG 바이트.
화면은 촬영 시각으로 지연을 잴 수 있다.
"""
from __future__ import annotations

import asyncio
import struct
import threading
import time

FRAME_HEADER = struct.Struct("<d")


def encode_frame(jpeg: bytes, captured_at_ms: float | None = None) -> bytes:
    stamp = time.time() * 1000 if captured_at_ms is None else captured_at_ms
    return FRAME_HEADER.pack(stamp) + jpeg


class _LatestFrame:
    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop
        self.frame: bytes | None = None
        self.ready = asyncio.Event()

    def offer(self, frame: bytes) -> None:
        self.frame = frame  # 아직 보내지 못한 이전 프레임은 덮어쓴다
        self.ready.set()

    async def take(self) -> bytes:
        await self.ready.wait()
        self.ready.clear()
        frame, self.frame = self.frame, None
        return frame or b""


class FrameBroadcaster:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._slots: list[_LatestFrame] = []

    def subscribe(self) -> _LatestFrame:
        slot = _LatestFrame(asyncio.get_running_loop())
        with self._lock:
            self._slots.append(slot)
        return slot

    def unsubscribe(self, slot: _LatestFrame) -> None:
        with self._lock:
            self._slots = [s for s in self._slots if s is not slot]

    @property
    def has_viewers(self) -> bool:
        with self._lock:
            return bool(self._slots)

    def publish(self, frame: bytes) -> None:
        """카메라 스레드에서 호출한다. 보는 화면이 없으면 아무것도 하지 않는다."""
        with self._lock:
            slots = list(self._slots)
        for slot in slots:
            try:
                slot.loop.call_soon_threadsafe(slot.offer, frame)
            except RuntimeError:
                pass  # 닫힌 연결: unsubscribe에서 정리된다
