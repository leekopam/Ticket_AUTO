# 성능 측정 기록

방법·조건은 `docs/tasks/electron-architecture.md` 7절. 명단은 샘플(`Resources/data/data.xlsx`)을 3,082행으로 늘린 임시 복사본, 원본은 고치지 않는다. 값은 같은 PC에서 잰 것이며 다른 PC 결과로 바꿔 쓰지 않는다.

| 날짜 | 커밋 기준 | 지표 | 값 | 조건·명령 |
|---|---|---|---|---|
| 2026-11-27 | 6d6f4c8 이전 | 주문 검색 1회 | 247 ms | 캐시 없음, 매 검색 파일 전체 읽기 |
| 2026-11-27 | 6d6f4c8 이전 | 수령 기록 1회 | 623 ms | 파일 전체 읽기·저장·검증·백업 |
| 2026-11-27 | 6d6f4c8 이전 | QR 인식 1회(1280×720) | 9 ms | pyzbar, 코드 미검출 이미지 |
| 2026-11-27 | 6d6f4c8 이전 | 미리보기 JPEG 압축(1280×720, 품질 80) | 1.3 ms | OpenCV |
| 2026-11-27 | 현재 Flet 설치본 | 설치본 크기 | 1.2 GB | `dist/Ticket_AUTO_flat`: Playwright 743MB(Chromium 387, headless shell 254, node 86), Flet 193MB, OpenCV 99MB |
| 2026-11-28 | 0-9 조회 캐시 | 주문 검색(같은 파일 재검색) | 10 ms(중앙값 5회) | 첫 검색·저장 직후 검색은 268 ms(파일 다시 읽기). 247→10 ms: (247−10)/247 = 96% 감소 |
| 2026-11-28 | 0-9 조회 캐시 | 주문번호 조회(재조회) | 0.05 ms | 같은 파일 |
| 2026-11-28 | 0-6 첫 Electron 설치본 | 설치본 크기 | 1,070 MB | `desktop/dist/win-unpacked`: 백엔드 711MB(Playwright 501MB, OpenCV 99MB), Electron·화면 약 359MB(app.asar 2.4MB). Flet 설치본 1.2GB 대비 목표(1.2GB 이하) 충족 |
| 2026-11-28 | 0-6 첫 Electron 설치본 | 앱 시작~화면에 운영 상태 표시 | 1.19~1.23 s(3회) | `npx playwright test packaged`, 백엔드 준비·건강 확인 포함. 카메라·위치폼 시작은 포함 안 함. Flet 앱 기준값은 0-8에서 측정 |
| 2026-11-28 | 0-5 카메라 WebSocket | 미리보기 지연(백엔드 전송→Chromium 캔버스 표시) | 중앙값 11.2~11.4 ms, 95% 12.8~13.4 ms(3회) | `scripts/perf/measure_preview_latency.py`, 1280×720 합성 잡음 프레임 JPEG 203KB, 30fps×300프레임 전부 표시. 실제 카메라 촬영 지연은 미포함·미검증 |
| 2026-11-28 | 0-8 기준값 | 앱 시작~창 표시 | Flet 3.92~4.13 s / Electron 설치본 1.42~1.65 s(각 2회) | `scripts/perf/measure_app_idle.py flet|electron`. 약 (4.0−1.5)/4.0 = 63% 단축. 카메라·위치폼 런타임 미시작 |
| 2026-11-28 | 0-8 기준값 | 유휴 메모리(1분 뒤 트리 합계) | Working Set: Flet 394~399 MB / Electron 427~434 MB(+9%), Private: Flet 909~921 MB / Electron 730~732 MB(−20%) | 같은 스크립트. 목표(Flet의 1.5배 이하) 충족. Electron 6개·Flet 3개 프로세스 |
| 2026-11-28 | fbc6a5c(0-9 쓰기 판단) | 수령 성공 1건 엑셀 저장 3회 합계(수령확인→주문상태→처리시간) | 81행 18KB: 중앙값 278 ms·95% 658 ms / 1,000행 137KB: 2,365 ms·3,563 ms / 3,000행 395KB: 3,161 ms·3,483 ms | `scripts/perf/measure_scan_writes.py`, 행마다 스캔 20건, 운영 명단 사본에서 측정(원본 해시 동일 확인). 1회 저장은 저장 3회 합계의 약 1/3(행 수별 85~1,070 ms). 윗치폼 수령 클릭·영수증 출력은 로그인·프린터가 필요해 미포함·미측정 |
