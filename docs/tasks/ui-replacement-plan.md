# D 시안 UI 화면별 교체·구 UI 제거 계획

작성: 2026-11-27. 대상: PC(Flet, `Ticket_AUTO`)와 Android APK(Flutter, `Ticket_AUTO_Android`).
기준 시안: `artifacts/uiux/prd-redesign-v2` (PC 6화면, 모바일 5화면). 기간은 코드 규모 기반 추정이며 실측 아님.

## 목표와 원칙

- 화면 하나씩 새 UI로 바꾸고, 바뀐 화면은 바로 운영 가능한 상태로 둔다.
- 업무 로직(`services/`, `models/`, `viewmodels/`, Android `lib/api`, `lib/state`)은 바꾸지 않는다. 바꾸는 것은 화면 코드뿐이다.
- 자동 수령(스캔 후 자동 처리, 다음 QR 대기) 계약을 유지한다. 수동 확정 버튼을 추가하지 않는다.
- 교체 중에는 구 화면 코드를 지우지 않는다(되돌리기 경로). 전체 교체가 끝난 뒤 마지막 단계에서 구 UI를 한 번에 모두 제거한다.
- 신·구 화면을 고르는 설정 스위치는 두지 않는다. 단계마다 탭 하나의 진입 함수를 새 화면으로 바꾸고, 되돌릴 때는 그 커밋만 revert한다.

## 교체 단위(연결 지점)

PC는 한 창 안의 사이드바 탭 구조라서 탭별 패널 생성 함수가 교체 지점이다.

| 시안 화면 | 현재 진입 함수 | 현재 파일 |
|---|---|---|
| 티켓 확인(scan) | `build_ticket_dashboard_panel`, `build_order_search_panel`, `build_camera_focus_panel` | `views/dashboard_flet_view.py` |
| 주문 검색(orders) | 티켓 업무 탭 패널 | `views/work_log_flet_view.py` |
| 재출력 완료(done) | 주문 상세·재출력 흐름 | `views/dashboard_flet_view.py`, `views/order_view.py` |
| 영수증 편집(receipt) | `build_receipt_settings_panel`, `build_receipt_sidebar_settings_panel` | `views/settings_flet_view.py` |
| 설정(settings) | `build_app_settings_panel` | `views/settings_flet_view.py` |
| 연결·설정(setup) | `build_network_panel`, 휴대폰 연결 창 | `views/network_management_view.py`, `views/phone_link_dialog.py` |
| 화면 틀(사이드바·머리줄) | `DashboardFletView._build_page`, `resolve_tab_content` | `views/dashboard_flet_view.py` |

Android는 `lib/main.dart`의 홈 분기(`PairingPage`/`ScanPage`)와 `lib/ui/*_page.dart`가 교체 단위다.

| 시안 화면 | 현재 화면 |
|---|---|
| 티켓 확인(scan) | `lib/ui/scan_page.dart` |
| 주문(orders) | `lib/ui/work_log_page.dart` |
| 상품 수량(goods) | 없음(신규) |
| 설정(settings) | `lib/core/widgets/theme_mode_menu.dart` 일부(신규 화면) |
| 연결(setup) | `lib/ui/pairing_page.dart`, `lib/ui/device_monitor_page.dart` |

`views/scanner_view.py`는 이름과 달리 카메라·QR 인식 경계(서비스 7곳·테스트가 사용)라서 UI 제거 대상이 아니다. 0단계에서 위치를 옮길지 판단한다.

## 0단계 · 기반 (PC 4~6일, Android 2일)

교체 전에 구 화면 파일 안에 섞인 로직을 밖으로 빼야 마지막 제거가 가능하다. 현재 테스트 20개 파일이 `views`를 직접 import하며, 그중 `settings_flet_view` import가 113건(영수증 캔버스 계산 등)이다.

1. Flet 0.25 구현 가능성 시험: 페이지 스크롤바 숨김, 얇은 내부 스크롤바, 고정 결과 영역, 시연 배지, 200% 글자. 안 되는 항목은 시안을 조정할지 Flet 버전을 올릴지 결정한다. 이 결정 전에는 1단계를 시작하지 않는다.
2. 화면과 무관한 순수 함수·상태 클래스(`*ViewState`, 캔버스 계산, 검색 정규화)를 `viewmodels/`·`models/`로 이동하고 테스트 import 경로를 바꾼다. 동작은 바꾸지 않는다(이동만, 별도 커밋).
3. 시안 토큰(`tokens.css`)을 Flet 테마 모듈 1개로 옮긴다. Android는 `lib/core/theme/*`를 시안 토큰으로 갱신한다.
4. 새 화면 틀(사이드바·머리줄)을 만들고 기존 탭 패널을 그대로 담는다. 이 시점에 화면 내용은 그대로이고 틀만 바뀐다.

