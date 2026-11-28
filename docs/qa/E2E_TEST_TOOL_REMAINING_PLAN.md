# Ticket_AUTO E2E 테스트툴 — 잔여 작업 계획서

기준 문서: `E2E_TEST_TOOL_PLAN.md` (P0~P3 구현 완료, 코드 리뷰 통과).
이 문서는 리뷰에서 확인된 **미실행 검증 항목**과 **경미 수정 항목**만 다룬다.

## 1. 현재 상태

| 구분 | 상태 | 근거 |
|------|------|------|
| L1 `tests/e2e` | 검증 완료 | 14 tests pass + Boogle run `890f998b`/`89400064` PASS |
| L2 `tests/e2e_ui` | 검증 완료 | 4 tests pass + Boogle run `7ebb6b5f` PASS |
| L3 `tests/e2e_stub` | 검증 완료 | 6 tests pass + Boogle run `a0a1f894` PASS |
| 기존 스위트 회귀 | 검증 완료 | `pytest tests` 555 pass, 13 skip |
| L4 `e2e-pack-release.json` | **검증 완료** | run `5f3b5700` PASS — `release/verify_ok=1`, `exe_smoke_ok=1`, 6개 산출물 봉인 (초회 run `21402208`은 pytest 인자 파싱 버그로 pytest.log 누락 → `9f032e9` 수정 후 재실행) |
| L4 기능 파리티 | **검증 완료** | `main.py --self-check`가 8개 기능 경계(imports·paths·qr·camera·excel·printer·audio·playwright)를 src/exe 동일 실행 → `compare_self_check.py`가 회귀·누락 FAIL 판정. -Release 통합 실행에서 8/8 파리티 통과 확인 |
| Boogle SDK 연동 | **검증 완료** | `cli.js run` 4팩 전부 PASS, manifest/metrics/artifact index 봉인 확인 |
| baseline 승인/비교 | **검증 완료** | `l1-offline-e2e` baseline 승인(revision 1), `baseline-compare`/`trend` 동작 확인 |
| 잔여 수정 | **완료** | F1 stdout 로그 파일 리다이렉트(`cd66658`), F2 Fast 분리(`e98cca0`+`9f032e9`), F3 설정 뷰 프린터 스텁(`cd66658`), F4 attempt-log 기록 |

전 항목 완료. 커밋: `660a677`(구현), `8415c5d`(F1/F3), `c27239c`(F2), `b822a41`(F2 파싱 수정). push 미실행.

### 2026-09-26 추가 — 실장비 경계 자동화(tests/e2e_device)

- 가상 카메라(pyvirtualcam+OBS 백엔드)로 QR 송출 → 실제 `cv2.VideoCapture` 수신 → `ScannerView._decode_qr` 왕복 검증. DirectShow 장치 목록(pygrabber)에서 `OBS Virtual Camera` 인덱스를 찾아 접근한다.
- `Microsoft Print to PDF`로 실제 `print_image` 스풀 작업 → `EnumJobs`(level 2)에서 Size>0 확인 후 `JOB_CONTROL_DELETE`로 삭제 — 물리 인쇄 없이 스풀러 경로 검증.
- 생성 wav로 `WindowsAudioService.play_file`의 winmm MCI open/play 수락 확인.
- `list_cameras()`로 실물 카메라(C920) 선택 → `detect_focus_capability`/`apply_focus_mode`로 드라이버 초점 제어 응답 확인 후 자동 초점 복귀.
- 잔여 수동 항목: 물리 카메라 화질/조명, 용지 인쇄 품질, 실제 witchform 로그인·수령 처리(실 사이트 부작용), 카메라 고급 설정 창(드라이버 UI).

참고: `docs/`는 글로벌 gitignore 대상이라 계획서·attempt-log는 로컬 전용. 모든 팩이 같은 `e2e/*` metric 이름을 공유하므로 trend는 스위트 값이 섞임 — 팩별 비교는 runId 단위 `baseline-compare` 사용.

