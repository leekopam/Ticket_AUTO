"""엑셀 조회 캐시: 파일이 바뀌면(앱 저장·사람이 직접 수정) 다음 조회에서 다시 읽는다."""
from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import services.excel_service as excel_module
from openpyxl import Workbook, load_workbook
from services.excel_service import ExcelService


def _write_roster(path: Path, names: list[str]) -> None:
    wb = Workbook()
    ws = wb.active
    ws.append(["번호", "주문번호", "주문자명", "주문자연락처"])
    for index, name in enumerate(names, 1):
        ws.append([index, f"ORDER-{index:03d}", name, "010-0000-0000"])
    wb.save(path)
    wb.close()


class SnapshotCacheTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.path = Path(self._tmp.name) / "data.xlsx"
        _write_roster(self.path, ["홍길동", "김하늘"])
        self.service = ExcelService(str(self.path))

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_repeated_lookups_read_file_once(self) -> None:
        with mock.patch.object(excel_module, "load_workbook", wraps=load_workbook) as spy:
            self.service.search_orders_all("김")
            self.service.find_order("ORDER-001")
            self.service.get_product_names()
        self.assertEqual(spy.call_count, 1)

    def test_external_edit_is_seen_on_next_lookup(self) -> None:
        self.assertEqual(len(self.service.search_orders_all("박")), 0)
        _write_roster(self.path, ["홍길동", "김하늘", "박서준"])
        stat = self.path.stat()
        os.utime(self.path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))

        self.assertEqual([o.name for o in self.service.search_orders_all("박")], ["박서준"])

    def test_app_write_is_seen_on_next_lookup(self) -> None:
        self.assertEqual(self.service.find_order("ORDER-002").received_at, "")
        self.assertTrue(self.service.mark_order_received("ORDER-002", "2026-11-28 12:00:00"))
        self.assertEqual(self.service.find_order("ORDER-002").received_at, "2026-11-28 12:00:00")

    def test_find_order_keeps_requested_order_number_text(self) -> None:
        self.assertEqual(self.service.find_order("order-001").order_number, "order-001")


if __name__ == "__main__":
    unittest.main()
