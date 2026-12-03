// 티켓 확인 화면: 운영 시작·중지, 명단 교체, 카메라 미리보기·선택·초점, 처리 결과, 현장 도구, 현재 행사 주문 목록.
// QR 인식부터 위치폼 수령·기록·출력까지는 백엔드 런타임이 자동으로 처리한다(수동 확정 버튼 없음).
import { announce, button, el } from '../lib/dom.js';
import { goodsChip } from '../lib/goods.js';
import { createHeader, runtimeLabel } from '../lib/header.js';
import { createScanDoor } from './scan-door.js';
import { createSoundPanel } from './scan-sound-panel.js';

const ACTIVE_STATES = new Set(['STARTING', 'RUNNING', 'RECOVERING', 'STOPPING']);
const PROBLEM_STATES = new Set(['RECOVERING', 'ERROR']);
// 배지만으로 원인을 알 수 없는 판정: 백엔드가 보낸 사유를 결과 카드에 적는다.
const REASON_OUTCOMES = new Set(['failed', 'needs_check']);
const RECONNECT_MS = 1000;
const LOAD_RETRY_MS = 3000;
const FRAME_HEADER_BYTES = 8;

const TEST_REQUEST_FRESH_MS = 3000; // 다른 화면의 '테스트 중' 배지를 누르고 이 화면이 그려질 때까지
const SEARCH_DEBOUNCE_MS = 200;
// 인식 뒤 판정이 오지 않는 경우(처리 중 예외 등)에도 목록 선택이 영영 막히지 않게 하는 상한
const PROCESSING_HOLD_MS = 15000;
// 현재 행사 주문 필터(시안 D 빠른 관제와 같음). 주문 검색 화면의 '굿즈 구매'는 이 화면에 두지 않는다.
const ORDER_FILTERS = [['all', '전체'], ['pending', '미처리'], ['received', '처리']];

let cleanup = [];

