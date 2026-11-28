# Ticket_AUTO E2E 테스트툴 — 후속 작업 계획서

기준 문서: `E2E_TEST_TOOL_PLAN.md` (P0~P3 완료), `E2E_TEST_TOOL_REMAINING_PLAN.md` (V1~V3·F1~F4 완료).
이 문서는 두 계획서 수용 기준 충족 후 남은 **정리·개선·수동 검증** 항목을 다룬다.

## 1. 현재 상태

| 구분 | 상태 | 근거 |
|------|------|------|
| L1 `tests/e2e` | 완료 | 14 pass, 팩 봉인 `890f998b`/`89400064` PASS |
| L2 `tests/e2e_ui` | 완료 | 4 pass, 팩 봉인 `7ebb6b5f` PASS |
| L3 `tests/e2e_stub` | 완료 | 6 pass, 팩 봉인 `a0a1f894` PASS |
| L4 release verify | 완료 | 팩 봉인 `21402208` PASS + `9f032e9` 수정 후 Release 재검증 PASSED(256s) |
| baseline 승인/비교 | 완료 | `l1-offline-e2e`, `ticket-auto-e2e-l1` 승인, `baseline-compare` delta 0 PASS |
| 로컬 커밋 | 완료 | `660a677`·`cd66658`·`e98cca0`·`9f032e9` (push 보류) |
| metric 스위트 분리 | **미해결** | 전 팩이 `e2e/*` 이름 공유 → `trend` 조회 시 값 섞임 |
| M01 수동 QA | **미실행** | 실 카메라/QR/프린터/로그인 — 자동화 범위 밖 |
| L5 packaged exe 게이트 | **완료** | `tests/e2e_packaged` — 실제 exe `--e2e` 기동 + UIA 구동 + 응답없음 watchdog. 8/8 pass(신규 빌드 exe 대상) |
| L5 Android APK 게이트 | **완료** | `scripts/qa/apk_e2e.py` — release APK 설치 + uiautomator2 UI 플로우 + logcat ANR/FATAL watcher. 실기기 PASS |

### 2026-10-05 추가 — L5 빌드 산출물 품질 게이트

배경: 빌드 파일 실행 시 기능 일부 파괴·"응답 없음" 보고 → 산출물 자체를 검증 대상으로.

- **PC**: `e2e_harness.py`(루트, PyInstaller 포함)로 하니스 내장 → `Ticket_AUTO_flat.exe --e2e`. `watchdog.py`가 IsHungAppWindow+SendMessageTimeout 핑+리소스 샘플을 상시 감시, hang 시 스크린샷/로그 수집. `verify_release.ps1 -Release`에 packaged E2E 단계 추가 — pytest 단계에서 e2e_packaged 제외해 stale exe 오검증 방지.
- **Android**: `apk_e2e.py --apk app-release.apk --ui` — adb install -r → topResumedActivity 대기(권한 다이얼로그가 mCurrentFocus를 가져가도 정확) → uiautomator2로 권한 승인·페어링 화면 앵커·테마 메뉴 상호작용 → logcat ANR/FATAL/tombstone 감시. `verify_release.ps1 -Release -ApkPath <apk>`로 통합.
- 도구 선택: Maestro는 Windows 네이티브 미지원(WSL 필요) → uiautomator2 채택. Flutter Semantics 라벨이 release APK에서도 content-desc로 노출됨을 실측.
- 잔여: Maestro/Appium 미도입(u2로 충분), monkey 스트레스 옵션은 `--monkey-events`로 제공.

## 2. 잔여 작업 목록

### T1 — metric 스위트 분리 (코드 작업, 본 계획의 핵심)

**문제**: L1/L2/L3 팩이 동일한 `e2e/*` metric명을 제출한다. Boogle `trend`는
(project_id, metric name)으로만 조회하므로 스위트별 추이를 볼 수 없다.

**SDK 계약 조사 결과** (`D:\Project\00_Tools\Boogle\src`):

- metric명 패턴: `^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$` — `l1/tests_total` 유효
- `baseline-approve` 재승인 시 metric 이름 집합이 이전 revision과 동일해야 함
  (`isDeepStrictEqual(previousNames, currentNames)`) → **이름 변경 후 기존
  baselineId에는 재승인 불가**, 새 baselineId 생성 필요
- `compareRuns`/`baseline-compare`는 testPack.id·version과
  input/environmentConditions 일치를 요구 → 팩별 baseline은 자연 분리됨
- 팩 JSON에는 env 주입 필드 없음 → suite 식별은 conftest가 nodeid 경로로 유도

