// 연결 화면: 휴대폰 연결 서버, 인터넷 품질, 등록된 휴대폰·승인 대기. API: /local/v1/setup
import { announce, button, confirmAction, el } from '../lib/dom.js';
import { createHeader } from '../lib/header.js';

const REFRESH_MS = 3000; // 승인 요청은 휴대폰 API로 들어와 알림이 없으므로 기존 Flet 탭과 같은 주기로 다시 조회
const FILTERS = [['all', '전체'], ['online', '연결됨'], ['offline', '연결 끊김'], ['revoked', '차단됨']];
const QUALITY_REFRESH_MS = 1000; // 인터넷 품질은 변화를 바로 보도록 1초마다 잰다(앞 측정이 끝나야 다음 측정)
const NAME_MAX = 20; // 기기 이름 최대 길이(pairing_service.sanitize_alias와 같음)
// 이름 옆 아이콘(Lucide pencil·check·x 모양, ISC 라이선스) — 새 의존성 없이 SVG 문자열만 쓴다
const ICON_SVG = Object.fromEntries(Object.entries({
  pencil: '<path d="M21.2 6.8a2.4 2.4 0 0 0-3.4-3.4L4.5 16.7 3.5 20.5l3.8-1z"/><path d="m15 5 4 4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
}).map(([name, paths]) => [name, `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`]));
const QUALITY_STATUS_CLASS = { good: 'is-online', warn: 'is-warning', poor: 'is-danger', unreachable: 'is-danger' };

let cleanup = [];

