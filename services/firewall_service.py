"""휴대폰 연결 서버가 Windows 방화벽 '공용' 네트워크에서 막혀 있는지 확인하고, 허용 규칙을 추가한다.

배경: 설치 프로그램은 방화벽 규칙을 만들지 않고, 처음 서버를 켤 때 Windows가 묻는 창에서 체크한 망만 허용된다.
Windows 11은 보통 '개인'만 체크된 채 묻고, 인터넷 없는 노트북 핫스팟·공용 Wi-Fi는 '공용'으로 취급돼
휴대폰 접속이 막힌다(체크하지 않은 망은 Windows가 '차단' 규칙을 따로 만들고, 차단이 허용보다 우선한다).
허용은 사용자가 누를 때만, 관리자 확인(UAC)을 거쳐 실행한다.
"""
from __future__ import annotations

import base64
import logging
import subprocess
import sys

logger = logging.getLogger(__name__)

RULE_NAME = "Ticket_AUTO 휴대폰 연결"
CHECK_TIMEOUT_SEC = 20
ALLOW_TIMEOUT_SEC = 180  # 관리자 확인 창을 사용자가 누를 때까지
_CREATE_NO_WINDOW = 0x08000000


def _ps_quote(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def _check_script(program: str) -> str:
    # 공용 프로필이 꺼져 있으면 막힐 일이 없다. 그 프로그램의 켜진 인바운드 규칙 중 공용에 차단이 있거나 허용이 없으면 막힘.
    return f"""
$ErrorActionPreference = 'SilentlyContinue'
if (-not (Get-NetFirewallProfile -Name Public).Enabled) {{ 'OK'; exit }}
$rules = Get-NetFirewallApplicationFilter -Program {_ps_quote(program)} | Get-NetFirewallRule | Where-Object {{ $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and ([string]$_.Profile -match 'Public|Any') }}
if ($rules | Where-Object {{ $_.Action -eq 'Block' }}) {{ 'BLOCKED' }} elseif ($rules | Where-Object {{ $_.Action -eq 'Allow' }}) {{ 'OK' }} else {{ 'BLOCKED' }}
"""


def _allow_script(program: str) -> str:
    return f"""
$prog = {_ps_quote(program)}
Get-NetFirewallApplicationFilter -Program $prog -ErrorAction SilentlyContinue | Get-NetFirewallRule -ErrorAction SilentlyContinue |
  Where-Object {{ $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' }} | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName {_ps_quote(RULE_NAME)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName {_ps_quote(RULE_NAME)} -Direction Inbound -Program $prog -Protocol TCP -Action Allow -Profile Any | Out-Null
"""


def _encoded(script: str) -> str:
    return base64.b64encode(script.encode("utf-16-le")).decode("ascii")


def server_program() -> str:
    """휴대폰 연결 서버를 여는 실행 파일(설치본은 내장 백엔드, 개발 실행은 파이썬)."""
    return sys.executable


def public_inbound_blocked(program: str | None = None) -> bool | None:
    """공용 망에서 막혀 있으면 True, 아니면 False, 확인하지 못하면 None(안내하지 않는다)."""
    if sys.platform != "win32":
        return False
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", _encoded(_check_script(program or server_program()))],
            capture_output=True, text=True, timeout=CHECK_TIMEOUT_SEC, creationflags=_CREATE_NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired):
        logger.warning("방화벽 상태를 확인하지 못함", exc_info=True)
        return None
    result = out.stdout.strip().splitlines()[-1:] or [""]
    if result[0] == "OK":
        return False
    if result[0] == "BLOCKED":
        return True
    logger.warning("방화벽 상태 응답을 해석하지 못함: %r %r", out.stdout[-200:], out.stderr[-200:])
    return None


def allow_public_inbound(program: str | None = None) -> bool:
    """관리자 확인(UAC)을 거쳐 차단 규칙을 지우고 모든 망 허용 규칙을 추가한다. 사용자가 거절하거나 실패하면 False."""
    if sys.platform != "win32":
        return False
    inner = _encoded(_allow_script(program or server_program()))
    launcher = (
        "try { Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden "
        f"-ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','{inner}'; 'DONE' }} catch {{ 'DENIED' }}"
    )
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", launcher],
            capture_output=True, text=True, timeout=ALLOW_TIMEOUT_SEC, creationflags=_CREATE_NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired):
        logger.warning("방화벽 허용 규칙을 추가하지 못함", exc_info=True)
        return False
    if "DONE" not in out.stdout:
        logger.info("방화벽 허용이 취소되거나 실패함: %r", out.stdout[-200:])
        return False
    return public_inbound_blocked(program) is False
