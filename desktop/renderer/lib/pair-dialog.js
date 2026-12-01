// '휴대폰 추가' 팝업(모든 화면 공용). API: /local/v1/setup/pairing/*
// 흐름: 열 때마다 새 일회용 QR(남은 시간 표시, 만료되면 자동 재발급) → 휴대폰 요청(여러 건 목록) → 승인·거절 → 연결됨.
// 닫으면 화면에 보였던 QR은 바로 무효(들어온 요청은 남아 머리줄 '연결 요청 N' 알림으로 보인다).
import { button, el } from './dom.js';

const PENDING_POLL_MS = 1500; // 팝업이 열려 있을 때 요청 조회(알림 이벤트를 놓쳐도 따라잡는다)
const PENDING_WATCH_MS = 15000; // 팝업 밖: 요청이 있을 때만 만료를 반영하려고 건수를 다시 센다
const INPUT_GUARD_MS = 400; // 단계가 바뀐 직후 같은 자리 두 번 누름이 다음 단계 버튼을 누르지 않게
const TICK_MS = 250;

let api = null;
let store = null;
let dialog = null;
let view = null;

const ago = (sec) => (sec < 10 ? '방금 전' : sec < 60 ? `${sec}초 전` : `${Math.floor(sec / 60)}분 전`);
const mmss = (ms) => { const sec = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };

/** 앱 연결 뒤 한 번 부른다. 요청이 남아 있는 동안 만료를 반영하려고 건수를 가끔 다시 센다. */
export function configurePairing(deps) {
  api = deps.api;
  store = deps.store;
  setInterval(() => { if (!view && store.get().pairPending > 0) refreshPendingCount(); }, PENDING_WATCH_MS);
}

async function refreshPendingCount() {
  try {
    const { pending } = await api.get('/setup/pairing/pending');
    store.set('pairPending', pending.length);
    return pending;
  } catch (error) {
    console.warn('연결 요청 목록을 읽지 못함', error);
    return null;
  }
}

/** start: 'qr'(새 QR부터) | 'request'(대기 요청부터, 없으면 새 QR) */
export async function openPairDialog(start = 'qr') {
  if (!api || view) return;
  view = { mode: 'qr', note: '', noteError: false, qr: null, expiresAt: 0, requests: [], approved: [], opener: document.activeElement, busy: false, timer: 0, polled: 0, off: null, firewall: null, firewallSlot: null };
  dialog = el('dialog', { className: 'pc-paper pair-dialog', 'aria-labelledby': 'pair-dialog-title' });
  dialog.addEventListener('close', onClose);
  document.body.append(dialog);
  store.set('pairDialogOpen', true);
  render();
  dialog.showModal();
  await loadRequests();
  if (start === 'request' && view?.requests.length) view.mode = 'request';
  else await issueQr();
  render();
  if (!view) return;
  checkFirewall(); // 8~9초 걸리므로 QR을 먼저 보이고 뒤에서 확인한다
  view.timer = setInterval(tick, TICK_MS);
  // 새 요청 알림(pairing.changed)이 오면 바로 목록을 다시 읽는다
  view.off = store.subscribe((_state, area) => { if (area === 'pairPending') syncRequests(); });
}

// 방화벽: 핫스팟·공용 Wi-Fi에서 휴대폰 접속이 막혀 있으면 QR 아래에 알리고 허용 버튼을 둔다(관리자 확인 창이 뜬다).
// 팝업 전체를 다시 그리면 초점이 튀므로 자리(firewallSlot)만 채운다.
async function checkFirewall() {
  try {
    const { public_blocked: blocked } = await api.get('/setup/firewall');
    if (!view) return;
    view.firewall = blocked ? 'blocked' : 'ok';
    drawFirewall();
  } catch (error) {
    console.warn('방화벽 상태를 확인하지 못함', error);
  }
}

function drawFirewall(message = '', isError = false) {
  const slot = view?.firewallSlot;
  if (!slot) return;
  if (view.firewall === 'blocked') {
    const allow = button('허용', () => allowFirewall(allow));
    slot.replaceChildren(el('span', {}, '핫스팟·공용 Wi-Fi 접속 차단됨'), allow);
    if (message) slot.append(el('span', { className: isError ? 'is-error' : '' }, message));
  } else {
    slot.replaceChildren(...(message ? [el('span', { className: 'is-ok' }, message)] : []));
  }
  slot.hidden = !slot.childElementCount;
}

