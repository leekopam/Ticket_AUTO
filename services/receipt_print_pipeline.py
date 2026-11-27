"""영수증 렌더링 및 인쇄 파이프라인(Receipt rendering and print pipeline)."""
from __future__ import annotations

import base64
import logging
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path

from PIL import Image

from models.order_model import Order
from models.receipt_canvas_model import ReceiptCanvasDocument
from models.receipt_settings_model import ReceiptSettings
from project_paths import RESOURCE_PRODUCT_TEMPLATE_FILE, resolve_project_path
from services.printer_backend import PrinterBackend
from services.receipt_canvas_renderer import render_canvas_layout
from services.receipt_canvas_store import ReceiptCanvasStore
from services.receipt_context_builder import build_receipt_context
from services.receipt_renderer import ReceiptRenderer, RenderConfig
from services.receipt_template import TemplateElement, load_template
from services.windows_printer_service import WindowsPrinterService

logger = logging.getLogger(__name__)

DEFAULT_PRODUCT_TEMPLATE_PATH = RESOURCE_PRODUCT_TEMPLATE_FILE.as_posix()


@dataclass
class RenderedReceipt:
    """최종 렌더링 결과물과 결정된 컨텍스트(Resolved context)를 포함합니다."""

    image: Image.Image
    context: dict[str, object]
    template: list[TemplateElement] | ReceiptCanvasDocument


def _render_receipt_for_template(
    template_path: str,
    context: dict[str, object],
    settings: ReceiptSettings,
) -> RenderedReceipt:
    resolved_template_path = resolve_project_path(template_path)
    suffix = resolved_template_path.suffix.lower()

    if suffix == ".json":
        store = ReceiptCanvasStore()
        layout = store.load_layout(str(resolved_template_path))
        image = render_canvas_layout(
            layout,
            context=context,
            paper_width=settings.paper_width,
            margin_top=settings.margin_top,
            margin_bottom=settings.margin_bottom,
            dpi=settings.printer_dpi,
        )
        return RenderedReceipt(image=image, context=context, template=layout)

    template = load_template(str(resolved_template_path))
    renderer = ReceiptRenderer(RenderConfig(paper_width=settings.paper_width, dpi=settings.printer_dpi))
    image = renderer.render(template, context)
    return RenderedReceipt(image=image, context=context, template=template)


def render_order_receipt(
    order: Order,
    settings: ReceiptSettings,
    *,
    template_path: str | None = None,
) -> RenderedReceipt:
    context = build_receipt_context(order, settings)
    resolved_template_path = (template_path or settings.template_path).strip() or settings.template_path
    return _render_receipt_for_template(resolved_template_path, context, settings)


def print_order_receipt(
    order: Order,
    settings: ReceiptSettings,
    printer_service: PrinterBackend | None = None,
) -> int:
    """메인 영수증을 인쇄하고 옵션에 따라 추가 상품 영수증을 인쇄합니다."""
    service = printer_service or WindowsPrinterService()

    rendered = render_order_receipt(order, settings)
    service.print_image(
        image=rendered.image,
        printer_name=settings.printer_name or None,
        job_name=f"Receipt_{order.order_number or 'Order'}",
    )
    logger.info("메인 영수증 인쇄 완료: %s", order.order_number)

    total_copies = 1
    goods_lines = str(rendered.context.get("goods_lines", "") or "").strip()
    if settings.print_product_receipt and goods_lines:
        product_template_path = (
            str(settings.product_template_path or "").strip()
            or DEFAULT_PRODUCT_TEMPLATE_PATH
        )
        product_rendered = render_order_receipt(
            order,
            settings,
            template_path=product_template_path,
        )
        service.print_image(
            image=product_rendered.image,
            printer_name=settings.printer_name or None,
            job_name=f"ProductReceipt_{order.order_number or 'Order'}",
        )
        logger.info("상품 영수증 인쇄 완료: %s", order.order_number)
        total_copies += 1

    return total_copies


def pil_image_to_base64(image: Image.Image, fmt: str = "PNG") -> str:
    """PIL 이미지를 base64 인코딩 문자열로 변환한다."""
    buf = BytesIO()
    image.save(buf, format=fmt)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def render_layout_preview_base64(
    order: Order,
    settings: ReceiptSettings,
    layout: ReceiptCanvasDocument,
) -> str:
    """파일로 저장하지 않은 레이아웃을 주문으로 렌더링해 base64로 반환한다.

    불러오기 전 미리보기용. 용지 폭은 레이아웃 자신의 값을 따른다.
    """
    image = render_canvas_layout(
        layout,
        context=build_receipt_context(order, settings),
        paper_width=layout.meta.paper_width,
        margin_top=settings.margin_top,
        margin_bottom=settings.margin_bottom,
        dpi=settings.printer_dpi,
    )
    return pil_image_to_base64(image)


def render_receipt_preview_base64(
    order: Order,
    settings: ReceiptSettings,
    *,
    template_path: str | None = None,
) -> list[tuple[str, str]]:
    """주문 영수증을 렌더링하여 (라벨, base64) 튜플 리스트를 반환한다.

    상품 영수증 추가 출력이 켜져 있고 상품이 있으면 메인+상품 2장을 반환한다.
    """
    rendered = render_order_receipt(order, settings, template_path=template_path)
    results: list[tuple[str, str]] = [
        ("영수증", pil_image_to_base64(rendered.image)),
    ]

    goods_lines = str(rendered.context.get("goods_lines", "") or "").strip()
    if settings.print_product_receipt and goods_lines:
        product_template_path = (
            str(settings.product_template_path or "").strip()
            or DEFAULT_PRODUCT_TEMPLATE_PATH
        )
        product_rendered = render_order_receipt(
            order, settings, template_path=product_template_path,
        )
        results.append(("상품 영수증", pil_image_to_base64(product_rendered.image)))

    return results


def _re_render(context: dict[str, object], settings: ReceiptSettings) -> RenderedReceipt:
    """수정된 컨텍스트로 현재 템플릿을 다시 렌더링합니다."""
    return _render_receipt_for_template(settings.template_path, context, settings)


def preview_sample_order() -> Order:
    """양식 미리보기·테스트 출력에 쓰는 가상 주문(편집 화면 공용)."""
    return Order(
        order_number="TEST-ORDER-01",
        name="테스트 사용자",
        phone="010-2007-0831",
        seat="A-466\nB-467",
        goods=["티켓 상품 x2", "일반 상품 x1"],
    )


def print_test_receipt(
    settings: ReceiptSettings,
    printer_service: PrinterBackend | None = None,
) -> None:
    """템플릿 테스트를 위해 가상의 주문(dummy order)을 렌더링하고 인쇄합니다."""
    print_order_receipt(preview_sample_order(), settings, printer_service=printer_service)
