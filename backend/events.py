"""PC 화면으로 보내는 이벤트 허브.

런타임 스레드 등 어느 스레드에서든 publish할 수 있고, 각 WebSocket 연결은
자기 asyncio 큐로 메시지를 받는다. 이벤트는 "바뀌었다"는 알림일 뿐이며,
화면은 seq가 건너뛰거나 큐가 넘치면 스냅샷을 다시 받아 맞춘다.
"""
from __future__ import annotations

import asyncio
import logging
import threading
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)

# 화면이 이 개수만큼 밀리면 밀린 알림을 버리고 재동기화 신호를 보낸다.
SUBSCRIBER_QUEUE_MAX = 256
RESYNC_EVENT = "system.resync"


@dataclass
class _Subscriber:
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(SUBSCRIBER_QUEUE_MAX))


class EventHub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._seq = 0
        self._subscribers: list[_Subscriber] = []

    @property
    def seq(self) -> int:
        with self._lock:
            return self._seq

    @property
    def has_subscribers(self) -> bool:
        """연결된 화면이 있는지(효과음을 화면이 재생할 수 있는지 판단)."""
        with self._lock:
            return bool(self._subscribers)

    def subscribe(self) -> _Subscriber:
        """현재 이벤트 루프에서 호출한다."""
        subscriber = _Subscriber(loop=asyncio.get_running_loop())
        with self._lock:
            self._subscribers.append(subscriber)
        return subscriber

    def unsubscribe(self, subscriber: _Subscriber) -> None:
        with self._lock:
            self._subscribers = [s for s in self._subscribers if s is not subscriber]

    def publish(self, event_type: str, data: dict) -> int:
        with self._lock:
            self._seq += 1
            message = {"type": event_type, "seq": self._seq, "data": data}
            subscribers = list(self._subscribers)
        for subscriber in subscribers:
            try:
                subscriber.loop.call_soon_threadsafe(_deliver, subscriber, message)
            except RuntimeError:
                # 루프가 이미 닫힌 연결: 다음 unsubscribe에서 정리된다.
                logger.debug("닫힌 이벤트 루프로 전달 생략 seq=%s", message["seq"])
        return message["seq"]


def _deliver(subscriber: _Subscriber, message: dict) -> None:
    try:
        subscriber.queue.put_nowait(message)
    except asyncio.QueueFull:
        # 밀린 알림은 버리고 재동기화 신호 하나만 남긴다. 화면은 이를 받으면 스냅샷을 다시 받는다.
        while not subscriber.queue.empty():
            subscriber.queue.get_nowait()
        subscriber.queue.put_nowait({"type": RESYNC_EVENT, "seq": message["seq"], "data": {}})
        logger.warning("이벤트 큐 초과로 재동기화 요청 seq=%s", message["seq"])
