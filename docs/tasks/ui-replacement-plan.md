# D 시안 UI 교체·구 UI 제거 계획 (PC: Electron, Android: Flutter)

작성: 2026-11-27. 개정: 2026-11-27, PC 화면 기술을 Flet에서 Electron으로 변경(사용자 결정).
기준 시안: `artifacts/uiux/prd-redesign-v2` (PC 6화면, 모바일 5화면). 기간은 코드 규모 기반 추정이며 실측 아님.

## 목표와 원칙

- PC 새 화면은 Electron 창에 시안 HTML/CSS를 얹어 만든다. 시안의 CSS·마크업을 최대한 그대로 쓰고, 시연용 가짜 데이터 JS만 실제 데이터 연결로 바꾼다.
- 업무 로직(카메라·QR 인식, 위치폼 자동화, XLSX, 영수증 렌더링·인쇄, 사운드, 휴대폰 연결 API)은 Python에 그대로 둔다. Electron은 화면만 맡는다.
- 자동 수령(스캔 후 자동 처리, 다음 QR 대기) 계약을 유지한다. 수동 확정 버튼을 추가하지 않는다.
- 화면은 하나씩 만들고 하나씩 검증한다. 운영 앱은 전 화면이 끝날 때까지 기존 Flet 앱을 유지하고, 마지막에 한 번 전환한다.
- 전환과 실사용 검증이 끝나면 Flet UI와 관련 테스트·문서를 모두 제거한다.

### "화면 하나씩"의 뜻이 Flet안과 달라지는 점

Flet안은 같은 창의 탭을 하나씩 바꿔 끼울 수 있었다. Electron은 별도 앱이라 한 창 안에서 신·구 화면을 섞을 수 없다. 또 카메라는 한 프로세스만 잡을 수 있어 두 앱을 동시에 운영할 수 없다. 그래서 **개발·검증은 화면 단위, 운영 전환은 한 번**으로 한다.

## 목표 구조

```
Electron 앱 (화면)
  ├─ main 프로세스: 창 관리, Python 백엔드 실행·감시·종료
  └─ renderer: 시안 HTML/CSS + 화면별 JS 모듈
          │  HTTP(127.0.0.1) + WebSocket(상태·스캔 결과·카메라 미리보기)
          ▼
Python 백엔드 (화면 없는 프로세스, PyInstaller)
  ├─ 기존 services/ models/ viewmodels/ 재사용
  ├─ PC 화면용 로컬 API (127.0.0.1 전용, 실행마다 새 토큰)
  └─ 기존 휴대폰 LAN API(/v1, TLS) 그대로
```

- PC 화면용 API는 휴대폰 API와 분리한다. 휴대폰 API 계약(`docs/contracts/api-v1.md`)은 바꾸지 않는다.
- 로컬 API는 127.0.0.1에만 열고, Electron main이 실행할 때마다 만든 토큰으로만 호출한다. renderer는 `contextIsolation` 켜기, `nodeIntegration` 끄기, CSP 적용.
- 화면 JS는 시안처럼 프레임워크 없이 ES 모듈로 시작한다. 상태가 복잡해 같은 버그가 반복될 때만 프레임워크 도입을 다시 판단한다.

폴더 배치·모듈 경계·API 계약·실행 관리·테스트 계층·측정 방법은 `docs/tasks/electron-architecture.md`가 정본이다.

## 확정한 결정 (2026-11-27 검토)

- PC 화면 창: Electron 유지. pywebview(WebView2)는 Python 하나로 끝나 구조가 단순하지만, PC마다 엔진 버전이 달라질 수 있어 제외.
- 위치폼 처리 브라우저: 지금처럼 앱 안에 Playwright Chromium 포함. 설치된 Edge 사용은 자동 업데이트·정책 영향으로 제외. Electron 내장 Chromium 재구현은 자동 수령 핵심 로직(`services/browser_service.py`) 재작성이 필요해 전환 이후 과제로도 잡지 않음.