## 2. 잔여 작업 목록

### V1 — Boogle SDK 실연동 검증 (P1 잔여)

- `node D:\Project\00_Tools\Boogle\dist\cli.js run <팩> --data-root <프로젝트\artifacts\boogle 절대경로>` 로 4개 팩 각각 실행:
  - `tools/boogle/e2e-pack.json` (L1)
  - `tools/boogle/e2e-pack-ui.json` (L2)
  - `tools/boogle/e2e-pack-stub.json` (L3)
  - `tools/boogle/e2e-pack-release.json` (L4, V2와 병합 가능)
- 확인: `artifacts/boogle/projects/<projectId>/runs/<runId>/` 에 manifest·result·artifact index 생성, `BOOGLE_METRICS_PATH`/`BOOGLE_ARTIFACTS_DIR`/`BOOGLE_ARTIFACTS_PATH` 계약대로 metric JSON·junit·영수증 PNG가 실제 봉인됨
- 완료 기준: §7-1, §7-4 충족

### V2 — L4 실 실행 (P3 잔여)

- `release_verify.py` 단독 실행 또는 e2e-pack-release 팩으로 실행
- 내부에서 `verify_release.ps1 -Release` = 전체 pytest + PyInstaller build + exe smoke → 수 분~수십 분 소요, `dist/` 갱신됨
- 확인: `release/verify_ok`, `release/duration_s`, `release/exe_smoke_ok`, `release/sealed_files` metric 기록, test-results 산출물이 artifacts로 봉인
- 완료 기준: exit 0 + sealed artifact 존재

### V3 — baseline 승인 + 회귀 비교 (§7-3)

- 안정 실행 1건 `baseline-approve` → `trend`/`baseline-compare`로 metric 비교 동작 확인
- 완료 기준: baseline 등록 + 동일 재실행 시 비교 결과 산출

### F1 — e2e_ui 서브프로세스 stdout 미배수 수정

- `tests/e2e_ui/conftest.py` `flet_server`: `stdout=PIPE`로만 연결하고 세션 중 읽지 않음 → 서버 로그가 파이프 버퍼 초과 시 대시보드 서버 블록(잠재 flake)
- 수정: stdout를 `runtime_dir/flet-server.log` 파일로 리다이렉트, 기동 실패 시 파일 tail을 읽어 pytest.fail 메시지에 포함
- 완료 기준: 장시간 세션에서도 파이프 블록 없음 + 기동 실패 로그 진단 가능 유지

### F2 — Fast 검증 경로의 UI 스위트 포함 여부 (결정 필요)

- `verify_release.ps1` Fast는 `pytest tests` 실행 → e2e_ui/e2e_stub 포함 → Playwright chromium 미설치 환경에서 Fast 검증 실패
- 선택지:
  - (a) 유지: 릴리스 검증 환경에 `playwright install chromium` 필수로 문서화
  - (b) 분리: `pytest.mark` 추가 후 Fast에서 deselect
- 기본 권장: (b) — Fast는 장비 불필요 빠른 확인 용도, L2/L3은 E2E/Release 경로에 포함

### F3 — 설정 뷰 프린터 경계 누수

- `views/settings_flet_view.py`가 `WindowsPrinterService`를 직접 임포트(2426행). `web_entry.py`는 `receipt_print_pipeline.WindowsPrinterService`만 패치 → 설정 UI의 테스트 출력 경로가 실 프린터에 도달 가능
- 현재 U01~U04는 해당 경로 미실행이라 미발현. 향후 설정 UI 시나리오 추가 시 문제化
- 수정: `web_entry.py`에서 `settings_flet_view.WindowsPrinterService`도 동일 스텁으로 패치 (최소 변경)
- 완료 기준: 설정 뷰 출력 경로도 스텁 프린터로 기록됨

### F4 — 정리·커밋·기록

