# Ticket_AUTO E2E 테스트툴 개발 계획서

## 1. 목적과 범위

QR 스캔 → 주문 조회 → 수령 처리 → 영수증 출력 전체 흐름과 UI·설정 기능의 회귀를 자동 E2E로 검증한다.
**Flet UI와 E2E를 동시 개발한다** — 화면을 추가·수정할 때 테스트 가능 조건과 시나리오를 함께 만든다.

- **범위 안**: 장비 없이 재현 가능한 플로우 E2E, Flet UI E2E(web 모드+headless Playwright), IO 경계 스텁 E2E, 패키징 exe 기동 검증, 실행 evidence의 봉인·비교·보존(Boogle SDK)
- **범위 밖(수동 유지)**: 실제 카메라/QR 인식 품질, 실제 프린터 출력물, 실제 witchform 로그인. `docs/qa/QR_CHECKLIST.md`에 남긴다
- **원칙**: 새 프레임워크를 만들지 않는다. 기존 `pytest` + `tests/e2e` + `verify_release.ps1` + Boogle SDK `command` 어댑터를 조합한다

### GUI 동시 개발 규칙

- 화면/뷰 추가·수정 시 동일 작업에 컨트롤 `key` 부여와 §2 U시나리오 등록을 포함한다
- Loading/Success/Empty/Error/Disabled 상태는 구현과 동시에 테스트 가능하게 노출한다
- UI 로직은 도메인/서비스와 분리해 Playwright 없이도 contract 테스트가 가능해야 한다

### 기존 자산

| 자산 | 역할 |
|---|---|
| `tests/e2e/` (support.py 대역) | 오프라인 플로우 E2E 2건 존재 |
| `scripts/qa/verify_release.ps1` | Fast/E2E/Release 모드, junit xml + `artifacts/test-results/` |
| `scripts/qa/smoke_packaged_exe.py` | 패키징 exe 조기 종료 검사 |
| `docs/qa/QR_CHECKLIST.md` | 기능 인벤토리 = 수동 QA 기준서 |
| `tools/boogle/e2e-pack.json` | Boogle command 팩(설치 완료, PASS 확인됨) |

## 2. 기능 인벤토리와 테스트 매핑

기능 목록은 `QR_CHECKLIST.md` §1~§8과 `main.py` 상태 머신(AUTH_WAIT/READY/PROCESSING/RECOVERING/ERROR)을 기준으로 한다.

| ID | 기능 | 근거 | 현재 커버 | E2E 시나리오 |
|----|------|------|-----------|--------------|
| S01 | 오프라인 스캔 모드 진입/스캔/복귀 | §1 | e2e | 모드 ON→READY→스캔→조회 성공, OFF→로그인 대기 복귀 |
| S02 | 주문번호 복구 3경로 | §2 | e2e | URL 파싱 실패→페이지 주문번호 발견 / 고객정보 엑셀 매칭 / 전부 실패→ERROR |
| S03 | 수령완료 클릭 재시도 | §3 | e2e | 실패→1.5초→성공, ALREADY_RECEIVED, 실패 시 수령표시·카운트 미실행 불변식 |
| S04 | 출력 실패 롤백 | §4 | e2e | 롤백 값 복원 + 재스캔 재처리 |
| S05 | 세션 타임아웃 복구 | §5 | e2e | RECOVERING→READY 전이, 재스캔 가능 |
| S06 | httpx 오프라인 해석 | §6 | e2e | 리다이렉트 추적, `?test_order=` fast path |
| S07 | 개발자도구 QR 생성→스캔 왕복 | §7 | e2e | 생성 QR을 오프라인 모드로 스캔해 주문 조회 |
| S08 | 중복 QR 처리 | main.py `_is_duplicate_qr` | e2e | 중복 재스캔 시 사운드/카운트 플래그 동작 |
| S09 | 영수증 템플릿→렌더→출력 파이프라인 | receipt_* tests | contract | 템플릿 편집 상태로 출력 이미지 생성·비교 |
| S10 | 대시보드 검색/런타임 컨트롤 | dashboard tests | contract | 검색→결과→주문 선택→처리 연결 |
| S11 | 패키징 exe 기동 | smoke 스크립트 | 존재 | exe 기동 후 오프라인 모드 플로우까지 |
| U01 | 런타임 시작/중지 상태 전이 UI | `dashboard_flet_view.py` | e2e_ui | web 기동→시작→RUNNING→중지→IDLE, `request_stop` 호출 검증 |
| U02 | 대시보드 검색·주문 선택 UI | `dashboard_flet_view.py` | e2e_ui | 검색 입력→결과 리스트→주문 표시·영수증 출력(스텁 프린터) |
| U03 | 티켓 디버그 설정 저장 UI | `settings_flet_view.py` | e2e_ui | 설정 서랍→스위치 토글→저장 값 재조회 일치 |
| U04 | 영수증 설정 저장 UI | `settings_flet_view.py` | e2e_ui | 영수증 설정 값 변경→저장→재기동 지속성 |
| M01 | 실제 카메라/QR/프린터/로그인 | §수동 | 수동 | 자동화 불가 — 체크리스트 유지 |

## 3. 테스트 레이어

