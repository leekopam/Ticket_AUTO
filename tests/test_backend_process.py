"""백엔드 프로세스 수명주기: 준비 줄, 토큰 필수, 표준입력 종료 시 스스로 종료."""
from __future__ import annotations

import os
import queue
import subprocess
import sys
import threading
import unittest
from pathlib import Path

import httpx

from backend.app import READY_PREFIX, TOKEN_ENV

PROJECT_ROOT = Path(__file__).resolve().parents[1]
READY_TIMEOUT_SEC = 60
EXIT_TIMEOUT_SEC = 30


def _start_backend(token: str | None) -> subprocess.Popen:
    env = {key: value for key, value in os.environ.items() if key != TOKEN_ENV}
    if token is not None:
        env[TOKEN_ENV] = token
    return subprocess.Popen(
        [sys.executable, "-m", "backend.app"],
        cwd=PROJECT_ROOT,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )


def _read_line_with_timeout(process: subprocess.Popen, timeout_sec: float) -> str:
    """준비 줄이 끝내 오지 않아도 테스트 전체가 멈추지 않게 시간 제한을 둔다."""
    lines: queue.Queue[str] = queue.Queue()
    threading.Thread(target=lambda: lines.put(process.stdout.readline()), daemon=True).start()
    try:
        return lines.get(timeout=timeout_sec).strip()
    except queue.Empty:
        raise AssertionError(f"{timeout_sec}초 안에 백엔드 준비 줄이 오지 않음") from None


class BackendProcessTest(unittest.TestCase):
    def test_refuses_to_start_without_token(self) -> None:
        process = _start_backend(None)
        _, stderr = process.communicate(timeout=READY_TIMEOUT_SEC)
        self.assertEqual(process.returncode, 2)
        self.assertIn(TOKEN_ENV, stderr)

    def test_announces_port_serves_health_and_exits_when_stdin_closes(self) -> None:
        process = _start_backend("process-test-token")
        try:
            ready_line = _read_line_with_timeout(process, READY_TIMEOUT_SEC)
            self.assertTrue(ready_line.startswith(f"{READY_PREFIX} "), ready_line)
            port = int(ready_line.split()[1])

            response = httpx.get(
                f"http://127.0.0.1:{port}/local/v1/system/health",
                headers={"Authorization": "Bearer process-test-token"},
                timeout=5,
            )
            self.assertEqual(response.json(), {"ok": True})

            process.stdin.close()  # Electron이 사라진 상황
            self.assertEqual(process.wait(timeout=EXIT_TIMEOUT_SEC), 0)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


if __name__ == "__main__":
    unittest.main()
