# 디자인 기준 통합 문서 — Ticket_AUTO PC(Flet) + Android(Flutter)

> 2026-11-27: PC 새 UI는 Flet 대신 Electron + 시안 HTML로 만든다(`docs/tasks/ui-replacement-plan.md`). 아래 PC(Flet) 절은 전환 완료 전까지 운영 중인 구 앱 기준이며, 구 UI 제거 단계에서 삭제한다.

> 두 플랫폼의 UI/UX 기준 자료를 한곳에 모은 정본 요약. 각 플랫폼의 상세 계획·명세는 아래 "문서 지도"의 원문을 따르고, 이 파일은 공통 언어·토큰 대응·레이아웃 템플릿·컴포넌트 카탈로그만 담는다.

## 0. 문서 지도

| 문서 | 범위 |
|---|---|
| `Ticket_AUTO/docs/work-plan.md` | 기능 명세 F1~F14 · 보안·운영 규칙 정본 |
| `Ticket_AUTO/docs/design/design-baseline.md` | **본 문서** — 양 플랫폼 공통 디자인 기준 |
| `Ticket_AUTO/docs/research/ticket-work-page-uiux.md` | PC 티켓 업무 페이지 레이아웃 조사 |
| `Ticket_AUTO_Android/docs/tasks/android-uiux-plan.md` | 폰 D0~D5 실행 계획·검증 루프 |
| `Ticket_AUTO_Android/docs/tasks/ui-screens.md` | 폰 화면 인벤토리 + 5상태표 (S1~S8) |
| `Ticket_AUTO_Android/docs/research/uiux-ai-workflow-research.md` | AI UI 워크플로우·도구 지도 조사 |

---

## 1. 공통 디자인 언어

### 1.1 색 — ⚠ 미결: 시드 색 불일치

PC 실제 팔레트(코드 기준)와 폰 시드가 다르다. 통일 방향은 사람 결정 필요.

| 역할 | PC(Flet) 실제 값 | 폰(Flutter) |
|---|---|---|
| 주 액센트 | **teal `#39C5BB`** 계열 (`ACCENT_PRIMARY`, dark `#1C8C84`, deep `#145F59`, soft `#E9F8F6`~`#C3ECE7`) | **blue `#2563EB`** 시드 (`kSeedColor`, `app_colors.dart`) — M3 `fromSeed`로 파생 |
| 중성 텍스트/보조 | slate `#0F172A`/`#64748B`/`#94A3B8` | `ColorScheme.onSurface*` 역할 |
| 선택 강조 | `#2563EB` (설정 탭 선택 상태) | 시드 동일 |
| 성공 | ACCENT 계열 재사용 (`ACCENT_PRIMARY_DEEP` on `#E9F8F6`) | `AppStatusColors.success` `#1B7A3D`/`#7AD29B`(dark) |
| 경고 | `#FFE211`/`#FFF8C4`/`#7A6500` | `AppStatusColors.warning` `#92650A`/`#E0B453`(dark) |
| 위험/에러 | `#D80000`/`#FFE0E0` | `scheme.error*` |
| 정보 | `#0000FF`/`#E6EAFF` | `scheme.tertiary*` 계열 |
| 특수 진행 배지 | pink `#FFC0CB`/`#A34B68`, orange `#FFA500`/`#B85D00` | 없음 |

결정 후보: (a) 폰 시드를 teal로 교체해 PC와 통일 — 작업량 작고 브랜드 일치 / (b) 현행 유지 — 폰은 파랑 계열로 이미 골든 승인됨. **판단 전까지는 신규 화면에서 액센트 대비·상태색만 맞추고 브랜드 주조색 결정을 미룬다.**

### 1.2 타이포

| 용도 | 폰 (Pretendard 번들) | PC (시스템 폰트) |
|---|---|---|
| 큰 결과 강조 | headlineSmall 24/B | 제목 28 B |
| 화면·섹션 제목 | titleLarge 20/SB / titleMedium 18/SB | 16 B (패널 제목) |
| 보조 제목·라벨 | titleSmall 16/M | 15 B (주문 정보 창) |
| 본문 | bodyLarge 16 / bodyMedium 14 | 14~15 |
| 보조(타임스탬프 등) | bodySmall 12 | 12 |
| 버튼·배지 | labelLarge 15/SB, labelMedium 13/M | 버튼 기본 |

- 폰은 `assets/fonts/Pretendard-*.otf` 4종 번들(OFL)로 고정 — 시스템 폰트 폴백 없음.
- PC는 `font_family` 미지정 상태(플랫폼 기본). Pretendard를 PC에도 번들하면 양쪽 타이포 통일 가능 — 용량·빌드 영향 검토 필요 (미결).

