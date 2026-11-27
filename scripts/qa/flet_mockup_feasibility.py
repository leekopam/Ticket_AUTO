"""D 시안 표현을 Flet 0.25로 재현할 수 있는지 시험하는 화면(교체 계획 0단계).

실행: python scripts/qa/flet_mockup_feasibility.py --port 8550 [--text-scale 2.0]
웹 모드로 띄운 뒤 스크린샷으로 시안과 비교한다. 실제 앱 코드와 연결하지 않는다.

시험 항목
1. 페이지 스크롤바 숨김(휠 스크롤 유지)  -> page.scroll = ScrollMode.HIDDEN
2. 내부 목록만 얇은 스크롤바              -> Theme.scrollbar_theme(thickness=4)
3. 스크롤바와 내용 사이 간격              -> 목록 오른쪽 padding
4. QR 결과 영역 고정 높이                 -> 고정 height Container + 목록만 스크롤
5. 머리줄 시연 배지                       -> 제목 Row 안 Container
6. 글자 200%                              -> --text-scale로 글자 크기 배율 적용
"""
from __future__ import annotations

import argparse
from pathlib import Path

import flet as ft

FONT_DIR = Path(__file__).resolve().parents[2] / "Resources" / "fonts"

# 시안 tokens.css 값
C_BG = "#F1F3F6"
C_SURFACE = "#FEFEFE"
C_LINE = "#E5E9ED"
C_TEXT_1 = "#1A2128"
C_TEXT_2 = "#485360"
C_BRAND = "#0462D1"
C_SUCCESS_TINT = "#E7F4ED"
C_SUCCESS_TEXT = "#187B43"

SCROLLBAR_THICKNESS = 4
SCROLLBAR_GAP = 8
RESULT_PANEL_HEIGHT = 440


def build(page: ft.Page, scale: float) -> None:
    def text(value: str, size: float, *, weight=None, color=C_TEXT_1) -> ft.Text:
        return ft.Text(value, size=size * scale, weight=weight, color=color)

    page.title = "Flet 시안 재현 시험"
    page.fonts = {"Pretendard": "/Pretendard-Regular.otf"}
    page.theme = ft.Theme(
        font_family="Pretendard",
        scrollbar_theme=ft.ScrollbarTheme(
            thickness=SCROLLBAR_THICKNESS,
            radius=SCROLLBAR_THICKNESS,
            thumb_color="#BEC0C2",
        ),
    )
    page.bgcolor = C_BG
    page.padding = 24
    page.scroll = ft.ScrollMode.HIDDEN  # 1) 페이지 스크롤바 숨김

    badge = ft.Container(  # 5) 시연 배지
        content=text("시연", 12, weight=ft.FontWeight.W_600, color=C_TEXT_2),
        padding=ft.padding.symmetric(2, 8),
        border=ft.border.all(1, C_LINE),
        border_radius=4,
        tooltip="가상 데이터 · 실제 수령·출력·장치 연결 없음",
    )
    header = ft.Row([text("티켓 확인", 24, weight=ft.FontWeight.W_700), badge], spacing=8)

    goods = ft.ListView(  # 2)·3) 얇은 스크롤바 + 오른쪽 간격
        controls=[
            ft.Row(
                [text(f"추가구매 상품 {i + 1}", 14), ft.Container(
                    content=text(f"{i % 3 + 1}개", 13, color=C_SUCCESS_TEXT),
                    bgcolor=C_SUCCESS_TINT, padding=ft.padding.symmetric(2, 8), border_radius=4)],
                alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
            )
            for i in range(14)
        ],
        spacing=8,
        padding=ft.padding.only(right=SCROLLBAR_THICKNESS + SCROLLBAR_GAP),
        expand=True,
    )
    result_panel = ft.Container(  # 4) 고정 높이, 목록만 스크롤
        key="result-panel",
        height=RESULT_PANEL_HEIGHT,
        bgcolor=C_SURFACE,
        border=ft.border.all(1, C_LINE),
        border_radius=8,
        padding=16,
        content=ft.Column(
            [
                text("정상 처리됐어요. 다음 QR을 스캔하세요.", 16, weight=ft.FontWeight.W_600, color=C_SUCCESS_TEXT),
                text("김하늘 · DEMO-001 · A-012", 14, color=C_TEXT_2),
                ft.Divider(height=1, color=C_LINE),
                text("추가구매 상품", 14, weight=ft.FontWeight.W_600),
                goods,
            ],
            spacing=8,
        ),
    )
    camera = ft.Container(
        height=360, bgcolor="#11161C", border_radius=8, alignment=ft.alignment.center,
        content=text("카메라 미리보기", 14, color="#FFFFFF"),
    )
    page.add(
        header,
        ft.Row([ft.Container(camera, expand=3), ft.Container(result_panel, expand=2)],
               vertical_alignment=ft.CrossAxisAlignment.START),
        # 페이지가 화면보다 길어지도록 채워 페이지 스크롤 동작을 확인한다
        *[ft.Container(height=80, bgcolor=C_SURFACE, border_radius=8,
                       content=text(f"아래 영역 {i + 1}", 14), padding=16) for i in range(6)],
        ft.FilledButton("운영 시작", style=ft.ButtonStyle(bgcolor=C_BRAND)),
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8550)
    parser.add_argument("--text-scale", type=float, default=1.0)
    args = parser.parse_args()
    ft.app(
        target=lambda page: build(page, args.text_scale),
        view=None,  # 브라우저를 자동으로 열지 않고 웹 서버만 띄운다
        port=args.port,
        assets_dir=str(FONT_DIR),
    )


if __name__ == "__main__":
    main()
