; Ticket_AUTO 설치기 추가 설정(electron-builder nsis.include)
; 설치 범위 선택 화면("나 전용"/"모든 사용자")을 건너뛰고 항상 현재 사용자로 설치한다.
; 데이터(%APPDATA%\Ticket_AUTO)가 사용자별이라 현재 사용자 설치가 기준이고, 관리자 권한도 필요 없다.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
