# 폰 페어링 "연결시간 초과" — 원인 분석과 작업계획서

> 작성일: 2026-10-08 / 상태: 구현 완료(2026-10-08, a58b8ca·08d0fbf). 단계 1~3 반영: 서빙 주소 정렬·`alt_addrs` 광고(PC), 후보 주소 순차 재시도(Android `app_controller.dart`), 패키징 게이트 광고 주소 검사. 단계 5 현장 체크리스트는 `docs/tasks/network-security-review.md` 6절 미검증 항목으로 남음
> 트리거: 패키징 exe 기동 후 디버깅 폰에서 페어링 시 "서버 응답 시간이 초과" — 재발 문제

---

## 1. 문제 정의와 재현 증거

### 1.1 증상

- PC 클라이언트(패키징 exe 또는 소스 실행)에서 LAN 서버 기동 → 폰으로 연결 QR 스캔 → **연결시간 초과**로 페어링 실패
- 소스 실행으로는 과거에 성공한 적이 있어 "다시 발생"으로 인식됨 — 어댑터 열거 순서가 재부팅/WSL 기동 때마다 바뀌므로 **간헐적으로 성공·실패가 갈리는** 전형적 다중 어댑터 버그

### 1.2 실측 증거 (이 PC, 2026-10-08)

```text
socket.getaddrinfo("DESKTOP-7UOQ782", AF_INET)
  → ['172.27.208.1', '192.168.31.233']        # ips[0] = WSL 가상 어댑터
Get-NetIPAddress
  → vEthernet (WSL (Hyper-V firewall)) = 172.27.208.1
    이더넷                               = 192.168.31.233  # 실제 LAN
Get-NetConnectionProfile
  → 이더넷: IPv4Connectivity=Internet (Public)
    (WSL 어댑터는 프로필 자체가 없음 — 외부 도달 불가 망)
```

- 패키징 게이트 실행 로그에서도 동일 재현: LAN 기동 주소가 `https://172.27.208.1:11924`로 광고됨
- Android 클라이언트는 `connectTimeout 4초`(`ticket_auto_client.dart:95`) — 172.27.x 대역은 폰에서 도달 불가라 SYN이 블랙홀 → `TIMEOUT` → "서버 응답 시간이 초과"

### 1.3 제외된 원인 (이 PC 기준)

| 후보 | 확인 결과 |
|---|---|
| Windows 방화벽 | 규칙 존재: `ticket_auto_flat` Inbound/Allow/Public ×2 — 현재 네트워크가 Public 프로필이라 적용됨. **이번 장애의 원인 아님** (단, 다른 프로필/새 바이너리 경로에서는 재발 가능 — §6.3) |
| 서버 바인딩 | `create_server(host="0.0.0.0")` — 전 어댑터 수신, 실제 LAN IP로는 도달 가능 |
| 인증서/핀 | cert SAN에 `detect_lan_ips()` 전체가 들어가므로 어느 IP로 접속해도 핀 검증 통과 — 원인 아님 |
| AP 격리 | 실기기 검증(10/7)에서 같은 /24로 페어링 성공 — 환경 변수지만 이번 원인 아님 |

**결론: `PhoneLinkService.start()`의 `ips[0]` 임의 선택이 유일 원인.** QR에 폰이 도달할 수 없는 가상 어댑터 주소가 실림.

---

## 2. 구조 분석 (코드 대조)

```text
[PC]
PhoneLinkService.start()
  → create_server(host="0.0.0.0")          # 전 어댑터 수신 — 문제없음
  → detect_lan_ips()                        # getaddrinfo 전체 IPv4, 순서 무작위
      (폴백: UDP connect → 기본 출발 NIC)
  → addr = f"https://{ips[0]}:{port}"       # ★ 임의 순서 첫 항목 — 버그 지점
  → build_pairing_qr_payload(addr, ...)     # {"v":1,"addr":단일주소,...} — 후보 없음
  → QR 표시

[Android]
QR payload.addr (단일)
  → TicketAutoClient(addr, connectTimeout=4s)
  → /v1/pair ... 도달 불가 시 TIMEOUT
```

