# 네트워크 관리 탭 — 작업계획서 v2

> 작성일: 2026-09-28 / 상태: 구현 완료(2026-09-28~29, Flet 대시보드 네트워크 관리 탭). 이후 PC 화면은 Electron으로 전환
> v1 대비 변경: 실제 코드 대조로 발견한 결함 3건(§2.3) 반영, 기기 이름 수집·PC 본체 처리자·레지스트리 수명주기·처리 이력 집계 추가
> 확정 결정(v1 유지): ① 사이드바 "영수증 양식" 아래 4번째 탭 ② Android `device_uid` 도입 ③ 차단 기기 레코드 보존(revoked)

---

## 1. 목표와 범위

### 1.1 사용자 요구 → 수용 기준 매핑

| # | 요구 | 수용 기준(검증 가능) |
|---|------|------|
| R1 | "영수증 양식" 아래 "네트워크 관리" 탭 | 사이드바 4번째 탭, 키 `dashboard_tab_network`, 클릭 시 패널 전환 |
| R2 | 연결된 휴대폰 목록 | 과거 연결 기기 포함 전체 표시(서버 정지 상태에서도) |
| R3 | 연결 상태 | 연결됨 / 연결 끊김(N분 전) / 승인 대기 / 차단됨 4상태, 45초 무응답 시 전환 |
| R4 | 누가 완료 처리했는지 | 티켓 업무 상세·네트워크 탭 모두 사람이 읽는 이름으로 표시. 폰 스캔(`/v1/scan`) 포함, PC 본체 처리는 "PC(본체)" |
| R5 | PC에서 기기 이름 수정 | 연필 버튼 → 다이얼로그 → 즉시 반영(목록·작업 기록) |
| R6 | 끊겨도 이름·데이터 유지 | PC 재시작, 폰 재연결, (device_uid 있는) 재페어링, 차단 후 재승인 모두 이름 유지 |

### 1.2 범위 제외

- 폰 화면에 PC 별칭 동기화(추후 `/v1/status` 필드 추가로 가능)
- mDNS 자동 검색, 인터넷 경유 원격 관리, 다중 PC 동기화
- WebSocket 등 실시간 푸시 채널(폴링 하트비트로 충분 — §3.3)

---

## 2. 현재 구조 분석 (코드 대조 결과)

### 2.1 이미 있는 것

| 요소 | 위치 | 비고 |
|------|------|------|
| 토큰 인증 | `services/pairing_service.py` `device_id_for_token` | `device_id = SHA-256(token)` |
| 기기 영속 파일 | `.runtime/api_devices.json` | `{"devices":[{"token_hash","device_name"}]}`, 원자적 저장(tmp→`os.replace`) |
| 인증 게이트 | `api_v1_server.py:274` `require_device` | 모든 인증 요청이 통과 — 활동 기록 삽입점 |
| 작업 이력 | `_operations` 시트(`excel_service.py:30`) | `device_id` 열 존재 |
| 처리 단말 표시 | `work_log_flet_view.py:176, 283` | 해시 원문 노출 |
| 서버 수명주기 | `phone_link_service.py` | `start()`에서 `PairingService` 생성, `stop()`에서 `None` |
| 사이드바 | `dashboard_flet_view.py:1380` 외 5개 함수 | `btn_work_tab`이 선택 인자 패턴 — 동일하게 확장 가능 |
| 폰 상태 호출 | Android `refreshStatus()` | 복원·페어링 직후 1회 + 수동 새로고침만 |

### 2.2 v1 계획 그대로 유효한 부족분

1. 기기 메타데이터(별칭·시각·상태) 없음
2. `last_seen` 미기록 → 연결 상태 판정 불가
3. 처리 단말이 64자 해시
4. rename/관리 API·UI 없음

### 2.3 v1 계획이 놓친 결함 (이번 조사에서 발견)