### 0-1 Flet 구현 가능성 시험 결과 (2026-11-27)

시험 화면: `scripts/qa/flet_mockup_feasibility.py` (Flet 0.25.2 웹 모드, Chromium 1280×800, 휠 스크롤 후 스크린샷·픽셀 측정). Windows 데스크톱 창과 실제 OS 글자 크기 설정은 미검증.

| 시안 항목 | 결과 | 근거 |
|---|---|---|
| 페이지 스크롤바 숨김 | 부분 가능 | `page.scroll=HIDDEN`이어도 스크롤 중·오른쪽 끝 hover 때 스크롤바가 나타났다가 사라짐(오른쪽 40px 어두운 픽셀: 초기 0 → 스크롤 직후 528 → 3초 뒤 0) |
| 내부 목록만 얇은 스크롤바 | 부분 가능 | 0.25는 화면 전체 공통 `ScrollbarTheme`만 있음. 4px는 적용되나 목록별로 다르게 줄 수 없음. `thumb_visibility=True`로 항상 보이게 하면 페이지 스크롤바도 항상 보임 |
| 스크롤바와 내용 간격 | 가능 | 목록 오른쪽 padding 12px(4+8)로 수량 배지와 7px 띄움, 겹침 없음 |
| QR 결과 영역 고정 | 가능 | 고정 높이 440px 안에서 목록만 휠 스크롤, 페이지는 움직이지 않음 |
| 시연 배지 | 가능 | 제목 옆 테두리 배지·툴팁 |
| 글자 200% | 가능(시험 배율) | 결과 문구 줄바꿈, 고정 영역 유지, 목록은 스크롤로 전환. OS 글자 크기 연동은 미검증 |

조사: 목록별 스크롤바 설정(`ft.Scrollbar`, `scroll=` 인자)은 최신 Flet 문서에 있으나, 최신(1.x)은 1.0.0·1.1.0에 호환성 깨짐 변경이 있어 0.25 → 1.x는 대규모 이전이다(추가된 버전은 미확인).

**결정 필요 · 기본안:** Flet 0.25를 유지한 채 교체한다. 스크롤바는 공통 4px·자동 숨김으로 통일하고, PC 화면은 1280×800 창 안에 들어가게 배치해 페이지 스크롤 자체를 없앤다. Flet 1.x 업그레이드는 7단계(구 UI 제거) 뒤 별도 작업으로 미룬다. 교체 중 업그레이드하면 아직 남은 구 화면 1만 6천 줄도 함께 옮겨야 하기 때문이다.

완료 기준: 전체 pytest·Flutter test 통과, `views` 직접 import 테스트는 UI 테스트(`tests/e2e_ui`, `tests/e2e_packaged`)만 남음, 패키징 빌드 실행 확인.

## 1~6단계 · PC 화면 교체 (위험이 낮은 화면부터)

매일 쓰는 티켓 확인은 화면 틀과 공통 부품이 검증된 뒤 마지막에 바꾼다.

| 단계 | 화면 | 추정 | 주요 확인 |
|---|---|---|---|
| 1 | 연결·설정(setup) + 휴대폰 연결 창 | 3일 | 페어링 QR·승인·차단, 서버 중지·재시작, 인증서 재생성 |
| 2 | 주문 검색(orders) + 재출력 완료(done) | 3일 | 이름·주문번호·연락처·상품·기기 검색, 주문번호 복사, 재출력 시 집계 불변 |
| 3 | 설정(settings: 사운드·테스트 도구) | 3~4일 | 음원 규칙·미리 듣기·초기화, 테스트 QR, 오프라인 사운드 |
| 4 | 영수증 편집(receipt) | 4~6일 | 끌기·크기·정렬·Undo/Redo·단축키, 양식 저장·불러오기, 입장권 상품 지정, 실제 인쇄 결과 |
| 5 | 티켓 확인(scan) | 3~4일 | 카메라 선택·초점, 자동 수령·다음 QR 대기, 실패·재로그인·위치폼 열기, 추가구매 상품 목록 |
| 6 | 단계별 UI 자동 테스트 정리 | 각 단계에 포함 + 2일 | 바뀐 화면의 UIA·Flet 웹 테스트 선택자 갱신, 시나리오 동등성(`test_scenario_parity.py`) 유지 |

## A1~A4단계 · Android 교체 (PC 1단계 이후 병렬 가능)

