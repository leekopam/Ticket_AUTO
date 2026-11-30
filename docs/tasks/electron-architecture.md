# PC Electron 전환 아키텍처 설계

작성: 2026-11-27. 상위 계획: `docs/tasks/ui-replacement-plan.md`. 이 문서는 구조·경계·계약·측정 방법의 정본이며, 일정·단계는 상위 계획이 정본이다.

## 1. 저장소 배치

같은 저장소에 두고 버전을 하나로 관리한다. Flet 앱은 전환 전까지 지금 위치에서 그대로 빌드·운영한다.

```
Ticket_AUTO/
  backend/                 # 새로 만듦: 화면 없는 Python 진입점
    app.py                 # 조립만 담당(서비스·런타임·LAN 서버 생성, 종료 순서)
    local_api.py           # PC 화면용 HTTP 라우트(얇게: 검증 → viewmodel/service 호출 → 응답)
    events.py              # 이벤트 WebSocket 허브(런타임 콜백 → 메시지)
    camera_stream.py       # 카메라 미리보기 전용 WebSocket
  desktop/                 # 새로 만듦: Electron
    package.json           # Electron·electron-builder·Playwright(개발용)만, 버전 고정
    main/
      main.js              # 창, 단일 실행 잠금, 앱 수명주기
      backend-process.js   # Python 실행·준비 대기·감시·종료
      preload.js           # 화면에 노출하는 최소 API(접속 정보, 로그 전달)
    renderer/
      index.html           # 화면 틀(사이드바·머리줄)
      styles/              # 시안 CSS 이관본(tokens.css, page-scroll.css 등)
      lib/api.js           # HTTP 호출·오류 변환·토큰 부착
      lib/events.js        # WebSocket 연결·재연결·스냅샷 재동기화
      lib/store.js         # 도메인별 상태 저장소(구독/알림)
      screens/<화면>.js     # 화면별 mount/unmount
    tests/                 # 화면 테스트·Electron 스모크
  services/ models/ viewmodels/   # 기존 업무 로직(재사용, 화면 무관)
  views/                   # 구 Flet 화면(7단계에서 삭제)
```

- 시안 CSS는 `desktop/renderer/styles`로 옮긴 시점부터 그쪽이 정본이다. `artifacts/uiux/prd-redesign-v2`는 참고용으로만 두고 다시 고치지 않는다(같은 CSS를 두 곳에서 고치지 않기 위해).
- 새 Node 의존성은 Electron, electron-builder, Playwright(개발용) 세 개로 시작한다. 화면 프레임워크·상태 라이브러리·로그 라이브러리는 넣지 않는다.

## 2. 모듈 경계 (Python)

| 계층 | 하는 일 | 하지 않는 일 |
|---|---|---|
| `backend/app.py` | 객체 생성·연결, 시작·종료 순서 | 업무 판단, HTTP 처리 |
| `backend/local_api.py`, `events.py`, `camera_stream.py` | 입력 검증, 호출, 응답·이벤트 변환 | 업무 규칙(엑셀 기록·수령 판정 등) |
| `viewmodels/` | 화면 하나에 필요한 조회 결과 조립(0-2에서 옮긴 `*ViewState` 계산 포함) | 파일·네트워크 직접 접근 |
| `services/`, `models/` | 업무 규칙과 외부 경계(엑셀, 위치폼, 카메라, 프린터, 사운드) | HTTP·화면 형식 |

- 지금 `DashboardFletView`가 런타임 매니저·엑셀 서비스를 만드는 조립 코드는 0-1에서 함수로 빼서 Flet 앱과 `backend/app.py`가 같은 함수를 부른다(조립 코드를 두 벌 만들지 않음).
- 런타임은 이미 `TicketRuntimeManager.subscribe`, `set_order_listener`, `set_camera_frame_listener`, `set_camera_status_listener`로 화면에 알리는 연결 지점이 있다. 새 이벤트 허브는 이 연결 지점만 구독하고 런타임 코드는 고치지 않는다.
- 휴대폰 LAN API(`services/api_v1_server.py`, `/v1`, TLS)는 그대로 두고 같은 프로세스에서 함께 실행한다. PC 화면용 API와 앱 객체·포트·인증을 섞지 않는다.

## 3. PC 화면 ↔ Python 계약

계약 원문은 0-3에서 `docs/contracts/local-api.md`로 작성하고 계약 테스트로 고정한다. 아래는 형태 기준이다.

