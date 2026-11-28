"""QR 스캔 -> Witchform 확인 -> 주문번호 매칭 핵심 흐름."""
import re
from urllib.parse import parse_qs, unquote, urlparse

QR_PREFIX = "https://witchform.com/qrcode_link.php"
DETAIL_PATH = "/w/myform/sellForm-history-detail"
ORDER_NO = re.compile(r"[A-Z0-9]{4,}_[A-Z0-9]{4,}", re.I)

def scan_and_confirm(frame):
    qr_url = decode_first_qr(frame)
    if not qr_url:
        return None
    return process_ticket_qr(qr_url)

def process_ticket_qr(qr_url: str):
    qr_url = qr_url.strip()
    parsed_qr = urlparse(qr_url)
    if parsed_qr.scheme not in {"http", "https"} or not parsed_qr.netloc:
        raise ValueError("유효한 QR URL이 아닙니다.")
    if not qr_url.lower().startswith(QR_PREFIX.lower()):
        raise ValueError("유효한 Witchform QR 코드가 아닙니다.")
    redirect = browser.resolve_qr_redirect(qr_url)
    location = redirect.location
    path = urlparse(location).path
    if path.startswith("/w/login"):
        raise PermissionError("로그인이 필요합니다.")
    if not path.startswith(DETAIL_PATH):
        raise ValueError("주문 상세 경로가 아닙니다.")
    order_no = extract_order_number(location)
    order = excel.find_order(order_no)
    if order is None:
        raise LookupError(f"주문번호를 찾을 수 없습니다: {order_no}")
    return order

def extract_order_number(location: str) -> str:
    parsed = urlparse(location)
    parts = [unquote(part) for part in parsed.path.split("/") if part]
    last = parts[-1] if parts else ""
    query = parse_qs(unquote(parsed.query))
    if ORDER_NO.fullmatch(last):
        return last.upper()
    if query.get("uuid") and last:
        return f"{query['uuid'][0]}_{last}".upper()
    if query.get("idx") and last:
        return f"{query['idx'][0]}_{last}".upper()
    raise ValueError("주문번호를 QR 리다이렉트에서 찾을 수 없습니다.")