| # | 결함 | 근거 | 영향 | 조치 |
|---|------|------|------|------|
| G1 | **폰 스캔 이력의 `order_id` 열이 비어 있음** | `/v1/scan`은 `registry.register(request_id, "", ...)`(`api_v1_server.py:427`), 주문번호는 `result_json`에만 들어감. `transition()`은 `state`·`result_json`만 갱신 | `build_ops_index`가 `order_id` 열로 조인 → **현재 Android 유일 경로인 폰 스캔은 처리 단말이 절대 표시되지 않음** | 종결 전이 시 `result.order_id`를 `order_id` 열에도 기록 + 인덱스가 `result_json` 폴백(기존 데이터 호환) |
| G2 | **모든 폰의 `device_name`이 `android-phone`** | `AppController(deviceName ?? 'android-phone')`, `main.dart`가 인자 없이 생성 | "보고 이름"으로 기기 구분 불가 → 이름 변경 전 목록이 전부 같은 이름 | Android에서 실제 기기 이름 수집(§3.2) + PC는 중복 시 순번 표시 |
| G3 | **서버 정지 시 레지스트리 접근 불가** | `PhoneLinkService.stop()`이 `_pairing = None` | 서버를 안 켠 상태에서 네트워크 탭을 열면 기기 목록이 비어 보임 → R2 위반 | `PhoneLinkService.__init__`에서 `PairingService` 1회 생성, `create_server(pairing=...)`에 주입(이미 파라미터 존재, `api_v1_server.py:593`) |

부수 발견(범위 외, 기록만): `/v1/scan`이 `_order_locks[""]`를 잡는다. 현재 `has_unresolved_order("")` 호출 경로가 없어 무해하나 G1 수정 시 빈 키 락을 잡지 않도록 함께 정리.

### 2.4 PC 본체 처리 경로

`work_log_flet_view.py:4-6` 주석대로 PC 카메라/수동 처리는 `_operations`에 기록되지 않는다. 따라서 "수령완료인데 작업 레코드 없음" = PC 본체 처리로 판정해 **"PC(본체)"**로 표시한다(추가 쓰기 없이 해결, 기존 경로 무수정).

---

## 3. 핵심 설계 결정과 조사 근거

### 3.1 기기 식별: `token_hash`(인증) + `device_uid`(기기 정체성) 분리

- `token_hash`: 인증·작업 소유 식별자로 유지(기존 `_operations` 이력 호환)
- `device_uid`: 폰이 앱 설치 시 생성한 UUID v4, secure storage 저장, `/v1/pair` 요청 선택 필드
- PC 병합 규칙: 같은 `device_uid` 레코드가 있으면 새 토큰 해시로 교체하고 **이전 해시를 `previous_token_hashes`에 보존** → 재페어링 전 작업 이력도 같은 기기 이름으로 조회됨
- 근거: Android 공식 "Best practices for unique identifiers"는 하드웨어 ID(IMEI/MAC) 대신 **앱 범위 GUID를 내부 저장소에 보관**하도록 권장(developer.android.com/identity/user-data-ids). 앱 삭제 시 초기화되는 것은 공식 문서상 의도된 특성.
- 기각: 이름 식별(동일 모델 다수 → 충돌), MAC(Android 6+ 접근 불가), ANDROID_ID(서명키별 값·권장 대상 아님), Firebase FID(신규 의존성·외부 서비스)
- 한계: 앱 재설치 시 새 `device_uid` → 새 레코드. PC에 "이전 기기 이름 가져오기"(수동 병합)는 2단계 옵션으로 남김

### 3.2 기기 이름 수집 (G2 해결)

