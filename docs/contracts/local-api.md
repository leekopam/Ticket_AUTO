# Ticket_AUTO PC 화면 ↔ 백엔드 로컬 API 계약

대상: Electron 화면(`desktop/`)과 화면 없는 Python 백엔드(`backend/app.py`). 휴대폰 API(`docs/contracts/api-v1.md`)와는 별개다.
계약 테스트: `tests/test_local_api.py`, `tests/test_backend_process.py`. 이 문서와 테스트가 다르면 테스트가 기준이며 문서를 고친다.

## 1. 실행·접속

- Electron main이 무작위 토큰을 만들어 환경변수 `TICKET_AUTO_LOCAL_TOKEN`으로 넘기고 `python -m backend.app`(빌드에서는 백엔드 실행 파일)을 실행한다. 토큰이 없으면 백엔드는 종료 코드 2로 끝난다.
- 백엔드는 127.0.0.1의 빈 포트를 잡고, 받을 준비가 되면 표준출력에 `READY <port>` 한 줄을 쓴다. 표준출력·오류는 UTF-8.
- 백엔드는 표준입력이 닫히면(부모 종료) 스스로 종료한다. Electron은 표준입력을 파이프로 열어 둔다.

## 2. 요청 검사 (모든 HTTP)

| 검사 | 통과 조건 | 실패 |
|---|---|---|
| Host | `127.0.0.1:<port>` 또는 `localhost:<port>` | 403 `FORBIDDEN_HOST` |
| Origin | 없음(백엔드 감시용 main 요청) 또는 `app://ticket` | 403 `FORBIDDEN_ORIGIN` |
| 토큰 | `Authorization: Bearer <토큰>` | 401 `UNAUTHORIZED` |

CORS는 Origin이 `app://ticket`일 때만 `Access-Control-Allow-Origin: app://ticket`으로 응답하고, 같은 출처의 사전 요청(OPTIONS)은 토큰 없이 204로 답한다. 다른 출처는 403이며 CORS 헤더가 없다. 오류 본문은 `{"error": {"code": "...", "message": "한국어 안내"}}`.

## 3. HTTP

화면별 경로(`/local/v1/setup`, `/local/v1/orders`, `/local/v1/settings`)의 세부 계약은 각 계약 테스트(`tests/test_setup_api.py`, `tests/test_orders_api.py`, `tests/test_settings_api.py`)가 정본이다. 메서드는 GET·POST·PUT만 쓴다. 파일 업로드(음원)는 `?name=<파일명>`과 원본 바이트 본문(`application/octet-stream`)으로 보낸다.

| 메서드·경로 | 응답 |
|---|---|
| `GET /local/v1/system/health` | `{"ok": true}` |
| `GET /local/v1/snapshot` | `{"seq": <스냅샷 시점 seq>, "runtime": {"state": "IDLE"…}}` — 화면 단계마다 영역이 추가된다 |
| `POST /local/v1/system/shutdown` | `{"ok": true}` 후 서버 종료 시작 |

## 4. 이벤트 WebSocket `/local/v1/events`

1. 연결 시 Host가 위 목록, Origin이 정확히 `app://ticket`이 아니면 닫음 코드 4403.
2. 연결 후 5초 안에 첫 메시지 `{"token": "<토큰>"}`. 틀리거나 늦으면 4401.
3. 인증되면 `{"type": "system.ready", "seq": <현재 seq>, "data": {}}`를 받고, 이후 `{"type", "seq", "data"}` 메시지를 받는다.
4. 화면 규칙: 연결·재연결 직후 스냅샷을 받는다. 받은 `seq`가 마지막 값+1이 아니거나 `system.resync`를 받으면 스냅샷을 다시 받는다. 백엔드는 한 연결에 256개 넘게 밀리면 밀린 알림을 버리고 `system.resync` 하나만 남긴다.

| type | data |
|---|---|
| `runtime.state` | `{"state", "message", "timestamp"}` |
| `system.ready`, `system.resync` | `{}` |

화면 단계에서 `scan.result`, `camera.status`, `orders.changed`, `devices.changed`, `settings.changed`를 추가할 때 이 표와 테스트를 함께 고친다.

## 5. 카메라 미리보기 WebSocket `/local/v1/camera`

인증은 4절 1~2와 같다(인증 성공 메시지는 없음). 이후 바이너리 메시지만 받는다: 앞 8바이트 촬영 시각(유닉스 ms, little-endian float64) + JPEG. 화면이 그리기 전에 새 프레임이 오면 이전 프레임은 버린다.
