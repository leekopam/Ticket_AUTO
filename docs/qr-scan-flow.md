# QR 스캔 검증 흐름

```mermaid
flowchart TD
    A[카메라 프레임 입력] --> B[ScannerView._decode_qr]
    B -->|QR 없음| A
    B -->|QR 문자열 감지| C[Application._process_qr]

    C --> D{http/https URL인가?}
    D -->|아니오| E[오류: 유효한 QR URL이 아님]
    D -->|예| F{Witchform QR 접두사인가?}

    F -->|아니오| G[오류: 유효한 Witchform QR이 아님]
    F -->|예| H[QR 리다이렉트 확인]

    H --> I[ApiService.parse_qr_redirect]
    I --> J{주문 상세 경로인가?}
    J -->|로그인 경로| K[로그인 필요/재시도]
    J -->|다른 경로| L[오류: 주문 상세 경로 아님]
    J -->|/w/myform/sellForm-history-detail| M[주문번호 추출]

    M --> N[ApiService._extract_order_number]
    N --> O{주문번호 패턴 확인}
    O -->|전체 주문번호| P[예: WFLM..._69D...]
    O -->|uuid + 경로끝| Q[예: uuid_lastPart]
    O -->|idx + 경로끝| R[예: idx_lastPart]
    O -->|추출 실패| S[오류: 주문번호 없음]

    P --> T[엑셀 주문번호 조회]
    Q --> T
    R --> T
    T --> U{엑셀 주문번호와 일치?}
    U -->|아니오| V[오류: 주문번호를 찾을 수 없음]
    U -->|예| W[주문 표시/수령확인/영수증 처리]
```

핵심: QR 자체보다, Witchform 주문 상세 URL에서 추출한 주문번호가 엑셀 주문번호와 일치하는지가 최종 검증 기준이다.