- Android `MainActivity.kt`에 MethodChannel 1개: `Settings.Global.DEVICE_NAME` → 없으면 `Build.MODEL` 반환
- 근거: AOSP Settings 앱 `DeviceNamePreferenceController.initializeDeviceName()`이 정확히 이 순서로 "휴대전화 이름"을 읽음. 권한 불필요. `Build.MODEL`은 공식 문서상 "end-user-visible name"
- `device_info_plus` 패키지 대신 채널 직접 구현: 필요한 값 1개, 코드 약 15줄, 의존성 추가 없음(E8). 실패 시 기존 `android-phone` 폴백
- PC 측: `reported_name`이 중복이면 표시 시 `Galaxy S24 (2)`처럼 순번 부여(저장값은 불변)

### 3.3 연결 상태: 클라이언트 하트비트 + 미스 임계값

- 폰: 페어링 상태 + 포그라운드일 때만 `Timer.periodic(15s)` → 기존 `GET /v1/status` 호출(신규 엔드포인트 없음)
- 수명주기: Flutter 공식 `AppLifecycleListener`의 `onResume`에서 타이머 시작+즉시 1회 호출, `onHide/onPause`에서 중지
- PC: `require_device` 통과 시 `record_activity(device_id)` → `last_seen_at` 인메모리 갱신
- 판정: `now - last_seen < 45s` → 연결됨(하트비트 3회 미스 허용)
- 근거: RabbitMQ 공식 문서 — 5초 미만 타임아웃은 오탐 유발, **5~20초 간격이 대부분 환경에 최적**, 2회 미스 시 끊김. PubNub Presence — 하트비트 간격 ≈ 타임아웃/2, 짧을수록 배터리·네트워크 비용 증가. 폰 앱 일시중지 시 타이머 정지는 Supabase Realtime 문서의 "mobile app suspension" 사례와 동일 → 백그라운드 = 끊김 표시는 의도된 동작
- 스캔·조회 요청도 인증을 거치므로 자동으로 하트비트 역할(구 버전 폰도 사용 중이면 "연결됨"으로 보임 — 하위 호환)

| 상태 | 조건(우선순위 순) | 배지 |
|------|------|------|
| 차단됨 | `revoked=true` | 빨강 |
| 승인 대기 | pending ticket 존재(레코드 이전 단계) | 주황 |
| 연결됨 | `now - last_seen < 45s` | 초록 |
| 연결 끊김 | 그 외 | 회색 + "N분 전 / 기록 없음" |

### 3.4 이름 모델: `reported_name` + `custom_name`

- 표시 이름 = `custom_name or reported_name(중복 순번) or "휴대폰 a1b2c3"`
- 근거: Android Bluetooth `BluetoothDevice.getAlias()`/`setAlias()`가 원래 이름과 사용자 별칭을 분리 저장하는 구조. 별칭 해제 시 원래 이름 복귀, 재페어링으로 `reported_name`이 바뀌어도 별칭 유지
- 입력 검증(E4): 앞뒤 공백 제거, 제어문자 제거, 최대 20자, 빈 값 = 별칭 해제. 중복 별칭은 허용하되 경고 문구 표시(운영자가 의도적으로 같은 이름을 쓸 수 있음)

### 3.5 처리자 표시: 스냅샷 + 현재 이름

- `_operations`에 `device_name` 열 추가 → **처리 시점 이름 스냅샷**(감사용, 이후 이름을 바꿔도 당시 기록 보존)
- 조회 우선순위: 레지스트리 현재 이름(운영 편의) → 스냅샷 → `알 수 없는 기기 (a1b2c3)` → 작업 레코드 없음 + 수령완료면 `PC(본체)`
- 상세 화면은 `입구1번 (처리 당시: Galaxy S24)`처럼 두 값이 다를 때만 병기
- 하위 호환: `_read_headers`가 헤더명 기반이라 기존 파일에 열이 없으면 빈 값 → 폴백(E10). 새 열은 `OPERATION_HEADERS` 끝에 추가

### 3.6 저장소: `api_devices.json` v2 (SQLite 기각)

