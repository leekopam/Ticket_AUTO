"""매지컬플레이 로고 하나로 PC(Electron)·Android 앱 아이콘을 만든다.

원본: Resources/images/magical_play_logo.png (흰 배경 400x400)
출력:
  - desktop/build-resources/icon.ico (16~256px, electron-builder win.icon)
  - <android-res>/mipmap-*/ic_launcher.png (구형 런처용 둥근 흰 사각형)
  - <android-res>/mipmap-*/ic_launcher_foreground.png + mipmap-anydpi-v26/ic_launcher.xml (적응형 아이콘)

사용: python scripts/build/make_app_icons.py [--android-res <Ticket_AUTO_Android/android/app/src/main/res>]
로고가 바뀌면 다시 실행한다.
"""
from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
LOGO = ROOT / "Resources" / "images" / "magical_play_logo.png"
ICO_OUT = ROOT / "desktop" / "build-resources" / "icon.ico"
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
BACKGROUND = (255, 255, 255, 255)
WHITE_THRESHOLD = 30  # 흰 배경과 로고 획을 가르는 색 차이

# Android 밀도별 크기(px): 구형 아이콘 48dp, 적응형 전경 108dp
LEGACY_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
ADAPTIVE_SIZES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
# 적응형 아이콘은 가운데 66dp 원 안만 항상 보인다 → 로고 폭을 108dp의 58%로 제한
ADAPTIVE_LOGO_RATIO = 0.58
LEGACY_LOGO_RATIO = 0.78
DESKTOP_LOGO_RATIO = 0.84

ADAPTIVE_XML = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
"""
BACKGROUND_COLOR_XML = """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#FFFFFF</color>
</resources>
"""


def load_logo_mark() -> Image.Image:
    """흰 배경을 투명하게 바꾸고 로고 획 영역만 잘라 낸다."""
    image = Image.open(LOGO).convert("RGBA")
    pixels = image.load()
    for y in range(image.height):
        for x in range(image.width):
            r, g, b, _ = pixels[x, y]
            if (255 - r) + (255 - g) + (255 - b) <= WHITE_THRESHOLD:
                pixels[x, y] = (255, 255, 255, 0)
    bbox = image.getbbox()
    if bbox is None:
        raise SystemExit(f"로고에 그림이 없습니다: {LOGO}")
    return image.crop(bbox)


def place(mark: Image.Image, size: int, ratio: float, background: tuple | None, radius_ratio: float = 0.0) -> Image.Image:
    """size 정사각형 가운데에 로고를 폭 ratio로 놓는다. background가 있으면 둥근 사각형으로 깐다."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    if background:
        ImageDraw.Draw(canvas).rounded_rectangle(
            (0, 0, size - 1, size - 1), radius=round(size * radius_ratio), fill=background
        )
    scale = min(size * ratio / mark.width, size * ratio / mark.height)
    logo = mark.resize((max(1, round(mark.width * scale)), max(1, round(mark.height * scale))), Image.LANCZOS)
    canvas.alpha_composite(logo, ((size - logo.width) // 2, (size - logo.height) // 2))
    return canvas


def make_desktop_icon(mark: Image.Image) -> None:
    ICO_OUT.parent.mkdir(parents=True, exist_ok=True)
    largest = place(mark, 256, DESKTOP_LOGO_RATIO, BACKGROUND, radius_ratio=0.18)
    largest.save(ICO_OUT, format="ICO", sizes=[(s, s) for s in ICO_SIZES])
    print("작성", ICO_OUT)


def make_android_icons(mark: Image.Image, res_dir: Path) -> None:
    for density, size in LEGACY_SIZES.items():
        target = res_dir / f"mipmap-{density}" / "ic_launcher.png"
        target.parent.mkdir(parents=True, exist_ok=True)
        place(mark, size, LEGACY_LOGO_RATIO, BACKGROUND, radius_ratio=0.18).save(target)
    for density, size in ADAPTIVE_SIZES.items():
        target = res_dir / f"mipmap-{density}" / "ic_launcher_foreground.png"
        place(mark, size, ADAPTIVE_LOGO_RATIO, None).save(target)
    anydpi = res_dir / "mipmap-anydpi-v26"
    anydpi.mkdir(parents=True, exist_ok=True)
    (anydpi / "ic_launcher.xml").write_text(ADAPTIVE_XML, encoding="utf-8")
    (res_dir / "values" / "ic_launcher_background.xml").write_text(BACKGROUND_COLOR_XML, encoding="utf-8")
    print("작성", res_dir, "(mipmap 아이콘·적응형 아이콘)")


def main() -> None:
    parser = argparse.ArgumentParser(description="매지컬플레이 로고로 앱 아이콘 생성")
    parser.add_argument("--android-res", type=Path, help="Android 프로젝트의 android/app/src/main/res 경로")
    args = parser.parse_args()
    mark = load_logo_mark()
    make_desktop_icon(mark)
    if args.android_res:
        if not args.android_res.is_dir():
            raise SystemExit(f"Android res 폴더가 없습니다: {args.android_res}")
        make_android_icons(mark, args.android_res)


if __name__ == "__main__":
    main()
