# 상품별 수량 칸 얇게 만들기 연구 (2026-11-29)

## 문제·목표
- 지금 시안의 상품 칸은 231×120px이다(1440 창 기준). 이름 2줄(45px) + 숫자 줄(30px) + 여백으로 구성되고, 접힌 2줄이 248px이다.
- 목표: 칸을 얇게 해서 같은 높이에 더 많은 상품을 보이거나, 같은 상품 수를 더 낮은 높이에 담는다.
- 통과 기준
  - 접힌 영역 높이를 약 100px 이하로(지금 248px).
  - 상품을 서로 구분할 수 있어야 한다. 이름 끝(사이즈·색상 같은 구분 정보)이 잘려 같은 이름처럼 보이면 안 된다.
  - 남은 수량을 한눈에 비교할 수 있어야 한다.
  - 가로 스크롤·툴팁 의존이 없어야 한다(시안 검사 기준).

## 확인한 근거
| 주장 | 출처 | 확인 수준 | 적용 |
|---|---|---|---|
| 촘촘한 밀도(compact)는 데이터가 많은 화면에 맞는다. 모든 화면에 일괄 적용하지 말고, 누르는 요소는 최소 조작 영역을 지킨다 | Material Applying density, MUI Density | 검색 요약 | 상품 칸만 촘촘하게(다른 화면은 유지). 칸은 지금 누르는 요소가 아님 |
| 표 행 높이 단계: 24·32·40·48px. 두 줄 내용은 큰 행에서만 | Carbon Data table style | 검색 요약 | 한 줄 칸 40px, 두 줄이 필요하면 48~64px |
| 숫자는 오른쪽 정렬 + 같은 폭 숫자(tabular)로 해야 비교가 쉽다 | EU Data Visualisation Guide, Alberta Design System | 검색 요약 | 남은 수량은 칸 오른쪽, `tabular-nums` |
| 이름표 왼쪽·값 오른쪽 한 줄 배치는 좁은 공간용. 여러 항목을 비교하려면 표 형태 | ServiceNow label-value inline, Innovaccer key-value, Singapore Design System | 검색 요약 | 한 줄 행 칸 또는 선 없는 표 |
| 자를 때는 구분되는 부분을 남기고, 먼저 줄바꿈한 뒤 줄 수 한도에서 자른다. 상품명처럼 사용자가 입력한 이름은 자르지 말자는 반대 의견도 있다 | PatternFly Truncation, SAP Fiori wrapping, Vend 디자인 글 | 검색 요약 | 접힌 상태는 1줄 말줄임, 펼치면 전체 이름. 이름 끝이 구분 정보인 행사는 실데이터로 확인 필요 |
| 현장 판매(POS) 재고 화면의 칸 모양 기준 | Shopify POS 도움말 | 찾지 못함(기능 설명만 있음) | 근거로 쓰지 않음 |

## 후보
| 후보 | 모양 | 높이(접힘 2줄) | 장점 | 실패 조건 |
|---|---|---|---|---|
| A. 한 줄 행 칸 | `이름(1줄 말줄임) …… 49 / 76` 한 줄, 칸 높이 40px | 약 88px (−65%) | 가장 얇음, 숫자 오른쪽 정렬로 비교 쉬움, 같은 높이에 더 많은 칸 | 이름이 길고 끝에서 구분되는 상품(예: '…티셔츠 / XL'과 '/ L')은 접힌 상태에서 구분이 안 됨 |
| B. 두 줄 얇은 칸 | 이름 1줄 + 숫자 줄, 칸 높이 약 64px | 약 136px (−45%) | 숫자 크게 유지, 이름 공간 넓음 | 여전히 이름 1줄이라 A와 같은 구분 문제. 줄어드는 폭이 작음 |
| C. 선 없는 표형 | 카드 배경·테두리 없이 여러 열의 `이름 …… 수량` 줄, 줄 사이 얇은 구분선, 32~40px | 약 80px (−68%) | 가장 차분하고 비교하기 좋음(표 근거). 카드 상자가 사라져 화면이 덜 복잡 | 열이 많으면 어느 이름에 어느 숫자가 붙는지 헷갈릴 수 있음 → 열 사이 간격 확보 |
| D. 알약형 칩 | `키링 5/20` 칩이 줄줄이 흐름 | 가장 낮음 | 매우 촘촘 | 숫자 위치가 제각각이라 비교가 어려움(오른쪽 정렬 원칙 위반) → **제외** |