```json
{
  "version": 2,
  "devices": [
    {
      "token_hash": "…",
      "previous_token_hashes": ["…"],
      "device_uid": "uuid 또는 빈 값",
      "reported_name": "Galaxy S24",
      "custom_name": "입구1번",
      "first_seen_at": "2026-09-28 13:00:00",
      "last_seen_at": "2026-09-28 14:30:00",
      "revoked": false
    }
  ]
}
```

- v1(버전 없음) 로드 시 `device_name → reported_name`으로 자동 변환, 첫 저장 때 v2로 기록
- `revoke`: `token_hash`를 `previous_token_hashes`로 옮기고 `revoked=true`(인증 즉시 차단, 이름·이력 보존)
- `revoke_all`(행사 종료): 레코드 유지한 채 전원 revoked. 완전 삭제는 "기기 기록 삭제" 별도 확인 동작
- 근거: 기기 수 수십 대 이하, 쓰기 빈도 낮음 → JSON + 원자적 교체로 충분. SQLite는 잠금·마이그레이션·백업 비용이 요구 대비 큼. 기존 저장 코드 재사용
- 손상 대비: 로드 실패 시 파일을 `api_devices.json.corrupt-<시각>`으로 보존 후 빈 상태 시작(현재는 조용히 빈 맵 — 사용자 데이터 유실 위험이라 개선, E3)

### 3.7 `last_seen` 디스크 반영 정책

- 매 요청 파일 쓰기 금지(하트비트 15초 × 기기 N대 = 불필요한 I/O, 스레드 경합)
- 인메모리 갱신 후 **60초 스로틀** 또는 상태 전이(연결됨↔끊김 불필요 — 판정은 계산값)·rename·revoke·approve 시 즉시 저장, 앱 종료 시(`on_window_closing`) flush
- 크래시 시 최대 60초 분량의 `last_seen`만 손실 — 허용 범위

### 3.8 UI: 네트워크 관리 패널

구성(단일 컬럼, 기존 티켓 업무 탭의 카드·배지 스타일 재사용):

1. **서버 상태 카드**: 실행 여부 · 주소 · 연결 기기 수(`연결됨 2 / 전체 5`) · [연결 QR 열기](기존 `open_phone_link_dialog` 재사용)
2. **승인 대기**: 있을 때만 표시, 승인/거절 버튼(다이얼로그와 같은 `PhoneLinkService` 메서드)
3. **기기 목록**: 표시 이름 · 상태 배지 · 마지막 활동 · 처리 건수 · 원래 이름 · [이름 변경] [차단/재허용]
   - 정렬: 연결됨 → 최근 활동순. 행 선택 시 우측(또는 하단)에 해당 기기의 최근 처리 20건
4. **이름 변경 다이얼로그**: `TextField(max_length=20)`, Enter=저장, Esc=취소, "원래 이름으로" 버튼

화면 상태(uiux 필수 5종):

| 상태 | 표시 |
|------|------|
| Loading | 최초 진입 시 목록 영역 진행 표시(레지스트리는 메모리라 즉시, 처리 건수만 xlsx 로드) |
| Empty | "아직 연결된 휴대폰이 없습니다. [연결 QR 열기]" |
| Error | xlsx 읽기 실패 시 처리 건수만 "-" + 경고 배너, 기기 목록은 계속 표시 |
| Disabled | 서버 정지 시 승인 영역 숨김, 차단 버튼 비활성(목록·이름 변경은 가능) |
| Success | 이름 저장 후 스낵바 "이름을 변경했습니다" |

갱신 정책:
- 탭 활성일 때만 2초 타이머로 **상태 배지·마지막 활동 텍스트만** 재계산(레지스트리 메모리 조회, xlsx 미접근)
- 처리 건수·이력은 탭 진입/새로고침 버튼/폰 스캔 완료 시에만 xlsx 재로드(티켓 업무 탭 캐시 패턴과 동일)
- 스레드→UI 반영은 기존 `safe_update`/디스패처 경로 사용(Flet은 컨트롤 단위 `update()`가 전체 `page.update()`보다 저렴)
- Flet 0.23.2 호환: 다이얼로그는 프로젝트 기존 방식(`page.overlay` 또는 `page.open`) 중 현재 코드가 쓰는 쪽을 따름