| 단계 | 화면 | 추정 |
|---|---|---|
| A1 | 연결(setup: 페어링 + 내 연결 상태) | 2일 |
| A2 | 티켓 확인(scan) | 2일 |
| A3 | 주문(orders) + 상품 수량(goods, 신규) | 2~3일 |
| A4 | 설정(settings: 테마 등) + 하단 탭 | 1~2일 |

상품 수량은 기본안으로 기존 `GET /v1/orders`에서 폰이 직접 집계한다. API 계약(`docs/contracts/api-v1.md`)은 바꾸지 않는다. 응답 크기나 속도가 문제로 측정되면 그때 집계 API 추가를 따로 결정한다.

## 단계마다 공통 완료 기준

1. 시안과 같은 크기(PC 1280, 모바일 390)로 스크린샷을 찍어 시안과 비교한다.
2. `undesired-ui-ux` 기준으로 잘림·대비·터치 크기·이름 없는 조작·가로 넘침을 검사해 0건이어야 한다.
3. 전체 pytest, Flutter test, 해당 화면 UI 테스트가 통과해야 한다.
4. 기능 대조표(`artifacts/uiux/prd-redesign-v2/feature-gap-review.md`)의 해당 화면 항목을 모두 확인해야 한다.
5. 실제 기기 확인 목록(카메라·프린터·위치폼·휴대폰 네트워크) 중 해당 화면 항목을 확인한다. 못 하면 미검증으로 기록한다.
6. 화면 하나당 커밋 하나로 남긴다. 되돌릴 때는 그 커밋만 revert한다.

## 7단계 · 구 UI 전부 제거 (PC 2~3일, Android 1일)

모든 화면 교체와 실사용 검증(행사 1회 또는 리허설)이 끝난 뒤에만 진행한다.

1. 구 화면 모듈을 삭제한다: `views/dashboard_flet_view.py`, `views/settings_flet_view.py`, `views/work_log_flet_view.py`, `views/network_management_view.py`, `views/phone_link_dialog.py`, `views/order_view.py`, `views/receipt_layout_import_dialog.py`의 구 화면 부분. 새 화면이 쓰는 부분은 0단계에서 이미 옮겨 둔 상태여야 한다.
2. Android 구 화면·부품(`lib/ui/*_page.dart` 구판, 쓰이지 않는 `lib/core/widgets/*`)과 구 골든 이미지(`test/golden`)를 삭제한다.
3. 구 UI 전용 테스트, `e2e_harness.py`·`tests/e2e_ui/web_entry.py`의 구 화면 진입부, `.tmp/` 구 화면 진단 스크립트를 정리한다.
4. 구 색·간격 상수, 구 문구, 구 화면을 설명하는 문서(`docs/design/*`, `docs/research/ticket-work-page-uiux.md` 등)를 새 기준으로 고치거나 지운다.
5. 남은 참조 검사: 삭제한 모듈 이름·클래스 이름을 저장소 전체에서 grep해 0건이어야 한다. 쓰이지 않는 의존성(Flet 구 버전 고정 사유 등)도 확인한다.
6. 전체 테스트, 패키징 빌드(`build_pc.bat`), release APK 빌드(`build_apk.bat`), 실제 기기 재확인을 마친다.
7. 제거는 PC와 Android 각각 독립 커밋으로 남긴다. 문제가 생기면 그 커밋을 revert해 복구한다.

제거 효과는 삭제 전후의 화면 코드 줄 수, 테스트 수, 빌드 산출물 크기로 기록한다(현재: PC `views/`+`main.py` 약 16,450줄, Android `lib/` 2,982줄, PC 테스트 함수 895개, Flutter 테스트 79개).

## 전체 일정 (추정)

- 혼자 진행: 약 6~8주 (0단계 1~1.5주, PC 3~4주, Android 1.5~2주, 실사용 검증 0.5~1주, 제거 0.5주).
- PC·Android를 나눠 동시에 진행: 약 4~5주.

## 위험과 대응

| 위험 | 대응 |
|---|---|
| Flet 0.25가 시안 표현 일부를 지원하지 않음 | 0단계 시험에서 먼저 확인하고, 시안 조정 또는 버전 업을 결정한 뒤 진행 |
| 구 화면 파일 안의 로직이 화면과 함께 지워짐 | 0단계에서 로직을 먼저 옮기고 테스트로 고정. 7단계 전 참조 grep 0건 확인 |
| 티켓 확인 교체 중 자동 수령 회귀 | 가장 마지막(5단계)에 교체, 시나리오 동등성 테스트와 실제 카메라 확인 필수 |
| 신·구 화면이 섞여 디자인 불일치 | 0단계에서 화면 틀과 토큰을 먼저 바꿔 차이를 화면 내용으로 한정 |
| 행사 직전 교체 | 행사 일정 2주 이내에는 새 단계를 배포하지 않음 |
