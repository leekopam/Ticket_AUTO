# 조사 — 티켓 업무 페이지 UI/UX·레이아웃 (처리 내역 master-detail)

> 목적: 사이드바에 `티켓 확인 | 티켓 업무 | 영수증 양식` 구조로 들어갈 신규 탭의 UI/UX·편의성·레이아웃 조사 결과.
> 요구: QR 스캔 처리된 사람을 처리 순서대로 표로 나열 → 행 선택 시 주문자 정보·전달 상품·티켓 종류 확인.
> 필수 표시: 이름, 연락처, 처리시간, 티켓 종류, 전달 상품(종류·수량).

---

## 1. 데이터 소스 (프로젝트 내부 확인 사실)

| 필요 데이터 | 근거 | 비고 |
|---|---|---|
| 처리 건 목록·순서·결과 | `ExcelService.list_operations(limit=500)` — `_operations` 시트 | 컬럼: request_id, order_id, action, device_id, state, result_json, created_at, updated_at. 오래된 순 반환 |
| 주문자 정보·상품 | `ExcelService.find_order(order_number)` → `Order`(name, phone, seat, goods, received_at, order_status) | operations.order_id → 주문 시트 조인 |
| 처리시각 | `_operations.updated_at` (PC 시각 — work-plan §7.5 서버 시각 원칙) 또는 주문 시트 `수령확인`/`처리시간` 컬럼 | 표 시각은 서버 기준 사용 |
| 티켓/일반상품 분리 | `split_order_goods(order.goods, ticket_names)` — `dashboard_flet_view.py:237` | 상품 문자열은 `"이름 x수량"` 포맷, `rsplit(" x",1)` 파싱 패턴이 이미 존재 (`order_view.py:153`) |
| 처리 주체 | `_operations.device_id` | 어떤 폰/단말이 처리했는지 표시 가능 — 다단말 운영 시 감사에 유용 |
| 자동 갱신 트리거 | 기존 `watch_excel_changes` mtime 감시 스레드 (`dashboard_flet_view.py:1522`) + `process_search_refresh_watch_tick` | xlsx 쓰기(처리 발생) → mtime 변화 → 목록 갱신. 별도 폴링 불필요 |

주의: `list_operations`는 `load_workbook(read_only=True)`라 Excel 파일 잠금과 무관하게 읽기 안전. 실패·잠금 시 빈 리스트 반환 → UI는 "읽기 실패"와 "0건"을 구분할 수 없으므로 경고 문구는 "내역을 불러오지 못했을 수 있습니다" 식으로.

## 2. 구현 수단 — DataTable 금지, 기존 ListView 패턴 재사용

