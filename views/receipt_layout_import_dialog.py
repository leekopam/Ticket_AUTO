"""양식 불러오기 전 미리보기 대화상자.

적용 전에 가져올 양식을 보여 주고, 적용은 저장 전 초안으로만 반영한다.
"""
from __future__ import annotations

from typing import Callable

import flet as ft

from models.receipt_canvas_model import ReceiptCanvasDocument


def describe_import_layout(doc: ReceiptCanvasDocument) -> str:
    """가져올 양식 요약 문구 — 용지 폭과 요소 수(숨김 포함)."""
    hidden = sum(1 for element in doc.elements if not element.visible)
    hidden_text = f" (숨김 {hidden}개 포함)" if hidden else ""
    return f"용지 {doc.meta.paper_width}mm · 요소 {len(doc.elements)}개{hidden_text}"


def build_layout_import_dialog(
    *,
    file_name: str,
    summary: str,
    preview_base64: str | None,
    preview_error: str,
    on_cancel: Callable[[ft.ControlEvent], None],
    on_apply: Callable[[ft.ControlEvent], None],
) -> ft.AlertDialog:
    """가져올 양식 미리보기와 취소·적용 버튼을 가진 대화상자를 만든다.

    미리보기 렌더링에 실패해도 요약과 적용 버튼은 유지해 사용자가 판단할 수 있게 한다.
    """
    if preview_base64:
        preview: ft.Control = ft.Image(
            src_base64=preview_base64,
            fit=ft.ImageFit.CONTAIN,
            width=380,
        )
    else:
        preview = ft.Text(
            f"미리보기를 그리지 못했습니다. {preview_error}".strip(),
            size=13,
            color="#AE323B",
        )
    return ft.AlertDialog(
        modal=True,
        title=ft.Text("양식 미리보기", size=18, weight=ft.FontWeight.BOLD),
        content=ft.Container(
            width=420,
            height=600,
            content=ft.Column(
                controls=[
                    ft.Text(file_name, size=13, weight=ft.FontWeight.BOLD, selectable=True),
                    ft.Text(summary, size=12, color="#536474"),
                    ft.Text(
                        "아직 현재 양식은 바뀌지 않았습니다. 적용하면 저장 전 초안으로 열리며 "
                        "캔버스에서 Ctrl+Z로 되돌릴 수 있습니다.",
                        size=12,
                        color="#536474",
                    ),
                    ft.Container(
                        margin=ft.margin.only(top=8),
                        border=ft.border.all(1, "#CFCFCF"),
                        bgcolor="#FFFFFF",
                        padding=8,
                        content=preview,
                    ),
                ],
                spacing=6,
                scroll=ft.ScrollMode.AUTO,
                horizontal_alignment=ft.CrossAxisAlignment.CENTER,
            ),
        ),
        actions=[
            ft.TextButton("취소", on_click=on_cancel),
            ft.FilledButton("이 양식 적용", on_click=on_apply),
        ],
        actions_alignment=ft.MainAxisAlignment.END,
    )
