"""앱 시작 시간(창 제목이 뜰 때까지)과 유휴 메모리(1분 뒤 프로세스 트리 Working Set·Private 합계, Windows가 Working Set을 줄일 수 있어 Private도 함께 본다) 측정(0-8).

실행 예:
  .venv/Scripts/python.exe scripts/perf/measure_app_idle.py flet
  .venv/Scripts/python.exe scripts/perf/measure_app_idle.py electron
카메라·위치폼 런타임은 시작하지 않은 대기 상태를 잰다. 결과는 docs/perf/baseline.md에 옮겨 적는다.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TARGETS = {
    "flet": ([str(ROOT / ".venv" / "Scripts" / "python.exe"), "main.py"], ROOT, "Ticket_AUTO Control Center"),
    "electron": ([str(ROOT / "desktop" / "dist" / "win-unpacked" / "Ticket_AUTO.exe")], ROOT, "Ticket_AUTO"),
}
WINDOW_TIMEOUT_SEC = 90
IDLE_WAIT_SEC = 60

TREE_SCRIPT = r"""
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, WorkingSetSize, PrivatePageCount, Name
$ids = New-Object System.Collections.Generic.HashSet[int]; [void]$ids.Add(%d)
do { $added = 0; foreach ($p in $all) { if ($ids.Contains([int]$p.ParentProcessId) -and $ids.Add([int]$p.ProcessId)) { $added++ } } } while ($added -gt 0)
$tree = $all | Where-Object { $ids.Contains([int]$_.ProcessId) }
@{ count = @($tree).Count; mb = [Math]::Round((($tree | Measure-Object WorkingSetSize -Sum).Sum / 1MB), 1);
   private_mb = [Math]::Round((($tree | Measure-Object PrivatePageCount -Sum).Sum / 1MB), 1);
   titles = @(Get-Process -Id @($tree.ProcessId) -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | ForEach-Object MainWindowTitle) } | ConvertTo-Json -Compress
"""


def tree_info(pid: int) -> dict:
    out = subprocess.run(["powershell", "-NoProfile", "-Command", TREE_SCRIPT % pid],
                         capture_output=True, text=True, encoding="utf-8", check=True).stdout
    return json.loads(out)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("target", choices=sorted(TARGETS))
    args = parser.parse_args()
    command, cwd, title = TARGETS[args.target]

    started = time.perf_counter()
    process = subprocess.Popen(command, cwd=cwd)
    try:
        deadline = started + WINDOW_TIMEOUT_SEC
        while title not in tree_info(process.pid)["titles"]:
            if time.perf_counter() > deadline:
                print(f"{WINDOW_TIMEOUT_SEC}초 안에 창이 뜨지 않음", file=sys.stderr)
                return 1
            time.sleep(0.2)
        window_sec = time.perf_counter() - started
        time.sleep(IDLE_WAIT_SEC)
        info = tree_info(process.pid)
        print(f"{args.target}: window={window_sec:.2f}s idle_working_set_mb={info['mb']} idle_private_mb={info['private_mb']} processes={info['count']}")
    finally:
        subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, check=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
