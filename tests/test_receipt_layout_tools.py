"""영수증 편집기 빠른 정렬·보기 배율·불러오기 미리보기 테스트."""
from __future__ import annotations

import base64
import unittest

from models.order_model import Order
from models.receipt_canvas_model import ReceiptCanvasDocument, ReceiptCanvasElement, ReceiptCanvasMeta
from models.receipt_settings_model import ReceiptSettings
from services.receipt_layout_tools import (
    CANVAS_ZOOM_FIT,
    paper_aligned_x,
    parse_canvas_zoom,
    zoomed_preview_width,
)
from services.receipt_print_pipeline import render_layout_preview_base64


class PaperAlignTest(unittest.TestCase):
    def test_aligns_left_center_right_on_paper(self) -> None:
        self.assertEqual(paper_aligned_x("left", 100, 576), 0)
        self.assertEqual(paper_aligned_x("center", 100, 576), 238)
        self.assertEqual(paper_aligned_x("right", 100, 576), 476)

    def test_element_wider_than_paper_stays_at_zero(self) -> None:
        for where in ("left", "center", "right"):
            self.assertEqual(paper_aligned_x(where, 700, 576), 0)

    def test_unknown_position_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            paper_aligned_x("top", 100, 576)


class CanvasZoomTest(unittest.TestCase):
    def test_fit_and_unknown_values_mean_fit(self) -> None:
        self.assertIsNone(parse_canvas_zoom(CANVAS_ZOOM_FIT))
        self.assertIsNone(parse_canvas_zoom(None))
        self.assertIsNone(parse_canvas_zoom("3"))
        self.assertEqual(parse_canvas_zoom("0.5"), 0.5)

    def test_fit_keeps_existing_width(self) -> None:
        self.assertEqual(zoomed_preview_width(576, 576, None), 576)
        self.assertEqual(zoomed_preview_width(420, 576, None), 420)

    def test_zoom_scales_real_width_but_never_exceeds_fit(self) -> None:
        self.assertEqual(zoomed_preview_width(576, 576, 0.5), 288)
        self.assertEqual(zoomed_preview_width(576, 576, 0.75), 432)
        # 좁은 창에서 맞춤 폭이 더 작으면 맞춤 폭을 넘지 않는다(가로 넘침 방지)
        self.assertEqual(zoomed_preview_width(300, 576, 0.75), 300)


class LayoutPreviewRenderTest(unittest.TestCase):
    def test_renders_unsaved_layout_with_its_own_paper_width(self) -> None:
        doc = ReceiptCanvasDocument(
            meta=ReceiptCanvasMeta(paper_width="58", canvas_width_px=384),
            elements=[
                ReceiptCanvasElement(
                    id="t1", type="text", x=0, y=0, w=300, h=40, text_template="{{name}}",
                )
            ],
        )
        order = Order(order_number="TEST-1", name="테스트", goods=["상품 x1"])
        encoded = render_layout_preview_base64(order, ReceiptSettings(paper_width="80"), doc)
        png = base64.b64decode(encoded)
        self.assertTrue(png.startswith(b"\x89PNG"))
        # PNG IHDR 폭 — 58mm 용지 폭으로 그려져야 한다(설정의 80mm가 아님)
        width = int.from_bytes(png[16:20], "big")
        settings_80 = render_layout_preview_base64(
            order, ReceiptSettings(paper_width="80"),
            ReceiptCanvasDocument(meta=ReceiptCanvasMeta(paper_width="80", canvas_width_px=576), elements=doc.elements),
        )
        width_80 = int.from_bytes(base64.b64decode(settings_80)[16:20], "big")
        self.assertLess(width, width_80)


class LayoutImportDialogTest(unittest.TestCase):
    def test_summary_and_dialog_actions(self) -> None:
        try:
            from views.receipt_layout_import_dialog import (
                build_layout_import_dialog,
                describe_import_layout,
            )
        except ModuleNotFoundError as exc:
            self.skipTest(f"flet not installed: {exc}")
        doc = ReceiptCanvasDocument(
            meta=ReceiptCanvasMeta(paper_width="80", canvas_width_px=576),
            elements=[
                ReceiptCanvasElement(id="a", type="text", x=0, y=0, w=10, h=10),
                ReceiptCanvasElement(id="b", type="text", x=0, y=0, w=10, h=10, visible=False),
            ],
        )
        self.assertEqual(describe_import_layout(doc), "용지 80mm · 요소 2개 (숨김 1개 포함)")
        calls: list[str] = []
        dialog = build_layout_import_dialog(
            file_name="layout.json",
            summary="요약",
            preview_base64=None,
            preview_error="깨진 이미지",
            on_cancel=lambda _e: calls.append("cancel"),
            on_apply=lambda _e: calls.append("apply"),
        )
        labels = [getattr(a, "text", None) for a in dialog.actions]
        self.assertEqual(labels, ["취소", "이 양식 적용"])
        self.assertTrue(dialog.modal)
        dialog.actions[0].on_click(None)
        dialog.actions[1].on_click(None)
        self.assertEqual(calls, ["cancel", "apply"])


class EditorWiringTest(unittest.TestCase):
    def test_paper_align_row_calls_back_with_position_keys(self) -> None:
        try:
            from views.settings_flet_view import _build_property_panel_paper_align_row
        except ModuleNotFoundError as exc:
            self.skipTest(f"flet not installed: {exc}")
        calls: list[str] = []
        row = _build_property_panel_paper_align_row(calls.append)
        buttons = row.controls[1:]
        self.assertEqual([b.text for b in buttons], ["종이 왼쪽", "종이 가운데", "종이 오른쪽"])
        for button in buttons:
            button.on_click(None)
        self.assertEqual(calls, ["left", "center", "right"])

    def test_meta_text_shows_zoom_only_when_given(self) -> None:
        try:
            from views.settings_flet_view import _format_canvas_meta_text
        except ModuleNotFoundError as exc:
            self.skipTest(f"flet not installed: {exc}")
        base = dict(preview_width=288, preview_height=400, real_canvas_width=576, margin_top=0, margin_bottom=0)
        self.assertNotIn("보기", _format_canvas_meta_text(**base))
        self.assertIn("보기 50%", _format_canvas_meta_text(**base, zoom_percent=50))


if __name__ == "__main__":
    unittest.main()
