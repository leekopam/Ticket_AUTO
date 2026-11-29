"""영수증 편집 로컬 API 계약: 양식 불러오기·저장(이미지 내장 왕복), 출력 설정, 미리보기, 보관 양식."""
from __future__ import annotations

import base64
import io
import json
from unittest import mock
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from backend.events import EventHub
from backend.local_api import APP_ORIGIN, create_local_api_app
from backend.receipt_api import LIBRARY_LIMIT, create_receipt_router
from models.receipt_canvas_model import ReceiptCanvasElement, create_default_document
from models.receipt_settings_model import ReceiptSettings
from services.receipt_canvas_store import ReceiptCanvasStore
from services.receipt_settings_store import ReceiptSettingsStore

PORT = 50500
HEADERS = {"Authorization": "Bearer t", "Origin": APP_ORIGIN}


def _png_data_url() -> str:
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), "black").save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


class FakePrinters:
    def list_printers(self):
        return ["창구 1", "창구 2"]

    def get_default_printer(self):
        return "창구 1"

    def __init__(self) -> None:
        self.printed: list[tuple[str | None, str]] = []

    def print_image(self, *, image, printer_name, job_name) -> None:
        self.printed.append((printer_name, job_name))


class FakeExcel:
    def get_product_names(self):
        return ["일반 입장권", "키링"]


class ReceiptApiTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        settings = ReceiptSettings(template_path=str(root / "general.json"), product_template_path=str(root / "product.json"))
        self.settings_store = ReceiptSettingsStore(str(root / "receipt.json"))
        self.settings_store.save(settings)
        self.printers = FakePrinters()
        self.canvas = ReceiptCanvasStore(default_layout_path=str(root / "default.json"), asset_dir=str(root / "assets"))
        router = create_receipt_router(
            settings_store=self.settings_store, canvas_store=self.canvas, printer_service=self.printers,
            excel_provider=FakeExcel, library_dir=root / "library",
        )
        app = create_local_api_app(token="t", port=PORT, hub=EventHub(), snapshot_provider=dict,
                                   request_shutdown=lambda: None, routers=(router,))
        self.client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")
        self.root = root

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def layout_with_logo(self) -> dict:
        doc = create_default_document("80")
        doc.elements.append(ReceiptCanvasElement(id="logo", type="image", x=10, y=10, w=100, h=50, embedded_data=_png_data_url()))
        return doc.to_dict()

    def test_state_has_layout_settings_printers_products(self) -> None:
        data = self.client.get("/local/v1/receipt", headers=HEADERS).json()
        self.assertEqual(data["layout"]["version"], 1)
        self.assertEqual(data["printers"], {"names": ["창구 1", "창구 2"], "default": "창구 1"})
        self.assertEqual(data["products"], ["일반 입장권", "키링"])
        self.assertIn("ticket_product_names", data["settings"])

    def test_saved_layout_keeps_embedded_logo_round_trip(self) -> None:
        saved = self.client.put("/local/v1/receipt/layout?kind=product", headers=HEADERS, content=json.dumps(self.layout_with_logo()))
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertTrue((self.root / "product.json").exists())
        loaded = self.client.get("/local/v1/receipt?kind=product", headers=HEADERS).json()["layout"]
        logo = next(e for e in loaded["elements"] if e["id"] == "logo")
        self.assertTrue(logo["embedded_data"].startswith("data:image/png;base64,"))

    def test_invalid_layout_is_rejected_and_file_untouched(self) -> None:
        response = self.client.put("/local/v1/receipt/layout", headers=HEADERS, content=b'{"version":1}')
        self.assertEqual(response.json()["error"]["code"], "INVALID_LAYOUT")
        self.assertFalse((self.root / "general.json").exists())

    def test_preview_applies_unsaved_output_settings_without_saving(self) -> None:
        body = {**create_default_document().to_dict(), "output_settings": {"margin_top": 80, "show_logo": False}}
        with mock.patch("backend.receipt_api.render_receipt_preview_base64", return_value=[("영수증", "png")]) as render:
            response = self.client.post("/local/v1/receipt/preview", headers=HEADERS, content=json.dumps(body))
        self.assertEqual(response.status_code, 200, response.text)
        used = render.call_args.args[1]
        self.assertEqual((used.margin_top, used.show_logo), (80, False))
        self.assertNotEqual(self.settings_store.load().margin_top, 80)
        bad = {**create_default_document().to_dict(), "output_settings": {"margin_top": -5}}
        self.assertEqual(self.client.post("/local/v1/receipt/preview", headers=HEADERS, content=json.dumps(bad)).status_code, 422)

    def test_output_settings_change_only_sent_fields(self) -> None:
        response = self.client.put("/local/v1/receipt/settings", headers=HEADERS,
                                   json={"printer_name": "창구 2", "ticket_product_names": [" 일반 입장권 ", ""]})
        settings = response.json()["settings"]
        self.assertEqual((settings["printer_name"], settings["ticket_product_names"]), ("창구 2", ["일반 입장권"]))
        self.assertEqual(self.settings_store.load().printer_dpi, ReceiptSettings().printer_dpi)

    def test_paper_width_is_saved_for_printing(self) -> None:
        put = lambda body: self.client.put("/local/v1/receipt/settings", headers=HEADERS, json=body)
        self.assertEqual(put({"paper_width": "58"}).json()["settings"]["paper_width"], "58")
        self.assertEqual(self.settings_store.load().paper_width, "58")
        self.assertEqual(put({"paper_width": "60"}).status_code, 422)

    def test_test_print_sends_sample_order_to_configured_printer(self) -> None:
        self.client.put("/local/v1/receipt/settings", headers=HEADERS, json={"printer_name": "창구 2", "print_product_receipt": False})
        response = self.client.post("/local/v1/receipt/test-print", headers=HEADERS)
        self.assertEqual(response.json(), {"ok": True})
        self.assertEqual([name for name, _job in self.printers.printed], ["창구 2"])

    def test_product_test_print_prints_product_layout_once(self) -> None:
        self.client.put("/local/v1/receipt/settings", headers=HEADERS, json={"print_product_receipt": False})
        response = self.client.post("/local/v1/receipt/test-print", headers=HEADERS, params={"kind": "product"})
        self.assertEqual(response.json(), {"ok": True})
        self.assertEqual([job for _name, job in self.printers.printed], ["ProductReceipt_Test"])

    def test_preview_renders_unsaved_layout(self) -> None:
        response = self.client.post("/local/v1/receipt/preview", headers=HEADERS, content=json.dumps(create_default_document().to_dict()))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["images"][0]["png_base64"])
        self.assertFalse((self.root / "general.json").exists())

    def test_library_save_open_delete_and_limit(self) -> None:
        body = json.dumps(create_default_document().to_dict())
        for index in range(LIBRARY_LIMIT):
            self.assertEqual(self.client.put(f"/local/v1/receipt/library/양식{index}", headers=HEADERS, content=body).status_code, 200)
        full = self.client.put("/local/v1/receipt/library/초과", headers=HEADERS, content=body)
        self.assertEqual(full.json()["error"]["code"], "LIBRARY_FULL")
        self.assertEqual(self.client.get("/local/v1/receipt/library/양식0", headers=HEADERS).json()["layout"]["version"], 1)
        after = self.client.post("/local/v1/receipt/library/양식0/delete", headers=HEADERS).json()["items"]
        self.assertEqual(len(after), LIBRARY_LIMIT - 1)

    def test_library_name_cannot_escape_folder(self) -> None:
        body = json.dumps(create_default_document().to_dict())
        self.client.put("/local/v1/receipt/library/..%5C..%5Cevil", headers=HEADERS, content=body)
        self.assertFalse((self.root / "evil.json").exists())
        self.assertFalse((self.root.parent / "evil.json").exists())


if __name__ == "__main__":
    unittest.main()