### 1.3 간격·라운드·터치

폰만 토큰화 완료. PC는 매직넘버 — 신규 작성 시 아래 대응표로 통일 권장.

| 토큰(폰) | 값 | PC 기존 관행 |
|---|---|---|
| `AppSpacing.xxs/xs/sm` | 4/8/12 | margin 8, spacing 8 (주문 검색 패널) |
| `AppSpacing.md/lg` | 16/24 | 패딩 16 (`content_host`), 카드 패딩 |
| `AppSpacing.xl/xxl` | 32/48 | — |
| `AppRadius.sm/md/lg` | 8/12/16 | `RoundedRectangleBorder(radius=8)`, 테이블 host radius 8 |
| `AppTouch.minTarget` | 48 | 없음 (마우스 환경) — 대신 행 높이·버튼 크기 충분히 |

---

## 2. 플랫폼별 구현 기준

### 2.1 Android (Flutter)

- 토큰: `lib/core/theme/` — `app_colors.dart`(시드+`AppStatusColors` ThemeExtension), `app_spacing.dart`, `app_typography.dart`, `app_theme.dart`(light/dark 팩토리, 컴포넌트 기본값 일원화)
- 규칙: 색·간격·라운드 리터럴 금지 → 토큰 경유 (`android-uiux-plan.md` §6)
- 테마: `ThemeMode` 3값(시스템/라이트/다크), `SharedPreferences` 영속화, 앱바 `ThemeModeMenu`
- 상태 규칙: 화면마다 Loading/Success/Empty/Error/Disabled 정의 (`ui-screens.md` 상태표)
- 접근성: 터치 ≥48dp, `meetsGuideline` 테스트(androidTapTarget/labeledTapTarget/textContrast), 스캔 영역 `Semantics` 라벨
- 검증 게이트: `flutter analyze` + `flutter test`(골든 포함) + `scripts/harness/auto_self_test.ps1 -General`

### 2.2 PC (Flet 0.23.2)

- 뷰 지도: `views/dashboard_flet_view.py`(메인 셸+사이드바 탭), `views/scanner_view.py`, `views/settings_flet_view.py`, `views/order_view.py`(레거시 Tk 주문창), `views/phone_link_dialog.py`
- 컬러 상수: 각 뷰 파일 상단(`ACCENT_*`, `STATUS_*`, `DRAWER_*`, `HANDLE_*`) — 중복 선언 존재(dashboard↔settings), 토큰 파일 분리는 미착수
- 금지: `ft.DataTable` — ~200행부터 랙(공식: DataTable2 권장, 신규 의존성은 승인 후). 목록은 **ListView+커스텀 행** (주문 검색 패널 패턴)
- 상태 계산: 뷰 전용 순수 함수 + `*ViewState`/`*RowState` dataclass로 분리 (pytest로 단위 테스트 가능한 구조)
- UI 갱신: `dispatch_*_update`(스레드→UI 디스패치), xlsx 변경은 `watch_excel_changes` mtime 감시 틱 재사용 — 폴링 추가 금지
- 스크린샷/로그에 개인정보(이름·연락처) 남기지 않음 — 테스트는 더미 데이터

---

## 3. 재사용 레이아웃 템플릿

### T1. 스캔+결과 분할 (폰 — 이미 적용됨)

```
AppBar [제목 | 상태확인 | 테마메뉴 | 연결해제]
┌ Expanded(flex 3): Stack[ MobileScanner(전체) + ScanTargetFrame ] ← Semantics 라벨
├ (연결 끊김 시) MaterialBanner + 재시도
└ Expanded(flex 2): 결과 패널 — 배지 → InfoRow 목록 → 주 액션 버튼
```
근거: `pairing_page.dart`, `scan_page.dart`. SafeArea 하단 보호 추가됨.

### T2. 마스터-디테일 (PC 티켓 업무 — 조사 완료)

좌 ListView 목록(45%) + VerticalDivider + 우 상세 패널(55%, 미선택 시 플레이스홀더). 정렬 최신 상단+순번 컬럼, 선택은 order_id 키로 보존. 상세는 `ticket-work-page-uiux.md` 참조.

### T3. 검색 툴바+결과 테이블 (PC — 이미 적용됨)

```
제목행: "주문 검색" + [검색필드][필터드롭다운][건수][검색][가져오기][새로고침]
피드백 텍스트행 (성공/실패 색 분기)
테이블 host: Container(border 1 + radius 8 + clip) → header 행 + ListView(zebra 행)
```
근거: `build_order_search_panel` — 신규 목록 화면은 이 패턴 복제.

