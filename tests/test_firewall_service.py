"""방화벽 공용 망 확인·허용: PowerShell 응답 해석과 실패 처리(실제 방화벽은 바꾸지 않는다)."""
from __future__ import annotations

import subprocess
import sys

import pytest

from services import firewall_service


class _Done:
    def __init__(self, stdout: str, stderr: str = "") -> None:
        self.stdout, self.stderr = stdout, stderr


@pytest.fixture(autouse=True)
def _windows(monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")


@pytest.mark.parametrize(("stdout", "expected"), [("OK\n", False), ("BLOCKED\n", True), ("", None), ("오류\n", None)])
def test_check_result_is_parsed(monkeypatch, stdout, expected):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: _Done(stdout))
    assert firewall_service.public_inbound_blocked("C:/app/ticket_backend.exe") is expected


def test_check_failure_is_unknown_not_blocked(monkeypatch):
    def boom(*a, **k):
        raise subprocess.TimeoutExpired("powershell", 20)

    monkeypatch.setattr(subprocess, "run", boom)
    assert firewall_service.public_inbound_blocked("C:/app/x.exe") is None


def test_allow_requires_user_approval_and_rechecks(monkeypatch):
    calls: list[list[str]] = []

    def fake_run(args, **kwargs):
        calls.append(args)
        return _Done("DONE\n" if "-Command" in args else "OK\n")

    monkeypatch.setattr(subprocess, "run", fake_run)
    assert firewall_service.allow_public_inbound("C:/app/x.exe") is True
    assert "-Verb RunAs" in calls[0][-1]  # 관리자 확인(UAC)을 거친다
    assert len(calls) == 2  # 허용 뒤 다시 확인


def test_allow_denied_by_user(monkeypatch):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: _Done("DENIED\n"))
    assert firewall_service.allow_public_inbound("C:/app/x.exe") is False


def test_program_path_with_quote_is_escaped():
    assert "'C:/it''s/x.exe'" in firewall_service._check_script("C:/it's/x.exe")