접근성: 상태는 색+텍스트 병기(색맹 대응), 모든 버튼 `tooltip`, 키보드 탭 이동, 컨트롤 `key` 부여(E2E 식별용).

### 3.9 사이드바 통합

`btn_work_tab`과 같은 선택 인자 패턴으로 `btn_network_tab`/`network_panel`을 `build_dashboard_sidebar`, 스타일 적용, `build_sidebar_tab_state`, `dispatch_sidebar_tab_change`, hover 처리에 추가. 기존 3개 탭의 호출부는 인자 기본값 `None`으로 무변경.

---

## 4. 모듈 구조 (단순성 우선)

| 모듈 | 책임 | 비고 |
|------|------|------|
| `services/pairing_service.py` | 페어링·토큰·**기기 레지스트리(v2)**·`record_activity`·`rename`·`revoke` | 레지스트리는 토큰 파일과 같은 파일·락을 공유 → 별도 클래스 분리 시 이중 저장 경합이 생기므로 동일 클래스 유지. 400줄 초과 시 `device_registry.py`로 순수 저장 로직만 분리 |
| `services/device_presence.py`(신규, 순수 함수) | `status_of(record, now)`, `display_name(record, duplicates)`, `resolve_operator(order, ops_record, registry)` | 시간·IO 없음 → 단위 테스트 용이 |
| `services/phone_link_service.py` | 레지스트리 수명주기 소유(G3), UI용 조회 메서드 `list_devices()` 등 위임 | |
| `services/api_v1_server.py` | `require_device`에서 활동 기록, `/pair`에 `device_uid`, `transition`에 `order_id`·`device_name` 기록(G1) | |
| `services/excel_service.py` | `OPERATION_HEADERS`에 `device_name` 추가, `update_operation` 허용 필드 확장 | |
| `views/network_management_view.py`(신규) | 뷰 상태 dataclass + 빌드/적용 함수(티켓 업무 탭의 `build_*_view_state`/`apply_*` 패턴 복제) | |
| `views/work_log_flet_view.py` | `device_text`를 `resolve_operator` 결과로 교체 | |

ViewModel 클래스는 만들지 않는다 — 기존 탭이 "순수 상태 계산 함수 + 적용 함수" 패턴이므로 동일하게 맞춤(E2).

---

## 5. API 계약 변경 (`docs/contracts/api-v1.md`, 양 저장소 동기)

| 항목 | 변경 | 호환성 |
|------|------|--------|
| `POST /v1/pair` 요청 | `device_uid: string`(선택, UUID 형식 검증, 64자 상한) 추가 | 구 폰 무관 |
| `POST /v1/pair` `device_name` | 의미 명확화: 폰 시스템 기기 이름 | 동일 |
| `GET /v1/status` | 변경 없음(하트비트 겸용 명시) | 동일 |

보안 불변 조건 유지: TLS 필수, `/pair`만 무인증, 토큰은 해시만 저장, 본문 32KB 상한, 로그에 토큰·UID 원문 금지(해시 앞 6자리만).

---

## 6. Android 변경 (Ticket_AUTO_Android)

| 파일 | 변경 |
|------|------|
| `android/.../MainActivity.kt` | MethodChannel `ticket_auto/device` → `getDeviceName()` |
| `lib/state/app_controller.dart` | `_kDeviceUid` 생성·보관(`Random.secure()` 기반 UUID v4, 신규 의존성 없음), `pair()`에 `deviceUid`·실제 이름 전달, 하트비트 타이머 `startHeartbeat/stopHeartbeat`, `unpair`·`dispose` 시 타이머 정리 |
| `lib/main.dart` 또는 루트 위젯 | `AppLifecycleListener`로 포그라운드 전환 연결 |
| `lib/api/ticket_auto_client.dart` | `pair(deviceUid:)` 파라미터 |
| `test/app_controller_test.dart` | UID 영속·재사용, 하트비트 시작/중지, 이름 채널 실패 폴백 |