### T4. 상태 블록 (공통 개념)

- 폰: `StateMessage`(아이콘 40 + 본문 + 선택적 `onRetry` 버튼) — Empty/Error 공용
- PC: 경고 배너(`_show_dashboard_warning`) + 플레이스홀더 패널 — 동일 역할, 톤 통일 권장

### T5. 설정 드로어 (PC)

우측 슬라이드 드로어 + 외부 핸들(`build_camera_focus_side_handle`) + 창 폭 연동(`resolve_settings_drawer_width`). 신규 패널형 UI는 이 패턴 우선.

---

## 4. 컴포넌트 카탈로그 (이름 대응)

| 개념 | 폰 구현 | PC 대응 |
|---|---|---|
| 상태 배지 | `StatusBadge`(received/pending/cancelled/checkRequired) | 인라인 `Container`+색 상수 (`build_special_rule_progress_section` 배지 패턴) |
| 라벨:값 행 | `InfoRow` | 검색 결과 행 `build_search_result_row_state` |
| 빈/에러 블록 | `StateMessage` | 플레이스홀더 패널 + warning |
| 테마 선택 | `ThemeModeMenu`(앱바 팝업) | 설정 탭(라이트 단일 — PC 다크 미구현) |
| 스캔 조준 | `ScanTargetFrame` | 스캐너 뷰 내부 프레임 |
| 상품 카드 | (S4에서 추가 예정) | `build_buyer_goods_card_controls` — 티켓/일반 분리 표시 |
| 진행/특수규칙 배너 | — | `build_special_rule_progress_sections` |

### T6. 스크롤바 표시 (PC·모바일 공통, 2026-11-27 사용자 결정)

- 페이지(창) 전체 스크롤바는 숨긴다. 휠·키보드·터치 스크롤은 유지한다. HTML 시안은 공통 파일 `artifacts/uiux/prd-redesign-v2/page-scroll.css` 하나로 관리하고 새 페이지도 이 파일을 연결한다.
- 정보 목록 같은 내부 스크롤 영역만 얇은 스크롤바(시안 4px)를 둔다. 스크롤바 자리를 미리 확보하고 끝의 배지·버튼과 간격(시안 8px)을 둬 맞닿지 않게 한다.
- 처리 결과처럼 상태마다 내용이 바뀌는 영역은 높이를 고정하고, 남는 높이는 목록이 채워 그 안에서만 스크롤한다. 글자 200%처럼 넘칠 때만 영역이 숨은 스크롤바로 스크롤되게 해 버튼 접근을 막지 않는다.
- 실제 앱 반영: PC(Electron)는 시안 CSS를 그대로 쓴다. Android는 Flutter의 스크롤 설정으로 같은 의도를 구현하며 CSS 값을 그대로 옮기지 않는다.

### T7. 설명 없이 이해되는 화면 (2026-11-27 사용자 결정)

- 기본 목표: 직원이 안내문을 읽지 않고도 다음 행동과 처리 결과를 안다. 화면 설명 문구는 결함 신호로 보고, 레이블·상태 표시·배치로 의미를 옮긴다.
- 진단·개편 기준은 `undesired-ui-ux` 스킬의 `references/self-explanatory.md`(설명 문구 판정, 인지 워크스루 네 질문)를 따른다.
- 이 프로젝트에서 남겨도 되는 문구: 시안이 가상 데이터임을 알리는 표시, 되돌릴 수 없는 작업(차단·초기화·인증서 재생성)의 확인 문구, 입력 형식. 자동 수령(스캔 즉시 처리) 계약을 설명으로 대신하지 않고 상태 표시로 보인다.

---

## 5. 미결·주의 사항

1. **브랜드 주조색 불일치**(§1.1) — 양쪽 통일 방향 사람 결정 필요
2. PC 폰트 미지정 — Pretendard 번들 여부 미결
3. PC 컬러/간격 리터럴의 토큰화 미착수 — 신규 화면부터 대응표(§1.3)로 작성, 기존 코드 일괄 리팩터링은 별도 승인
4. 폰 S4(수령 처리) 화면은 P0(WebView 실검증) 결과 후 확정 (`ui-screens.md`)
5. Stitch 시안 3종(S1·S3·S4)은 시각 방향 승인용 — 확정 시 토큰 값만 조정해 반영
6. 골든 baseline 승인 = 사람 확인 후 `--update-goldens` (계획서 §4)