- **`services/network_path_service.py`(미커밋 WIP)** — 네트워크 관리 탭용으로 이미 완성된 원시 기능: `choose_serving_ip(ips)`가 정확히 이 문제의 해법 (핫스팟 > Internet 프로필 어댑터 > 비가상 어댑터 > 폴백), `tests/test_network_path_service.py` 211줄에 이 PC 시나리오(`192.168.31.233` 선택) 테스트까지 존재. **배선만 안 된 상태.**

---

## 3. 업계 조사 — 개발자들이 같은 문제를 해결한 방식

| 제품/출처 | 방식 | 시사점 |
|---|---|---|
| enkisoftware devlog | 동일 버그 경험담: VirtualBox 가상 어댑터로 광고해 클라이언트 도달 실패 → **모든 인터페이스 각각에 공지**로 해결 | 가상 어댑터 오선택은 LAN 서버의 고전적 버그 |
| Syncthing local discovery | announce 패킷에 `repeated string addresses`(주소 리스트) + 멀티호밍 시 **인터페이스별로 각각 공지** + `filterUndialableLocal`로 도달 불가 주소 제거 | 다중 후보 + 필터링이 프로덕션 표준 |
| KDE Connect | UDP 브로드캐스트 identity(tcpPort 필드) — 주소 선택 자체를 생략 | 검색 기반이면 우리 QR 흐름엔 과도함 |
| LocalSend 문서 | LAN 앱 실패 원인 1순위로 **방화벽 + AP 격리** 명시 | 환경 체크리스트는 배포 문서에 필요 |
| Minecraft LAN discovery 사례 | 가상 어댑터가 인터페이스 메트릭을 잡아 잘못된 인터페이스 바인드 | 어댑터 순서·메트릭 의존은 근본적으로 취약 |
| 업계 공통 기법 | **UDP connect() 트릭**으로 기본 라우트 인터페이스 IP 획득(실제 전송 없음) — `cert_service.py` 폴백에 이미 존재 | 기본 선택지로 충분한 경우 많음 |

**종합**: QR 기반 흐름에는 두 가지 조합이 표준 — ① 주소 선택을 **결정론적으로**(업링크 어댑터 우선 + 가상 어댑터 제외) ② **후보 주소 리스트**를 실어 클라이언트가 순차 시도. 둘 다 우리 코드베이스에 재료가 있음.

---

## 4. 선택한 해법

### 채택 (단계 1·2 — 근본 수정, 소규모)

`phone_link_service.start()`의 `ips[0]` → `choose_serving_ip(ips)` 배선.
- 이미 구현·테스트 완료된 자산 재사용 — 수정은 사실상 1줄 + import
- 우선순위: Windows 모바일 핫스팟(192.168.137.x) > `IPv4Connectivity=Internet` 어댑터 > 비가상 어댑터 > `ips[0]` 폴백
- PowerShell 스냅샷 실패 시에도 `ips[0]` 폴백이라 현재보다 나쁘지 않음

### 채택 (단계 3 — 잔여 케이스 보강, 중간 규모)

QR 페이로드에 `alt_addrs: [addr2, ...]` 추가 + Android가 `addr` 실패 시 후보 순회.
- 근거: Syncthing의 repeated addresses 패턴. 핫스팟 우선 선택이 틀린 케이스(폰이 공유기에 있고 PC 핫스팟도 켜져 있는 환경)를 커버
- 계약 호환: `v:1` 페이로드에 선택 필드 추가 — 구형 앱은 `addr`만 읽으므로 하위호환 유지
- Android 변경: payload 파싱(`models.dart`) + `startPairing` 후보 순회 + 실패 메시지에 시도 주소 표기

### 보류 (도입 불필요 — 근거 부족)

- mDNS/UDP 브로드캐스트 자동 검색(KDE Connect식): QR 흐름을 재설계해야 하고 현재 문제로 정당화되지 않음
- 인터페이스 메트릭 수정·가상 어댑터 비활성화: 환경 우회책이지 제품 수정이 아님 (단기 회피책으로만 문서화)

---

## 5. 단계별 작업계획

### 단계 0 — 즉시 회피책 (코드 수정 없음, 사용자용)

- `vEthernet (WSL)` 어댑터 임시 비활성화 → `ips[0]`이 실제 LAN이 됨 → 즉시 페어링 가능
- 검증: 폰에서 `https://192.168.31.233:<port>` 접속 시 TLS 핸드셰이크 성립 확인