- Rust: 측정으로 병목이 확인된 곳에만 쓴다. 지금은 도입하지 않는다. 2026-11-27 측정(샘플 명단을 3,082행으로 늘린 복사본): 수령 기록 1회 623ms, 검색 247ms는 파일 전체 재읽기·재저장이 원인이라 처리 방식 개선이 먼저다. QR 인식 9ms·JPEG 압축 1.3ms는 이미 C/C++ 라이브러리라 Rust 이득이 거의 없다.
- 수령 완료 표시: 지금처럼 엑셀 기록(수령·주문상태·처리시간)과 인쇄가 끝난 뒤에 표시한다. 완료로 보였는데 기록이 없는 주문을 막기 위해서다.

## 최적화 기준

현재 Flet 설치본(`dist/Ticket_AUTO_flat`) 측정: 전체 1.2GB, Playwright 743MB(화면 있는 Chromium 387MB, 화면 없는 Chromium 254MB, node.exe 86MB), Flet 193MB, OpenCV 99MB.

| 지표 | 목표 | 측정 시점 |
|---|---|---|
| 설치본 크기 | 현재 1.2GB 이하 | 0-6, 전환 전 |
| 앱 시작~스캔 대기 시간 | 현재 Flet 앱 이하 | 0단계에 현재 값 먼저 측정 |
| 유휴 메모리(Electron+Python 합계) | 현재 Flet 앱의 1.5배 이하 | 0단계에 현재 값 먼저 측정 |
| QR 인식~결과 표시 시간 | 현재 이하 | 5단계 |
| 카메라 미리보기 지연 | 150ms 이하 | 0-5 |

줄이는 항목: 화면 없는 Chromium 제거(약 254MB, 0-7), Flet 제거(약 193MB, 7단계). 늘어나는 항목: Electron 런타임(미측정).

## 0단계 · 기반 (약 2주)

| 순서 | 할 일 | 완료 기준 |
|---|---|---|
| 0-1 | 화면 없는 Python 백엔드 진입점 분리. 지금은 `DashboardFletView`가 런타임 매니저·엑셀 서비스를 만들고 있으므로, 이 조립 부분을 화면 밖 모듈로 옮긴다(Flet 앱 동작은 그대로) | 기존 pytest 전체 통과, Flet 앱 기동·스캔 동작 동일 |
| 0-2 | 화면에 섞인 순수 로직(`*ViewState`, 캔버스 계산, 검색 정규화)을 `viewmodels/`·`models/`로 이동. 현재 테스트 20개 파일이 `views`를 직접 import하고 그중 `settings_flet_view` import가 113건 | `views` 직접 import는 Flet UI 테스트만 남음 |
| 0-3 | 로컬 API 뼈대: 상태 조회, 이벤트 WebSocket, 토큰 인증, 백엔드 종료 처리 | API 단위 테스트, 토큰 없는 요청 거부 테스트 |
| 0-4 | Electron 뼈대: 창, 백엔드 자동 실행·비정상 종료 시 재시작 안내, 시안 공통 CSS·토큰·사이드바 | 빈 화면 틀이 시안과 같은 모양으로 뜸 |
| 0-5 | 카메라 방식 시험(아래 결정 1) | 지연 시간·CPU 측정값으로 결정 |
| 0-6 | 패키징 시험: Electron(electron-builder) + Python 백엔드(PyInstaller onedir)를 한 설치본으로 | 깨끗한 PC에서 설치·실행·종료 시 백엔드 프로세스가 남지 않음 |
| 0-7 | 화면 없는 Chromium 제거: 자가 점검(`services/self_check_service.py:133`)을 `channel="chromium"` 화면 숨김 모드로 바꾸고 빌드에서 `playwright install --no-shell` | 자가 점검 통과, 설치본에 `chromium_headless_shell-*` 없음 |
| 0-8 | 현재 Flet 앱 기준값 측정(시작 시간, 유휴 메모리, QR 인식~결과 표시) | 최적화 기준표의 현재 값 기록 |
| 0-9 | 엑셀 처리 개선: 스캔 1건의 수령·주문상태·처리시간 기록을 저장 한 번으로 합치고(실패 시 셋 모두 원복), 검색·조회는 메모리에 읽어 둔 명단을 쓰다가 파일이 바뀌면 다시 읽기 | 3,082행 복사본 기준 스캔 1건 기록 시간·검색 시간 전후 측정, 원복·외부 수정 감지 테스트 통과 |

