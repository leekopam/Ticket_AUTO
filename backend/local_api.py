"""PC 화면(Electron) 전용 로컬 API.

127.0.0.1에서만 열리며 모든 요청을 세 가지로 검사한다.
1) 실행마다 새로 만든 토큰  2) Host가 이 PC 주소인지(DNS 재바인딩 차단)
3) Origin이 앱 전용 프로토콜인지. CORS는 앱 출처(app://ticket) 하나에만 허용한다
   (화면 출처와 API 주소가 달라 브라우저가 허용 응답을 요구한다. 와일드카드 금지).
휴대폰용 LAN API(services/api_v1_server.py)와 앱·포트·인증을 섞지 않는다.
"""
from __future__ import annotations

import asyncio
import hmac
import logging
from typing import Callable

from fastapi import APIRouter, FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response

from backend.camera_stream import FrameBroadcaster
from backend.events import EventHub

logger = logging.getLogger(__name__)

APP_ORIGIN = "app://ticket"
API_PREFIX = "/local/v1"
WS_AUTH_TIMEOUT_SEC = 5.0
WS_CLOSE_UNAUTHORIZED = 4401
WS_CLOSE_FORBIDDEN = 4403


def error_response(code: str, message: str, status_code: int) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status_code)


def allowed_hosts(port: int) -> frozenset[str]:
    return frozenset({f"127.0.0.1:{port}", f"localhost:{port}"})


def _token_matches(expected: str, presented: str) -> bool:
    return bool(presented) and hmac.compare_digest(expected.encode(), presented.encode())


def _bearer(header_value: str) -> str:
    scheme, _, value = header_value.partition(" ")
    return value.strip() if scheme.lower() == "bearer" else ""


CORS_HEADERS = {
    "Access-Control-Allow-Methods": "GET, POST, PUT",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
}


def _is_trusted_origin(origin: str | None) -> bool:
    # Electron 화면은 항상 Origin을 보낸다. Origin이 없는 요청은 백엔드 감시(main 프로세스)뿐이다.
    return origin is None or origin == APP_ORIGIN


def create_local_api_app(
    *,
    token: str,
    port: int,
    hub: EventHub,
    snapshot_provider: Callable[[], dict],
    request_shutdown: Callable[[], None],
    camera: FrameBroadcaster | None = None,
    routers: tuple[APIRouter, ...] = (),
) -> FastAPI:
    app = FastAPI(title="Ticket_AUTO Local API", docs_url=None, redoc_url=None, openapi_url=None)
    hosts = allowed_hosts(port)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if request.headers.get("host", "") not in hosts:
            return error_response("FORBIDDEN_HOST", "허용되지 않은 주소입니다.", 403)
        origin = request.headers.get("origin")
        if not _is_trusted_origin(origin):
            return error_response("FORBIDDEN_ORIGIN", "허용되지 않은 요청 출처입니다.", 403)
        from_app = origin == APP_ORIGIN
        if request.method == "OPTIONS" and from_app:
            # 사전 요청에는 토큰이 실리지 않는다. 출처·주소 확인만으로 허용 범위를 알려 준다.
            return Response(status_code=204, headers={"Access-Control-Allow-Origin": APP_ORIGIN, **CORS_HEADERS})
        if not _token_matches(token, _bearer(request.headers.get("authorization", ""))):
            response = error_response("UNAUTHORIZED", "인증 토큰이 없거나 올바르지 않습니다.", 401)
        else:
            response = await call_next(request)
        if from_app:
            response.headers["Access-Control-Allow-Origin"] = APP_ORIGIN
            response.headers["Vary"] = "Origin"
        return response

    for router in routers:  # 화면별 API(연결·주문 등). 위 검사 미들웨어를 함께 거친다.
        app.include_router(router)

    @app.get(f"{API_PREFIX}/system/health")
    def health() -> dict:
        return {"ok": True}

    @app.get(f"{API_PREFIX}/snapshot")
    def snapshot() -> dict:
        # seq를 먼저 읽어, 스냅샷 이후 이벤트를 화면이 놓치지 않게 한다.
        seq = hub.seq
        return {"seq": seq, **snapshot_provider()}

    @app.post(f"{API_PREFIX}/system/shutdown")
    def shutdown() -> dict:
        logger.info("화면 요청으로 백엔드 종료")
        request_shutdown()
        return {"ok": True}

    async def accept_authenticated(websocket: WebSocket) -> bool:
        """Host·Origin 확인 후 첫 메시지 토큰으로 인증한다. 실패하면 닫고 False."""
        if websocket.headers.get("host", "") not in hosts or websocket.headers.get("origin") != APP_ORIGIN:
            await websocket.close(code=WS_CLOSE_FORBIDDEN)
            return False
        await websocket.accept()
        try:
            first = await asyncio.wait_for(websocket.receive_json(), timeout=WS_AUTH_TIMEOUT_SEC)
        except (asyncio.TimeoutError, WebSocketDisconnect, ValueError):
            await _close_quietly(websocket, WS_CLOSE_UNAUTHORIZED)
            return False
        if not isinstance(first, dict) or not _token_matches(token, str(first.get("token") or "")):
            await _close_quietly(websocket, WS_CLOSE_UNAUTHORIZED)
            return False
        return True

    @app.websocket(f"{API_PREFIX}/events")
    async def events(websocket: WebSocket) -> None:
        if not await accept_authenticated(websocket):
            return
        subscriber = hub.subscribe()
        try:
            await websocket.send_json({"type": "system.ready", "seq": hub.seq, "data": {}})
            while True:
                await websocket.send_json(await subscriber.queue.get())
        except (WebSocketDisconnect, RuntimeError):
            # 화면이 닫히거나 연결이 끊긴 뒤 보내기 실패: 구독만 정리한다.
            pass
        finally:
            hub.unsubscribe(subscriber)

    @app.websocket(f"{API_PREFIX}/camera")
    async def camera_frames(websocket: WebSocket) -> None:
        if camera is None:
            await websocket.close(code=WS_CLOSE_FORBIDDEN)
            return
        if not await accept_authenticated(websocket):
            return
        slot = camera.subscribe()
        try:
            while True:
                await websocket.send_bytes(await slot.take())
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            camera.unsubscribe(slot)

    return app


async def _close_quietly(websocket: WebSocket, code: int) -> None:
    try:
        await websocket.close(code=code)
    except RuntimeError:
        pass
