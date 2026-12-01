"""화면 재생기 계약: 화면이 연결돼 있으면 음량과 함께 재생 알림, 없으면 MCI로 바로 재생, 없는 파일은 실패."""
from __future__ import annotations

from pathlib import Path

from services.renderer_audio_service import SOUND_PLAY, SOUND_STOP, RendererAudioService


class _FakeMci:
    def __init__(self) -> None:
        self.played: list[str] = []
        self.stopped = 0

    def play_file(self, path: str) -> bool:
        self.played.append(path)
        return True

    def stop(self) -> None:
        self.stopped += 1


def _service(listening: bool, boost=lambda: 200):
    published: list[tuple[str, dict]] = []
    mci = _FakeMci()
    service = RendererAudioService(
        publish=lambda kind, data: published.append((kind, data)) or len(published),
        has_listener=lambda: listening,
        boost_provider=boost,
        fallback=mci,
    )
    return service, published, mci


def test_connected_screen_plays_with_boost(tmp_path: Path) -> None:
    sound = tmp_path / "bell.wav"
    sound.write_bytes(b"RIFF")
    service, published, mci = _service(listening=True)
    assert service.play_file(str(sound)) is True
    assert published == [(SOUND_PLAY, {"path": str(sound), "boost": 200})]
    assert mci.played == []


def test_without_screen_falls_back_to_mci(tmp_path: Path) -> None:
    sound = tmp_path / "bell.wav"
    sound.write_bytes(b"RIFF")
    service, published, mci = _service(listening=False)
    assert service.play_file(str(sound)) is True
    assert published == [] and mci.played == [str(sound)]


def test_missing_file_fails_so_next_candidate_is_tried(tmp_path: Path) -> None:
    service, published, mci = _service(listening=True)
    assert service.play_file(str(tmp_path / "gone.wav")) is False
    assert service.play_file("") is False
    assert published == [] and mci.played == []


def test_broken_boost_setting_plays_at_original_volume(tmp_path: Path) -> None:
    sound = tmp_path / "bell.wav"
    sound.write_bytes(b"RIFF")

    def broken() -> int:
        raise OSError("settings unreadable")

    service, published, _ = _service(listening=True, boost=broken)
    assert service.play_file(str(sound)) is True
    assert published[-1][1]["boost"] == 100


def test_stop_reaches_screen_and_mci() -> None:
    service, published, mci = _service(listening=True)
    service.stop()
    assert published == [(SOUND_STOP, {})] and mci.stopped == 1
