// 화면 틀: 백엔드 연결, 이벤트·스냅샷 동기화, 화면 전환. 화면 모듈은 mount/unmount만 내보낸다.
import { createApi } from './lib/api.js';
import { connectEvents } from './lib/events.js';
import { configurePairing } from './lib/pair-dialog.js';
import { configureSoundPlayer, playSound, stopSound } from './lib/sound-player.js';
import { createStore } from './lib/store.js';

// 설정 화면은 없앴다: 스캔 사운드·테스트 도구는 티켓 확인의 현장 설정창으로 옮김(옛 #settings 주소는 티켓 확인으로 간다)
const SCREENS = ['scan', 'orders', 'receipt', 'setup'];
const DEFAULT_SCREEN = 'scan';

const desktop = window.ticketDesktop;
const overlay = document.getElementById('backend-overlay');
const overlayTitle = document.getElementById('backend-overlay-title');
const overlayMessage = document.getElementById('backend-overlay-message');
const retryButton = document.getElementById('backend-retry');
const screenRoot = document.getElementById('screen-root');

const store = createStore({ runtime: { state: 'IDLE', message: '' }, connection: { online: false } });
let ctx = null;
let eventClient = null;
let current = { name: null, module: null };

window.addEventListener('error', (event) => desktop.log(`화면 오류: ${event.message} @ ${event.filename}:${event.lineno}`));
window.addEventListener('unhandledrejection', (event) => desktop.log(`처리되지 않은 오류: ${event.reason?.message || event.reason}`));

function showOverlay({ title, message, canRetry }) {
  overlayTitle.textContent = title;
  overlayMessage.textContent = message;
  retryButton.hidden = !canRetry;
  overlay.hidden = false;
  if (canRetry) retryButton.focus();
}

function applySnapshot(snapshot) {
  store.set('runtime', snapshot.runtime);
  if (snapshot.debug) store.set('debug', snapshot.debug); // 머리줄 '테스트 중' 배지
  store.set('pairPending', snapshot.pairing_pending || 0); // 머리줄 '연결 요청 N' 알림
}

const EVENT_HANDLERS = {
  'runtime.state': (data) => store.set('runtime', data),
  // 기기 목록이 바뀌었다는 알림만 오므로, 연결 화면이 다시 조회하도록 새 표식을 남긴다.
  'devices.changed': () => store.set('devicesChanged', { at: Date.now() }),
  'orders.changed': () => store.set('ordersChanged', { at: Date.now() }),
  'pairing.changed': (data) => store.set('pairPending', data?.pending || 0),
  // 효과음은 화면이 재생한다(음량 키우기). 백엔드는 무엇을 얼마나 크게 낼지만 알린다.
  'sound.play': (data) => playSound(data),
  'sound.stop': () => stopSound(),
  'settings.changed': (data) => {
    if (data?.debug) store.set('debug', data.debug);
    store.set('settingsChanged', { at: Date.now() });
  },
  'scan.result': (data) => store.set('scanResult', data),
  'scan.outcome': (data) => store.set('scanOutcome', data),
  'camera.status': (data) => store.set('cameraStatus', data),
};

function connect(connection) {
  eventClient?.close();
  const api = createApi(connection);
  ctx = { api, store };
  configurePairing(ctx);
  configureSoundPlayer(ctx);
  eventClient = connectEvents({
    url: api.eventsUrl,
    token: api.token,
    onEvent: (message) => EVENT_HANDLERS[message.type]?.(message.data),
    resync: async () => {
      const snapshot = await api.get('/snapshot');
      applySnapshot(snapshot);
      return snapshot.seq;
    },
    onConnectionChange: (online) => store.set('connection', { online }),
  });
  overlay.hidden = true;
  showScreen(screenFromHash());
}

function screenFromHash() {
  const name = location.hash.replace('#', '');
  return SCREENS.includes(name) ? name : DEFAULT_SCREEN;
}

async function showScreen(name) {
  if (!ctx || current.name === name) return;
  current.module?.unmount();
  current = { name, module: null };
  document.body.dataset.view = name;
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const module = await import(`./screens/${name}.js`);
  if (current.name !== name) return; // 불러오는 사이 다른 화면으로 이동함
  screenRoot.replaceChildren();
  module.mount(screenRoot, ctx);
  current.module = module;
}

window.addEventListener('hashchange', () => showScreen(screenFromHash()));

retryButton.addEventListener('click', async () => {
  showOverlay({ title: '백엔드 다시 시작 중', message: '잠시만 기다려 주세요.', canRetry: false });
  try {
    connect(await desktop.retryBackend());
  } catch (error) {
    showOverlay({ title: '백엔드를 시작하지 못했어요', message: error.message, canRetry: true });
  }
});

desktop.onBackendStatus(async (status) => {
  if (status.state === 'ready') connect(await desktop.getConnection());
  else if (status.state === 'restarting') showOverlay({ title: '백엔드 다시 시작 중', message: '프로그램이 예기치 않게 종료되어 다시 시작하고 있어요.', canRetry: false });
  else if (status.state === 'failed') showOverlay({ title: '백엔드를 시작하지 못했어요', message: status.message, canRetry: true });
});

const initial = await desktop.getConnection();
if (initial) connect(initial);
else showOverlay({ title: '백엔드 준비 중', message: '카메라·명단 처리 프로그램을 시작하고 있어요.', canRetry: false });