| 후보 | 근거 | 판단 |
|---|---|---|
| `ft.DataTable` | StackOverflow·GitHub 이슈: Flet DataTable은 ~200행부터 랙, 수천 행은 프리즈 (flet-dev/flet#5374, #5941). 행 선택은 내장 지원 | 행사 현장 수백~수천 건 가능 → **기각** |
| `flet-datatable2` 확장 | 공식 문서가 대용량·sticky header용으로 안내하나 새 의존성 추가 (E8 위반) | 기각 — 필요 시 재검토 |
| **ListView + 커스텀 행 (기존 패턴)** | 주문 검색 탭이 이미 이 방식(`search_result_list` ListView, `build_search_result_row_state` zebra, `resolve_preserved_order_selection` 선택 보존) | **채택** — 컨벤션 일치·의존성 0·성능 검증됨 |

행 선택: 행 컨테이너 `on_click` + 선택 행 배경색(기존 ACCENT 계열) — `resolve_preserved_order_selection`과 동일하게 order_id 키로 선택 상태를 보존해 갱신 시 선택이 날아가지 않게 한다.

## 3. 레이아웃 — side-by-side master-detail (좌 목록 / 우 상세)

공식 패턴 근거: Microsoft list/details(side-by-side split view), Android canonical list-detail, uxpatternsguide master-detail — 넓은 창은 목록+상세 동시, 선택 항목은 안정 ID로 동기화, 미선택 시 상세는 플레이스홀더. 대시보드는 창이 넓으므로 side-by-side 고정이 맞다.

```
┌──────────────────────────────────────────────────────────┐
│ 티켓 업무   처리 N건 · 확인필요 N건 · 실패 N건   [새로고침] │
│ [필터: 전체|성공|확인필요|실패]                              │
├───────────────────────┬──────────────────────────────────┤
│ 처리 목록 (좌, ~45%)   │ 선택 건 상세 (우, ~55%)            │
│ ┌───────────────────┐ │ ┌──────────────────────────────┐ │
│ │#  이름 연락처 시각  │ │ │ 주문자 정보                    │ │
│ │  티켓·상품 요약     │ │ │  이름 / 연락처 / 좌석           │ │
│ ├───────────────────┤ │ │ 처리 내역                      │ │
│ │  ...              │ │ │  시각 / 단말 / 결과 배지        │ │
│ └───────────────────┘ │ │ 전달 상품 (종류·수량 카드)       │ │
│                       │ │ 티켓 (종류·수량 카드)           │ │
│                       │ └──────────────────────────────┘ │
└───────────────────────┴──────────────────────────────────┘
```

- 좌/우 비율 45:55 내외, `ft.VerticalDivider`로 분리. 상세 패널은 상단 고정 + 내용만 스크롤.
- 미선택 시 우측은 "목록에서 주문을 선택하세요" 플레이스홀더(공식 패턴의 empty detail placeholder).
- 상세 패널 시각 언어는 기존 `build_buyer_goods_card_controls`(구매자 패널 상품 카드) 재사용 — 화면 간 일관성.

## 4. 정렬·실시간 갱신 UX

- **정렬: 최신 건 상단(newest-first) 권장.** 실제 운영 제품군(Queek "newest on top", Fleksa live orders, Supaorder)이 모두 최신 우선 — "방금 처리한 사람" 확인이 이 페이지의 주 작업이라 맨 위에 있어야 한다. `list_operations`는 오래된 순 반환이므로 역순 렌더.
- "처리된 순서대로" 요구는 **순번 컬럼(`#`, 처리 순 번호)** 으로 해결 — 시각 순서와 처리 순서를 모두 읽을 수 있다.
- 새 건 삽입 시: 목록 맨 위에 추가 + 선택·스크롤 위치 보존(공식 패턴: preserve list/scroll/selection). 사용자가 목록을 보는 중에도 행이 밀리지 않게 한다. 자동 스크롤 금지 — 현장에서 스크롤이 자기 멋대로 움직이면 선택 실수 유발.
- 갱신은 기존 mtime watcher 틱에 탑승. 폴링 타이머 추가 금지.
- 신규 건 시각 피드백은 선택 사항 — 헤더 건수 배지가 바뀌는 것만으로도 충분. 깜빡임 애니메이션은 추가 승인 후(기존 "렌더링 깜빡임 방지" 관행 존재).

## 5. 행·컬럼 구성

필수 5종을 표 한 줄에 다 넣으면 상품이 넘친다 → **표=요약, 상세=전체**로 분리 (live-order 제품군도 표엔 요약만 두고 상세에 품목 전체를 둠).

- **행(좌)**: 순번 / 이름 / 연락처 / 처리시각(HH:MM:SS) / 결과 배지(성공·확인필요·실패) / 요약 1줄 `티켓 2종 · 상품 3종`
- **상세(우)**: 이름·연락처·좌석·주문번호, 처리시각+device_id+결과, 전달 상품 전체 목록(이름 x수량 카드), 티켓 전체 목록
- 연락처 마스킹 없음 — API 응답 마스킹은 폰 대외용이고, 이 화면은 PC 운영자 화면이라 원문 표시. 다만 스크린샷·로그에 개인정보 남기지 않는 기존 규칙 유지.

## 6. 상태 완전성 (uiux 규칙 필수 상태)

| 상태 | 표현 |
|---|---|
| Empty | "아직 처리된 주문이 없습니다" 플레이스홀더 + 아이콘 |
| Loading | 탭 진입 시 1회 스켈레톤/스피너 (xlsx 읽기는 수십 ms라 거의 안 보임) |
| Error | `_operations` 읽기 실패 시 "내역을 불러오지 못했습니다" + 새로고침 버튼 (빈 목록과 구분 문구 필요 — 서비스가 실패도 빈 리스트로 삼키므로 파일 존재 여부 등으로 판별 로직 추가 권장) |
| Disabled | xlsx 미로드 시 탭 자체는 열리되 내용은 안내 문구 |
| 필터 결과 0건 | "해당 상태의 처리 건이 없습니다" |

## 7. 부가 편의성 (채택 권장 순)

1. **필터칩**: 전체/성공(succeeded, already_processed)/확인필요(needs_reconciliation)/실패(failed·rejected) — 헤더 건수와 연동
2. **행 내 검색**: 이름·연락처 뒷자리로 목록 내 필터 — "아까 그 사람 다시 확인" 시나리오
3. **수동 새로고침 버튼**: watcher 실패 대비
4. **device_id 표시**: 상세 패널에 처리 단말 표시 — 다단말 동시 운영 시 "누가 처리했나" 추적
5. (보류) 영수증 재출력 버튼 — 출력 실패 복구 경로가 따로 있으면 필요 시 추가. 범위 확장이므로 1차에서 제외 권장

## 8. 제외·주의

- 목록에서 수령 상태 변경/취소 기능 제공 금지 — 조회 전용 페이지로 유지 (조작 경로는 티켓 확인 탭 단일화가 안전)
- 대용량: `list_operations(limit=500)` 내장 상한 존재. 초과 구간이 필요하면 페이지네이션보다 "최근 500건" 명시로 충분 (행사 1일 처리량 내)
- Excel로 data.xlsx를 열어둔 채 조회는 안전(read_only) — §6.5 운영 규칙과 충돌 없음
- 창 크기 resize 시 기존 `on_window_event` 경로에 훅 — 기존 검색 테이블과 동일하게 높이 재조정 필요

## 9. 구현 매핑 요약 (다른 세션 참고용)

| 항목 | 재사용/근거 |
|---|---|
| 탭 추가 | `dashboard_flet_view.py:2513` sidebar 버튼 + `active_tab` 분기 + `sidebar_tab_hover_state`에 키 추가 |
| 행 상태 계산 | `build_search_result_row_state` 패턴 복제 (순수 함수 + dataclass state) |
| 선택 보존 | `resolve_preserved_order_selection` 로직 order_id 키로 재사용 |
| 갱신 | `watch_excel_changes` 틱에서 티켓 업무 탭도 갱신 대상에 포함 |
| 상세 카드 | `build_buyer_goods_card_controls` 스타일 재사용 |
| 데이터 | `list_operations()` → `find_order()` 조인, ticket_names는 `load_ticket_product_names` |
| 테스트 | 기존 tests 패턴 — 행 상태/필터/순번 계산은 순수 함수로 분리해 단위 테스트 |