- **접속:** 127.0.0.1에만 열고(0.0.0.0 금지), 빈 포트 자동 선택. 토큰은 Electron main이 실행마다 무작위로 만들어 환경변수로 Python에 넘기고, 화면에는 preload를 거쳐 전달한다(URL·로그·임시 파일에 남기지 않음).
- **요청 검사 3종(모든 HTTP·WebSocket):** ① `Authorization: Bearer <토큰>`(WebSocket은 첫 메시지로 토큰, 확인 전 다른 메시지 무시) ② Host 헤더가 `127.0.0.1:<포트>`·`localhost:<포트>`일 때만 허용(DNS 재바인딩 차단) ③ Origin이 앱 전용 프로토콜(`app://ticket`)일 때만 허용. CORS는 `app://ticket` 한 출처에만 허용한다(화면 출처와 API 주소가 달라 브라우저가 사전 요청 허용을 요구함, 와일드카드 금지, 2026-11-28 구현 중 확인). 하나라도 틀리면 401/403. 이유: 사용자가 연 일반 웹페이지도 127.0.0.1 서버에 요청을 보낼 수 있다(Node inspector·Ollama·Zoom 사례).
- **조회·명령:** HTTP JSON, 경로는 `/local/v1/<영역>/...`(scan, orders, receipt, settings, devices, system). 명령 응답은 결과가 확정된 뒤에 돌려준다(수령 완료는 엑셀 기록·인쇄 뒤, 확정 결정 유지).
- **오류 형식:** `{"error": {"code": "EXCEL_LOCKED", "message": "한국어 안내"}}`. 코드는 화면이 분기에 쓰고, 문구는 그대로 보여 준다. 휴대폰 API의 오류 코드 이름과 겹치는 의미는 같은 이름을 쓴다.
- **이벤트:** WebSocket `/local/v1/events` 하나. 메시지 `{"type": "...", "seq": 숫자, "data": {...}}`. 종류: `runtime.state`, `scan.result`, `camera.status`, `orders.changed`(data_version만), `devices.changed`, `settings.changed`.
- **진실의 기준:** 이벤트는 "바뀌었다"는 알림이고, 화면은 연결·재연결 직후 `GET /local/v1/snapshot`으로 전체 상태를 다시 받는다. `seq`가 건너뛰면 스냅샷을 다시 받는다. 이벤트를 놓쳐도 화면이 틀린 상태로 남지 않게 하기 위해서다.
- **카메라 미리보기:** 별도 WebSocket `/local/v1/camera`, JPEG 바이너리(base64는 약 33% 커짐). 지금 `ScannerView._emit_preview_frame`은 JPEG를 base64 문자열로만 넘기므로, JPEG 바이트를 넘기는 리스너를 추가하고 base64 변환은 Flet 쪽 리스너로 옮긴다. 화면이 그리기 전 새 프레임이 오면 이전 프레임은 버린다(최신 프레임 우선). 0-5 측정으로 이 방식이 탈락하면 이 절만 바꾼다.

## 4. 화면 쪽 구조 (renderer)

- 화면 모듈은 `mount(root, ctx)`와 `unmount()` 두 함수만 내보낸다. `ctx`에는 `api`, `store`, `events`가 들어 있다. 다른 화면 모듈을 직접 부르지 않는다.
- 상태는 `store`의 영역별 저장소(runtime, orders, devices, settings)에만 두고, 스냅샷·이벤트·명령 응답으로만 바꾼다. 화면은 저장소를 구독해 다시 그린다. 화면 안 지역 상태(입력 중 값, 펼침 여부)는 화면 모듈 안에 둔다.
- 시안 JS(`ticket.js`, `ticket-tools.js`, `linear-preview.js`, `device-network.js`, `receipt-editor.js`)는 가짜 데이터·시연 동작과 화면 조작이 섞여 있다. 화면 조작(편집기 끌기·정렬·Undo 등)은 가져오고, 가짜 데이터·시연 분기는 버린다. 영수증 편집기는 가장 많이 재사용한다.
- 무거운 화면(영수증 편집)은 처음 열 때 불러온다(동적 import).
- 보안: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP로 스크립트를 앱 내부 파일로 제한, 외부 페이지 이동·새 창 차단, preload가 받는 IPC는 보낸 창을 확인한다. 화면은 `file://` 대신 앱 전용 프로토콜(`app://ticket`, `protocol.handle`)로 연다. 이 프로토콜은 앱 준비 전에 `standard`·`secure`·`supportFetchAPI`로 등록하고, 요청 경로가 renderer 폴더 밖(`..`, 절대경로)이면 거부한다. 동적 import가 이 설정으로 되는지는 0-4에서 확인한다(문서에 명시 없음). 위치폼은 Electron 창에 띄우지 않는다(지금처럼 Playwright Chromium이 담당).

