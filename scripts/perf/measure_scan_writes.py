"""스캔 1건의 엑셀 저장 시간 측정(0-9 쓰기 통합 판단용).

실행: .venv/Scripts/python.exe scripts/perf/measure_scan_writes.py [--rows 81,1000,3000] [--scans 20] [--mode merged|split]
- 운영 명단(data.xlsx)은 건드리지 않고 임시 폴더의 사본에서 잰다.
- merged(기본, 현재 main.py): 수령확인·주문상태·처리시간을 한 번에 저장(mark_order_completed).
- split(2026-12-03 이전): 저장 3회(수령확인 → 주문상태 '거래종료' → 처리시간)를 그 순서로 부른다.
- 행 수가 실제 명단보다 많으면 기존 행을 복제하고 주문번호 뒤에 번호를 붙여 늘린다.
- 윗치폼 수령 클릭(브라우저)과 영수증 출력은 로그인·프린터가 필요해 포함하지 않는다.
결과는 docs/perf/baseline.md에 옮겨 적는다.
"""
from __future__ import annotations

import argparse
import shutil
import statistics
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

from openpyxl import load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from project_paths import ensure_managed_data_file  # noqa: E402
from services.excel_service import ExcelService  # noqa: E402

STEPS = ("수령확인", "주문상태", "처리시간")
MERGED_STEP = "한번저장"


def build_copy(source: Path, rows: int, folder: Path) -> Path:
    """원본 사본을 만들고 데이터 행이 rows개가 되도록 복제한다."""
    target = folder / f"data_{rows}.xlsx"
    shutil.copy2(source, target)
    workbook = load_workbook(target)
    ws = workbook.active
    headers = {str(cell.value).strip(): cell.column for cell in ws[1] if cell.value}
    order_col = headers["주문번호"]
    originals = [[cell.value for cell in row] for row in ws.iter_rows(min_row=2)]
    copy_index = 0
    while ws.max_row - 1 < rows:
        copy_index += 1
        for values in originals:
            if ws.max_row - 1 >= rows:
                break
            values = list(values)
            values[order_col - 1] = f"{values[order_col - 1]}-{copy_index}"
            ws.append(values)
    workbook.save(target)
    workbook.close()
    return target


def pending_orders(service: ExcelService, count: int) -> list[str]:
    orders = [order.order_number for order in service.search_orders_all("") if not order.is_received]
    # 표의 앞·중간·끝이 고루 섞이도록 고르게 뽑는다.
    step = max(1, len(orders) // count)
    return orders[::step][:count]


def measure(path: Path, scans: int, mode: str = "merged") -> dict[str, list[float]]:
    service = ExcelService(str(path))
    steps = STEPS if mode == "split" else (MERGED_STEP,)
    times: dict[str, list[float]] = {name: [] for name in (*steps, "합계")}
    for order_number in pending_orders(service, scans):
        stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        if mode == "split":
            writes = (
                lambda: service.mark_order_received(order_number, stamp),
                lambda: service.mark_order_status(order_number, "거래종료"),
                lambda: service.mark_order_processing_time(order_number, stamp),
            )
        else:
            writes = (lambda: service.mark_order_completed(order_number, stamp, "거래종료"),)
        total = 0.0
        for name, write in zip(steps, writes):
            started = time.perf_counter()
            if not write():
                raise RuntimeError(f"{name} 저장 실패: {order_number}")
            elapsed = (time.perf_counter() - started) * 1000
            times[name].append(elapsed)
            total += elapsed
        times["합계"].append(total)
    return times


def p95(values: list[float]) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(0.95 * (len(ordered) - 1)))]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rows", default="81,1000,3000", help="쉼표로 구분한 데이터 행 수")
    parser.add_argument("--scans", type=int, default=20)
    parser.add_argument("--mode", choices=("merged", "split"), default="merged")
    args = parser.parse_args()
    source = ensure_managed_data_file()
    with tempfile.TemporaryDirectory() as folder:
        for rows in (int(value) for value in args.rows.split(",")):
            path = build_copy(source, rows, Path(folder))
            times = measure(path, args.scans, args.mode)
            size_kb = path.stat().st_size / 1024
            print(f"[{args.mode} 행 {rows} / {size_kb:.0f}KB / 스캔 {len(times['합계'])}건]")
            for name, values in times.items():
                print(f"  {name}: 중앙값 {statistics.median(values):.0f} ms, 95% {p95(values):.0f} ms")


if __name__ == "__main__":
    main()
