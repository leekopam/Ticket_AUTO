"""네트워크(휴대폰 연결) 관리 표시 상태 계산 — 화면 무관 순수 로직.

Flet 네트워크 관리 탭과 Electron 연결 화면의 로컬 API가 같은 계산을 쓴다.
색 값은 Flet 화면 호환용이며 Electron은 status_key·quality_key로 색을 정한다.
"""
from __future__ import annotations

import time
from dataclasses import dataclass

from services.device_presence import (
    PRESENCE_OFFLINE,
    PRESENCE_ONLINE,
    PRESENCE_PENDING,
    PRESENCE_REVOKED,
    connection_quality,
    display_names,
    parse_seen_at,
    presence_state,
    signal_level,
)
from services.internet_quality_service import (
    QUALITY_GOOD,
    QUALITY_OFFLINE,
    QUALITY_POOR,
    QUALITY_UNREACHABLE,
    QUALITY_WARN,
)
from services.pairing_service import DeviceInfo, PendingApproval
from viewmodels.order_rules import ops_record_order_id as _ops_record_order_id
from viewmodels.order_rules import split_order_goods

MAX_DEVICE_ROWS = 100
RECENT_OPS_LIMIT = 20

FILTER_ALL = "all"
FILTER_ONLINE = "online"
FILTER_OFFLINE = "offline"
FILTER_BLOCKED = "blocked"
FILTERS: tuple[tuple[str, str], ...] = (
    (FILTER_ALL, "전체"),
    (FILTER_ONLINE, "연결됨"),
    (FILTER_OFFLINE, "연결 끊김"),
    (FILTER_BLOCKED, "차단됨"),
)

STATUS_BADGE = {
    PRESENCE_ONLINE: ("연결됨", "#D8F4E3", "#1E6B45"),
    PRESENCE_OFFLINE: ("연결 끊김", "#E5E5E5", "#5D6E82"),
    PRESENCE_PENDING: ("승인 대기", "#FFE9C8", "#8A5A00"),
    PRESENCE_REVOKED: ("차단됨", "#FBDCDC", "#A12622"),
}

QUALITY_STATE_LABELS = {
    QUALITY_GOOD: ("양호", "안정적인 연결 상태"),
    QUALITY_WARN: ("지연 주의", "응답이 평소보다 느려요"),
    QUALITY_POOR: ("불안정", "인터넷 연결을 확인해주세요"),
    QUALITY_OFFLINE: ("측정 전", "아직 연결 품질을 측정하지 않았어요"),
    QUALITY_UNREACHABLE: ("연결 불가", "모든 측정 경로가 응답하지 않아요 — 인터넷 연결 또는 방화벽을 확인해주세요"),
}


@dataclass(frozen=True)
class PendingRowState:
    pair_ticket: str
    device_name: str
    known_device: bool = False


@dataclass(frozen=True)
class DeviceRowState:
    record_id: str
    display_name: str
    reported_name: str
    status_key: str
    status_text: str
    status_bgcolor: str
    status_color: str
    signal_level: int
    quality_key: str
    quality_label: str
    quality_lit: int
    last_activity_text: str
    rtt_text: str
    missed_text: str
    processed_text: str
    can_disconnect: bool
    can_revoke: bool
    can_unblock: bool
    can_reconnect: bool


@dataclass(frozen=True)
class RecentOpState:
    """처리 내역 다이얼로그의 주문 한 건 표시 상태."""

    order_id: str
    state_text: str
    time_text: str
    customer_name: str = ""
    ticket_items: tuple[str, ...] = ()
    goods_items: tuple[str, ...] = ()


@dataclass(frozen=True)
class NetworkViewState:
    server_running: bool
    server_addr_text: str
    server_status_text: str
    online_count: int
    offline_count: int
    pending_count: int
    blocked_count: int
    pending_rows: tuple[PendingRowState, ...]
    device_rows: tuple[DeviceRowState, ...]
    empty_visible: bool
    empty_filtered: bool


def _format_last_activity(info: DeviceInfo, state: str, now: float) -> str:
    """마지막 활동 — 연결됨이면 현재 연결, 아니면 마지막 활동 시각을 절대 표기."""
    if state == PRESENCE_ONLINE:
        return "현재 연결됨"
    seen = parse_seen_at(info.last_seen_at)
    if seen is None:
        return "—"
    return time.strftime("%m.%d %H:%M:%S", time.localtime(seen))


def _format_metrics(info: DeviceInfo) -> tuple[str, str]:
    """(응답시간 ms, 누락 횟수) 숫자 문자열 — 측정치가 없으면 '—'."""
    rtt = str(info.last_rtt_ms) if info.last_rtt_ms is not None else "—"
    return rtt, str(info.missed_beats or 0)


def _device_quality(info: DeviceInfo, state: str, server_running: bool) -> tuple[str, str, int]:
    """(품질 상태키, 라벨, 채워진 막대 수) — 측정 불가 상태는 inactive 계열."""
    return connection_quality(
        info.last_rtt_ms,
        info.missed_beats or 0,
        state,
        server_running=server_running,
    )


def _device_hashes(info: DeviceInfo) -> set[str]:
    """DeviceInfo가 노출하는 모든 해시(현재+과거)를 모은다."""
    return set(getattr(info, "device_ids", ()) or ())


