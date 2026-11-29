# 주문 검색 배치 연구: 상품별 수량 최상단 + 왼쪽 검색·목록 + 오른쪽 고객 상세 (2026-11-29)

## 문제·목표
- 목표 배치(사용자 지정): 상품별 수량을 화면 최상단에 크게, 그 아래 왼쪽은 이름·연락처·주문번호 검색과 목록, 오른쪽은 고른 고객 상세.
- 통과 기준
  - 상품 1종~수십 종, 이름 1~40자 내외에서 잘림·겹침·가로 스크롤 없이 동작.
  - 운영 PC 창(1024~1920px 폭, 높이 680px 이상)에서 검색·목록과 상세가 첫 화면에 보임. 상품 영역이 화면 높이를 다 차지하지 않음.
  - 스캔으로 수량이 바뀌어도 카드가 뛰어다니지 않음(위치 유지).
  - 로딩·빈 상태·조회 실패가 구분됨.

## 현재 상황·제약
- 실제 명단: 주문 81건, 입장권 제외 굿즈 2종(이름 최대 15자). D 시안 예시는 12종, 긴 이름 약 40자. 공연마다 명단 구조가 달라 상품 수를 미리 정할 수 없음.
- 현재 구현: 1200px 이상은 왼쪽 칸에 상품별 수량, 오른쪽에 검색·목록 위·상세 아래. 1200px 미만은 목록 → 상세 → 상품별 수량 순으로 쌓임.
- 데이터: `GET /local/v1/orders`의 `goods_remaining`(남은 수량 > 0만, 많은 순). 스캔·파일 변경 때 `orders.changed`로 다시 읽음.
- Android는 '상품별 수량' 탭이 따로 있어 이번 범위는 PC만.

## 확인한 근거
| 주장 | 출처 | 확인 수준 | 이번 판단에 쓴 부분 |
|---|---|---|---|
| 목록-상세는 넓은 창에서 나란히, 좁은 창에서 한 칸씩. 목록은 고정 폭, 상세는 유연 폭 | Android Canonical layouts, SAP Fiori list-detail | 검색 요약(본문 일부) | 아래 칸 비율: 목록 고정 약 400px, 상세가 남는 폭 사용 |
| 데스크톱에서 가로 스크롤 영역은 잘 발견되지 않고, 화살표가 있어도 놓친다. 중요한 정보는 가로 스크롤 뒤에 두지 않는다 | NN/g Horizontal scrolling, Baymard carousel, Adrian Roselli | 검색 요약 | 상품 카드는 가로 스크롤 띠가 아니라 줄바꿈 격자 |
| 요약 지표는 위 줄, 상세 표는 아래. 요약 카드는 첫 화면에 두되 읽기 어려울 만큼 줄이지 않는다. 카드 수가 많으면 핵심만 | Elastic dashboards, Metabase BI dashboard, PatternFly dashboard | 검색 요약 | 상품 영역 높이 상한 + 접기, 카드 최소 폭 유지 |
| `repeat(auto-fill, minmax(min(100%, X), 1fr))`가 좁은 칸에서도 넘치지 않는 격자. 격자 높이는 항목 수·폭에 따라 달라지므로 높이 상한은 바깥 컨테이너로 | CSS 격자 자료(ishadeed, css-tricks 등) | 검색 요약 | 구현 방식 |
| 카드 수가 많을 때의 '더 보기' 표준 규칙 | 찾지 못함 | — | 아래 접기 방식은 조사자 추론, 시안으로 검증 필요 |

## 후보 비교
| 후보 | 방식 | 장점 | 실패 조건 |
|---|---|---|---|
| A. 가로 스크롤 띠 | 상품 카드를 한 줄로, 넘치면 옆으로 스크롤 | 높이 고정 | 오른쪽 상품을 못 봄(NN/g·Baymard). 마우스 휠로 옆 이동 불편 → **제외** |
| B. 전부 펼친 줄바꿈 격자 | 모든 상품을 여러 줄로 | 단순 | 상품 20종 이상이면 검색·목록이 첫 화면 밖으로 밀림 → 단독 사용 **제외** |
| **C. 줄바꿈 격자 + 높이 상한 + 펼치기 (추천)** | 기본은 최대 2줄, 넘치면 '전체 N종 보기' 버튼으로 펼침 | 상품 수와 무관하게 아래 작업 영역 보장, 모든 상품 접근 가능 | 펼친 상태로 두면 B와 같아짐 → 펼침 상태도 격자 높이 상한(창 높이의 약 40%) + 내부 세로 스크롤 |
| D. 상위 N개 + 나머지 숫자 | 많은 순 6개만, '외 N종' | 가장 조용함 | 적게 남은 상품(곧 소진)이 숨어 확인 못 함 → 보조안 |

