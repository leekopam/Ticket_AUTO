"""영수증 편집기 보조 계산 — 종이 기준 가로 정렬과 캔버스 보기 배율.

편집 캔버스는 요소가 위에서부터 쌓이는 흐름 배치라 세로 정렬은 다루지 않는다.
"""
from __future__ import annotations

# (정렬 키, 버튼 문구) — 버튼 순서도 이 순서를 따른다
PAPER_ALIGN_OPTIONS: tuple[tuple[str, str], ...] = (
    ("left", "종이 왼쪽"),
    ("center", "종이 가운데"),
    ("right", "종이 오른쪽"),
)

# (드롭다운 키, 표시 문구) — "fit"은 기존 동작(창에 맞추되 실제 크기 이하)
CANVAS_ZOOM_FIT = "fit"
CANVAS_ZOOM_OPTIONS: tuple[tuple[str, str], ...] = (
    (CANVAS_ZOOM_FIT, "화면에 맞춤"),
    ("0.75", "75%"),
    ("0.5", "50%"),
)


def paper_aligned_x(where: str, element_w: int, canvas_w: int) -> int:
    """요소를 종이 왼쪽·가운데·오른쪽에 맞춘 x 좌표. 종이보다 넓은 요소는 0."""
    free = max(0, int(canvas_w) - max(1, int(element_w)))
    if where == "center":
        return free // 2
    if where == "right":
        return free
    if where == "left":
        return 0
    raise ValueError(f"알 수 없는 정렬 위치: {where}")


def parse_canvas_zoom(value: str | None) -> float | None:
    """드롭다운 값을 배율로 바꾼다. 맞춤·알 수 없는 값은 None(맞춤)."""
    allowed = {key for key, _ in CANVAS_ZOOM_OPTIONS if key != CANVAS_ZOOM_FIT}
    if value not in allowed:
        return None
    return float(value)


def zoomed_preview_width(fit_width: int, real_width: int, zoom: float | None) -> int:
    """맞춤 폭을 상한으로 두고 선택 배율을 적용한 미리보기 폭.

    창보다 넓게 그리지 않아 가로 넘침이 생기지 않는다.
    """
    if zoom is None:
        return fit_width
    return max(1, min(int(fit_width), int(round(int(real_width) * zoom))))