- junit `tests` 카운트 불일치 → 사용자 수정으로 이미 해결됨 (확인 완료)
- 미커밋 변경 + 신규 파일(`tests/e2e/`, `tests/e2e_stub/`, `tests/e2e_ui/`, `tools/boogle/`) 커밋
- §2 표 시나리오 ID ↔ 테스트 함수명 매핑이 문서와 1:1인지 최종 확인 (§7-2)
- `docs/ai-worklog/attempt-log.md`에 결과 기록 (프로젝트 규칙)

## 3. 실행 순서

1. **F1, F3** — 수정 후 `pytest tests/e2e_ui` 재검증
2. **V1** — L1/L2/L3 팩 boogle run (V2 제외)
3. **V2** — release 팩 실행 (가장 오래 걸림, 마지막에)
4. **V3** — baseline 승인 + 비교
5. **F2** — 결정 후 반영
6. **F4** — 커밋 + 기록

## 4. 완료 판정

- 위 V1~V3 전부 실제 실행 PASS + F1/F3 수정 반영 + F2 결정 반영 + F4 커밋 완료 시, `E2E_TEST_TOOL_PLAN.md` §7 수용 기준 전부 충족으로 간주

## 5. 2026-09-28 추가 — 네이티브 창 UIA 자동화(tests/e2e_native)

- 목적: web 모드(e2e_ui)와 다른 네이티브 렌더 경로(Flutter Win32 창)에서 버튼 먹통·입력 불가·렌더 공백 회귀를 잡는다. self-check는 기능 경계만 보고 실제 창 상호작용은 보지 못한다.
- 실측 특성(Flet 0.23.2 Windows):
  - UIA `descendants()`로 Flutter 시맨틱 트리(버튼·Edit·Text·Image 이름/좌표/enabled) 읽기 가능. UIA 패턴(Value/Invoke)은 미구현.
  - 물리 클릭 대신 FLUTTERVIEW에 `WM_LBUTTONDOWN/UP`·`WM_CHAR`·`WM_KEYDOWN`을 PostMessage로 보내면 커서·키보드·전면 창을 점유하지 않고 구동된다(한글 입력 포함, 문자별 재클릭 필요 — 첫 문자 후 포커스 상실 특성).
  - Flet 리빌드/시맨틱 브리지 재활성화 동안 트리가 통째로 빠지는 구간이 있어 `wait_for_tree`로 흡수.
  - disabled 버튼은 Button role이 아니라 Text 노드로 렌더된다 → "버튼 존재" 대기는 enabled 전환 감지에도 쓴다.
  - 필터 버튼('전체' 등) 클릭은 팝업 메뉴를 열며, 팝업이 대시보드 트리를 가린다 → Escape 해제 필요.
- 구성: `uia_driver.py`(UIA 관측 + PostMessage 구동), `conftest.py`(스텁 런타임 네이티브 창 기동, 창 소유 PID 트리 종료), `test_native_ui.py` N01~N03.
- 커버: 창 컨트롤 노출, 검색 입력(한글 포함 경로)·필터 결과, 주문 이벤트→구매자 패널, 카메라 프레임→미리보기 Image materialize, 영수증 미리보기 다이얼로그, 출력 버튼 enabled 상태.
- 실행 경로: `-E2E`에 포함, `-Fast`는 제외(실제 창이 뜨는 데스크톱 세션 필요, pywinauto는 requirements-dev).
- 발견 이슈(앱 측 후보): 네이티브 창에서 '출력' 버튼 클릭이 핸들러에 도달하지 않는 무응답 현상 — enabled 렌더·좌표·가림 모두 정상이고 같은 영역 '미리보기'는 동작. web 경로에서는 정상 동작하므로 네이티브 특화 문제 후보로 추적 대상.
- teardown 주의: flet 자식 프로세스가 창을 소유하므로 부모 terminate만으로는 창이 잔존 → `_kill_window_process_tree`로 해결.