async function allowFirewall(trigger) {
  trigger.disabled = true;
  trigger.textContent = '허용 중';
  try {
    await api.post('/setup/firewall/allow');
    if (!view) return;
    view.firewall = 'ok';
    drawFirewall('방화벽 허용됨');
  } catch (error) {
    if (!view) return;
    drawFirewall(error.message, true);
  }
}

async function issueQr() {
  try {
    const qr = await api.post('/setup/pairing/session');
    if (!view) return;
    view.qr = qr;
    view.expiresAt = Date.now() + qr.expires_in * 1000;
  } catch (error) {
    if (!view) return;
    view.qr = null;
    setNote(error.message, true);
  }
}

async function loadRequests() {
  const pending = await refreshPendingCount();
  if (view && pending) view.requests = pending.map((p) => ({ ...p, seenAt: Date.now() }));
}

function setNote(text, isError = false) { view.note = text; view.noteError = isError; }

// 요청 목록을 다시 읽고 단계를 맞춘다: QR 화면에 요청이 오면 요청 목록으로, 요청이 모두 만료되면 새 QR로.
async function syncRequests() {
  if (!view || view.busy) return;
  const before = view.requests.map((r) => r.pair_ticket).join();
  await loadRequests();
  if (!view) return;
  const now = view.requests.map((r) => r.pair_ticket).join();
  if (view.mode === 'qr' && view.requests.length) { view.mode = 'request'; setNote(''); render(); return; }
  if (view.mode === 'request' && !view.requests.length) { view.mode = 'qr'; await issueQr(); if (view) { setNote('요청 만료됨'); render(); } return; }
  if (view.mode === 'request' && now !== before) render();
}

async function tick() {
  if (!view || view.busy) return;
  if (view.mode === 'qr' && view.qr && view.expiresAt <= Date.now()) {
    view.busy = true;
    await issueQr();
    if (!view) return;
    view.busy = false;
    setNote('새 QR 발급됨');
    render();
    return;
  }
  view.polled += TICK_MS;
  if (view.polled >= PENDING_POLL_MS) { view.polled = 0; syncRequests(); }
  // 남은 시간·요청 경과만 갱신(초점·화면 읽기 흔들림 방지)
  const left = dialog.querySelector('[data-pair-left]');
  if (left) left.textContent = mmss(view.expiresAt - Date.now());
  const bar = dialog.querySelector('[data-pair-bar]');
  if (bar && view.qr) bar.style.transform = `scaleX(${Math.max(0, (view.expiresAt - Date.now()) / (view.qr.expires_in * 1000))})`;
  for (const age of dialog.querySelectorAll('[data-pair-age]')) {
    const req = view.requests.find((r) => r.pair_ticket === age.dataset.pairAge);
    if (req) age.textContent = ago(req.age_sec + Math.round((Date.now() - req.seenAt) / 1000));
  }
}

async function decide(req, approve) {
  if (!view || view.busy) return;
  view.busy = true;
  try {
    await api.post(`/setup/pairing/${encodeURIComponent(req.pair_ticket)}/${approve ? 'approve' : 'reject'}`);
    if (approve) view.approved.push(req.device_name);
    setNote(`${req.device_name} ${approve ? '연결됨' : '거절됨'}`);
  } catch (error) {
    setNote(error.message, true); // 만료 등: 목록을 다시 읽어 남은 요청만 보인다
  }
  await loadRequests();
  if (!view) return;
  view.busy = false;
  if (view.requests.length) { render(); return; }
  if (view.approved.length && !view.noteError) { view.mode = 'done'; setNote(''); render(); return; }
  view.mode = 'qr';
  await issueQr();
  if (view && !view.noteError) setNote(approve ? '' : '요청 거절됨');
  render();
}