### 단계 1 — 근본 수정: 서빙 주소 선택 배선

- `phone_link_service.py`: `from services.network_path_service import choose_serving_ip`, `addr = f"https://{choose_serving_ip(ips)}:{self._port}"`
- `choose_serving_ip`가 `""`를 반환할 때(ips 빈 리스트) 기존 "LAN 주소 없음" 오류 경로 유지
- 단위 테스트 추가: `phone_link`가 WSL+LAN 조합에서 LAN 주소를 선택하는 계약 테스트 (snapshot 주입)

### 단계 2 — WIP 자산 정식 커밋

- `services/network_path_service.py` + `tests/test_network_path_service.py`를 단계 1과 함께 커밋 (미커밋 방치 상태 해소)

### 단계 3 — 다중 후보 주소 (alt_addrs)

- PC: `build_pairing_qr_payload`에 `"alt_addrs": [https://나머지IP:port, ...]` 추가 (가상·APIPA 제외된 순서 목록)
- Android: `PairingPayload`에 `altAddrs` 필드 + `handleScanned`/`startPairing`이 `addr` TIMEOUT/NETWORK 실패 시 다음 후보로 재시도 (후보별 connectTimeout 4s → 총 시도 상한 제한)
- 오류 메시지 개선: `서버에 연결할 수 없습니다 (시도: https://x.x.x.x:port 외 N개)` — 현장 진단용

### 단계 4 — 검증

1. 단위: `choose_serving_ip` 기존 테스트 + phone_link 배선 계약 + alt_addrs 파싱 테스트
2. 패키징 게이트: `scripts/qa/packaged_e2e.py` e2e 단계에서 광고 주소가 가상 어댑터가 아닌지 어서트 추가 (이번처럼 172.27.x가 실리는 회귀를 게이트가 잡게 함)
3. 실기기: `emulator_link_e2e.py --serial R3CX2094YJW` 실 Wi-Fi 경로로 페어링·스캔 재검증
4. 재현 환경: WSL 어댑터 활성 상태 그대로 검증 (비활성화 우회 없이 통과해야 근본 수정 확인됨)

### 단계 5 — 배포 환경 체크리스트 (문서, 코드 아님)

- 방화벽: exe 경로가 바뀌면 새 규칙 필요 — 빌드/설치 문서에 `New-NetFirewallRule` 안내 또는 첫 실행 시 확인 안내
- AP 격리/게스트 네트워크: LocalSend 사례처럼 행사장 공유기 설정 변수로 존재 — 운영 체크리스트에 포함

---

## 6. 검증 방법·통과 기준

| 단계 | 통과 기준 |
|---|---|
| 1·2 | WSL 어댑터가 켜진 채로 `phone_link.start()`의 `payload["addr"]`이 `192.168.31.x` 계열 — 단위 테스트 + 실기동 확인 |
| 3 | `alt_addrs`가 페이로드에 존재하고, 첫 후보 실패 시 앱이 다음 후보로 페어링 성공 (단위 + 실기기) |
| 4 | 실기기 `emulator_link_e2e` 전체 PASS (현재는 페어링 단계에서 실패하는 상태여야 재현 확인됨) |
| 전체 | **재발 조건에서 재발하지 않음**: 어댑터 순서가 바뀌어도(재부팅·WSL 기동) 페어링 성공 |

## 7. 리스크와 롤백

- `choose_serving_ip`의 핫스팟 최우선 순위는 "폰이 PC 핫스팟에 접속" 시나리오 가정 — 폰이 공유기에 있는데 PC 핫스팟이 켜져 있으면 오선택 가능 → 단계 3의 alt_addrs가 잔여 케이스를 커버
- PowerShell 스냅샷은 ~6초 상한이나 비동기가 아니므로 `start()` 경로에서 지연 발생 가능 — 필요 시 캐시 또는 백그라운드 수집 검토
- 롤백: `ips[0]` 복귀 1줄 — 위험 없음
- Android 앱 배포 전 PC만 수정된 상태: `addr`만 올바르면 구형 앱도 즉시 동작 (단계 1·2만으로 사용자 문제 해소됨)