## 추천
- **A(한 줄 행 칸)를 기본으로, C(선 없는 표형)를 비교 후보로 시안에 둘 다 만들어 나란히 보기.**
  - 둘 다 접힌 영역이 약 80~90px라 목표(100px 이하)를 만족한다.
  - 남은 수량은 오른쪽 정렬·같은 폭 숫자, '/ 전체'는 작은 회색 글씨로 둔다.
- **이름 잘림 대책**: 접힌 상태는 1줄 말줄임으로 두고, 펼치면 전체 이름으로 줄바꿈한다(지금 펼치기 규칙과 같음). 툴팁에는 기대지 않는다.
- **밀도는 상품 칸에만 적용**한다. 목록·상세·다른 화면 글자 크기는 유지한다(Material: 일괄 적용 금지).
- **나중에 칸을 눌러 목록을 거르는 기능을 넣으면** 칸 높이를 32px 이상으로 유지한다(누르는 영역).

## 검증 방법
- 시안에서 A·C를 1440×900, 1024×680으로 캡처한다. 접힌 높이를 재고, 상품 2·12·30종에서 가로 스크롤과 잘림 겹침을 확인한다.
- 시연 상품명 중 끝부분만 다른 이름(사이즈 등)을 넣어 접힌 상태 구분을 확인한다. 구분이 안 되면 이름 앞부분을 줄이는 표기 규칙(예: 공통 머리말 생략)을 검토한다.
- 시안 검사(selfcheck·audit)에서 새 지적이 없는지 확인한다.

## 남은 불확실성
- 실제 행사 상품명이 어디서 구분되는지(앞·끝)는 행사마다 다르다. 지금 명단 2종(최대 15자)으로는 판단할 수 없다.
- 표형(C)의 열 사이 간격 기준은 찾지 못했다. 시안에서 눈으로 정한다.

## 출처
- [Material Applying density](https://material.io/design/layout/applying-density.html), [MUI Density](https://mui.com/customization/density/)
- [Carbon Data table style](https://carbondesignsystem.com/components/data-table/style)
- [EU Data Visualisation Guide: table scannability](https://data.europa.eu/apps/data-visualisation-guide/table-design-scannability), [Alberta: numbers in a table](https://design.alberta.ca/examples/display-numbers-in-a-table-so-they-can-be-scanned-easily)
- [ServiceNow label value inline](https://horizon.servicenow.com/components/now-label-value-inline), [Innovaccer key value pair](https://design.innovaccer.com/components/keyValuePair/usage/), [Singapore Design System description list](https://designsystem.tech.gov.sg/components/description-list)
- [PatternFly truncation](https://www.patternfly.org/ux-writing/truncation), [SAP Fiori wrapping and truncating](https://www.sap.com/design-system/fiori-design-web/v1-151/foundations/writing-and-wording/ux-writing/wrapping-and-truncating-text), [Vend: never truncate in UI](https://medium.com/we-build-vend/why-you-should-never-truncate-in-ui-2823cca61d5a)
- [Shopify POS inventory management](https://help.shopify.com/en/manual/sell-in-person/shopify-pos/inventory-management)

## 결정 (2026-11-29)
- 시안에서 A안(한 줄 칸, 칸 40px·접힌 높이 88px)과 C안(선 없는 표형, 36px·72px)을 나란히 비교한 뒤 사용자가 **A안**을 선택했다.
- 확인된 한계: 끝부분만 다른 긴 이름은 접힌 상태에서 구분되지 않고, 펼치면 구분된다.
