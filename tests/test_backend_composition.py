"""화면 밖 조립 함수와 엑셀 앱 컬럼 준비 테스트."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from openpyxl import Workbook, load_workbook

from backend.composition import (
    create_phone_link_service,
    create_runtime_app_factory,
    create_runtime_manager,
)
from main import Application
from services.excel_service import (
    ORDER_STATUS_HEADER,
    PROCESSING_TIME_HEADER,
    RECEIPT_HEADER,
    SEAT_HEADER,
    ExcelService,
)


class RuntimeCompositionTest(unittest.TestCase):
    def test_app_factory_runs_without_order_window_on_selected_camera(self) -> None:
        factory = create_runtime_app_factory(2)

        self.assertIs(factory.func, Application)
        self.assertEqual(factory.keywords, {"show_order_window": False, "camera_index": 2, "audio_service": None})

    def test_runtime_manager_starts_idle_with_shared_factory(self) -> None:
        manager = create_runtime_manager(camera_index=1)

        self.assertFalse(manager.is_running)
        self.assertEqual(manager._app_factory.keywords["camera_index"], 1)

    def test_phone_link_service_forwards_scans_to_runtime(self) -> None:
        manager = create_runtime_manager()

        service = create_phone_link_service(manager)

        self.assertEqual(service._scan_handler, manager.process_phone_qr)
        self.assertFalse(service.running)


class EnsureAppColumnsTest(unittest.TestCase):
    def test_adds_all_app_columns_with_processing_time_last(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "data.xlsx"
            wb = Workbook()
            wb.active.append(["번호", "주문번호", "주문자명"])
            wb.active.append([1, "ORDER-001", "홍길동"])
            wb.save(path)
            wb.close()

            ExcelService(str(path)).ensure_app_columns()

            wb = load_workbook(path, read_only=True)
            headers = [cell.value for cell in next(wb.active.iter_rows(max_row=1))]
            wb.close()
            for header in (SEAT_HEADER, RECEIPT_HEADER, ORDER_STATUS_HEADER, PROCESSING_TIME_HEADER):
                self.assertEqual(headers.count(header), 1, header)
            self.assertEqual(headers[-1], PROCESSING_TIME_HEADER)


if __name__ == "__main__":
    unittest.main()