function render() {
  if (!view) return;
  const title = el('h2', { className: 'h2', id: 'pair-dialog-title', tabIndex: -1 });
  const body = el('div', { className: 'pair-body' });
  const foot = el('div', { className: 'pair-foot' });
  const note = view.note ? el('p', { className: `pair-note${view.noteError ? ' is-error' : view.mode === 'request' ? ' is-ok' : ''}`, role: 'status' }, view.note) : null;
  if (view.mode === 'qr') {
    title.textContent = '휴대폰 추가';
    if (view.qr) {
      // 연결 QR은 주소·인증서 지문이 들어가 73칸(버전 12)이라 칸당 4px(292px) 이상이어야 휴대폰이 읽는다
      const bar = el('span', { className: 'pair-bar', dataset: { pairBar: '' } });
      body.append(
        el('img', { className: 'pair-qr', src: `data:image/png;base64,${view.qr.png_base64}`, alt: '휴대폰 연결 QR', width: 292, height: 292 }),
        el('div', { className: 'pair-timer' }, el('span', {}, '남은 시간'), el('strong', { dataset: { pairLeft: '' } }, mmss(view.expiresAt - Date.now())), el('span', { className: 'pair-track' }, bar)),
        el('p', { className: 'pair-addr' }, view.qr.addr.replace(/^https?:\/\//, '')));
      view.firewallSlot = el('div', { className: 'pair-firewall', role: 'status', hidden: true });
      body.append(view.firewallSlot);
      drawFirewall();
      bar.style.transform = `scaleX(${Math.max(0, (view.expiresAt - Date.now()) / (view.qr.expires_in * 1000))})`;
    } else if (!view.note) {
      body.append(el('p', { className: 'pair-addr' }, 'QR 준비 중'));
    }
    if (note) body.append(note);
    if (!view.qr && view.noteError) foot.append(button('다시 시도', async () => { setNote(''); await issueQr(); render(); }));
    foot.append(button('닫기', () => dialog.close()));
  } else if (view.mode === 'request') {
    // 여러 휴대폰이 한꺼번에 요청해도 모두 보이게 한 줄씩(각 줄에 거절·승인)
    title.textContent = `연결 요청 ${view.requests.length}`;
    body.append(el('ul', { className: 'pair-requests' }, view.requests.map((req) => el('li', { className: 'pair-request' },
      el('div', { className: 'pair-request-who' },
        el('strong', { className: 'pair-request-name' }, req.device_name || '이름 없는 휴대폰'),
        el('p', { className: 'pair-request-meta' },
          el('span', { className: 'pair-tag' }, req.known_device ? '등록된 휴대폰' : '새 휴대폰'),
          el('span', { dataset: { pairAge: req.pair_ticket } }, ago(req.age_sec)))),
      el('div', { className: 'pair-request-acts' },
        button('거절', () => decide(req, false)),
        button('승인', () => decide(req, true), { variant: 'primary' }))))));
    if (note) body.append(note);
    foot.append(button('닫기', () => dialog.close()));
  } else {
    title.textContent = '연결됨';
    body.append(el('div', { className: 'pair-request is-done' }, view.approved.map((name) => el('strong', { className: 'pair-request-name' }, name))));
    // 주 버튼은 '닫기'. 다음 휴대폰 추가는 보조 버튼(승인 두 번 누름이 새 QR을 만들지 않게)
    foot.append(
      button('다른 휴대폰 추가', async () => { view.mode = 'qr'; view.approved = []; setNote(''); await issueQr(); render(); }),
      button('닫기', () => dialog.close(), { variant: 'primary' }));
  }
  dialog.replaceChildren(title, body, foot);
  if (dialog.open) title.focus({ preventScroll: true });
  const buttons = [...dialog.querySelectorAll('button')];
  for (const b of buttons) b.disabled = true;
  setTimeout(() => { for (const b of buttons) b.disabled = false; }, INPUT_GUARD_MS);
}

function onClose() {
  const closing = view;
  clearInterval(closing.timer);
  closing.off?.();
  view = null;
  dialog.remove();
  dialog = null;
  store.set('pairDialogOpen', false);
  // 화면에 보였던 QR은 바로 무효(남은 시간이 지나도 무효가 되지만 기다리지 않는다)
  api.post('/setup/pairing/session/close').catch((error) => console.warn('연결 QR 무효화 실패(유효 시간이 지나면 무효)', error));
  refreshPendingCount();
  const back = closing.opener?.isConnected ? closing.opener : document.getElementById('issue-qr');
  back?.focus({ preventScroll: true });
}