export function mount(root, { api, store }) {
  const view = { state: null, lastResult: null, running: false };
  const fileNote = el('p', { id: 'file-note', role: 'status' });

  // ── 카메라 선택(현장 설정창 '카메라' 탭) ──
  const cameraSelect = el('select', { className: 'input', id: 'camera', 'aria-describedby': 'camera-preview-note', disabled: true },
    el('option', {}, '불러오는 중'));
  const header = createHeader({ title: '티켓 확인', store });

  // ── 명단·운영 바 ──
  // 첫 조회(카메라 목록 확인 포함, 앱 시작 직후 약 3초) 전에는 '명단 없음·0건'으로 오인하지 않게 불러오는 중으로 둔다.
  const rosterSummary = el('span', { id: 'excel-filename', className: 'is-loading' }, '불러오는 중');
  const rosterInput = el('input', { id: 'excel', type: 'file', accept: '.xlsx,.xlsm', hidden: true, 'aria-label': '위치폼 엑셀 선택' });
  const chooseButton = button('파일 선택', () => rosterInput.click(), { 'aria-controls': 'excel', 'aria-describedby': 'file-note', dataset: { action: 'choose-excel' } });
  const stopButton = button('스캔 중지', () => stopRuntime(), { id: 'change-roster', variant: 'stop', 'aria-describedby': 'file-note' });
  const startButton = button('운영 시작', () => startRuntime(), { id: 'start-operation', variant: 'primary', disabled: true });
  const operationBar = el('section', { className: 'operation-bar', 'aria-label': '행사 명단과 운영' },
    el('div', { className: 'excel-control' },
      el('div', { className: 'roster-heading' }, el('strong', {}, '행사 명단'), el('span', { className: 'info' }, '위치폼 · .xlsx')),
      el('div', { className: 'excel-picker' }, el('div', { className: 'roster-file' }, rosterSummary), chooseButton, rosterInput),
      fileNote),
    // 위치폼 열기·재로그인은 자주 쓰는 운영 동작이라 명단 줄(스캔 시작·중지 옆)에 둔다
    el('div', { className: 'operation-controls' },
      button('위치폼 열기', () => witchform('/scan/witchform/open'), { id: 'witchform-open' }),
      button('위치폼 재로그인', () => witchform('/scan/witchform/relogin'), { id: 'witchform-relogin' }),
      stopButton, startButton));

  // ── 카메라 ──
  const cameraStatus = el('span', { className: 'camera-status', id: 'camera-status' }, '대기');
  const canvas = el('canvas', { className: 'camera-canvas', width: 640, height: 360, 'aria-label': '카메라 미리보기' });
  const previewNote = el('span', { className: 'camera-preview-label', id: 'camera-preview-note', role: 'status' });
  const cameraFeed = el('div', { className: 'camera-feed' }, canvas, previewNote);
  const recentList = el('ol', { className: 'recent-list', id: 'recent-scans' });
  const recentEmpty = el('p', { className: 'info', id: 'recent-empty' }, '아직 처리한 QR이 없어요.');
  // 처리상태는 처리·중복·미처리 세 가지만 쓴다(PRD F39~F42). 처리되지 못한 결과는 '미처리' + 사유 문구.
  // 결과 종류 → [배지 글자, 색, 모양·테두리 묶음, 주문을 못 찾았을 때 이름, 미처리 사유]
  const OUTCOMES = {
    received: ['처리', 'is-success', 'success'],
    already_processed: ['중복', 'is-info', 'duplicate'],
    not_found: ['미처리', 'is-danger', 'not-found', '명단에 없는 주문', '명단에 없는 주문'],
    cancelled: ['미처리', 'is-danger', 'failed', '취소된 주문', '취소된 주문'],
    not_paid: ['미처리', 'is-danger', 'failed', '결제 완료가 아닌 주문', '결제 완료가 아닌 주문'],
    needs_check: ['미처리', 'is-warning', 'uncertain', undefined, '처리 결과 확인 필요'],
    failed: ['미처리', 'is-danger', 'failed', '주문 확인 불가', '처리 실패'],
  };
  const RECENT_LIMIT = 5;
  const received = el('strong', { dataset: { count: 'received' }, 'aria-label': '불러오는 중' }, '—');
  const pending = el('strong', { dataset: { count: 'pending' }, 'aria-label': '불러오는 중' }, '—');

  // ── 현장 설정창 '카메라' 탭: 카메라 선택·목록 새로고침, 초점, 카메라 고급 설정 ──
  const focusMode = el('select', { className: 'input', id: 'focus-mode' }, el('option', { value: 'auto' }, '자동'), el('option', { value: 'manual' }, '수동'));
  const focusValue = el('input', { id: 'focus-value', type: 'range', min: 0, max: 255, value: 128, disabled: true });
  const focusOutput = el('output', { id: 'focus-output' }, '128');
  const fieldStatus = el('p', { id: 'focus-note', role: 'status' });
  const settingsGroup = (title, ...children) => el('section', { className: 'scan-settings-group' }, el('h3', {}, title), ...children);
  const cameraPane = el('div', { className: 'scan-camera-pane' },
    settingsGroup('카메라',
      // 그룹 제목이 '카메라'라 선택칸 라벨은 화면에서 숨기고 읽기 프로그램용으로만 남긴다(CSS)
      el('div', { className: 'header-camera' }, el('label', { for: 'camera' }, '카메라'), cameraSelect),
      button('카메라 목록 새로고침', () => refreshCameras(), { id: 'refresh-cameras' })),
    settingsGroup('초점',
      el('label', {}, '초점 모드', focusMode),
      el('label', {}, '수동 초점', focusValue, focusOutput),
      fieldStatus,
      button('카메라 고급 설정', () => witchform('/scan/camera/settings'), { id: 'camera-settings' })));

  // ── 현장 설정창 '사운드' 탭: 설정 화면과 같은 스캔 사운드 기능 ──
  const soundPanel = createSoundPanel({ api });

  const aside = el('aside', { className: 'work-aside' },
    el('section', { className: 'camera-panel' }, el('div', { className: 'section-head' }, el('span', { className: 'section-title' }, 'QR 스캔'), cameraStatus), cameraFeed),
    el('div', { className: 'metrics', 'aria-label': '현재 행사 주문 현황' },
      el('div', { className: 'metric' }, received, el('span', {}, '처리')),
      el('div', { className: 'metric' }, pending, el('span', {}, '미처리'))),
    recentSection());

  // ── 최근 처리 ──
  function recentSection() {
    return el('section', { className: 'recent-scans', 'aria-labelledby': 'recent-title' },
      el('div', { className: 'section-head' }, el('h2', { className: 'h2', id: 'recent-title' }, '최근 처리'), el('span', { className: 'info' }, `최근 ${RECENT_LIMIT}건`)),
      el('div', { className: 'recent-body' }, recentList, recentEmpty));
  }

  // ── 처리 결과 ──
  const resultStatus = el('span', { className: 'badge', id: 'result-status' }, '대기');
  const resultName = el('h2', { className: 'order-name' }, '다음 QR 대기');
  const resultGoods = el('p', { className: 'goods-flag', hidden: true });
  const resultId = el('p', { className: 'order-id' });
  const resultPhone = el('span', { dataset: { phone: '' } });
  const resultContact = el('p', { className: 'order-contact', hidden: true }, '연락처 ', resultPhone);
  const statusNote = el('p', { className: 'status-note', role: 'status' });
  const receivedAt = el('p', { className: 'order-received', id: 'order-received', hidden: true });
  const seatLine = el('p', { className: 'order-received', id: 'order-seat', hidden: true });
  const ticketLine = el('p', { className: 'order-received', id: 'order-tickets', hidden: true });
  const goodsLines = el('div', { className: 'goods-lines', tabIndex: 0, 'aria-label': '스캔한 주문의 굿즈 목록' });
  const purchaseTitle = el('h3', { className: 'goods-heading' }, '추가 구매 상품');
  const purchase = el('section', { className: 'purchase-items', 'aria-label': '추가 구매 상품', hidden: true }, purchaseTitle, goodsLines);
  const result = el('section', { className: 'result-panel scan-result', id: 'result', 'aria-label': '처리 결과', 'aria-live': 'polite' },
    el('div', { className: 'result-top' }, resultStatus),
    el('div', { className: 'scan-identity' }, resultName, resultGoods, resultId, resultContact, seatLine, ticketLine, receivedAt, statusNote),
    purchase);

  // ── 현재 행사 주문: 처리 결과 아래에서 바로 사람을 찾는다(시안 D). 행을 누르면 결과 카드에 그 주문을 보인다. ──
  const orderView = { q: '', filter: 'all', selected: null, orders: [] };
  const orderTotal = el('span', { dataset: { orderTotal: '' } }, '0');
  const orderSearch = el('input', { type: 'search', placeholder: '이름·연락처·주문번호', 'aria-label': '이름 연락처 주문번호 검색' });
  const orderFilterButtons = ORDER_FILTERS.map(([key, label]) => el('button', { type: 'button', onclick: () => setOrderFilter(key), dataset: { filter: key }, 'aria-pressed': String(key === 'all') }, label));
  const orderList = el('div', { className: 'mini-list', id: 'order-list', 'aria-label': '주문 목록' });
  const orderEmpty = el('p', { id: 'search-empty', hidden: true });
  const scanOrders = el('section', { className: 'scan-orders', 'aria-labelledby': 'scan-orders-title' },
    el('div', { className: 'section-head' }, el('h2', { className: 'h2', id: 'scan-orders-title' }, '현재 행사 주문'), el('span', {}, orderTotal, '건')),
    el('label', { className: 'search' }, orderSearch),
    el('div', { className: 'filters', 'aria-label': '수령 상태 필터' }, orderFilterButtons),
    el('div', { className: 'list-heading' }, el('span', {}, '주문'), el('span', {}, '굿즈 상태')),
    orderList, orderEmpty);

  const workContent = el('div', { className: 'work-content' }, aside,
    el('main', { className: 'work-main' }, el('div', { className: 'list-workspace' }, result, scanOrders)));
  const door = createScanDoor({ content: workContent, header: header.element, panes: [
    { key: 'sound', label: '사운드', element: soundPanel.element },
    { key: 'camera', label: '카메라', element: cameraPane },
  ] });
  root.append(header.element, operationBar, door.element);
  door.start();

  // ── 그리기 ──
  function drawRuntime(state) {
    view.running = ACTIVE_STATES.has(state.runtime.state);
    startButton.hidden = view.running;
    stopButton.hidden = !view.running;
    stopButton.disabled = state.runtime.state === 'STOPPING';
    chooseButton.disabled = view.running;
    cameraSelect.disabled = !view.state || state.runtime.state === 'STARTING' || state.runtime.state === 'STOPPING';
    cameraStatus.textContent = cameraText(state);
    // 로그인 대기·오류는 사유를 늘 보이고, 그 상태가 끝나면 지운다. 스캔별 실패 사유는 판정(drawOutcome)이 채운다.
    if (PROBLEM_STATES.has(state.runtime.state)) {
      statusNote.textContent = state.runtime.message || '';
      view.noteFromRuntime = true;
    } else if (view.noteFromRuntime) {
      statusNote.textContent = '';
      view.noteFromRuntime = false;
    }
    document.body.dataset.stage = view.outcomeStage || (state.runtime.state === 'ERROR' ? 'print-error' : view.lastResult ? 'processing' : 'idle');
  }

  function cameraText(state) {
    if (!view.running) return '중지됨';
    return state.runtime.state === 'RUNNING' ? '다음 QR 대기' : runtimeLabel(state.runtime.state);
  }

  // 주문을 인식하면 판정이 올 때까지 '처리 중'으로 둔다(이미 수령된 주문도 정상처럼 보이지 않게).
  function drawResult(order) {
    view.lastResult = order;
    if (!order) return;
    view.outcomeStage = '';
    document.body.dataset.stage = 'processing';
    resultStatus.textContent = '처리 중';
    resultStatus.className = 'badge is-warning';
    delete resultStatus.dataset.outcome;
    resultName.textContent = order.name || '이름 없음';
    resultId.textContent = order.order_number;
    resultPhone.textContent = order.phone || '없음';
    resultContact.hidden = false;
    // 좌석·입장권(기존 앱 결과 카드와 같음). 없으면 줄을 숨긴다.
    seatLine.hidden = !order.seat;
    seatLine.textContent = order.seat ? `좌석 ${order.seat}` : '';
    ticketLine.hidden = !order.ticket_items?.length;
    ticketLine.textContent = order.ticket_items?.length ? `입장권 ${order.ticket_items.join(', ')}` : '';
    receivedAt.hidden = !order.received_at;
    receivedAt.textContent = order.received_at ? `수령 시각 ${order.received_at}` : '';
    purchase.hidden = !order.goods_items.length;
    // 이미 받은 주문을 다시 찍은 경우(곧 '중복' 판정)는 처음부터 '지급됨'으로 그린다(강조가 잠깐 보이지 않게)
    drawGoods(order.goods_quantity || 0, order.received);
    goodsLines.replaceChildren(...order.goods_items.map((item) => el('div', { className: 'goods-line' }, el('span', {}, item))));
  }

  // 굿즈를 산 주문은 이름 아래 굿즈 수량과 굿즈 칸 강조(입장권은 빼고 센다). 중복이면 회색 '지급됨'.
  function drawGoods(quantity, given) {
    resultGoods.hidden = !quantity;
    resultGoods.replaceChildren(...(quantity ? [goodsChip(quantity, { given })] : []));
    purchaseTitle.textContent = given ? `굿즈 ${quantity}개 · 지급됨` : `굿즈 ${quantity}개`;
    result.classList.toggle('has-goods', quantity > 0 && !given);
    result.classList.toggle('goods-given', quantity > 0 && given);
  }

  function drawOutcome(outcome) {
    endScan();
    const [label, tone, kind, unknownName, reason] = OUTCOMES[outcome.outcome] || OUTCOMES.failed;
    view.outcomeStage = kind;
    document.body.dataset.stage = kind;
    resultStatus.textContent = label;
    resultStatus.className = `badge ${tone}`;
    resultStatus.dataset.outcome = kind;
    // 판정한 주문이 화면의 주문과 다르면(명단 없음·취소·확인 불가) 큰 제목이 사유 이름이 된다.
    const sameOrder = view.lastResult && outcome.order_id && view.lastResult.order_number === outcome.order_id;
    const shownName = sameOrder ? null : outcome.name || unknownName || '주문 확인 불가';
    // 미처리 사유. 확인 필요·실패는 백엔드가 보낸 구체적인 원인을 덧붙인다(예: 브라우저 응답 지연).
    // 큰 제목이 이미 사유(예: '명단에 없는 주문')면 같은 글자를 반복하지 않는다.
    const detail = REASON_OUTCOMES.has(outcome.outcome) && outcome.message ? outcome.message : '';
    // 처리는 됐고 영수증만 못 뽑은 경우(PRD F20·F35): '처리' 배지에 사유를 붙이고 재출력 위치를 알린다
    const printNote = outcome.print_failed ? '영수증 출력 실패 · 주문 검색에서 재출력' : '';
    const note = [reason && reason !== shownName ? reason : '', detail, printNote].filter(Boolean).join(' · ');
    if (note) {
      statusNote.textContent = note;
      view.noteFromRuntime = false;
    } else if (!view.noteFromRuntime) {
      statusNote.textContent = ''; // 로그인 대기·오류 사유는 판정으로 지우지 않는다
    }
    if (sameOrder) drawGoods(view.lastResult.goods_quantity || 0, kind === 'duplicate');
    // 판정한 주문이 화면의 주문과 다르면 직전 손님 정보를 지운다.
    if (!sameOrder) {
      view.lastResult = null;
      resultName.textContent = shownName;
      resultId.textContent = outcome.order_id || '';
      resultContact.hidden = true;
      receivedAt.hidden = true;
      seatLine.hidden = true;
      ticketLine.hidden = true;
      purchase.hidden = true;
      resultGoods.hidden = true;
      result.classList.remove('has-goods', 'goods-given');
    }
  }

  // 목록에서 고른 주문을 결과 카드에 보인다. 배지는 스캔 판정이 아니라 주문의 처리 상태다.
  // 스캔 판정을 기다리는 동안에는 결과 카드를 바꾸지 않는다(판정 표시가 가려지지 않게).
  function selectOrder(order) {
    if (view.processing) return;
    drawResult({ ...order, received_at: order.received ? order.time_text : '' });
    orderView.selected = order.order_number;
    // 운영 상태가 바뀌어 다시 그려도 '처리 중' 모양이 되지 않게 대기 모양을 유지한다
    view.outcomeStage = 'idle';
    document.body.dataset.stage = 'idle';
    resultStatus.textContent = order.received ? '처리' : '미처리';
    resultStatus.className = `badge ${order.received ? 'is-success' : order.needs_check ? 'is-warning' : ''}`;
    delete resultStatus.dataset.outcome;
    statusNote.textContent = order.needs_check ? '처리 결과 확인 필요' : '';
    view.noteFromRuntime = false;
    drawOrders();
  }

  // 실제 스캔(인식→판정) 동안 목록 선택을 막고, 고른 주문 표시는 끝낸다
  function beginScan() {
    view.processing = true;
    clearTimeout(view.processingTimer);
    view.processingTimer = setTimeout(() => { view.processing = false; }, PROCESSING_HOLD_MS);
    clearSelection();
  }
  function endScan() {
    view.processing = false;
    clearTimeout(view.processingTimer);
    clearSelection();
  }
  function clearSelection() {
    if (!orderView.selected) return;
    orderView.selected = null;
    drawOrders();
  }

  function drawOrders() {
    const focused = orderList.contains(document.activeElement) ? document.activeElement.dataset.order : null;
    orderList.replaceChildren(...orderView.orders.map((o) => {
      const row = el('button', { className: 'order-row', type: 'button', dataset: { order: o.order_number }, 'aria-controls': 'result', 'aria-pressed': String(o.order_number === orderView.selected) },
        el('span', { className: 'row-identity' }, el('strong', { className: 'row-name' }, o.name || '이름 없음'), o.goods_quantity ? goodsChip(o.goods_quantity) : null,
          el('small', { className: 'row-meta' }, o.order_number)),
        el('span', { className: `badge ${o.received ? 'is-success' : o.needs_check ? 'is-warning' : ''}` }, o.received ? '처리' : '미처리'));
      row.addEventListener('click', () => selectOrder(o));
      return row;
    }));
    if (focused) orderList.querySelector(`[data-order="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  function setOrderFilter(key) {
    orderView.filter = key;
    for (const b of orderFilterButtons) b.setAttribute('aria-pressed', String(b.dataset.filter === key));
    loadOrders();
  }

  let orderDebounce = null;
  orderSearch.addEventListener('input', () => {
    clearTimeout(orderDebounce);
    orderDebounce = setTimeout(() => { orderView.q = orderSearch.value.trim(); loadOrders(); }, SEARCH_DEBOUNCE_MS);
  });

  // 명단 변경·판정·필터가 겹치면 응답 순서가 바뀔 수 있다. 가장 최근 요청의 응답만 그린다.
  let orderSeq = 0;
  async function loadOrders() {
    const seq = ++orderSeq;
    orderList.setAttribute('aria-busy', 'true');
    try {
      const data = await api.get(`/orders?${new URLSearchParams({ q: orderView.q, filter: orderView.filter })}`);
      if (seq !== orderSeq) return;
      orderView.orders = data.orders;
      orderTotal.textContent = String(data.total);
      const selected = data.orders.find((o) => o.order_number === orderView.selected);
      if (selected) selectOrder(selected); // 처리 상태가 바뀌었으면 결과 카드도 맞춘다
      else drawOrders();
      const searching = orderView.q || orderView.filter !== 'all';
      orderEmpty.hidden = data.orders.length > 0;
      orderEmpty.textContent = data.total === 0 ? '명단에 주문이 없어요.' : searching ? '일치하는 주문이 없어요.' : '표시할 주문이 없어요.';
    } catch (error) {
      if (seq !== orderSeq) return;
      orderEmpty.hidden = false;
      orderEmpty.textContent = `주문을 불러오지 못했어요. ${error.message}`;
    } finally {
      if (seq === orderSeq) orderList.removeAttribute('aria-busy');
    }
  }

  function drawRecent(items) {
    recentList.replaceChildren(...items.slice(0, RECENT_LIMIT).map((item) => {
      const [label, tone, kind, unknownName, reason] = OUTCOMES[item.outcome] || OUTCOMES.failed;
      const badge = el('span', { className: `badge ${tone}`, dataset: { outcome: kind } }, label);
      // 미처리 행은 이름 뒤에 사유를 붙여 배지가 같아도 원인을 구분한다(이름이 곧 사유인 경우는 한 번만)
      const name = item.name || unknownName || item.order_id || '주문 확인 불가';
      return el('li', { className: 'recent-row' },
        el('span', { className: 'recent-time' }, (item.at || '').slice(0, 5)),
        // 이름은 말줄임, 굿즈 칩은 잘리지 않게 이름 글자를 따로 감싼다
        el('span', { className: 'recent-name' }, el('span', { className: 'recent-name-text' }, reason && name !== reason ? `${name} · ${reason}` : name),
          item.goods_quantity ? goodsChip(item.goods_quantity, { given: item.outcome === 'already_processed', compact: true }) : null),
        badge);
    }));
    recentEmpty.hidden = items.length > 0;
  }

  function drawScanState(s) {
    view.state = s;
    cameraSelect.disabled = ['STARTING', 'STOPPING'].includes(store.get().runtime?.state);
    cameraSelect.replaceChildren(...(s.cameras.length ? s.cameras : [{ index: s.camera_index, name: '카메라를 찾지 못함' }])
      .map((c) => el('option', { value: String(c.index), selected: c.index === s.camera_index }, c.name)));
    previewNote.textContent = s.cameras.find((c) => c.index === s.camera_index)?.name || '';
    rosterSummary.textContent = !s.roster.present ? '명단 파일을 선택하세요'
      : s.roster.readable ? `현재 명단 · 주문 ${s.roster.total}건` : '명단 파일을 읽지 못했어요. 다른 프로그램에서 열려 있는지 확인하세요.';
    startButton.disabled = !s.roster.present;
    startButton.title = s.roster.present ? '' : '행사 명단 파일을 먼저 선택하세요';
    if (!s.roster.present) chooseButton.className = 'btn primary';
    received.textContent = String(s.roster.received);
    pending.textContent = String(s.roster.pending);
    received.removeAttribute('aria-label');
    pending.removeAttribute('aria-label');
    rosterSummary.classList.remove('is-loading');
    focusMode.value = s.focus.mode;
    // 카메라가 알려 준 초점 범위를 쓰고, 수동 초점을 지원하지 않으면 슬라이더를 잠근다(기존 앱과 같음).
    if (Number.isFinite(s.focus.min)) focusValue.min = String(s.focus.min);
    if (Number.isFinite(s.focus.max)) focusValue.max = String(s.focus.max);
    view.manualFocusUnsupported = s.focus.manual_supported === false;
    focusValue.disabled = s.focus.mode !== 'manual' || view.manualFocusUnsupported;
    // 슬라이더를 끄는 중이면 저장값으로 되돌리지 않는다.
    if (s.focus.value != null && document.activeElement !== focusValue) { focusValue.value = String(s.focus.value); focusOutput.textContent = String(Math.round(s.focus.value)); }
    // 미지원 안내는 처음 알게 됐을 때 한 번만 쓴다(다시 읽을 때마다 위치폼 오류 같은 다른 문구를 덮지 않게).
    if (view.manualFocusUnsupported && !view.unsupportedNoted) { fieldStatus.textContent = '수동 초점 미지원'; view.unsupportedNoted = true; }
    // 마지막 결과·최근 목록은 화면을 처음 열 때만 서버 값으로 채운다.
    // 이후에는 이벤트로만 갱신해, 늦게 도착한 조회 응답이 새 판정을 덮지 않게 한다.
    if (!view.restored) {
      view.restored = true;
      if (s.last_result) drawResult(s.last_result);
      view.recent = s.recent_outcomes || [];
      drawRecent(view.recent);
      const latest = view.recent[0];
      if (latest && (!s.last_result || latest.order_id === s.last_result.order_number || !latest.name)) drawOutcome(latest);
    }
  }

  // 명단 감시로 자주 다시 읽는다. 가장 최근 요청의 응답만 그린다(늦게 온 옛 집계가 덮지 않게).
  let loadSeq = 0;
  async function load() {
    const seq = ++loadSeq;
    try {
      const state = await api.get('/scan');
      if (seq === loadSeq) drawScanState(state);
    } catch (error) {
      if (seq !== loadSeq) return;
      announce(fileNote, `티켓 확인 상태를 불러오지 못했어요. ${error.message}`, { error: true });
      if (!view.state) {
        // 첫 조회 실패: '불러오는 중'에 멈추지 않게 알리고 잠시 뒤 다시 읽는다.
        rosterSummary.textContent = '명단 상태를 불러오지 못했어요';
        rosterSummary.classList.remove('is-loading');
        clearTimeout(view.retryTimer);
        view.retryTimer = setTimeout(load, LOAD_RETRY_MS);
      }
    }
  }

  async function act(action, target, successText) {
    try {
      const outcome = await action();
      announce(target, successText || '');
      return outcome;
    } catch (error) {
      announce(target, error.message, { error: true });
      return null;
    }
  }

  function startRuntime() { act(() => api.post('/scan/start'), fileNote); }
  function stopRuntime() { act(() => api.post('/scan/stop'), fileNote); }
  function witchform(path, text) { act(() => api.post(path), fieldStatus, text); }

  async function refreshCameras() {
    const outcome = await act(() => api.get('/scan/cameras'), fieldStatus);
    if (outcome) drawScanState({ ...view.state, cameras: outcome.cameras });
  }

  cameraSelect.addEventListener('change', () => act(() => api.post('/scan/camera', { index: Number(cameraSelect.value) }), fieldStatus));
  focusMode.addEventListener('change', () => { focusValue.disabled = focusMode.value !== 'manual' || view.manualFocusUnsupported; saveFocus(); });
  focusValue.addEventListener('input', () => { focusOutput.textContent = focusValue.value; });
  focusValue.addEventListener('change', saveFocus);
  async function saveFocus() {
    const body = { mode: focusMode.value, value: focusMode.value === 'manual' ? Number(focusValue.value) : null };
    const outcome = await act(() => api.put('/scan/focus', body), fieldStatus);
    if (!outcome) return;
    announce(fieldStatus, outcome.message);
    // 카메라가 수동 초점을 거부해 자동으로 되돌린 경우 화면도 맞춘다.
    focusMode.value = outcome.focus.mode;
    view.manualFocusUnsupported = outcome.focus.manual_supported === false;
    focusValue.disabled = outcome.focus.mode !== 'manual' || view.manualFocusUnsupported;
  }

  rosterInput.addEventListener('change', async () => {
    const file = rosterInput.files[0];
    rosterInput.value = '';
    if (!file) return;
    const outcome = await act(() => api.upload(`/scan/roster?name=${encodeURIComponent(file.name)}`, file), fileNote);
    if (outcome) {
      announce(fileNote, `${file.name} 명단을 적용했어요.${outcome.restored ? ` 처리 완료 ${outcome.restored}건을 이어 받았어요.` : ''}`);
      load();
      loadOrders();
    }
  });

  // ── 카메라 미리보기(최신 프레임만 그림) ──
  const context = canvas.getContext('2d');
  let socket = null;
  let closed = false;
  let drawing = false;
  let pendingFrame = null;
  async function drawFrame(buffer) {
    if (drawing) { pendingFrame = buffer; return; }
    drawing = true;
    try {
      const bitmap = await createImageBitmap(new Blob([buffer.slice(FRAME_HEADER_BYTES)], { type: 'image/jpeg' }));
      if (canvas.width !== bitmap.width) { canvas.width = bitmap.width; canvas.height = bitmap.height; }
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      cameraFeed.classList.add('has-frame');
    } catch {
      // 깨진 프레임 하나는 건너뛴다(다음 프레임이 곧 온다).
    } finally {
      drawing = false;
      if (pendingFrame) { const next = pendingFrame; pendingFrame = null; drawFrame(next); }
    }
  }
  function openCamera() {
    socket = new WebSocket(api.eventsUrl.replace(/\/events$/, '/camera'));
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('open', () => socket.send(JSON.stringify({ token: api.token })));
    socket.addEventListener('message', (event) => drawFrame(event.data));
    socket.addEventListener('close', () => { if (!closed) setTimeout(openCamera, RECONNECT_MS); });
  }
  openCamera();

  const off = store.subscribe((state, area) => {
    if (area === 'runtime' || area === 'connection') drawRuntime(state);
    if (area === 'scanResult') { beginScan(); drawResult(state.scanResult); statusNote.textContent = ''; load(); }
    if (area === 'scanOutcome') {
      view.recent = [state.scanOutcome, ...(view.recent || [])].slice(0, RECENT_LIMIT);
      drawRecent(view.recent);
      drawOutcome(state.scanOutcome);
      soundPanel.load();
    }
    if (area === 'settingsChanged') soundPanel.load();
    if (area === 'openTestTools') openTestTools();
    // 재연결이 끝나 빈 메시지가 오면 운영 상태 문구로 돌아간다('재연결 중'이 남지 않게).
    if (area === 'cameraStatus') cameraStatus.textContent = state.cameraStatus.message || cameraText(state);
    if (area === 'ordersChanged') { load(); loadOrders(); }
  });
  function openTestTools() {
    door.openPane('sound');
    soundPanel.openTest();
  }
  const testRequest = store.get().openTestTools;
  if (testRequest && Date.now() - testRequest.at < TEST_REQUEST_FRESH_MS) openTestTools();
  drawRuntime(store.get());
  cleanup = [off, header.destroy, door.destroy, () => { closed = true; socket?.close(); clearTimeout(view.retryTimer); clearTimeout(orderDebounce); clearTimeout(view.processingTimer); }];
  load();
  loadOrders();
  soundPanel.load();
}

export function unmount() {
  for (const stop of cleanup) stop();
  cleanup = [];
  delete document.body.dataset.stage;
}