## 5. 실행 관리

| 상황 | 동작 |
|---|---|
| 시작 | 단일 실행 잠금(`requestSingleInstanceLock`, 두 번 실행 시 기존 창을 앞으로). 백엔드 실행(onedir, 표준입력은 파이프로 연결) → 표준출력의 준비 줄(`READY <port>`)을 최대 20초 대기 → `GET /local/v1/system/health` 성공 확인 → 화면 로드. 실패하면 원인 안내와 "다시 시작" 버튼 |
| 백엔드 비정상 종료 | 자동 재시작 1회. 다시 죽으면 자동 재시작하지 않고 화면에 안내(카메라 점유·위치폼 로그인 상태가 반복 재시작으로 꼬이지 않게) |
| 종료 | 화면 닫힘 → `POST /local/v1/system/shutdown` → 최대 5초 대기 → `taskkill /PID <pid> /T /F`로 남은 트리 강제 종료. Node의 `kill()`은 Windows에서 손자 프로세스(Playwright Chromium)를 남기므로 쓰지 않는다. 종료 후 남은 프로세스 0개를 테스트로 확인 |
| Electron 비정상 종료 | Python이 표준입력 끝(EOF)을 감지하면 스스로 정상 종료 절차를 밟는다. Python은 시작 시 자신을 Windows Job Object(`KILL_ON_JOB_CLOSE`, pywin32)에 넣어 Python이 죽으면 Chromium 등 자식도 함께 끝나게 한다. 둘 다 0-6에서 강제 종료 시험으로 확인 |
| 로그 | 기존 `.runtime/app.log` 유지. Electron main 로그는 같은 폴더 `desktop.log`. 화면 오류는 preload를 거쳐 main 로그로 보낸다. 개인정보(이름·연락처)는 기존 마스킹 함수를 거친다 |

- 명단 캐시: 엑셀 파일은 사람이 직접 열어 고칠 수 있으므로, 조회할 때마다 파일 수정 시각·크기를 확인해 바뀌었으면 다시 읽는다(파일 감시 이벤트에만 의존하지 않음).

## 6. 테스트 계층

| 계층 | 도구 | 대상 | 실행 시점 |
|---|---|---|---|
| 업무 로직 | pytest(기존 895개) | services, models, viewmodels | 매 커밋 |
| 계약 | pytest + FastAPI TestClient, 가짜 런타임 | 로컬 API 응답·오류 코드·토큰 거부·이벤트 순서 | 매 커밋 |
| 화면 | Playwright(브라우저), 가짜 백엔드 | 화면별 상태(로딩·성공·빈·오류·비활성), 시안 스크린샷 비교, `undesired-ui-ux` 자동 검사 | 매 커밋 |
| 앱 스모크 | Playwright Node의 Electron 실행, 기존 `--e2e` 스텁 런타임 | 시작·종료·재연결·프로세스 정리, 시나리오 동등성 | 설치본 빌드 시 |
| 실기기 | 점검표 | 카메라·프린터·위치폼·휴대폰 | 화면 단계 완료·전환 전 |

## 7. 최적화 진행 방법

- **기록 위치:** `docs/perf/baseline.md` 한 파일. 행마다 날짜·커밋·지표·값·조건. 최적화 커밋은 같은 커밋에 전후 행을 추가한다.
- **측정 스크립트:** `scripts/perf/` 아래에 지표별로 하나씩 두고 매번 같은 명령으로 돌린다(0-8에서 작성).
- **같은 조건:** 같은 PC, 같은 명단(샘플을 3,082행으로 늘린 복사본), 백그라운드 앱 정리, 5회 측정 중앙값.

| 지표 | 재는 방법 |
|---|---|
| 설치본 크기 | 빌드 결과 폴더 전체 크기와 큰 폴더 상위 5개 |
| 시작~스캔 대기 | 프로세스 시작 시각부터 `runtime.state`가 대기 상태가 된 로그 시각까지 |
| 유휴 메모리 | 시작 후 1분 대기, Electron·Python·자식 프로세스 작업 집합(Working Set) 합계 |
| QR 인식~결과 표시 | 백엔드 인식 시각 로그부터 화면이 결과를 그린 시각까지(화면이 시각을 로그로 보고) |
| 미리보기 지연 | 프레임에 넣은 촬영 시각과 화면에 그린 시각의 차이 |