| 레이어 | 이름 | 실행 조건 | 내용 |
|--------|------|-----------|------|
| L1 | Offline-Flow | 장비 불필요 | `tests/e2e` + `support.py` 대역 확장. S01~S08, S10 |
| L2 | UI-Flow | 장비 불필요 | `flet run --web` 기동 + headless Playwright. 뷰 상태·조작·표현 검증. 장비 경계는 스텁. U01~U04 |
| L3 | IO-Stub | 장비 불필요 | headless Playwright→로컬 fixture 페이지(witchform HTML 저장본), Fake 프린터 큐, 스틸 이미지 카메라 피드. S03·S09를 실제 Playwright 경로로 |
| L4 | Packaged | 빌드 후 | dist exe 기동 + 상태 표시 확인. S11 |

## 4. 툴 구성

```
tools/boogle/
  e2e-pack.json            # L1: pytest tests/e2e (설치 완료)
  e2e-pack-ui.json         # L2: pytest tests/e2e_ui — Flet web+Playwright (신규)
  e2e-pack-stub.json       # L3: pytest tests/e2e_stub (신규)
  e2e-pack-release.json    # L4: exe smoke 포함 경로
```

- 실행: `node D:\Project\00_Tools\Boogle\dist\cli.js run <팩> --data-root <프로젝트\artifacts\boogle 절대경로>`
- 실행 파일은 `.venv\Scripts\python.exe` 직접 지정(`.bat`/`.ps1` 어댑터 차단)
- metric/artifact hook: `tests/conftest.py`가 `BOOGLE_METRICS_PATH`·`BOOGLE_ARTIFACTS_DIR`·`BOOGLE_ARTIFACTS_PATH`를 읽어 L1~L3 전 경로에 제출

## 5. 테스트 정보 저장·관리

| 항목 | 위치/방식 |
|------|-----------|
| 실행 봉인 | `artifacts/boogle/projects/<projectId>/runs/<runId>` — manifest·result·artifact index, SDK 관리 |
| metric | `BOOGLE_METRICS_PATH` JSON: 처리 소요시간, 복구 시도 횟수, 롤백 성공 여부, 상태 전이 수 |
| artifact | 영수증 PNG, junit xml, 상태 전이 CSV, 실패 시 스크린샷 → `BOOGLE_ARTIFACTS_DIR` |
| 기준선 | `baseline-approve`로 안정 실행 승인 → `baseline-compare`로 metric 회귀 비교 |
| 보존 | SDK retention: PASS 14일 / FAIL·FLAKY·MANUAL_REVIEW 90일, `pin`으로 예외 |
| 시나리오 관리 | 이 문서 §2 표가 정본. 시나리오 ID ↔ QR_CHECKLIST §번호 ↔ 테스트 함수명 1:1 유지 |
| UI 테스트 규칙 | 신규/수정 컨트롤에 `key` 부여, 상태 라벨 노출. Playwright는 텍스트가 아닌 key/role로 탐색 |
| 실패 기록 | `docs/ai-worklog/attempt-log.md`, 재발 방지는 `docs/Machine_Spirit/Local/CheckList.md` |

## 6. 단계 계획

- **P0 (장비 불필요)**: L1 시나리오 S01~S08 작성, `support.py` 대역 확장(페이지 발견 실패·고객정보 매칭·타임아웃 재현). UI 규칙 적용 — 기존 뷰에 `key`·상태 라벨 추가
- **P0.5**: L2 골격 — Flet web 모드 기동 확인, Playwright 공통 fixture(page/base_url/스텁 주입), U01 첫 UI 시나리오
- **P1**: conftest에 Boogle metric/artifact hook, junit xml·영수증 PNG·실패 스크린샷 제출, baseline 승인 1건
- **P2**: L2 시나리오 U02~U04 확장 + L3 스텁(witchform HTML fixture + headless Playwright 수령 클릭, Fake 프린터 큐, 스틸 카메라)
- **P3**: L4 — `verify_release.ps1 -Release` 경로를 Boogle 팩으로 감싸 실행 봉인 통합
- **상시**: QR_CHECKLIST 수동 항목(M01)은 릴리스 전 수동 확인 유지. 새 UI 추가 시 §2에 U시나리오를 함께 등록

## 7. 수용 기준

1. `e2e-pack.json` 실행 시 L1 전 시나리오 PASS + 봉인 evidence 생성
2. §2 매핑표의 각 시나리오가 실제 테스트 함수에 대응
3. metric이 `trend`/`baseline-compare`로 비교 가능
4. 실패 실행의 junit/PNG가 artifact로 조회 가능
5. U시나리오가 실제 Flet 앱을 web 모드로 띄워 Playwright로 검증
6. 신규 UI 컨트롤에 `key`·상태 라벨 규칙이 적용됨

## 8. 리스크

- witchform 실 로그인은 자격증명·보안상 자동화 대상 아님 → M01 수동
- 실물 카메라 프레임/프린터 물리 출력은 스텁으로 품질 판정 불가 → 수동
- Flet 데스크톱 UI는 `flet run --web` + headless Playwright로 자동화. 네이티브 윈도우 전용 렌더링·실제 인쇄 미리보기 차이는 수동 QA로 보완
- 카메라·프린터·오디오 등 Windows 장비 경계는 web 모드에서 동작하지 않으므로 뷰 단에서 스텁 주입 필수
- Boogle SDK `0.1.0-beta.0` — 버전 변경 시 `command` 어댑터·CLI 호환 확인
