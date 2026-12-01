"""화면과 무관한 앱 조립 함수.

Flet 대시보드와 Electron용 백엔드(backend/app.py)가 같은 방식으로
런타임·휴대폰 연결 서비스를 만들도록 한곳에 둔다.
"""
from __future__ import annotations

from functools import partial
from typing import Callable

from main import Application
from services.phone_link_service import PhoneLinkService
from services.ticket_runtime_manager import TicketRuntimeManager


def create_runtime_app_factory(camera_index: int = 0, audio_service=None) -> Callable[[], Application]:
    """선택한 카메라로 티켓 확인 런타임을 만드는 팩토리. 별도 Tk 주문창은 띄우지 않는다."""
    return partial(Application, show_order_window=False, camera_index=camera_index, audio_service=audio_service)


def create_runtime_manager(*, camera_index: int = 0, audio_service=None) -> TicketRuntimeManager:
    return TicketRuntimeManager(app_factory=create_runtime_app_factory(camera_index, audio_service))


def create_phone_link_service(
    runtime_manager: TicketRuntimeManager,
    ticket_names_provider: Callable[[], list[str]] | None = None,
) -> PhoneLinkService:
    """휴대폰에서 보낸 QR을 PC 런타임으로 처리하는 LAN 연결 서비스."""
    return PhoneLinkService(scan_handler=runtime_manager.process_phone_qr, ticket_names_provider=ticket_names_provider)