- **순서:** 측정 → 가장 큰 병목 하나 개선 → 재측정 → 기록. 목표를 넘으면 그 지표의 개선을 멈춘다. Rust 등 새 언어·의존성은 이 측정으로 병목이 확인되고 처리 방식 개선으로 부족할 때만 검토한다.
- **처음부터 지킬 기본값:** 상태는 폴링하지 않고 이벤트로 받는다. 미리보기는 바이너리·최신 프레임 우선. 명단은 메모리에 두고 파일이 바뀔 때만 다시 읽는다. 화면 프레임워크 없이 시작. 영수증 편집기는 필요할 때 불러온다.

## 8. 빌드·배포

- 빌드는 두 가지다(2026-11-28부터). 기본 `build_pc.bat`는 새 빌드(백엔드 PyInstaller → `npm run dist`, 결과물은 설치 파일 하나 `release/Ticket_AUTO-Setup-<버전>.exe`, 중간 산출물 `desktop/dist/win-unpacked/`는 설치본 스모크용). 되돌리기용 기존 Flet 빌드는 `build_pc_flet.bat`(결과 `dist/Ticket_AUTO_flat/`)로, 7단계에서 함께 지운다.
- 새 빌드: 백엔드는 기존 PyInstaller spec을 바탕으로 진입점만 `backend/app.py`로 바꾼 별도 spec(Flet 제외, `--no-shell`로 화면 없는 Chromium 제외). Electron은 electron-builder로 지금처럼 폴더째 복사하는 형태(설치 프로그램 없음)로 시작하고, 백엔드 폴더를 앱 리소스로 넣는다.
- Electron 버전은 0-4에서 당시 안정 버전으로 고정하고, 보안 업데이트만 따라간다. 자동 업데이트 기능은 넣지 않는다(지금 운영 방식과 같음).

## 9. 검토 기록 (2026-11-27, solution 조사)

| 판단 | 근거(확인 수준) |
|---|---|
| 127.0.0.1만으로는 안전하지 않음 → 토큰·Host·Origin 검사 | Node.js Security Best Practices §DNS rebinding(본문 확인), Jupyter Server 보안 문서 토큰 기본값(본문 확인), OWASP WebSocket Cheat Sheet §Session Management·Origin(본문 확인), Ollama CVE-2024-28224·Zoom CVE-2019-13450(검색 요약만) |
| Chrome의 로컬 네트워크 접근 권한 요청(Chrome 142~)은 보조 수단일 뿐 | developer.chrome.com Local Network Access 블로그·가이드(본문 확인). 사용자가 허용할 수 있고 Electron 적용 여부 미확인 |
| 통신은 HTTP·WebSocket 유지, 표준입출력 방식은 채택 안 함 | 표준입출력은 포트가 없지만 카메라 바이너리·이벤트를 직접 프레이밍하고 main이 모두 중계해야 함. 기존 FastAPI·테스트 도구 재사용과 Jupyter·Datasette Desktop의 같은 구조 사례(소스 확인)를 우선. 위 검사 3종으로 노출 위험을 막음 |
| 종료는 `taskkill /T /F`, 비정상 종료는 EOF 감지 + Job Object | Node child_process 문서(본문 확인), JupyterLab Desktop `server.ts`의 taskkill 사용(소스 확인), Microsoft JOBOBJECT_BASIC_LIMIT_INFORMATION(본문 확인). Node에는 Job Object API가 없어 Python 쪽에서 설정(추론) |
| 화면은 앱 전용 프로토콜, `file://` 금지 | Electron Security §Avoid usage of the file:// protocol, protocol API(본문 확인) |
| PyInstaller onedir | PyInstaller operating-mode(onefile은 시작이 느림, 본문 확인). 백신 오탐은 기존 빌드와 같은 조건이며 bootloader 직접 빌드는 오탐 발생 시 검토 |

## 10. 측정으로 정한 것 (2026-11-28, 값은 `docs/perf/baseline.md`)

- 카메라 미리보기 방식(0-5): Python 카메라 유지 + JPEG 바이너리 WebSocket. 합성 프레임 지연 중앙값 11ms(목표 150ms).
- 백엔드 준비 대기 20초(0-8): 설치본 시작~창 표시 1.42~1.65s라 20초는 그대로 둔다. 느린 PC·백신 검사로 첫 실행이 늦어지는 여유분.
- 메모리 목표 1.5배(0-8): Working Set은 Flet 대비 +9%, Private은 −20%로 목표 안.