주의: `unpair()`는 토큰만 지우고 `device_uid`는 **유지**(재페어링 시 이름 복원의 핵심).

---

## 7. 성능·최적화 요약

| 항목 | 정책 | 근거 |
|------|------|------|
| 활동 기록 | 인메모리 dict 갱신 O(1), 락 보유 최소화 | 인증 경로 지연 방지 |
| 디스크 반영 | 60초 스로틀 + 이벤트 즉시 저장 + 종료 flush | 매 요청 쓰기 회피 |
| UI 폴링 | 탭 활성 시 2초, 배지·시각 텍스트만 갱신 | 불필요한 전체 리빌드·xlsx 접근 방지 |
| xlsx 접근 | 진입/새로고침/스캔 완료 이벤트 시 1회, `list_operations(limit=500)` 재사용 | 워크북 로드가 가장 비싼 작업 |
| 처리 건수 집계 | `_operations` 1회 순회로 `device_id → count` dict | O(N), N ≤ 500 |
| 하트비트 | 15초/45초 임계, 포그라운드 한정 | RabbitMQ 5~20s 권장 범위, 배터리 |
| 목록 크기 | 상한 100행(초과 시 최근순 절단 + 안내) | 행사 규모 한 자릿수~수십 대 |

---

## 8. 테스트 계획

### 8.1 단위 (pytest)

- `test_pairing_service.py`
  - v1 파일 → v2 자동 변환, 손상 파일 보존(`.corrupt-*`) 후 빈 상태 시작
  - `record_activity` 인메모리 갱신 + 스로틀 저장(시간 주입)
  - `rename` 설정/해제/검증(공백·제어문자·길이), 재시작 후 유지
  - `revoke` → 인증 거부 + 레코드·이름 유지, `revoke_all` 동일
  - 같은 `device_uid` 재페어링 → 레코드 병합, `previous_token_hashes` 누적, 별칭 유지
  - `device_uid` 없는 재페어링 → 새 레코드(기존 동작)
- `test_device_presence.py`(신규): 상태 경계값(44.9s/45s), 우선순위(revoked > 연결), 중복 이름 순번, `resolve_operator` 4갈래(현재 이름/스냅샷/미등록/PC 본체)
- `test_excel_meta_ops.py`: `device_name` 열 없는 기존 파일 읽기 호환, 새 열 기록

### 8.2 API (기존 `link` fixture)

- `test_phone_link_security.py`: `device_uid` 페어링 병합, 인증 요청마다 `last_seen` 갱신, 차단 후 401
- `test_api_v1_server.py`: **G1 회귀** — `/v1/scan` 종결 후 `_operations.order_id`가 채워짐, `device_name` 스냅샷 기록, 빈 order_id 락 미생성
- `test_phone_link_service.py`: 서버 정지 상태에서 `list_devices()` 반환(G3)

### 8.3 UI 상태 / E2E

- `test_network_management_view.py`: Empty/Loading/Error/Disabled/목록 상태 계산
- `test_work_log_view.py`: 처리 단말 이름 조인
- `tests/e2e_ui/test_network_management_ui.py`: 탭 전환 → 기기 행 표시 → 이름 변경 → 티켓 업무 상세에 반영
- `tests/e2e/`: 스텁 폰 페어링 → 하트비트 → 연결됨 → 60초 시뮬레이션(시간 주입) → 끊김 → 재연결 → 이름 유지 → 재페어링(같은 uid) → 이름 유지
- Android: `flutter test` + 실기기 수동 QA(`docs/qa/QR_CHECKLIST.md`에 항목 추가)

