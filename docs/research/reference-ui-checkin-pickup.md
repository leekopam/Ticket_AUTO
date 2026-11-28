# 조사 — 새 클라이언트에 맞는 UX·디자인 레퍼런스 (입장 체크인·현장 수령·관제)

> 작성: 2026-11-28 / 상태: 조사 완료, 적용 미결정
> 대상: PC Electron 다섯 화면(티켓 확인·주문 검색·영수증 편집·연결·설정), Android 다섯 탭(티켓 확인·주문 검색·상품별 수량·연결·설정)
> 한계: 각 앱의 실제 화면은 직접 보지 않았다. 공식 도움말·개발 문서·사례 글 본문과 검색 요약만 근거로 삼았으므로, 화면 미감 판단은 미검증이다.

## 1. 판단 기준 (선택지 비교 전에 정함)

레퍼런스가 쓸모 있으려면 아래 중 둘 이상에 근거를 줘야 한다.

1. **판단 속도**: 스캔 뒤 직원이 화면을 보지 않거나 한 번만 보고 결과(정상·중복·없음·실패)를 구분할 수 있다.
2. **대체 경로**: QR이 안 될 때 다른 방법으로 3단계 안에 처리할 수 있다.
3. **여러 기기**: PC와 휴대폰 여러 대의 처리가 서로 맞고, 누가 처리했는지 남는다.
4. **현장 조건**: 소음·조명·불안정한 네트워크에서도 결과를 놓치지 않는다.
5. **관제 밀도**: PC에서 목록·상세·집계를 한 화면에서 읽을 수 있다.

## 2. 결론

한 제품을 통째로 따르지 않고, 역할별로 나눠 참고한다.

| 역할 | 1순위 레퍼런스 | 이유(기준 번호) |
|---|---|---|
| 스캔 결과 화면 (PC·Android 티켓 확인) | **Luma Express Mode** + **Scandit 현장 스캔 원칙** | 스캔 즉시 처리 + 색 구분 결과 + 아래쪽 최근 스캔 목록(1·3), 시각·소리·진동 동시 피드백(4) |
| 수령 흐름·건수 표시 | **Shopify POS 매장 픽업** | '준비 → 수령 완료' 2단계, 홈 타일에 처리할 건수(5) |
| 대체 경로·실수 복구 | **Peatix 受付**, **美团 门票商家版**, **大麦 麦控** | 이름 목록 수동 체크인, 최근 처리 취소, 전화번호·주문번호 조회(2) |
| PC 관제 화면 틀 | **Linear 2024 개편** (지금 D 시안의 바탕) | 고정 틀(역 L자)과 본문 분리, 잡음 줄인 사이드바·머리줄, LCH 기반 명도 단계(5) |
| 상태·시간 경과 색 | **주방 디스플레이(KDS: NCR Aloha·Epson TrueOrder)** | 기준 시간을 넘긴 건의 색 변화, 완료 후 되돌리기(5) |

지금 클라이언트에 이미 맞는 것이 많다. 새로 들여올 것은 아래 4절의 세 가지가 핵심이다.

## 3. 레퍼런스별 근거

확인 수준: **본문** = 원문 본문을 읽음, **요약** = 검색 결과의 요약만 확인, **미확인** = 접근 실패·자료 없음.

### 3.1 입장 체크인 앱

