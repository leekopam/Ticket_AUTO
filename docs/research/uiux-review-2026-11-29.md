# UI/UX 검토 (2026-11-29, undesired-ui-ux + solution)

- 대상: D 시안(`artifacts/uiux/prd-redesign-v2`, PC 1440·모바일 390) + 실제 Electron 앱(1440·1024 창)
- 방법: 헤드리스 캡처(화면 비침범), 첫 진입 데이터 표시 시간 측정, CSS 원인 추적
- 근거 수준: 실행 재현 / 원인 확정(코드) / 가설을 항목마다 표시

## 발견 (우선순위순)

| # | 위치·조건 | 현상 | 사용자 손실 | 근거 | 개선 방향 |
|---|---|---|---|---|---|
| 1 | 주문 검색, 창 폭 1200px 이상 | 목록·상세가 위아래로 쌓이고 오른쪽 절반이 빔 (1024px에서는 오히려 2단) | 넓은 운영 PC에서 상세를 보려면 스크롤, 화면 절반 낭비 | 실행 재현. 원인 확정: `linear-preview.css:76` 2단 규칙이 시안의 왼쪽 칸(상품별 수량)을 전제하는데 앱 주문 화면에는 왼쪽 칸이 없음 | 시안처럼 '남은 굿즈 수량'을 왼쪽 칸으로 옮기거나, 앱 구조에 맞게 2단 규칙 정리 |
| 2 | 주문 검색, 창 폭 약 1024px | 목록 행의 수령 상태 배지가 보이지 않음 | 좁은 창에서 행별 수령 여부를 목록에서 못 봄 | 실행 재현(스크린샷). 원인 가설: `.order-row` 줄바꿈(`flex-wrap`)으로 배지가 둘째 줄로 밀려 잘림 | 배지를 줄바꿈 대상에서 빼고 행 오른쪽 고정 |
| 3 | 티켓 확인, 앱 시작 후 첫 진입 | 약 3.5초 동안 명단 칸이 비고 수령·미수령이 0으로 표시(카메라 목록 조회 대기). 재진입은 0.05초 | '명단 없음·0건'으로 오인 → 명단 재선택 등 불필요한 조작 위험 | 실행 재현(측정 3.45s) | 로딩과 빈 상태를 구분: 숫자 '—', 명단 '불러오는 중'(배치를 아는 영역은 자리표시). 카메라 목록은 명단·집계와 분리해 먼저 그리기 |
| 4 | 연결 화면 | 품질이 '측정 전 · 측정 전'으로 같은 글자 두 번, 휴대폰 이름 검색칸 테두리 없음(입력칸으로 안 보임), 서버·기기 영역은 좁고 품질 영역만 전체 폭 | 입력칸 발견 어려움, 정돈되지 않은 인상 | 해당 기준 위반(입력 단서)·디자인 목표 미달 | 품질 안내 중복 제거, 검색칸 테두리, 섹션 폭 통일 |
| 5 | 설정, 음원 규칙 미선택 | 비활성 빈 편집 폼이 크게 남음, 목록 '사용' 체크와 폼 '이 규칙 활성'이 같은 의미 중복 | 무엇을 해야 하는지 흐림, 같은 상태를 두 곳에서 바꿈 | 디자인 목표 미달 | 첫 규칙 자동 선택(또는 미선택 시 폼 접기), 폼의 활성 체크 제거하고 목록 체크로 일원화 |
| 6 | 시안 ↔ 앱 | 앱에만 있는 요소(스캔 사운드 진행, 남은 굿즈 위치, 새로고침, 실제 출력 모양, 카메라 고급 설정 등)가 시안에 없음 | 시안을 고쳐 앱에 옮기는 작업 흐름에서 차이가 회귀를 만듦(#1이 그 예) | 원인 확정 | 시안 먼저 고치는 흐름을 계속하려면 시안을 앱 현재 구조로 맞추기 |

모바일 시안 전체 캡처에서 하단 탭이 본문 중간에 보이는 것은 고정 요소를 전체 길이로 찍을 때 생기는 캡처 현상이며 결함이 아니다.

## 개선 조사 (solution)

| 주장 | 출처 | 확인 수준 | 현재 적용 |
|---|---|---|---|
| 로딩과 빈 상태는 다른 상태로 다뤄야 하고, 빈 상태 메시지를 로딩 중에 보이지 않는다 | Stripe Apps empty state, UK Gov(SIS) empty state | 검색 요약(본문 일부) | #3에 적용: 첫 진입 0/0 표시가 이 원칙 위반 |
| 배치를 아는 영역은 스피너보다 자리표시(skeleton), 표는 로딩 중에도 높이 유지 | Carbon loading pattern, Guidewire Jutro table states, NN/g skeleton screens | 검색 요약(본문 일부). 스켈레톤이 더 빨라 보인다는 효과는 상충 연구 있음(Viget 2017 요약) | #3: 숫자 '—'와 명단 자리표시 정도의 작은 변경 권장, 화려한 스켈레톤 불필요 |
| 중복 스캔 화면에 '처음 처리 시각'을 보여 진짜 중복과 실수를 가르게 한다 | Ticketing 업체 도움말·블로그(복수) | 검색 요약, 실무 관행 수준 | 적용 완료(수령 시각). 추가 후보: 처리 기기 표시 |
| 소리·진동으로 화면을 보지 않아도 결과 구분 | 체크인 앱 업체 자료 | 검색 요약 | 적용 완료(PC 사운드, Android 진동) |
| 조회 실패 시 스피너를 남기지 말고 재시도 가능한 안내 | 디자인 시스템 패턴 요약 | 검색 요약 | 일부 적용(오류 문구). 재시도 버튼은 미적용 |

미확인: 직원 대상 실제 사용성 관찰 없음, 실기기 해상도(운영 PC)별 확인 없음.

## 출처
- [NN/g Skeleton Screens](https://nngroup.com/articles/skeleton-screens/), [NN/g 영상](https://www.nngroup.com/videos/skeleton-screens-vs-progress-bars-vs-spinners/)
- [Carbon Loading pattern](https://carbondesignsystem.com/patterns/loading-pattern)
- [Stripe Apps empty state](https://docs.stripe.com/stripe-apps/patterns/empty-state.md), [SIS empty state](https://design.sis.gov.uk/components/empty-state), [Guidewire table states](https://docs.guidewire.com/jutro/documentation/10.13/table-states)
- [Webconnex check-in scanners](https://www.webconnex.com/blog/3-things-your-check-in-scanners-need-to-know-how-do-on-the-app), [TryBooking scanning best practice](https://learn.trybooking.com/en/articles/41791-best-practice-for-managing-entry-with-scanning), [Playcode check-in apps 2026](https://playcode.io/blog/best-event-check-in-apps-2026)

## 반영 결과 (2026-11-29)
- 1~5 모두 앱에 반영: 주문 검색 왼쪽 '상품별 수량' 2단(좁은 화면은 목록 먼저), 목록 배지 고정, 첫 진입 '불러오는 중'·'—'(첫 조회 실패 시 안내 후 3초 뒤 재시도), 연결 화면 서버·품질 나란히와 검색칸 테두리·품질 안내 중복 제거, 음원 첫 규칙 자동 선택·편집 칸 활성 체크 제거.
- 6: 시안에 같은 변경을 옮김(README '2026-11-29 앱과 맞춤'). 시안 검사 7종 통과.