### 8.4 정량 근거 (quantified-change-evidence)

- before: 폰 스캔 건 중 처리 단말 표시율 0%(G1), 기기 구분 가능한 보고 이름 0%(G2)
- after 목표: 표시율 100%, 인증 요청 p95 지연 증가 < 1ms(활동 기록 추가분, pytest 벤치로 측정)

---

## 9. 구현 단계 (독립 커밋 단위)

| Phase | 내용 | 주요 파일 | 선행 |
|-------|------|------|------|
| P0 | **G1 수정**: 스캔 종결 시 `order_id` 기록 + 인덱스 `result_json` 폴백 + 회귀 테스트 | `api_v1_server.py`, `excel_service.py`, `work_log_flet_view.py` | 없음(단독 버그 수정) |
| P1 | 레지스트리 v2 + 마이그레이션 + rename/revoke 보존/`record_activity`/스로틀 저장 | `pairing_service.py` | P0 |
| P2 | `device_presence.py` 순수 함수 + 인증 시 활동 기록 + `device_name` 스냅샷 | 신규, `api_v1_server.py` | P1 |
| P3 | `PhoneLinkService` 레지스트리 상시 소유(G3) + 조회 API | `phone_link_service.py` | P1 |
| P4 | 티켓 업무 처리 단말 이름 조인 + PC(본체) 표시 | `work_log_flet_view.py` | P2 |
| P5 | 네트워크 관리 패널 + 사이드바 4번째 탭 | `network_management_view.py`(신규), `dashboard_flet_view.py` | P3 |
| P6 | Android: 기기 이름 채널 + `device_uid` + 하트비트 | Android 저장소 | P1(계약) |
| P7 | 계약 문서·QR 체크리스트·E2E | `api-v1.md`(양쪽), `QR_CHECKLIST.md`, 테스트 | 전체 |

P0~P5만으로 PC 기능 완성. 폰 업데이트 전에는 스캔/조회 요청 기반 상태와 `android-phone (N)` 순번 이름으로 동작하고, PC에서 이름을 바꾸면 바로 구분 가능.

---

## 10. 리스크와 대응

| 리스크 | 대응 |
|------|------|
| 구 버전 폰 재페어링 시 이름 손실 | 폰 업데이트로 해소, 그 전엔 문서화된 제약 |
| 앱 재설치 시 새 uid | 공식 문서상 의도된 특성. 2단계 "이전 기기 이름 가져오기" |
| PC 재시작 직후 전원 "끊김" | 최대 15초 내 하트비트로 복구 — 의도된 동작 |
| `api_devices.json` 손상 | 원자적 저장 + 손상본 보존 + 빈 상태 시작 |
| 사이드바 함수 5곳 수정 회귀 | 선택 인자 기본값 `None`, 기존 사이드바 계약 테스트(`test_dashboard_control_contract.py`) 통과 확인 |
| `_operations` 열 추가가 기존 xlsx에 미치는 영향 | 헤더 기반 읽기, 끝 열 추가, 기존 파일은 새 행 기록 시 헤더 자동 보강 여부 테스트 |
| 하트비트 배터리 | 포그라운드 한정, 15초 GET 1회(수백 바이트) |

롤백: Phase별 커밋 되돌리기. v2 JSON은 v1 로더가 `token_hash`·`device_name` 키를 못 읽으므로 **롤백 시 `device_name` 키를 v2 레코드에 병기**(저장 시 `device_name = reported_name` 동시 기록)해 구 버전 PC 빌드로도 인증 유지.

---

## 11. 확정 필요 사항 (구현 전 사용자 확인)

1. 연결 판정 임계값 45초(하트비트 15초) 유지 여부
2. 별칭 최대 길이 20자 적정 여부
3. PC 카메라 처리를 "PC(본체)"로 표기하는 문구
4. 1차 구현 범위: P0~P5(PC만) 먼저 vs P6(Android) 포함 일괄
