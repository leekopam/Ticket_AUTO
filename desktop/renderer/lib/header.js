// 화면 공통 머리줄: 제목 + 운영 상태. 운영 상태는 store.runtime을 구독해 갱신한다.
// 상태 이름은 services/ticket_runtime_manager.py의 _map_app_state 결과와 같다.
import { openPairDialog } from './pair-dialog.js';

const RUNTIME_LABELS = {
  IDLE: '중지됨',
  STARTING: '시작 중',
  RUNNING: '운영 중',
  RECOVERING: '위치폼 로그인·복구 대기',
  STOPPING: '중지 중',
  ERROR: '오류',
};

export function runtimeLabel(state) {
  return RUNTIME_LABELS[state] || state;
}

export function createHeader({ title, store, tools = [] }) {
  const header = document.createElement('header');
  header.className = 'work-header';
  const heading = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.textContent = title;
  heading.append(h1);

  const toolsBox = document.createElement('div');
  toolsBox.className = 'work-tools';
  const operation = document.createElement('span');
  operation.className = 'operation';
  const stateText = document.createElement('span');
  stateText.dataset.operationState = '';
  stateText.setAttribute('role', 'status');
  operation.append(stateText);
  // 테스트 옵션이 켜져 있으면 모든 화면에서 운영 상태 옆에 보인다(설정창을 닫아도 '기록 안 함'을 놓치지 않게).
  // 누르면 티켓 확인의 현장 설정창 테스트 칸을 연다.
  const testBadge = document.createElement('button');
  testBadge.type = 'button';
  testBadge.className = 'test-mode-badge';
  testBadge.id = 'test-mode-badge';
  testBadge.hidden = true;
  testBadge.addEventListener('click', () => {
    store.set('openTestTools', { at: Date.now() });
    if (location.hash !== '#scan') location.hash = '#scan';
  });
  // 휴대폰 연결 요청이 있으면 모든 화면에 남는다(저절로 사라지지 않음). 누르면 승인 팝업.
  const pairBadge = document.createElement('button');
  pairBadge.type = 'button';
  pairBadge.className = 'pair-request-badge';
  pairBadge.id = 'pair-request-badge';
  pairBadge.hidden = true;
  pairBadge.setAttribute('aria-haspopup', 'dialog');
  pairBadge.addEventListener('click', () => openPairDialog('request'));
  toolsBox.append(pairBadge, testBadge, operation, ...tools);
  header.append(heading, toolsBox);

  function render(state) {
    const offline = !state.connection.online;
    stateText.textContent = offline ? '백엔드 연결 끊김 · 다시 연결 중' : runtimeLabel(state.runtime.state);
    operation.dataset.state = offline ? 'OFFLINE' : state.runtime.state;
    stateText.title = offline ? '' : state.runtime.message || '';
    const debug = state.debug || {};
    const testing = Boolean(debug.count_scan_success_as_processed || debug.play_sound_for_duplicate_received_qr || debug.offline_scan_mode);
    testBadge.hidden = !testing;
    testBadge.textContent = debug.offline_scan_mode ? '테스트 중 · 기록 안 함' : '테스트 중';
    testBadge.classList.toggle('is-offline', Boolean(debug.offline_scan_mode));
    const pending = state.pairPending || 0;
    pairBadge.hidden = !pending || Boolean(state.pairDialogOpen);
    pairBadge.textContent = `연결 요청 ${pending}`;
  }
  render(store.get());
  const unsubscribe = store.subscribe(render);
  return { element: header, destroy: unsubscribe };
}