**설계**:

- `tests/conftest.py`가 수집한 `_test_records`의 nodeid 경로를 스위트로 매핑한다.
  - `tests/e2e/` → `l1`, `tests/e2e_ui/` → `l2`, `tests/e2e_stub/` → `l3`
  - 그 외 경로(기존 단위 테스트 등)는 metric 미제출 (기존과 동일하게 무관)
- 스위트별 제출 metric: `lX/duration_ms`(해당 스위트 call 소요합계),
  `lX/tests_total`, `lX/tests_passed`, `lX/tests_failed`
- 세션 계측 카운터(`status_transitions`·`recovery_attempts`·`rollback_successes`·
  `print_jobs`·`resolve_redirects`): 단일 스위트 실행이면 그 스위트 접두사로
  제출, 복수 스위트 혼합 실행이면 `e2e/*` 접두사로 1회만 제출
  (L4 내부 `pytest tests` 실행은 `release_verify.py`가 `release/*`로 덮어씀)
- 팩 JSON 변경 없음. `release_verify.py` metric(`release/*`) 변경 없음.

**baseline 마이그레이션**:

- 기존 `l1-offline-e2e`·`ticket-auto-e2e-l1` baseline은 이름 집합 불일치로
  재승인 불가 → 이력으로 보존하고 신규 baselineId 사용
- 신규 baselineId: `l1-offline`, `l2-ui`, `l3-stub` (L4는 `release/*` 그대로 →
  `l4-release` 신설)
- 승인 후 동일 팩 재실행 → `baseline-compare` 동작 재확인

**완료 기준**: `trend <l1/tests_total>`에 L1 실행만 나열되고, L2/L3 각각의
baseline-compare가 PASS. 기존 스위트 전부 재검증 통과.

### T2 — 문서·기록 정리

- `docs/ai-worklog/attempt-log.md` 마지막 항목 커밋 목록에 `9f032e9` 추가,
  T1 작업 결과도 동일 형식으로 기록
- `E2E_TEST_TOOL_REMAINING_PLAN.md` §4 완료 판정 충족 표기
- T1 완료 시 `E2E_TEST_TOOL_PLAN.md` §5 metric 행에 스위트 접두사 규칙 반영
- `tests/e2e_ui/__init__.py`에 형제 패키지와 같은 한 줄 docstring 추가

### T3 — M01 수동 QA (실장비)

`docs/qa/QR_CHECKLIST.md` §1~§8의 수동 항목을 실제 환경에서 확인한다.
USB 디버깅 연결 상태 활용. 자동화 불가 항목(실 카메라 프레임 품질, 실 프린터
출력물, 실 witchform 로그인)이므로 코드 변경 없이 체크리스트 기록만 남긴다.

### T4 — push

로컬 커밋 4건(+T1/T2 신규 커밋)은 사용자 승인 전까지 push하지 않는다.
승인 시 `git push origin prototype` 1회로 마감.

## 3. 실행 순서

1. **T1** — conftest 수정 → `pytest tests/e2e|e2e_ui|e2e_stub` 로컬 검증 →
   팩 3종 boogle run → 신규 baseline 승인 → 재실행 compare
2. **T2** — 문서·기록 반영 (T1과 같은 커밋 단위로 묶지 않음, 별도 처리)
3. **T3** — 실장비 수동 QA (코드 작업과 독립, 사용자 환경 필요)
4. **T4** — 사용자 승인 후 push

## 4. 수용 기준

1. `boogle trend <projectId> l1/tests_total` 결과에 L1 팩 실행만 표시
2. `baseline-compare`가 `l1-offline`·`l2-ui`·`l3-stub`·`l4-release` 각각 PASS
3. `pytest tests` Fast 경로 회귀 없음 (`verify_release.ps1 -Fast` PASS)
4. 시나리오 ID ↔ 테스트 함수 매핑 및 문서 기록 완료
5. QR_CHECKLIST 수동 항목 확인 결과 기록

## 5. 리스크/롤백

- metric 이름 변경 → 신규 baselineId로 분리하므로 기존 baseline 무손실.
  롤백 = conftest 되돌리기 + 신규 baseline 폴더 삭제로 완전 복귀 가능
- conftest의 스위트 유도 로직 오류 시 metric 미제출 또는 `e2e/*` 폴백 —
  실행 결과(PASS/FAIL) 자체에는 영향 없음
- 미적용 대안: metric 이름 유지 + 팩별 projectId 분리 — projectId 변경은
  팩 JSON·봉인 이력 전체를 갈아엎으므로 최소 해법에서 제외