### 결정 1 · 카메라 미리보기 방식 (0-5에서 측정 후 확정)

| 안 | 장점 | 막히는 점 |
|---|---|---|
| 기본안: Python이 카메라·QR 인식 유지, 미리보기 프레임을 WebSocket으로 전송 | 기존 인식·초점 조절·카메라 선점 코드 그대로 | 프레임 전송 지연·CPU 부담. 통과 기준: 미리보기 지연 150ms 이하, 인식 성공률 기존과 동일 |
| 대안: Chromium 카메라(getUserMedia)로 미리보기, 인식은 Python 또는 JS | 미리보기 지연 거의 없음 | 수동 초점 조절이 기존 수준인지 미검증, 카메라를 두 곳에서 잡을 위험 |

## 1~5단계 · PC 화면 (위험이 낮은 화면부터)

각 단계는 그 화면에 필요한 로컬 API 추가 + 시안 화면 연결 + 테스트를 포함한다.

| 단계 | 화면 | 추정 | 주요 확인 |
|---|---|---|---|
| 1 | 연결·설정(setup) + 휴대폰 연결 QR | 3~4일 | 페어링 QR·승인·차단, 서버 중지·재시작, 인증서 재생성 |
| 2 | 주문 검색(orders) + 재출력 완료(done) | 3~4일 | 이름·주문번호·연락처·상품·기기 검색, 주문번호 복사, 재출력 시 집계 불변 |
| 3 | 설정(settings: 사운드·테스트 도구) | 3~4일 | 음원 규칙·미리 듣기·초기화, 테스트 QR |
| 4 | 영수증 편집(receipt) | 4~6일 | 시안 편집기를 실제 양식 모델(`models/receipt_settings_model.py`)과 저장 형식에 연결, 기존 양식 JSON 호환, 실제 인쇄 결과 |
| 5 | 티켓 확인(scan) | 4~5일 | 카메라 미리보기, 자동 수령·다음 QR 대기, 실패·재로그인·위치폼 열기, 추가구매 상품 목록 |

## A1~A4단계 · Android (Flutter 유지, PC와 병렬 가능)

| 단계 | 화면 | 추정 |
|---|---|---|
| A0 | 테마 토큰을 시안 값으로 갱신(`lib/core/theme/*`) | 1일 |
| A1 | 연결(setup: 페어링 + 내 연결 상태) | 2일 |
| A2 | 티켓 확인(scan) | 2일 |
| A3 | 주문(orders) + 상품 수량(goods, 신규) | 2~3일 |
| A4 | 설정(settings: 테마 등) + 하단 탭 | 1~2일 |

Android는 앱 안에서 화면을 하나씩 바꿔 끼우고 단계마다 APK로 배포할 수 있다. 상품 수량은 기존 `GET /v1/orders`에서 폰이 직접 집계한다(API 계약 변경 없음).

## 단계마다 공통 완료 기준

1. 시안과 같은 크기(PC 1280, 모바일 390)로 스크린샷을 찍어 시안과 비교한다.
2. `undesired-ui-ux` 기준으로 잘림·대비·터치 크기·이름 없는 조작·가로 넘침을 검사해 0건이어야 한다.
3. Python pytest, Electron 화면 테스트(Playwright의 Electron 실행 기능), Flutter test가 통과해야 한다.
4. 기능 대조표(`artifacts/uiux/prd-redesign-v2/feature-gap-review.md`)의 해당 화면 항목을 모두 확인한다.
5. 실기기 확인(카메라·프린터·위치폼·휴대폰 네트워크) 중 해당 항목을 확인하고, 못 하면 미검증으로 기록한다.
6. 화면 하나당 커밋 하나.

## 6단계 · 운영 전환 (약 1주)

1. 기존 Flet 앱과 같은 시나리오(`tests/e2e_packaged/test_scenario_parity.py`의 시나리오)를 Electron 앱에서 통과시킨다.
2. 리허설: 실제 카메라·프린터·위치폼·휴대폰 2대로 행사 흐름 1회 완주.
3. 설치본 교체. 행사 일정 2주 이내에는 전환하지 않는다.
4. 되돌리기: 전환 후 첫 행사까지 기존 Flet 설치본을 보관해 바로 재설치할 수 있게 한다. 데이터 파일(`.runtime/`, XLSX, 양식 JSON)은 두 앱이 같은 형식을 쓰므로 그대로 옮겨진다.

