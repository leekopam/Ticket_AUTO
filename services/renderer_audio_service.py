"""효과음을 PC 화면(Electron)이 재생하게 알리는 재생기.

Windows MCI는 원래 음원보다 크게(100% 초과) 낼 수 없어(setaudio volume 1000 초과 = 오류 282),
화면이 Web Audio로 증폭·압축·상한을 걸어 재생한다. 화면이 연결돼 있지 않으면 MCI로 바로 재생한다(음량 키우기 없음).
WindowsAudioService와 같은 play_file/stop 계약이라 런타임·설정 API가 그대로 쓴다.
"""
from __future__ import annotations

import logging
from typing import Callable, Protocol

from project_paths import resolve_runtime_file_path

logger = logging.getLogger(__name__)

SOUND_PLAY = "sound.play"
SOUND_STOP = "sound.stop"


class _AudioPlayer(Protocol):
    def play_file(self, path: str) -> bool: ...

    def stop(self) -> None: ...


class RendererAudioService:
    def __init__(
        self,
        *,
        publish: Callable[[str, dict], int],
        has_listener: Callable[[], bool],
        boost_provider: Callable[[], int],
        fallback: _AudioPlayer,
    ) -> None:
        self._publish = publish
        self._has_listener = has_listener
        self._boost_provider = boost_provider
        self._fallback = fallback

    def play_file(self, path: str) -> bool:
        # 없는 파일은 False: 효과음 선택이 다음 후보로 넘어가게 한다(기존 MCI 재생기와 같은 계약)
        if not path or not resolve_runtime_file_path(path).expanduser().is_file():
            return False
        if not self._has_listener():
            return self._fallback.play_file(path)
        try:
            boost = int(self._boost_provider())
        except Exception:
            logger.warning("효과음 음량 설정을 읽지 못해 100%로 재생", exc_info=True)
            boost = 100
        self._publish(SOUND_PLAY, {"path": path, "boost": boost})
        return True

    def stop(self) -> None:
        self._publish(SOUND_STOP, {})
        self._fallback.stop()