## 추천 설계 (C안)
```
┌ 헤더 ─────────────────────────────────────────────┐
│ 상품별 수량   미수령 기준 · 입장권 제외     [전체 12종 보기 ▾] │
│ [키링  남은 5/20 ▮▮▯] [포토카드 2/40] [티셔츠 0/15 소진] ... │  ← 최대 2줄
├ 검색·목록 (고정 약 400px) ─┬ 고객 상세 (남은 폭) ─────────┤
│ 검색 [이름·연락처·주문번호] │ 김하늘  DEMO-001  수령 완료 배지 │
│ [전체][미수령][수령 완료]   │ 연락처·좌석·입장권              │
│ 목록 (세로 스크롤)          │ 추가 구매 상품 · 처리 내역       │
└──────────────────────────┴─────────────────────────────┘
  처리 기록 관리(접기)
```
1. **상품 카드 격자**: `grid-template-columns: repeat(auto-fill, minmax(min(100%, 13em), 1fr))`. 카드는 이름(최대 2줄, 넘치면 말줄임 + 전체 이름은 title), 큰 숫자 '남은 수량', 작은 글씨 '/ 전체'.
2. **높이 상한·펼치기**: 접힌 상태는 2줄까지만 보이게 높이를 자르고, 실제로 넘칠 때만 '전체 N종 보기' 버튼(`aria-expanded`)을 보임. 펼친 상태도 창 높이의 약 40%를 넘으면 영역 안에서 세로 스크롤. 가로 스크롤은 쓰지 않음.
3. **위치 고정**: 스캔 중 남은 수량이 바뀌어도 카드 순서를 바꾸지 않도록 정렬 기준을 '주문 총수량 많은 순'(행사 중 거의 고정)으로. 현재 '남은 수량 많은 순'은 스캔마다 카드가 자리를 바꿀 수 있음.
4. **다 나간 상품도 표시**: 지금은 남은 0개 상품이 목록에서 사라져 격자 모양이 바뀜. 0개는 그 자리에서 '소진'으로 흐리게 남겨 위치를 유지하고, 재고 확인에도 쓰게 함(맨 뒤로 옮기면 3번 자리 고정과 충돌해 시안에서 정정). → API가 `total`(주문 수량)도 내려 주도록 바꿔야 함(`viewmodels/order_rules.goods_remaining`은 이미 합계를 계산하므로 반환 필드만 추가).
5. **아래 두 칸**: 1000px 이상은 목록 고정 폭 + 상세 유연 폭으로 나란히. 그보다 좁으면 목록 → 상세 순으로 쌓음(상품 영역은 계속 위). 목록은 칸 안에서 세로 스크롤해 상세가 화면 밖으로 밀리지 않게.
6. **상태**: 첫 조회 전은 카드 자리에 '—', 명단 없음은 '명단을 선택하면 상품별 수량이 보여요'(빈 상태), 굿즈 없음은 '추가 구매 상품 없음', 조회 실패는 오류 문구 + 다시 읽기.
7. **선택 사항(효과 미확인)**: 상품 카드를 누르면 그 상품을 산 미수령 주문만 목록에 거르는 필터. 현장 요청이 있을 때만.

## 검증 방법·통과 기준
- 시안에서 상품 1·2·12·30종, 이름 5·40자 조합을 1024×680, 1440×900, 1920×1080에서 캡처: 가로 스크롤 0, 카드 겹침·잘림 0, 검색칸과 상세 첫 줄이 첫 화면 안.
- 스캔 시연으로 수량 변경 시 카드 위치가 바뀌지 않는지 확인.
- 키보드: '전체 N종 보기' 버튼 Tab 도달·Enter 펼침, 펼침 상태가 다시 읽기 뒤에도 유지.

## 남은 불확실성
- '2줄 상한'이 현장에 맞는지는 실제 직원 사용 확인 전 미확인(조사자 추론).
- 넓은 모니터(2560px)에서 상품 카드가 너무 길게 늘어나는 문제는 카드 최대 폭으로 막을지 시안에서 결정.

## 출처
- [Android Canonical layouts](https://developer.android.com/develop/ui/compose/layouts/adaptive/canonical-layouts), [SAP Fiori list-detail](https://www.sap.com/design-system/fiori-design-android/v26-4/layouts/list-detail/list-detail-overview)
- [NN/g Horizontal Scrolling](https://www.nngroup.com/articles/horizontal-scrolling/), [Baymard homepage carousel](https://baymard.com/research-articles/homepage-carousel), [Adrian Roselli: Horizontal Scrolling Containers](https://adrianroselli.com/2025/08/horizontal-scrolling-containers-are-not-a-content-strategy.html)
- [Elastic dashboards best practices](https://docs-v3-preview.elastic.dev/elastic/docs-content/pull/6340/explore-analyze/dashboards/dashboards-best-practices.md), [Metabase BI dashboard best practices](https://www.metabase.com/learn/metabase-basics/querying-and-dashboards/dashboards/bi-dashboard-best-practices), [PatternFly dashboard](https://patternfly.org/patterns/dashboard/design-guidelines)
- [ishadeed: CSS grid minmax](https://ishadeed.com/article/css-grid-minmax/)
