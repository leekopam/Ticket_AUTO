"""백엔드가 강제 종료돼도 그 자식 프로세스가 함께 끝나는지(Job Object) 확인한다."""
from __future__ import annotations

import subprocess
import sys
import time
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
CHILD_EXIT_TIMEOUT_SEC = 10

# Job에 들어간 뒤 오래 사는 자식을 띄우고 그 PID를 알린다.
PARENT_SCRIPT = (
    "import subprocess, sys\n"
    "from backend.process_job import join_kill_on_close_job\n"
    "job = join_kill_on_close_job()\n"
    "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])\n"
    "print(child.pid, flush=True)\n"
    "sys.stdin.read()\n"
)


def _is_running(pid: int) -> bool:
    output = subprocess.run(
        ["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, check=False
    ).stdout
    return str(pid) in output


@unittest.skipUnless(sys.platform == "win32", "Windows Job Object 전용")
class KillOnCloseJobTest(unittest.TestCase):
    def test_child_dies_when_backend_is_force_killed(self) -> None:
        parent = subprocess.Popen(
            [sys.executable, "-c", PARENT_SCRIPT],
            cwd=PROJECT_ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        )
        try:
            child_pid = int(parent.stdout.readline())
            self.assertTrue(_is_running(child_pid))

            subprocess.run(["taskkill", "/PID", str(parent.pid), "/F"], capture_output=True, check=False)

            deadline = time.monotonic() + CHILD_EXIT_TIMEOUT_SEC
            while _is_running(child_pid) and time.monotonic() < deadline:
                time.sleep(0.2)
            self.assertFalse(_is_running(child_pid))
        finally:
            if parent.poll() is None:
                parent.kill()
            parent.wait()


    def test_exit_code_survives_job_membership(self) -> None:
        # 핸들이 함수 종료와 함께 닫히면 프로세스가 코드 0으로 강제 종료되던 회귀 방지.
        script = (
            "from backend.process_job import join_kill_on_close_job\n"
            "assert join_kill_on_close_job()\n"
            "raise SystemExit(3)\n"
        )
        result = subprocess.run([sys.executable, "-c", script], cwd=PROJECT_ROOT, check=False)
        self.assertEqual(result.returncode, 3)


if __name__ == "__main__":
    unittest.main()
