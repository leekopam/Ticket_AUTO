"""명단 파일 변경 감시: 판정을 거치지 않는 엑셀 변경도 화면 갱신 신호로 이어진다."""
from __future__ import annotations

import os
import tempfile
import threading
import unittest
from pathlib import Path

from backend.file_watch import has_changed, read_mtime_ns, watch_file


class FileWatchTest(unittest.TestCase):
    def test_change_rules(self) -> None:
        self.assertFalse(has_changed(10, 10))
        self.assertTrue(has_changed(10, 11))
        self.assertTrue(has_changed(None, 11))  # 새 명단 파일이 생김
        self.assertFalse(has_changed(10, None))  # 잠시 읽을 수 없음은 변경 아님

    def test_watch_calls_back_once_per_change_and_stops(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.xlsx"
            path.write_bytes(b"a")
            changed = threading.Event()
            calls: list[int] = []
            stop = threading.Event()

            def on_change() -> None:
                calls.append(1)
                changed.set()

            thread = watch_file(lambda: path, on_change, interval_sec=0.05, stop=stop)
            before = read_mtime_ns(path)
            os.utime(path, ns=(before + 1_000_000_000, before + 1_000_000_000))
            self.assertTrue(changed.wait(2.0))
            stop.set()
            thread.join(2.0)
            self.assertFalse(thread.is_alive())
            self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
