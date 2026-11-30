"""설치본 백엔드 기능 점검: 가상 휴대폰으로 연결·스캔·조회 흐름을 끝까지 돌린다.

실제 운영 데이터와 위치폼을 건드리지 않는다.
- 데이터: 임시 폴더(TICKET_AUTO_DATA_DIR) + 합성 명단(가짜 이름·번호)
- 스캔: 오프라인 테스트 모드 + test_order QR(위치폼 접속 없음, 명단 파일에만 기록)
- PC 카메라: 운영 시작 시 잠깐 켜진다(런타임이 카메라를 먼저 연다)
- 영수증: 자동 출력을 꺼서 실제 프린터·PDF로 나가지 않는다(재출력 항목은 출력 실패로 끝나도 처리 상태만 본다)

사용: python scripts/e2e/packaged_functional_check.py [--exe <ticket_backend.exe>]
결과: 항목별 통과/실패를 출력하고, 하나라도 실패하면 종료 코드 1.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

import cv2
import httpx
import numpy as np
from openpyxl import Workbook

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_EXE = ROOT / "desktop" / "dist" / "win-unpacked" / "resources" / "backend" / "ticket_backend.exe"
QR_BASE = "https://witchform.com/qrcode_link.php?test_order="
READY_TIMEOUT_SEC = 60
RUNTIME_READY_TIMEOUT_SEC = 60
ACTION_TIMEOUT_SEC = 60

# 합성 명단: 정상 2건, 취소 1건, 확인 필요 1건. 이름·번호는 가짜.
ORDER_OK_1 = "TEST0001_AAAA0001"
ORDER_OK_2 = "TEST0002_AAAA0002"
ORDER_CANCELLED = "TEST0003_AAAA0003"
ORDER_UNKNOWN = "TEST9999_ZZZZ9999"
ORDER_CHECK = "TEST0004_AAAA0004"  # 앱이 '확인필요'로 남긴 주문(위치폼 처리 여부 모름)


def write_roster(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    ws = wb.active
    ws.title = "주문목록"
    ws.append(["주문번호", "주문자명", "주문자연락처", "좌석번호", "주문상태", "[상품1]일반 입장권", "[상품2]키링"])
    ws.append([ORDER_OK_1, "시험일", "010-0000-0001", "A-1", "결제완료", 1, 2])
    ws.append([ORDER_OK_2, "시험이", "010-0000-0002", "A-2", "결제완료", 1, 1])
    ws.append([ORDER_CANCELLED, "시험삼", "010-0000-0003", "A-3", "주문취소", 1, 3])
    ws.append([ORDER_CHECK, "시험사", "010-0000-0004", "A-4", "확인필요", 1, None])
    wb.save(path)


class Report:
    def __init__(self) -> None:
        self.rows: list[tuple[str, bool, str]] = []

    def check(self, name: str, ok: bool, detail: object = "") -> bool:
        self.rows.append((name, bool(ok), str(detail)[:300]))
        print(("[통과] " if ok else "[실패] ") + name + (f" — {detail}" if detail != "" else ""), flush=True)
        return bool(ok)

    @property
    def failed(self) -> int:
        return sum(1 for _, ok, _ in self.rows if not ok)


class Backend:
    """ticket_backend.exe를 띄우고 READY 포트를 읽는다. 표준 입력을 닫으면 백엔드가 끝난다."""

    def __init__(self, exe: Path, data_dir: Path) -> None:
        self.token = secrets.token_hex(16)
        env = {**os.environ, "TICKET_AUTO_LOCAL_TOKEN": self.token, "TICKET_AUTO_DATA_DIR": str(data_dir)}
        env.pop("PYTHONUTF8", None)
        self.proc = subprocess.Popen(
            [str(exe)], cwd=str(exe.parent), env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        self.port = self._wait_ready()
        self.local = httpx.Client(
            base_url=f"http://127.0.0.1:{self.port}/local/v1",
            headers={"Authorization": f"Bearer {self.token}"}, timeout=30,
        )

    def _wait_ready(self) -> int:
        found: dict[str, int] = {}

        def reader() -> None:
            assert self.proc.stdout is not None
            for raw in self.proc.stdout:
                line = raw.decode("utf-8", "replace").strip()
                if line.startswith("READY ") and "port" not in found:
                    found["port"] = int(line.split()[1])

        threading.Thread(target=reader, daemon=True).start()
        deadline = time.monotonic() + READY_TIMEOUT_SEC
        while time.monotonic() < deadline and "port" not in found:
            if self.proc.poll() is not None:
                raise RuntimeError(f"백엔드가 바로 종료됨(code={self.proc.returncode})")
            time.sleep(0.2)
        if "port" not in found:
            raise RuntimeError("백엔드 READY 신호 없음")
        return found["port"]

    def close(self) -> None:
        try:
            self.local.close()
            if self.proc.stdin:
                self.proc.stdin.close()
            self.proc.wait(timeout=20)
        except Exception:
            self.proc.kill()


class Phone:
    """휴대폰 앱이 쓰는 LAN API를 그대로 호출하는 가상 휴대폰. 테스트라 인증서 고정 검증은 생략한다."""

    def __init__(self, addr: str) -> None:
        self.http = httpx.Client(base_url=addr, verify=False, timeout=30)
        self.token = ""

    def pair(self, join_code: str, approve) -> dict:
        first = self.http.post("/v1/pair", json={"join_code": join_code, "device_name": "기능점검", "device_uid": "e2e-check"}).json()
        if first.get("state") != "pending_approval":
            return first
        approve(first["pair_ticket"])
        second = self.http.post("/v1/pair", json={"pair_ticket": first["pair_ticket"]}).json()
        self.token = second.get("device_token", "")
        self.http.headers["Authorization"] = f"Bearer {self.token}"
        return second

    def scan(self, order: str) -> dict:
        rid = str(uuid.uuid4())
        first = self.http.post("/v1/scan", json={"request_id": rid, "qr_url": QR_BASE + order}).json()
        deadline = time.monotonic() + ACTION_TIMEOUT_SEC
        result = first
        while result.get("state") in ("accepted", "in_progress") and time.monotonic() < deadline:
            time.sleep(0.5)
            result = self.http.get(f"/v1/actions/{rid}").json()
        return result

    def get(self, path: str, **kwargs) -> httpx.Response:
        return self.http.get(path, **kwargs)


def decode_pairing_qr(png_base64: str) -> dict:
    image = cv2.imdecode(np.frombuffer(base64.b64decode(png_base64), np.uint8), cv2.IMREAD_GRAYSCALE)
    text, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
    if not text:
        # OpenCV가 촘촘한 QR을 놓칠 때가 있어 앱과 같은 pyzbar로 한 번 더 읽는다
        from pyzbar.pyzbar import decode

        found = decode(image)
        text = found[0].data.decode("utf-8") if found else ""
    if not text:
        raise RuntimeError("연결 QR을 해독하지 못함")
    return json.loads(text)


def wait_runtime(backend: Backend, want: set[str]) -> str:
    deadline = time.monotonic() + RUNTIME_READY_TIMEOUT_SEC
    state = ""
    while time.monotonic() < deadline:
        runtime = backend.local.get("/scan").json().get("runtime") or ""
        state = str(runtime.get("state") if isinstance(runtime, dict) else runtime)
        if any(w in state for w in want):
            return state
        time.sleep(0.5)
    return state


def order_row(orders: list[dict], number: str) -> dict:
    return next((o for o in orders if o.get("order_number") == number or o.get("order_id") == number), {})


def run(exe: Path) -> int:
    report = Report()
    # 실패하면 원인 분석용으로 임시 폴더(명단·로그)를 남기고, 통과하면 지운다
    tmp = tempfile.mkdtemp(prefix="ticket-auto-check-")
    try:
        data_dir = Path(tmp)
        roster = data_dir / "Resources" / "data" / "data.xlsx"
        write_roster(roster)

        backend = Backend(exe, data_dir)
        phone: Phone | None = None
        try:
            report.check("백엔드 시작(READY)", backend.port > 0, f"port={backend.port}")
            scan_state = backend.local.get("/scan").json()
            report.check("명단 인식·취소 제외 건수(F01·F04)", scan_state.get("roster", {}).get("total") == 3, scan_state.get("roster"))

            debug = backend.local.put("/settings/debug", json={"offline_scan_mode": True}).json()
            report.check("오프라인 테스트 모드 켜기", debug.get("offline_scan_mode") is True, debug)
            # 점검 중 실제 프린터(기본 프린터가 PDF면 문서 폴더에 파일)로 영수증이 나가지 않게 자동 출력을 끈다
            # 재출력 항목도 실제로 인쇄하지 않도록 없는 프린터 이름을 지정한다(출력 실패해도 처리 상태 불변을 본다)
            no_print = backend.local.put("/receipt/settings", json={
                "qr_scan_auto_print_enabled": False, "printer_name": "기능점검용-없는-프린터",
            })
            report.check("자동 영수증 출력 끄기(점검용)", no_print.status_code == 200, no_print.status_code)

            started = backend.local.post("/setup/server/start")
            report.check("휴대폰 연결 서버 시작", started.status_code == 200, started.text[:120])
            setup = backend.local.get("/setup").json()
            qr = setup.get("pairing_qr") or {}
            payload = decode_pairing_qr(qr.get("png_base64", ""))
            report.check("연결 QR 해독", bool(payload.get("join_code")), {k: payload.get(k) for k in ("v", "addr")})

            # 휴대폰은 같은 PC에서 첫 주소로 접속한다
            phone = Phone(str(payload["addr"]))

            def approve(ticket: str) -> None:
                res = backend.local.post(f"/setup/pairing/{ticket}/approve")
                report.check("PC에서 연결 승인", res.status_code == 200, res.text[:120])

            paired = phone.pair(payload["join_code"], approve)
            report.check("가상 휴대폰 연결(토큰 발급)", paired.get("state") == "approved" and bool(phone.token), paired.get("state"))

            # 운영 전 스캔은 거절되어야 한다(F31)
            before = phone.scan(ORDER_OK_1)
            report.check("운영 시작 전 스캔 거절(F31)", before.get("state") == "rejected", before)

            backend.local.post("/scan/start")
            runtime_state = wait_runtime(backend, {"RUNNING", "ERROR"})
            runtime_ok = report.check("운영 시작(오프라인·카메라)", runtime_state == "RUNNING", runtime_state)
            if not runtime_ok:
                return finish(report)

            swap = backend.local.post("/scan/roster", params={"name": "다른명단.xlsx"}, content=roster.read_bytes())
            report.check("운영 중 명단 교체 차단(F02·AC02)", swap.status_code == 409 and "RUNTIME_ACTIVE" in swap.text, swap.status_code)

            first = phone.scan(ORDER_OK_1)
            report.check("정상 주문 스캔 → 처리(F07·F40)", first.get("state") == "succeeded", first.get("state"))
            dup = phone.scan(ORDER_OK_1)
            report.check("같은 주문 다시 스캔 → 중복(F40)", dup.get("state") == "already_processed", dup.get("state"))
            cancelled = phone.scan(ORDER_CANCELLED)
            report.check("취소 주문 스캔 → 처리 안 됨(F04·F13·F41)", cancelled.get("state") in ("failed", "rejected"), cancelled)
            blocked = phone.scan(ORDER_CHECK)
            report.check("확인 필요 주문 재스캔 → 처리 안 함(F28)", blocked.get("state") == "needs_reconciliation", blocked.get("state"))
            from_phone = phone.http.post(f"/v1/orders/{ORDER_CHECK}/resolve", json={"result": "pending"})
            report.check("휴대폰은 확인 필요 확정 불가(F27·AC10)", from_phone.status_code in (404, 405), from_phone.status_code)
            resolved = backend.local.post(f"/orders/{ORDER_CHECK}/resolve", json={"result": "pending"})
            report.check("PC에서 미처리로 확정(F17)", resolved.status_code == 200, resolved.text[:120])
            after_resolve = phone.scan(ORDER_CHECK)
            report.check("확정 뒤 다시 스캔 → 처리", after_resolve.get("state") == "succeeded", after_resolve.get("state"))
            unknown = phone.scan(ORDER_UNKNOWN)
            report.check("명단에 없는 주문 → 처리 안 됨(F41)", unknown.get("state") in ("failed", "rejected"), unknown)

            orders = phone.get("/v1/orders").json().get("orders", [])
            row1 = order_row(orders, ORDER_OK_1)
            row2 = order_row(orders, ORDER_OK_2)
            report.check("휴대폰 주문 목록: 처리 주문 반영(F18·F39)", bool(row1.get("received")), row1)
            report.check("휴대폰 주문 목록: 미처리 주문 유지", row2 != {} and not row2.get("received"), row2)
            report.check("휴대폰 목록에서 취소 주문 제외(F04)", order_row(orders, ORDER_CANCELLED) == {}, len(orders))

            search = phone.get("/v1/orders/search", params={"q": "시험이"}).json()
            hits = search.get("orders") or search.get("results") or []
            report.check("휴대폰 이름 검색(F14)", any(ORDER_OK_2 in json.dumps(h, ensure_ascii=False) for h in hits), len(hits))

            worklog = phone.get("/v1/work-log").json()
            report.check("작업 기록에 처리 1건(F06)", ORDER_OK_1 in json.dumps(worklog, ensure_ascii=False), {k: worklog.get(k) for k in ("received", "needs_reconciliation", "total") if k in worklog})

            pc_orders = backend.local.get("/orders").json()
            pc_row = order_row(pc_orders.get("orders", []), ORDER_OK_1)
            report.check("PC 주문 목록: 처리 상태·처리 기기(F39)", bool(pc_row) and "기능점검" in json.dumps(pc_row, ensure_ascii=False), pc_row)
            goods = {g.get("name"): g for g in pc_orders.get("goods_summary", [])}
            keyring = goods.get("키링") or {}
            report.check("상품별 미처리 수량: 키링 1/3(취소 제외·처리 2개 차감, F10·F16)", keyring.get("remaining") == 1, keyring)

            pc_search = backend.local.get("/orders", params={"q": "010-0000-0002"}).json()
            report.check("PC 연락처 검색(F14)", any(o.get("order_number") == ORDER_OK_2 for o in pc_search.get("orders", [])), pc_search.get("total"))

            reprint = backend.local.post(f"/orders/{ORDER_OK_1}/reprint")
            after = order_row(backend.local.get("/orders").json().get("orders", []), ORDER_OK_1)
            report.check("재출력은 처리 상태를 바꾸지 않음(F23)", bool(after.get("received")) and after.get("time_text") == pc_row.get("time_text"), f"reprint={reprint.status_code}")

            backend.local.post("/scan/stop")
            wait_runtime(backend, {"IDLE"})
        finally:
            if phone is not None:
                phone.http.close()
            backend.close()

        # 재시작: 기록 보존(F30), 자동 운영 안 함(F31)
        backend = Backend(exe, data_dir)
        try:
            orders = backend.local.get("/orders").json().get("orders", [])
            report.check("재시작 후 처리 기록 보존(F30)", bool(order_row(orders, ORDER_OK_1).get("received")), order_row(orders, ORDER_OK_1).get("time_text"))
            runtime = backend.local.get("/scan").json().get("runtime")
            report.check("재시작 후 자동 운영 안 함(F31)", runtime == "IDLE", runtime)
            setup = backend.local.get("/setup").json()
            report.check("재시작 후 휴대폰 등록 유지", any("기능점검" in json.dumps(d, ensure_ascii=False) for d in setup.get("devices", [])), len(setup.get("devices", [])))
        finally:
            backend.close()
    finally:
        if report.failed:
            print(f"실패 분석용 임시 폴더: {tmp}", flush=True)
        else:
            shutil.rmtree(tmp, ignore_errors=True)
    return finish(report)


def finish(report: Report) -> int:
    total = len(report.rows)
    print(f"\n결과: {total - report.failed}/{total} 통과", flush=True)
    return 1 if report.failed else 0


def main() -> int:
    # Windows 콘솔(cp949)에서도 결과 문구가 깨지지 않게 한다
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="설치본 백엔드 기능 점검(가상 휴대폰)")
    parser.add_argument("--exe", type=Path, default=DEFAULT_EXE)
    args = parser.parse_args()
    if not args.exe.exists():
        print(f"백엔드 실행 파일이 없습니다: {args.exe}", file=sys.stderr)
        return 2
    import warnings

    warnings.filterwarnings("ignore", message="Unverified HTTPS request")
    return run(args.exe)


if __name__ == "__main__":
    sys.exit(main())