export function mount(root, { api, store }) {
  const header = createHeader({ title: '연결', store });
  const status = el('p', { id: 'device-status', role: 'status' });
  // 목록은 3초마다 다시 그리므로 펼친 이름 변경·처리 이력과 입력 중인 값을 기기 ID로 보존한다
  const view = { state: null, query: '', filter: 'all', paused: false, renameId: null, renameDraft: '', renameError: '', historyId: null, historyItems: null, historyText: '' };

  // ── PC 서버 ──
  const serverState = el('span', { className: 'network-status' });
  const serverAddress = el('strong');
  const serverToggle = button('서버 시작', () => toggleServer(), { id: 'server-toggle' });
  const serverSection = el('section', { className: 'network-section', 'aria-labelledby': 'server-title' },
    el('div', { className: 'section-head' }, el('h2', { className: 'h2', id: 'server-title' }, 'PC 서버'), serverState),
    el('p', {}, '휴대폰 연결 주소 ', serverAddress),
    el('details', { className: 'net-options' }, el('summary', {}, '서버 관리'),
      el('div', { className: 'net-tools' },
        serverToggle,
        button('인증서 재생성', () => regenerateCert(), { id: 'cert-reset' }),
        button('전체 기기 차단', () => blockAll(), { id: 'block-all' }))));

  // ── 인터넷 품질 ──
  const qualityStatus = el('span', { className: 'network-status', dataset: { networkStatus: '' } }, '측정 전');
  const qualityHint = el('span', { id: 'network-hint' }); // 상태 배지가 이미 '측정 전'이라 같은 글자를 반복하지 않는다
  const metric = (label) => { const value = el('strong', {}, '—'); return [el('div', {}, el('span', {}, label), value), value]; };
  const [latencyBox, latency] = metric('응답 시간');
  const [jitterBox, jitter] = metric('지연 변동');
  const [lossBox, loss] = metric('손실률');
  const history = el('span', { id: 'latency-history' }, '—');
  const checkButton = button('다시 확인', () => measureQuality(), { 'aria-controls': 'network-hint' });
  const qualitySection = el('section', { className: 'network-section', 'aria-labelledby': 'quality-title' },
    el('div', { className: 'section-head' }, el('h2', { className: 'h2', id: 'quality-title' }, '인터넷 연결 품질'), checkButton),
    el('div', { className: 'network-summary' }, qualityStatus, qualityHint),
    el('div', { className: 'network-metrics' }, latencyBox, jitterBox, lossBox),
    el('p', { className: 'info' }, '최근 응답 시간 ', history));

  // ── 등록된 휴대폰 ──
  const deviceCount = el('span', { id: 'device-count' });
  const search = el('input', { className: 'input', id: 'find-device', type: 'search', placeholder: '휴대폰 이름 검색', 'aria-label': '휴대폰 이름 검색' });
  const filter = el('select', { className: 'input', id: 'filter-device', 'aria-label': '연결 상태 필터' }, FILTERS.map(([value, label]) => el('option', { value }, label)));
  const resetFilter = button('검색·필터 초기화', () => { search.value = ''; filter.value = 'all'; view.query = ''; view.filter = 'all'; drawDevices(); search.focus(); }, { id: 'reset-device-filter', hidden: true });
  const refreshLabel = el('span', { className: 'info', id: 'device-refresh' });
  const pauseButton = button('자동 갱신 일시중지', () => { view.paused = !view.paused; drawRefreshLabel(); if (!view.paused) refresh(); }, { id: 'toggle-device-refresh', 'aria-pressed': 'false' });
  const deviceList = el('div', { id: 'device-list' });
  const issueButton = button('휴대폰 연결 QR 발급', () => issueQr(), { id: 'issue-qr' });
  // 연결 QR은 주소·인증서 지문이 들어가 73칸(버전 12)이라 칸당 4px(292px) 이상이어야 휴대폰이 읽는다
  const qrImage = el('img', { id: 'pair-code', alt: '휴대폰 연결 QR', width: 292, height: 292 });
  const qrAddress = el('p', { className: 'info', id: 'pair-until' });
  const pairTicket = el('div', { id: 'pair-ticket', hidden: true }, qrImage, qrAddress);
  const approvals = el('div', { id: 'approval-list', 'aria-live': 'polite' });
  const deviceSection = el('section', { className: 'network-section net-panel', id: 'device-manager', 'aria-labelledby': 'device-title' },
    el('div', { className: 'section-head' }, el('h2', { className: 'h2', id: 'device-title' }, '등록된 휴대폰'), deviceCount),
    el('div', { className: 'net-tools' }, search, filter, resetFilter),
    el('div', { className: 'net-refresh' }, refreshLabel, pauseButton),
    deviceList, issueButton, pairTicket, approvals, status);

  search.addEventListener('input', () => { view.query = search.value.trim().toLowerCase(); drawDevices(); });
  filter.addEventListener('change', () => { view.filter = filter.value; drawDevices(); });

  root.append(header.element, el('div', { className: 'work-content' }, el('main', { className: 'work-main' },
    el('section', { className: 'network-monitor', 'aria-label': '연결 상태 모니터링' }, serverSection, qualitySection, deviceSection))));

  async function act(path, successText, body) {
    try {
      await api.post(path, body);
      announce(status, successText);
      await refresh();
      return true;
    } catch (error) {
      announce(status, error.message, { error: true });
      return false;
    }
  }

  async function toggleServer() {
    const running = view.state?.server.running;
    if (!running) return act('/setup/server/start', '');
    const online = view.state.counts.online;
    const ok = await confirmAction({
      title: '서버 중지',
      detail: `${online ? `현재 연결된 휴대폰이 ${online}대 있어요. ` : ''}서버를 중지하면 모든 휴대폰의 스캔 전송이 멈춰요.`,
      confirmLabel: '서버 중지',
    });
    if (ok) await act('/setup/server/stop', '');
  }

  async function regenerateCert() {
    const ok = await confirmAction({ title: '인증서 재생성', detail: '모든 휴대폰의 연결이 끊기고, 연결 QR을 다시 스캔해야 해요.', confirmLabel: '인증서 재생성', danger: true });
    if (ok) await act('/setup/cert/regenerate', '');
  }

  async function blockAll() {
    const active = (view.state?.devices || []).filter((d) => d.status_key !== 'revoked').length;
    if (!active) { announce(status, '차단할 휴대폰이 없어요.'); return; }
    const ok = await confirmAction({ title: '전체 기기 차단', detail: `등록된 휴대폰 ${active}대의 연결을 모두 차단해요.`, confirmLabel: '전체 차단', danger: true });
    if (ok) await act('/setup/devices/block-all', '');
  }

  async function issueQr() {
    issueButton.disabled = true;
    await act('/setup/pairing/qr', '');
    issueButton.disabled = false;
  }

  // 자동 측정은 1초마다. 앞 측정이 끝나기 전에는 겹쳐 재지 않고, 자동일 때는 '확인 중'으로 깜박이지 않는다.
  async function measureQuality({ auto = false } = {}) {
    if (view.measuring) return;
    view.measuring = true;
    checkButton.disabled = true;
    if (!auto) qualityStatus.textContent = '확인 중';
    try {
      const q = await api.post('/setup/internet-quality');
      qualityStatus.textContent = q.title;
      qualityStatus.className = `network-status ${QUALITY_STATUS_CLASS[q.status] || ''}`;
      // 일부 측정 경로만 응답이 없으면 그 경로를 적는다(방화벽 원인 좁히기용, 기존 앱과 같음)
      const failed = q.failed_endpoints?.length ? ` · 응답 없음: ${q.failed_endpoints.join(', ')}` : '';
      qualityHint.textContent = `${q.hint} · ${q.measured_at} 측정${failed}`;
      latency.textContent = q.latency_ms == null ? '—' : `${q.latency_ms} ms`;
      jitter.textContent = q.jitter_ms == null ? '—' : `${q.jitter_ms} ms`;
      loss.textContent = q.loss_pct == null ? '—' : `${q.loss_pct} %`;
      history.textContent = q.history.length ? `${q.history.slice(-3).join(' → ')} ms` : '—';
    } catch (error) {
      qualityStatus.textContent = '측정 실패';
      qualityHint.textContent = error.message;
    } finally {
      view.measuring = false;
      checkButton.disabled = false;
    }
  }

  // 휴대폰 서버가 꺼져 있으면 현장 연결과 무관하므로 자동 측정을 쉰다(수동 '다시 확인'은 가능).
  function autoMeasureQuality() {
    if (!view.state) return;
    if (!view.state.server.running) {
      if (!view.qualityPaused) { qualityStatus.textContent = '일시중지'; qualityStatus.className = 'network-status'; }
      view.qualityPaused = true;
      return;
    }
    view.qualityPaused = false;
    measureQuality({ auto: true });
  }

  // 휴대폰 한 대 = 한 장의 카드. 이름 왼쪽 색 점이 연결 상태, 가운데가 품질, 오른쪽이 작업 버튼이다.
  function deviceEntry(device) {
    const id = device.record_id;
    const path = (action) => `/setup/devices/${encodeURIComponent(id)}/${action}`;
    const action = (label, key, onclick) => button(label, onclick, { className: 'btn secondary small', dataset: { action: key }, 'aria-label': `${device.display_name} ${label}` });
    const editing = view.renameId === id;
    const sameName = device.reported_name === '-' || device.reported_name === device.display_name;

    // 연결 상태는 문구 대신 이름 왼쪽 색 점으로 보여 준다(글자는 툴팁·카드 aria-label로 남긴다)
    const nameRow = el('div', { className: 'device-name' },
      el('span', { className: 'device-dot', title: device.status_text, 'aria-hidden': 'true' }),
      editing ? renameField(device, path('rename')) : [
        el('strong', {}, device.display_name),
        iconButton('pencil', `${device.display_name} 이름 변경`, 'rename', () => startRename(device), 'is-quiet'),
        sameName ? null : el('span', { className: 'info' }, device.reported_name)]);
    const info = el('div', { className: 'device-info' }, nameRow,
      el('p', { className: 'info' }, `마지막 활동 ${device.last_activity_text} · ${device.processed_text}`));
    // 품질은 이름과 버튼 사이 빈 영역 가운데에 글자로만 둔다(끊김·차단 기기는 빈 칸)
    const quality = el('span', { className: 'device-quality' },
      device.status_key === 'online' ? `${device.quality_label} · 응답 ${device.rtt_text} ms · 누락 ${device.missed_text}회` : '');

    const actions = el('div', { className: 'device-actions' },
      action(view.historyId === id ? '이력 닫기' : '처리 이력', 'history', () => toggleHistory(id)));
    if (device.can_disconnect) actions.append(action('연결 해제', 'disconnect', async () => {
      if (await confirmAction({ title: '연결 해제', detail: `${device.display_name}의 연결을 끊어요. 휴대폰이 다시 접속하면 자동으로 이어져요.`, confirmLabel: '연결 해제' })) await act(path('disconnect'), '');
    }));
    // 차단 해제는 되돌리는 동작이라 카드에 바로 두고, 차단·등록 제거는 '제거' 팝업 하나에서 고른다
    if (device.can_unblock) actions.append(action('차단 해제', 'unblock', () => act(path('unblock'), '')));
    actions.append(action('제거', 'remove', () => openRemoveDialog(device, path)));

    const card = el('article', { className: 'device-card', dataset: { id, status: device.status_key }, 'aria-label': `${device.display_name} ${device.status_text}` }, info, quality, actions);
    if (view.historyId === id) card.append(historyBox());
    return card;
  }

  function iconButton(icon, label, key, onclick, extraClass = '') {
    const node = el('button', { className: `icon-btn ${extraClass}`, type: 'button', title: label, 'aria-label': label, dataset: { action: key }, onclick });
    node.innerHTML = ICON_SVG[icon]; // 고정 아이콘 문자열만 넣는다(데이터는 넣지 않음)
    return node;
  }

  function startRename(device) {
    Object.assign(view, { renameId: device.record_id, renameDraft: device.display_name, renameError: '' });
    drawDevices();
    const input = deviceList.querySelector('[data-action="rename-input"]');
    input?.focus();
    input?.select();
  }

  // 이름 자리에서 바로 고친다. Enter·저장 아이콘으로 저장, Esc·취소 아이콘으로 취소
  function renameField(device, renamePath) {
    const id = device.record_id;
    const errorId = `rename-error-${id}`;
    const input = el('input', { className: 'input device-name-input', maxLength: NAME_MAX, value: view.renameDraft, 'aria-label': `${device.display_name} 새 이름`, dataset: { action: 'rename-input' }, 'aria-describedby': view.renameError ? errorId : undefined });
    input.addEventListener('input', () => { view.renameDraft = input.value; });
    const close = () => { Object.assign(view, { renameId: null, renameError: '' }); drawDevices(); focusDevice(id, 'rename'); };
    const save = async () => {
      if (!input.value.trim()) {
        view.renameError = '이름을 입력하세요.';
        drawDevices();
        focusDevice(id, 'rename-input');
        return;
      }
      if (await act(renamePath, '', { alias: input.value })) close();
    };
    // 한글 조합 중 Enter는 글자 확정용이라 저장하지 않는다
    input.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); save(); }
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    });
    return [input,
      iconButton('check', '이름 저장', 'rename-save', save, 'is-save'),
      iconButton('x', '이름 변경 취소', 'rename-cancel', close),
      el('span', { className: 'device-name-error', id: errorId, role: 'alert' }, view.renameError)];
  }

  // 제거 팝업: 차단(목록에 남김)과 등록 제거(목록에서 삭제) 중 고른다. 처음 초점은 취소.
  // 어느 쪽이든 다시 쓰려면 QR 연결과 PC 승인이 필요하다(승인하면 차단도 풀린다).
  function openRemoveDialog(device, path) {
    const dialog = el('dialog', { className: 'pc-paper remove-dialog', 'aria-labelledby': 'remove-title' });
    const choose = (label, detail, extraClass, run) => el('button', { className: `remove-option ${extraClass}`, type: 'button', onclick: () => { dialog.close(); run(); } },
      el('strong', {}, label), el('span', {}, detail));
    const cancel = button('취소', () => dialog.close());
    dialog.append(
      el('h2', { className: 'h2', id: 'remove-title' }, `${device.display_name} 제거`),
      el('p', { className: 'info' }, '어떻게 정리할지 고르세요. 어느 쪽이든 다시 쓰려면 연결 QR을 스캔하고 PC에서 승인해야 해요.'),
      el('div', { className: 'remove-options' },
        device.can_revoke ? choose('차단', '지금 연결을 끊고 목록에 남겨요. 이름과 처리 이력이 유지돼요.', '', () => act(path('block'), '')) : null,
        choose('등록 제거', '목록에서 지워요. 이름과 기기 기록이 사라져요.', 'is-danger', () => act(path('forget'), ''))),
      el('div', { className: 'remove-foot' }, cancel));
    dialog.addEventListener('close', () => { dialog.remove(); focusDevice(device.record_id, 'remove'); });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  }

  // 처리 이력: 건마다 시각·주문·주문자와 그 휴대폰이 내준 입장권·상품 구성(기존 앱과 같음)
  function historyBox() {
    const box = el('div', { className: 'info device-history', 'aria-live': 'polite' });
    if (!view.historyItems) { box.textContent = view.historyText; return box; }
    if (!view.historyItems.length) { box.textContent = '이 기기의 처리 이력 없음'; return box; }
    box.append(el('ul', {}, view.historyItems.map((i) => {
      const contents = [...i.ticket_items, ...i.goods_items].join(' · ');
      return el('li', {}, `${i.time_text} · ${i.order_id} · ${i.customer_name}`, contents ? el('span', { className: 'history-goods' }, contents) : null);
    })));
    return box;
  }

  async function toggleHistory(id) {
    if (view.historyId === id) { view.historyId = null; drawDevices(); focusDevice(id, 'history'); return; }
    Object.assign(view, { historyId: id, historyItems: null, historyText: '불러오는 중' });
    drawDevices();
    focusDevice(id, 'history');
    try {
      const { items } = await api.get(`/setup/devices/${encodeURIComponent(id)}/history`);
      if (view.historyId === id) view.historyItems = items;
    } catch (error) {
      if (view.historyId === id) view.historyText = error.message;
    }
    if (view.historyId === id) drawDevices();
  }

  function focusDevice(id, key) {
    const card = [...deviceList.children].find((c) => c.dataset.id === id);
    card?.querySelector(`[data-action="${key}"]`)?.focus();
  }

  function drawDevices() {
    const devices = view.state?.devices || [];
    const shown = devices.filter((d) => (view.filter === 'all' || d.status_key === view.filter)
      && (!view.query || d.display_name.toLowerCase().includes(view.query) || d.reported_name.toLowerCase().includes(view.query)));
    // 다시 그려도 키보드 초점이 있던 버튼으로 돌아가게 한다
    const focused = deviceList.contains(document.activeElement) ? document.activeElement : null;
    const focusId = focused?.closest('.device-card')?.dataset.id;
    const focusAction = focused?.dataset.action;
    deviceList.replaceChildren(...shown.map(deviceEntry));
    if (focusId && focusAction) focusDevice(focusId, focusAction);
    deviceList.dataset.empty = devices.length ? '일치하는 휴대폰이 없어요. 검색·필터를 초기화해 보세요.' : '등록된 휴대폰이 없어요. 연결 QR을 발급해 휴대폰을 연결하세요.';
    resetFilter.hidden = !(view.query || view.filter !== 'all');
  }

  function drawApprovals(pending) {
    approvals.replaceChildren(...pending.map((p) => el('div', { className: 'net-tools' },
      el('p', {}, `승인 대기 · ${p.device_name}${p.known_device ? ' (등록된 기기 재연결)' : ''}`),
      button('승인', () => act(`/setup/pairing/${encodeURIComponent(p.pair_ticket)}/approve`, `${p.device_name} 연결을 승인했어요.`), { variant: 'primary' }),
      button('거절', () => act(`/setup/pairing/${encodeURIComponent(p.pair_ticket)}/reject`, '연결 요청을 거절했어요.')))));
  }

  function drawRefreshLabel(note) {
    refreshLabel.textContent = view.paused ? '자동 갱신 일시중지 · 목록 고정' : `3초마다 갱신${note ? ` · ${note}` : ''}`;
    pauseButton.textContent = view.paused ? '자동 갱신 재개' : '자동 갱신 일시중지';
    pauseButton.setAttribute('aria-pressed', String(view.paused));
  }

  function draw() {
    const s = view.state;
    serverState.textContent = s.server.running ? '실행 중' : '중지됨';
    serverState.classList.toggle('is-online', s.server.running);
    serverAddress.textContent = s.server.address;
    serverToggle.textContent = s.server.running ? '서버 중지' : '서버 시작';
    // 있는 상태만 덧붙인다(기존 앱의 연결·끊김·승인 대기·차단 요약)
    const extra = [['끊김', s.counts.offline], ['승인 대기', s.counts.pending], ['차단', s.counts.blocked]]
      .filter(([, n]) => n > 0).map(([label, n]) => ` · ${label} ${n}`).join('');
    deviceCount.textContent = `연결 ${s.counts.online} / 등록 ${s.devices.length}${extra}`;
    issueButton.textContent = s.pairing_qr ? '연결 QR 재발급' : '휴대폰 연결 QR 발급';
    pairTicket.hidden = !s.pairing_qr;
    if (s.pairing_qr) {
      qrImage.src = `data:image/png;base64,${s.pairing_qr.png_base64}`;
      qrAddress.textContent = `서버 주소 ${s.pairing_qr.addr} · 참가 코드는 10분 동안 유효`;
    }
    drawDevices();
    drawApprovals(s.pending);
  }

  async function refresh() {
    try {
      view.state = await api.get('/setup');
      draw();
      drawRefreshLabel(new Date().toLocaleTimeString('ko-KR'));
    } catch (error) {
      announce(status, `연결 상태를 불러오지 못했어요. ${error.message}`, { error: true });
    }
  }

  // 이름 입력 중이거나 확인 창이 열려 있으면 이번 갱신을 건너뛰어 입력을 보존한다.
  const qualityTimer = setInterval(autoMeasureQuality, QUALITY_REFRESH_MS);
  const timer = setInterval(() => {
    if (view.paused) return;
    const editing = deviceList.contains(document.activeElement) && document.activeElement.matches('input');
    if (editing || document.querySelector('dialog[open]')) { drawRefreshLabel('입력 중이라 이번 갱신을 건너뜀'); return; }
    refresh();
  }, REFRESH_MS);
  const offDevices = store.subscribe((_state, area) => { if (area === 'devicesChanged') refresh(); });

  cleanup = [() => clearInterval(timer), () => clearInterval(qualityTimer), offDevices, header.destroy];
  drawRefreshLabel();
  refresh();
}

export function unmount() {
  for (const stop of cleanup) stop();
  cleanup = [];
}
