// 주문 검색 화면: 현재 행사 주문 목록·검색·수령 상태 필터, 상세, 영수증 미리보기·재출력, 처리 기록 초기화.
// API: /local/v1/orders. 재출력은 수령 기록을 바꾸지 않는다.
import { announce, button, confirmAction, el } from '../lib/dom.js';
import { goodsChip } from '../lib/goods.js';
import { createHeader } from '../lib/header.js';

const SEARCH_DEBOUNCE_MS = 200;
// 처리상태 이름(PRD F39): 미처리·처리
const FILTERS = [['all', '전체'], ['pending', '미처리'], ['received', '처리'], ['goods', '굿즈 구매']];

let cleanup = [];

export function mount(root, { api, store }) {
  const header = createHeader({ title: '주문 검색', store });
  const view = { q: '', filter: 'all', selected: null, data: null, loading: false };

  const total = el('span', { dataset: { orderTotal: '' } }, '0');
  const shownCount = el('span', { dataset: { searchCount: '' } }, '0');
  const search = el('input', { type: 'search', placeholder: '이름·연락처·주문번호·상품·기기', 'aria-label': '이름 연락처 주문번호 상품 기기 검색' });
  const filterButtons = FILTERS.map(([key, label]) => el('button', { type: 'button', onclick: () => setFilter(key), dataset: { filter: key }, 'aria-pressed': String(key === 'all') }, label));
  const list = el('div', { className: 'mini-list', id: 'order-list', 'aria-label': '주문 목록' });
  const empty = el('p', { id: 'search-empty', hidden: true });
  const listSection = el('section', { className: 'pc-paper' },
    el('div', { className: 'section-head' }, el('h2', { className: 'h2' }, '주문 ', total, '건'),
      el('span', { className: 'info', role: 'status', 'aria-atomic': 'true' }, '표시 ', shownCount, '건'),
      // 명단 파일 변경은 자동으로 다시 읽지만, 기존 앱처럼 손으로도 다시 읽을 수 있게 둔다.
      button('새로고침', () => load(), { id: 'orders-refresh', 'aria-controls': 'order-list' })),
    el('label', { className: 'search' }, search),
    el('div', { className: 'filters', 'aria-label': '수령 상태 필터' }, filterButtons),
    el('div', { className: 'list-heading' }, el('span', {}, '주문'), el('span', {}, '굿즈 상태')),
    list, empty);

  // ── 상세 ──
  const detailBadge = el('span', { className: 'badge', id: 'result-status' });
  const detailName = el('h2', { className: 'order-name' });
  const detailGoods = el('p', { className: 'goods-flag', hidden: true });
  const detailProcessed = el('p', { className: 'order-processed', id: 'order-processed', hidden: true });
  const detailId = el('p', { className: 'order-id' });
  const detailPhone = el('span', { dataset: { phone: '' } });
  const goodsLines = el('div', { className: 'goods-lines' });
  const seat = el('dd', { dataset: { seat: '' } });
  const tickets = el('dd');
  const processedAt = el('dd', { dataset: { processed: '' } });
  const station = el('dd', { dataset: { station: '' } });
  const actionMessage = el('p', { className: 'action-message', role: 'status' });
  const copyButton = button('주문번호 복사', () => copyOrderNumber(), { dataset: { action: 'copy-id' } });
  const previewButton = button('영수증 미리보기', () => openPreview(previewButton), { dataset: { action: 'preview-receipt' } });
  const printButton = button('영수증 재출력', () => reprint(printButton), { variant: 'primary', dataset: { action: 'print' } });
  // 처리 결과 확인 필요(위치폼 처리 여부 모름): PC 담당자만 실제 결과로 확정한다(PRD F17·F27). 확정 전에는 스캔해도 처리하지 않는다.
  const resolveReceived = button('처리로 확정', () => resolve('received', resolveReceived), { variant: 'primary', dataset: { action: 'resolve-received' } });
  const resolvePending = button('미처리로 확정', () => resolve('pending', resolvePending), { dataset: { action: 'resolve-pending' } });
  const checkBlock = el('div', { className: 'needs-check', id: 'order-needs-check', hidden: true },
    el('p', { className: 'needs-check-reason' }, '처리 결과 확인 필요'),
    el('div', { className: 'result-actions' }, resolveReceived, resolvePending));
  const detailEmpty = el('p', { className: 'info' }, '목록에서 주문을 고르면 상세가 보여요.');
  const detailBody = el('div', { hidden: true },
    el('div', { className: 'result-top' }, el('span', { className: 'result-context' }, '선택한 주문'), detailBadge),
    detailProcessed,
    checkBlock,
    detailName, detailGoods, detailId, el('p', { className: 'order-contact' }, '연락처 ', detailPhone),
    goodsLines,
    el('section', { className: 'work-history' }, el('h3', {}, '현재 행사 처리 내역'),
      el('dl', {}, el('dt', {}, '좌석'), seat, el('dt', {}, '입장권'), tickets, el('dt', {}, '처리 시각'), processedAt, el('dt', {}, '처리 기기'), station),
      copyButton),
    el('div', { className: 'result-actions' }, previewButton, printButton));
  const detail = el('section', { className: 'result-panel', id: 'result', tabIndex: -1, 'aria-label': '선택한 주문 상세', 'aria-live': 'polite' }, detailEmpty, detailBody, actionMessage);

  // ── 상품별 수량: 최상단 전체 폭(입장권 제외, 행사 전체 기준) ──
  // 한 줄 칸(이름 1줄 말줄임 · 남은 수량 · / 전체). 주문 총수량 순 고정이라 스캔 중에도 칸 자리가 그대로다.
  // 기본 2줄, 넘칠 때만 '전체 N종 보기'로 펼친다(가로 스크롤 없음). 근거: docs/research/orders-layout-goods-summary.md, goods-tile-density.md
  const remainingLines = el('dl', { className: 'order-goods-counts', id: 'goods-remaining-lines' });
  const remainingEmpty = el('p', { className: 'info', id: 'goods-remaining-empty', hidden: true }, '추가 구매 상품 없음');
  const expandButton = button('', () => setGoodsExpanded(!view.goodsExpanded), { id: 'goods-expand', className: 'btn secondary goods-expand', hidden: true, 'aria-expanded': 'false', 'aria-controls': 'goods-remaining-lines' });
  // 입장권 분류(원본 앱 '티켓 상품 분류'): 고른 상품은 굿즈 수량·상품 줄·굿즈 표시에서 빠지고 상세의 '입장권'에만 보인다.
  // 영수증 편집의 '입장권으로 분류할 상품'과 같은 설정(ticket_product_names)이다.
  const classifyButton = button('입장권 분류', () => openTicketDialog(), { id: 'ticket-classify', 'aria-haspopup': 'dialog' });
  const remainingSection = el('section', { className: 'pc-paper order-goods-summary', id: 'goods-remaining', 'aria-labelledby': 'goods-summary-title' },
    el('div', { className: 'order-goods-heading' }, el('h2', { className: 'h2', id: 'goods-summary-title' }, '상품별 수량'), el('span', { className: 'info' }, '미처리 수량'), expandButton, classifyButton),
    remainingLines, remainingEmpty);

  function setGoodsExpanded(open) {
    view.goodsExpanded = open;
    remainingSection.classList.toggle('is-expanded', open);
    expandButton.setAttribute('aria-expanded', String(open));
    fitGoodsToggle();
  }

  // 접힌 높이를 넘치거나 이름이 하나라도 잘렸을 때 펼치기 버튼을 보인다(펼치면 이름 전체가 보임, 툴팁에 기대지 않음).
  // 다시 읽기·창 크기 변경 때 다시 판단하고, 펼친 상태는 유지한다.
  function fitGoodsToggle() {
    const count = remainingLines.children.length;
    const nameCut = [...remainingLines.querySelectorAll('dt')].some((dt) => dt.scrollWidth > dt.clientWidth + 1);
    const overflowing = view.goodsExpanded || nameCut || remainingLines.scrollHeight > remainingLines.clientHeight + 1;
    expandButton.hidden = !overflowing;
    expandButton.textContent = view.goodsExpanded ? '접기' : (nameCut && remainingLines.scrollHeight <= remainingLines.clientHeight + 1 ? '이름 전체 보기' : `전체 ${count}종 보기`);
  }

  function drawRemaining(items = []) {
    remainingLines.replaceChildren(...items.map((item) => el('div', { className: item.remaining === 0 ? 'is-soldout' : '' },
      el('dt', {}, item.name),
      el('dd', {}, el('strong', {}, String(item.remaining)), '개', el('small', {}, ` / ${item.total}`)))));
    remainingEmpty.hidden = items.length > 0;
    requestAnimationFrame(fitGoodsToggle);
  }
  const goodsObserver = new ResizeObserver(() => fitGoodsToggle());
  goodsObserver.observe(remainingLines);

  // ── 처리 기록 관리 ──
  const resetStatus = el('p', { role: 'status' });
  const resetButton = button('처리 기록 초기화…', () => resetProcessing(), { dataset: { action: 'reset-log' } });
  const recordTools = el('details', { className: 'field-tools' }, el('summary', {}, '처리 기록 관리'),
    el('div', {}, el('p', {}, '운영을 중지한 뒤 현재 행사의 수령 기록을 비울 수 있어요. 명단은 유지되고 백업(data.xlsx.bak)이 남아요.'), resetButton, resetStatus));

  root.append(header.element, el('div', { className: 'work-content' },
    remainingSection,
    el('main', { className: 'work-main' }, el('div', { className: 'order-layout' }, listSection, detail), recordTools)));

  function setFilter(key) {
    view.filter = key;
    for (const b of filterButtons) b.setAttribute('aria-pressed', String(b.dataset.filter === key));
    load();
  }

  let debounce = null;
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { view.q = search.value.trim(); load(); }, SEARCH_DEBOUNCE_MS);
  });

  function selectedOrder() {
    return view.data?.orders.find((o) => o.order_number === view.selected) || null;
  }

  function drawList() {
    const { orders } = view.data;
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.order : null;
    list.replaceChildren(...orders.map((o) => {
      const row = el('button', { className: 'order-row', type: 'button', dataset: { order: o.order_number }, 'aria-controls': 'result', 'aria-pressed': String(o.order_number === view.selected) },
        // 주문번호는 상세에서만 보인다. 굿즈를 산 주문은 이름 옆에 굿즈 수량을 붙인다.
        el('span', { className: 'row-identity' }, el('strong', { className: 'row-name' }, o.name || '이름 없음'), o.goods_quantity ? goodsChip(o.goods_quantity) : null),
        // 처리된 주문은 누가 처리했는지(PC 또는 휴대폰 이름)를 배지 아래에 함께 보인다.
        el('span', { className: 'row-status' },
          el('span', { className: `badge ${o.received ? 'is-success' : ''}` }, o.received ? '처리' : '미처리'),
          o.received && o.device_text ? el('small', { className: 'row-device' }, o.device_text) : null,
          o.needs_check ? el('small', { className: 'row-device row-check' }, '확인 필요') : null));
      row.addEventListener('click', () => { view.selected = o.order_number; actionMessage.textContent = ''; drawList(); drawDetail(); });
      return row;
    }));
    if (focused) list.querySelector(`[data-order="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    total.textContent = String(view.data.total);
    shownCount.textContent = String(orders.length);
    const searching = view.q || view.filter !== 'all';
    empty.hidden = orders.length > 0;
    empty.textContent = view.data.total === 0 ? '명단에 주문이 없어요. 티켓 확인 화면에서 명단 파일을 선택하세요.' : searching ? '일치하는 주문이 없어요.' : '표시할 주문이 없어요.';
  }

  function drawDetail() {
    const o = selectedOrder();
    detailEmpty.hidden = Boolean(o);
    detailBody.hidden = !o;
    if (!o) return;
    detailBadge.textContent = o.received ? '처리' : '미처리';
    detailBadge.className = `badge ${o.received ? 'is-success' : ''}`;
    // 누가·언제 처리했는지를 상세 맨 위에 둔다(처리 내역 칸까지 내려가지 않아도 보이게)
    detailProcessed.hidden = !o.received;
    detailProcessed.textContent = o.received ? `처리 ${o.device_text || 'PC'}${o.time_text ? ` · ${o.time_text}` : ''}` : '';
    checkBlock.hidden = !o.needs_check;
    detailName.textContent = o.name || '이름 없음';
    detailId.textContent = o.order_number;
    detailGoods.hidden = !o.goods_quantity;
    detailGoods.replaceChildren(...(o.goods_quantity ? [goodsChip(o.goods_quantity)] : []));
    detailPhone.textContent = o.phone || '없음';
    goodsLines.replaceChildren(...o.goods_items.map((item) => el('div', { className: 'goods-line' }, el('span', {}, item))));
    seat.textContent = o.seat || '미지정';
    tickets.textContent = o.ticket_items.join(', ') || '없음';
    processedAt.textContent = o.time_text || '미처리';
    station.textContent = o.device_text || '미처리';
  }

  // 파일 감시·새로고침·필터 변경이 겹치면 응답 순서가 바뀔 수 있다. 가장 최근 요청의 응답만 그린다.
  let loadSeq = 0;
  async function load() {
    const seq = ++loadSeq;
    view.loading = true;
    list.setAttribute('aria-busy', 'true');
    try {
      const params = new URLSearchParams({ q: view.q, filter: view.filter });
      const data = await api.get(`/orders?${params}`);
      if (seq !== loadSeq) return;
      view.data = data;
      if (view.selected && !view.data.orders.some((o) => o.order_number === view.selected)) view.selected = null;
      drawList();
      drawDetail();
      drawRemaining(view.data.goods_summary);
      drawClassifyButton();
    } catch (error) {
      if (seq !== loadSeq) return;
      empty.hidden = false;
      empty.textContent = `주문을 불러오지 못했어요. ${error.message}`;
    } finally {
      if (seq === loadSeq) {
        view.loading = false;
        list.removeAttribute('aria-busy');
      }
    }
  }

  function drawClassifyButton() {
    const picked = view.data?.ticket_names?.length || 0;
    classifyButton.textContent = picked ? `입장권 ${picked}종` : '입장권 분류';
    classifyButton.disabled = !view.data?.products?.length;
    classifyButton.title = classifyButton.disabled ? '명단을 선택하면 상품을 고를 수 있어요' : '';
  }

  function openTicketDialog() {
    const chosen = new Set(view.data?.ticket_names || []);
    const title = el('h2', { className: 'h2', id: 'ticket-classify-title' }, '입장권으로 분류할 상품');
    const boxes = (view.data?.products || []).map((name) => el('input', { type: 'checkbox', value: name, checked: chosen.has(name) }));
    const group = el('div', { className: 'ticket-classify-list', role: 'group', 'aria-labelledby': title.id },
      boxes.map((box) => el('label', { className: 'ticket-classify-item' }, box, el('span', {}, box.value))));
    const status = el('p', { className: 'info', role: 'status' });
    const save = button('저장', async () => {
      save.disabled = true;
      try {
        await api.put('/receipt/settings', { ticket_product_names: boxes.filter((box) => box.checked).map((box) => box.value) });
        dialog.close();
        await load();
      } catch (error) {
        announce(status, error.message, { error: true }); // 실패하면 고른 상태를 그대로 두고 다시 저장할 수 있게
        save.disabled = false;
      }
    }, { variant: 'primary' });
    const dialog = el('dialog', { className: 'pc-paper ticket-classify-dialog', 'aria-labelledby': title.id },
      title, group, status, el('div', { className: 'ticket-classify-actions' }, button('취소', () => dialog.close()), save));
    dialog.addEventListener('close', () => { dialog.remove(); classifyButton.focus({ preventScroll: true }); });
    document.body.append(dialog);
    dialog.showModal();
    boxes[0]?.focus();
  }

  async function copyOrderNumber() {
    const o = selectedOrder();
    if (!o) return;
    try {
      await navigator.clipboard.writeText(o.order_number);
      announce(actionMessage, `주문번호 ${o.order_number}를 복사했어요.`);
    } catch {
      announce(actionMessage, '복사하지 못했어요. 주문번호를 직접 선택해 복사하세요.', { error: true });
    }
  }

  async function reprint(trigger) {
    const o = selectedOrder();
    if (!o) return;
    trigger.disabled = true;
    announce(actionMessage, '출력 중');
    try {
      const { copies } = await api.post(`/orders/${encodeURIComponent(o.order_number)}/reprint`);
      announce(actionMessage, `영수증 ${copies}매를 다시 출력했어요. 입장·굿즈 상태와 집계는 그대로예요.`);
    } catch (error) {
      announce(actionMessage, error.message, { error: true });
    } finally {
      trigger.disabled = false;
    }
  }

  async function resolve(result, trigger) {
    const o = selectedOrder();
    if (!o) return;
    const received = result === 'received';
    const ok = await confirmAction({
      title: received ? '처리로 확정' : '미처리로 확정',
      detail: `${o.name || '이름 없음'} · ${o.order_number}. ${received ? '처리 상태와 상품별 수량이 바뀌어요.' : '확정 뒤 다시 스캔하면 처리할 수 있어요.'}`,
      confirmLabel: received ? '처리로 확정' : '미처리로 확정',
    });
    if (!ok) return;
    trigger.disabled = true;
    try {
      await api.post(`/orders/${encodeURIComponent(o.order_number)}/resolve`, { result });
      announce(actionMessage, received ? '처리로 확정했어요.' : '미처리로 확정했어요.');
      await load();
    } catch (error) {
      announce(actionMessage, error.message, { error: true });
    } finally {
      trigger.disabled = false;
    }
  }

  async function openPreview(trigger) {
    const o = selectedOrder();
    if (!o) return;
    trigger.disabled = true;
    try {
      const { images } = await api.get(`/orders/${encodeURIComponent(o.order_number)}/receipt-preview`);
      const title = el('h2', { className: 'h2', id: 'receipt-preview-title', tabIndex: -1 }, `영수증 미리보기${images.length > 1 ? ` (${images.length}장)` : ''}`);
      const cards = el('div', { className: 'receipt-preview-cards', tabIndex: 0, 'aria-label': '영수증 미리보기 목록' },
        images.map((image) => el('figure', { className: 'receipt-preview-card' },
          el('img', { src: `data:image/png;base64,${image.png_base64}`, alt: `${image.label} 미리보기` }), el('figcaption', {}, image.label))));
      const dialog = el('dialog', { className: 'receipt-preview-dialog', 'aria-labelledby': 'receipt-preview-title' },
        title, el('p', { className: 'info' }, `${o.name} · ${o.order_number} · 저장한 양식 기준`), cards,
        el('div', { className: 'receipt-preview-actions' },
          button('닫기', () => dialog.close()),
          button('영수증 재출력', () => { dialog.close(); reprint(printButton); }, { variant: 'primary' })));
      dialog.addEventListener('close', () => { dialog.remove(); trigger.focus({ preventScroll: true }); });
      document.body.append(dialog);
      dialog.showModal();
      title.focus({ preventScroll: true });
    } catch (error) {
      announce(actionMessage, error.message, { error: true });
    } finally {
      trigger.disabled = false;
    }
  }

  async function resetProcessing() {
    const ok = await confirmAction({
      title: '처리 기록 초기화',
      detail: '모든 주문의 수령확인·처리시간·수령 상태와 휴대폰 처리 기록을 지워요. 주문 목록은 유지되고 data.xlsx.bak 백업이 남아요.',
      confirmLabel: '기록 초기화',
      danger: true,
    });
    if (!ok) return;
    try {
      const result = await api.post('/orders/reset-processing');
      announce(resetStatus, `수령 표시 ${result.receipts}건, 처리 기록 ${result.operations}건을 비웠어요.`);
      view.selected = null;
      await load();
    } catch (error) {
      announce(resetStatus, error.message, { error: true });
    }
  }

  const offOrders = store.subscribe((_state, area) => { if (area === 'ordersChanged') load(); });
  cleanup = [() => clearTimeout(debounce), offOrders, header.destroy, () => goodsObserver.disconnect()];
  load();
}

export function unmount() {
  for (const stop of cleanup) stop();
  cleanup = [];
}