## 7단계 · 구 UI 전부 제거 (약 3일, 첫 실사용 행사 뒤)

1. Flet 화면 모듈 삭제: `views/dashboard_flet_view.py`, `views/settings_flet_view.py`, `views/work_log_flet_view.py`, `views/network_management_view.py`, `views/phone_link_dialog.py`, `views/order_view.py`(구 Tk 주문창), `views/receipt_layout_import_dialog.py`.
2. `views/scanner_view.py`는 카메라·QR 인식 경계라 삭제하지 않고 백엔드 쪽 모듈로 옮긴다.
3. Flet 전용 테스트(`tests/e2e_ui`, UIA 기반 `tests/e2e_packaged`·`tests/e2e_native`), `e2e_harness.py`의 Flet 진입부, `.tmp/` 구 화면 진단 스크립트를 정리한다.
4. 의존성 제거: `flet`, `flet-desktop`(`requirements.txt`), PyInstaller spec의 Flet 관련 항목.
5. Android 구 화면·부품과 구 골든 이미지(`test/golden`)를 삭제한다.
6. Flet을 전제로 한 문서(`docs/design/design-baseline.md`의 PC(Flet) 절, `docs/design/uiux-workflow.md`, `docs/research/ticket-work-page-uiux.md` 등)를 고치거나 지운다.
7. 남은 참조 검사: 삭제한 모듈·클래스 이름과 `flet`을 저장소 전체에서 grep해 0건.
8. 전체 테스트, 설치본 빌드, release APK 빌드(`build_apk.bat`), 실기기 재확인. PC와 Android 제거는 각각 독립 커밋.

제거 효과는 전후의 화면 코드 줄 수, 테스트 수, 설치본 크기로 기록한다(현재: PC `views/`+`main.py` 약 16,450줄, Android `lib/` 2,982줄, PC 테스트 함수 895개, Flutter 테스트 79개).

## 전체 일정 (추정)

- 혼자 진행: 약 8~10주 (0단계 2주, PC 화면 4~5주, 전환 1주, 제거 0.5주. Android 2주는 사이사이 진행).
- PC·Android를 나눠 동시에: 약 6~7주.
- Flet안(6~8주)보다 긴 이유: Python 백엔드 분리, 로컬 API, 두 런타임 패키징이 새로 필요함.

## 위험과 대응

| 위험 | 대응 |
|---|---|
| Electron과 Python 두 프로세스의 실행 순서·비정상 종료 | main 프로세스가 백엔드 상태를 감시하고 끊기면 화면에 안내·재시작. 종료 시 자식 프로세스 정리 테스트 |
| 카메라 미리보기 지연 | 0-5 측정으로 방식 결정 후 화면 작업 시작 |
| 로컬 API가 다른 프로그램에 노출 | 127.0.0.1 전용, 실행마다 새 토큰, 토큰 없는 요청 거부 테스트 |
| 설치본 크기 증가(Electron 런타임 약 100MB 이상) | 측정해 기록. 기능상 문제는 아님 |
| 백신 프로그램의 오탐(PyInstaller 실행 파일) | 기존 Flet 빌드와 같은 조건이므로 0-6에서 설치 확인 |
| 전환 직후 운영 장애 | 6단계 리허설, Flet 설치본 보관으로 즉시 복귀 |
| 신·구 앱이 같은 데이터를 다르게 기록 | 업무 로직을 공유하므로 기록 형식 동일. 시나리오 동등성 테스트로 확인 |

## 참고: Flet 0.25 시험 결과 (전환 결정 근거)

2026-11-27 Flet 0.25.2로 시안 표현을 시험했다. 고정 결과 영역·시연 배지·글자 200%는 가능했고, 페이지 스크롤바 완전 숨김(스크롤 중 나타남)과 목록별 얇은 스크롤바(앱 전체 공통 설정만 가능)는 부분 가능이었다. 시험 스크립트는 Electron 결정으로 쓰지 않게 되어 삭제했다(커밋 e511c4b에 기록).