# 처리 완료로 간주하는 작업 종결 상태 — 접수/실패/확인필요는 건수에서 제외한다.
_COUNTED_OP_STATES = {"succeeded", "already_processed"}


def build_ops_device_counts(operations: list[dict[str, str]]) -> dict[str, int]:
    """작업 이력의 device_id별 처리 건수를 계산한다 — 완료된 작업만 집계."""
    counts: dict[str, int] = {}
    for record in operations or []:
        device_id = str(record.get("device_id") or "").strip()
        state = str(record.get("state") or "").strip()
        if device_id and state in _COUNTED_OP_STATES:
            counts[device_id] = counts.get(device_id, 0) + 1
    return counts


def build_device_history(
    info: DeviceInfo,
    operations: list[dict[str, str]],
    orders: list | None = None,
    ticket_names: list[str] | set[str] = (),
) -> tuple[RecentOpState, ...]:
    """선택 기기의 최근 처리 이력 — 주문과 조인해 주문자·티켓·상품을 함께 보여준다.

    주문이 확인된 실제 처리 건만 포함한다 — 조인 실패로 "-"만 남는
    자리표시 행은 목록에 올리지 않는다.
    """
    order_map = {
        str(order.order_number or "").strip().upper(): order
        for order in orders or []
    }
    hashes = _device_hashes(info)
    rows: list[RecentOpState] = []
    for record in reversed(operations or []):
        if str(record.get("device_id") or "").strip() not in hashes:
            continue
        if str(record.get("state") or "").strip() not in _COUNTED_OP_STATES:
            continue
        order_id = _ops_record_order_id(record) or ""
        order = order_map.get(order_id)
        if order is None:
            continue
        goods, tickets = split_order_goods(order.goods, ticket_names)
        rows.append(
            RecentOpState(
                order_id=order_id,
                state_text=str(record.get("state") or ""),
                time_text=str(record.get("updated_at") or "")[5:16],
                customer_name=order.name or "",
                ticket_items=tuple(tickets),
                goods_items=tuple(goods),
            )
        )
        if len(rows) >= RECENT_OPS_LIMIT:
            break
    return tuple(rows)


def build_network_view_state(
    devices: list[DeviceInfo],
    pending: list[PendingApproval],
    operations: list[dict[str, str]],
    *,
    server_running: bool,
    server_addr: str,
    now: float,
    filter_key: str = FILTER_ALL,
    query: str = "",
) -> NetworkViewState:
    """레지스트리·작업 이력에서 네트워크 관리 탭의 표시 상태를 계산한다."""
    counts = build_ops_device_counts(operations)
    names = display_names(list(devices))
    pending_rows = tuple(
        PendingRowState(
            pair_ticket=p.pair_ticket,
            device_name=p.device_name or "알 수 없음",
            known_device=p.known_device,
        )
        for p in pending
    )

    online = offline = blocked = 0
    all_rows: list[DeviceRowState] = []
    for info in devices[:MAX_DEVICE_ROWS]:
        state = presence_state(info, now)
        badge_text, badge_bg, badge_color = STATUS_BADGE[state]
        if state == PRESENCE_ONLINE:
            online += 1
        elif state == PRESENCE_REVOKED:
            blocked += 1
        else:
            offline += 1
        processed = sum(counts.get(h, 0) for h in _device_hashes(info))
        rtt_text, missed_text = _format_metrics(info)
        quality_key, quality_label, quality_lit = _device_quality(info, state, server_running)
        all_rows.append(
            DeviceRowState(
                record_id=info.record_id,
                display_name=names[id(info)],
                reported_name=info.reported_name or "-",
                status_key=state,
                status_text=badge_text,
                status_bgcolor=badge_bg,
                status_color=badge_color,
                # 차단 기기는 신호 0 — 나머지는 마지막 활동 경과시간으로 단계 산출
                signal_level=0 if state == PRESENCE_REVOKED else signal_level(info.last_seen_at, now),
                quality_key=quality_key,
                quality_label=quality_label,
                quality_lit=quality_lit,
                last_activity_text=_format_last_activity(info, state, now),
                rtt_text=rtt_text,
                missed_text=missed_text,
                processed_text=f"처리 {processed}건",
                can_disconnect=state == PRESENCE_ONLINE,
                can_revoke=state != PRESENCE_REVOKED,
                can_unblock=state == PRESENCE_REVOKED,
                can_reconnect=state == PRESENCE_OFFLINE,
            )
        )

    q = (query or "").strip().lower()
    device_rows = [
        row for row in all_rows
        if (filter_key == FILTER_ALL
            or (filter_key == FILTER_ONLINE and row.status_key == PRESENCE_ONLINE)
            or (filter_key == FILTER_OFFLINE and row.status_key == PRESENCE_OFFLINE)
            or (filter_key == FILTER_BLOCKED and row.status_key == PRESENCE_REVOKED))
        and (not q or q in row.display_name.lower() or q in row.reported_name.lower())
    ]

    pending_count = len(pending_rows)
    return NetworkViewState(
        server_running=server_running,
        server_addr_text=server_addr or "서버가 꺼져 있습니다",
        server_status_text="서버 실행 중" if server_running else "서버 중지됨",
        online_count=online,
        offline_count=offline,
        pending_count=pending_count,
        blocked_count=blocked,
        pending_rows=pending_rows,
        device_rows=tuple(device_rows),
        empty_visible=not device_rows,
        empty_filtered=bool(all_rows) and not device_rows,
    )