**Luma** (본문, [help.luma.com/p/check-in](https://help.luma.com/p/check-in))
- 스캔 방식이 두 가지다. Standard는 손님 정보를 열고 확인을 눌러야 하고, Express는 스캔하면 바로 체크인된다.
- Express에는 스캔마다 색으로 구분한 결과와 화면 아래쪽의 최근 스캔 목록이 있다. 큰 행사처럼 속도가 중요할 때 권한다.
- 무효 표는 빨간 'Not Valid'로 보인다. 환불·양도된 표도 무효로 처리한다.
- 주최자가 기본 방식을 정하고 직원이 바꾸지 못하게 잠글 수 있다.
- QR이 없는 손님은 이름·이메일로 명단을 검색해 처리한다.
- Ticket_AUTO와 맞는 점: 지금 Ticket_AUTO의 자동 수령은 Express와 같은 계약이다. 수동 확정 버튼을 더하지 않는다는 현재 원칙과 맞다.

**Tito Check-in** (요약, [help.tito.io check-ins](https://help.tito.io/en/articles/2006183-check-ins), [pro.tito.io 행사 당일 준비](https://pro.tito.io/docs/guides/check-in-day))
- 같은 표를 다시 스캔하면 경고가 뜨고, 경고를 닫으면 다시 체크인할 수도 있다.
- 기기 여러 대가 자동으로 동기화되고, 설정에 '지금 동기화' 버튼이 있다.
- 실제 데이터로만 동작해서, 행사 전에 시험용 체크인 목록을 만들어 연습하라고 안내한다.
- 개인정보 유출 위험 때문에 참석자 명단 인쇄를 권하지 않는다.

**Peatix 受付** (요약, [help-organizer.peatix.com](https://help-organizer.peatix.com/en/support/solutions/articles/44001821823), [受付 가이드 PDF](https://documents.peatix.com/howtousepeatixforo_checkin.pdf))
- QR을 읽으면 바로 체크인되고, 참석자 이름과 표 매수·종류를 보여 준다.
- 이름 목록으로 직접 체크인하는 방법, 기기 여러 대에서 쓰는 보조 모드, 종이 명단으로 받는 방법까지 따로 둔다.

**Eventbrite Organizer** (요약, [Eventbrite 도움말 741083](https://www.eventbrite.com/help/en-us/articles/741083/))
- 이미 체크인된 QR이나 다른 행사의 QR은 오류 메시지로 알린다. 공식 문서에는 결과 색 규칙이 없다(미확인).

**DICE Access** (요약, [App Store](https://apps.apple.com/us/app/dice-access/id1461778861))
- 공식 직원 안내서를 찾지 못했다. 앱 리뷰에 도움말·문제 신고 경로가 없다는 현장 직원 불만이 있다(개별 의견). 반면교사로만 둔다.

### 3.2 결과 색 규칙은 업체마다 다르다 (상충)

| 업체 | 정상 | 이미 스캔됨 | 없는 표·무효 |
|---|---|---|---|
| Showpass | 초록 | 빨강 | 노랑·빨강 |
| 다른 업체 안내서 | 초록 | 빨강·분홍 | 노랑 |
| Withfriends | 초록 | 노랑 | 빨강(잘못 읽힘) |
| Luma | 색 구분(목록 없음) | 문서에 없음 | 빨강 'Not Valid' |

(요약, [Showpass](https://help.showpass.com/hc/en-us/articles/15481094636311), [Withfriends](https://intercom.help/withfriends/en/articles/2532027-scan-barcodes))

해석: 업계 공통 색 규칙은 없다. '정상 = 초록'만 일치한다. 그래서 색만으로 결과를 전달하면 안 되고, 결과 이름과 모양으로도 구분해야 한다. WCAG 1.4.1(색만으로 정보를 전달하지 않음, A등급)도 같은 요구다([W3C Understanding 1.4.1](https://www.w3.org/WAI/WCAG21/Understanding/Use-of-Color.html), 본문 요약 확인).

### 3.3 현장 수령(굿즈·주문 픽업)

**Shopify POS 매장 픽업** (요약, [Shopify 도움말](https://help.shopify.com/en/manual/sell-in-person/shopify-pos/order-management/local-pickup-for-online-orders), [POS UI extensions](https://shopify.dev/docs/apps/build/pos))
- 픽업 주문은 '준비 완료' → '수령 완료' 두 단계로 처리한다.
- 홈 화면 타일이 준비할 주문 수를 보여 주고, 누르면 처리할 주문 목록이 열린다.
- 손님은 주문 확인 메일만 보여 주면 되고, 직원이 POS에서 주문을 확인한다.
- 타일은 상태·빠른 실행·작업 시작용이며, 조건에 따라 비활성에서 활성으로 바뀐다.
- 반례: 바코드가 맞지 않아도 소리가 나지 않아 바쁠 때 오류를 놓친다는 기능 요청이 커뮤니티에 있다([Shopify 커뮤니티](https://community.shopify.com/t/title-feature-request-barcode-mismatch-alert-sound-for-shopify-pos/615106), 개별 요청).

**Weverse Shop 현장 픽업** (본문, [campaigns.weverse.io](https://campaigns.weverse.io/WS28875CYQ?lang=EN))
- 주문마다 QR이 따로 나온다. 여러 주문을 함께 받을 때도 주문별 QR을 각각 보여 줘야 한다.
- 인쇄본이나 스크린샷은 받지 않는다.
- 현장 네트워크가 불안정할 수 있어 QR을 미리 저장하게 한다.
- 직원이 카운터에서 어떻게 확인하는지는 공개돼 있지 않다(미확인).

**일본 공연 물판 앱** (요약, [Mo](https://apps.apple.com/us/app/mo/id1598516513), [UF Goods Order](https://apps.apple.com/jp/app/id1639833029), [Event Orderレジ](https://apps.apple.com/jp/app/id1546035300))
- 사전 주문 후 교환용 QR을 직원에게 보여 주고 상품을 받는 방식이 여럿 있다. 레지 쪽 앱에는 재고 관리와 정리권 발권 같은 공연 전용 기능이 있다.
- 화면 설계 자료는 찾지 못했다.

**중국 검표·사용 처리(核销) 앱** (요약, App Store 설명)
- 美团 门票商家版: 최근 1주일 안의 처리 기록을 취소할 수 있다.
- 大麦 麦控: QR 외에 전화번호·신분증·주문번호로 조회해 처리한다. 평점은 2.8(28개)이다.
- 多会现场: 미리 받은 오프라인 데이터로 네트워크 없이 처리한다.

**중국 개편 사례 — Ticketleap 검표 앱** (본문, [woshipm.com/pd/5296575](https://www.woshipm.com/pd/5296575.html))
- 문제:
  - 스캔 중에 구매 정보를 보려면 흐름을 끊고 화면을 바꿔야 했다.
  - 표 종류가 작게 보여 빨리 판단하기 어려웠다.
  - 스캔·이름 조회·현장 판매의 결과 형식이 제각각이었다.
- 개편:
  - 결과에는 상태·표 종류·입장 시각·이름만 남기고, 표 종류를 가장 크게 표시했다.
  - 세 가지 입장 방법의 결과 형식을 하나로 통일했다.
  - 처리 완료 수를 더 잘 보이게 했다.

### 3.4 스캔 조작 지침과 연구

**Scandit — 현장 대량 스캔 UX** (본문, [Scanning at Scale, 2023-09-11](https://www.scandit.com/blog/scanning-at-scale-ux-insights/))
- 원칙 세 가지:
  - 크고 누르기 쉬운 영역을 둔다. 하루 수백 번 켜기 때문에 작은 아이콘이면 안 된다.
  - 조준을 돕는다. 스캔이 켜져 있는지, 얼마나 떨어져서 비출지 알 수 있어야 한다.
  - 피드백은 놓칠 수 없게, 시각·소리·진동으로 동시에 준다.
- 피드백과 카메라 닫힘 사이에 150ms를 두자 '너무 빨라서 불안하다'는 느낌이 '제대로 찍혔다'로 바뀌었다는 사례가 있다.
- 노트북 앞에서 상상한 조작은 현장에서 잘 안 쓰이므로, 실제 작업 환경을 관찰하라고 한다.
- 주의: 자사 제품(SparkScan) 홍보 글이다. 사용성 문서 원문(docs.scandit.com)은 404로 접근하지 못했다.

**Material Design 2 — 바코드 스캔 패턴** (요약, [m2.material.io](https://m2.material.io/design/machine-learning/barcode-scanning.html), 베타 표기)
- 바코드를 찾으면 카메라를 멈춰 두 번째 코드를 막고, 조회가 필요하면 로딩 상태를 보여 준다.
- 너무 작게 보이면 '더 가까이'를 프레임과 안내로 알린다.
- M2 문서라 현재 M3 지침과 다를 수 있다.

**연구 근거 — 피드백 방식** (요약)
- 손에 드는 스캐너 피드백 4조건 비교([Inderscience, Beckham 외](https://www.inderscience.com/filter.php?aid=105374)): 시각·소리·진동을 함께 줬을 때 작업이 가장 빨랐다. 다만 네 조건 사이의 작업자 성과 차이는 통계적으로 유의하지 않았다.
- 창고 관리 시스템 학위논문([Utrecht](https://studenttheses.uu.nl/handle/20.500.12932/46062)): 단순 비프음보다 다듬은 소리가 체감 부담과 짜증을 줄였다(학생 논문).
- 해석: 여러 감각 피드백은 손해가 없고 체감을 개선하지만, 처리 정확도를 크게 올린다는 근거는 약하다. 우선순위는 '결과를 놓치지 않게'에 둔다.

### 3.5 PC 관제 화면

**Linear 2024 UI 개편** (요약, [Linear 블로그](https://linear.app/now/how-we-redesigned-the-linear-ui), [변경 기록 2024-03-20](https://linear.app/changelog/2024-03-20-new-linear-ui))
- 앱 전체를 감싸는 역 L자 틀(사이드바+머리줄)을 정리해 본문이 돋보이게 했다. 내비게이션 구조 자체는 사용 방식이 바뀔 위험 때문에 건드리지 않았다.
- 테마를 HSL 대신 LCH로 만들어 배경·패널·대화상자의 명도 단계를 사람 눈에 고르게 맞췄다. 기준색·강조색·대비 세 값으로 테마를 만들고, 대비 값으로 고대비 테마를 낸다.
- 지금 D 시안이 이미 Linear 방향이라 바꿀 필요는 없다. 가져올 것은 대비 값 하나로 고대비 테마를 내는 방식 정도다.

**표·목록-상세** (요약, [NN/g Data Tables](https://nngroup.com/articles/data-tables), [Apple HIG lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables))
- 표가 지원할 일은 네 가지다: 조건에 맞는 행 찾기, 비교, 한 행 보기·수정, 행에 작업 실행.
- 목록에는 제목만 두고 고른 항목의 내용은 상세 영역에 보여 행을 짧게 유지한다. 지금 주문 검색 화면의 목록+상세 구조와 같다.
- NN/g 원문은 직접 읽지 못했다(요약만).

**주방 디스플레이(KDS)** (요약, [NCR Aloha](https://docs.ncrvoyix.com/restaurant/aloha-cloud/using/using_the_kitchen_display_system), [Epson TrueOrder 타이머](https://files.support.epson.com/pdf/pos/kds/111-56-qum-013_r3.40_trueorder_kds_order_timers-quick_user_manual.pdf), [Oracle KDS](https://docs.oracle.com/cd/E76065_01/doc.29/e69878/t_kds_display_and_bump_bar.htm))
- 새 주문은 파랑, 기준 시간을 넘기면 노랑처럼 경과 시간에 따라 색이 바뀐다. 기준 시간은 화면마다 설정한다.
- 완료 처리(bump)한 주문을 되돌릴 수 있다.
- 손님용 화면은 '준비 중'과 '준비 완료' 두 칸으로 나눈다.
- Square KDS 자료는 찾지 못했다.

## 4. 지금 클라이언트와 대조

코드로 확인한 현재 상태(2026-11-28, PC `desktop/renderer/screens/scan.js`, Android `lib/state/app_controller.dart`).

| 항목 | 레퍼런스 근거 | 현재 | 판정 |
|---|---|---|---|
| 스캔 즉시 자동 처리 | Luma Express, Peatix | PC·Android 모두 자동 수령 | 유지 |
| QR 대체 경로 | Luma·Peatix·大麦 | 주문 검색(이름·연락처 숫자 검색) | 유지 |
| 처리 기기 기록 | Tito·업계 비교 글 | 처리 내역에 기기 이름 | 유지 |
| 결과 상태 구분 | 3.2 상충 + WCAG 1.4.1 | Android: 진행·성공·이미 처리·실패·확인 필요 5종. **PC 결과 배지: '수령 완료'·'처리 중' 2종뿐**. 백엔드 `scan.result`(`backend/app.py` `on_order`)는 주문 정보와 `received` 값만 보내고, 중복·실패 같은 결과는 `runtime.state` 안내 문구(글자)로만 온다(코드 확인) | **보완 후보 1** |
| 최근 처리 목록 | Luma Express 아래쪽 목록 | PC·Android 티켓 확인 화면에 없음(주문 검색 탭에서만) | **보완 후보 2** |
| 여러 감각 피드백 | Scandit, 연구 3.4 | PC: 스캔 성공음 있음. Android: 진동 코드 없음 | **보완 후보 3** (Android 진동) |
| 처리 취소(되돌리기) | 美团, KDS 되돌리기 | 없음. 위치폼 수령이 외부 기록이라 되돌리기 비용이 큼 | 도입 안 함(외부 계약 필요, 범위 밖) |
| 오프라인 처리 | 多会现场, Weverse | 휴대폰은 PC LAN 서버 필요, 위치폼은 인터넷 필요 | 도입 안 함(수령 확정이 위치폼 응답에 묶임) |
| 시간 경과 색 | KDS | 해당 없음(줄 세우는 주문 대기열이 아님) | 제외 |
| 처리할 건수 타일 | Shopify POS | Android 상품별 수량 탭, PC 수령 현황 숫자 | 유지 |

## 5. 추천 (최소 변경 순)

1. **PC 결과 배지를 Android의 상태 구분과 맞춘다** (보완 후보 1). '수령 완료·이미 처리됨·주문 없음·실패·확인 필요'를 글자와 모양(아이콘·테두리)으로 함께 구분하고, 색은 보조로만 쓴다. 지금 백엔드는 결과 종류를 글자 안내로만 보내므로, `scan.result`에 결과 종류 값(예: `outcome`)을 하나 더하고 화면이 그 값으로 배지를 그리게 해야 한다. 안내 문구를 화면에서 해석해 상태를 짐작하는 방식은 쓰지 않는다(문구가 바뀌면 깨짐).
2. **티켓 확인 화면 아래쪽에 최근 처리 3~5건**을 보여 준다 (보완 후보 2). 줄이 길 때 직원이 '방금 그 손님 됐나?'를 다른 탭으로 가지 않고 확인할 수 있다. 데이터는 이미 있는 처리 내역 API를 그대로 쓴다.
3. **Android 결과에 진동을 붙인다** (보완 후보 3). 성공은 짧게 한 번, 중복·실패는 다른 패턴으로. Flutter 기본 `HapticFeedback`으로 충분하며 새 의존성이 필요 없다.

세 가지 모두 시안(k-style `max`)에 상태를 더해 먼저 보고, 맞으면 구현한다.

## 6. 하지 않을 것과 이유

- **수동 확정 단계(Luma Standard 방식)**: 현재 자동 수령 계약과 충돌하고, 대기 줄을 늘린다.
- **오프라인 처리·처리 취소**: 수령 확정이 외부 위치폼 응답에 묶여 있어, 화면만으로는 안전하게 만들 수 없다.
- **특정 업체 색 규칙 그대로 따르기**: 업계 공통 규칙이 없으므로(3.2), 지금 토큰의 성공·경고·오류 색을 유지하고 글자·모양을 함께 쓴다.

## 7. 남은 불확실성과 다음 확인

- **화면 미감**: 이번 조사는 문서 근거라 '예쁜가'는 판단하지 않았다. Luma·Shopify POS·Peatix 앱 화면을 직접 캡처해 비교하거나, 위 추천 세 가지를 시안으로 만들어 실물로 비교해야 한다.
- **PC 결과 상태**: 보완 후보 1은 `scan.js`·`backend/app.py` 코드로 확인했다. 실제 중복·실패 때 직원이 안내 문구만으로 충분히 구분하는지는 리허설 5·6번에서 관찰한다.
- **미탐색**: 러시아·인도권 자료, Square KDS, Dice 공식 문서, NN/g 원문 본문은 확인하지 못했다.
- **연구 근거의 한계**: 피드백 연구는 창고·유통 환경이고 표본이 작다. 공연 카운터에서 같은 결과가 나온다는 근거는 없다.
