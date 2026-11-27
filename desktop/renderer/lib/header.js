// 화면 공통 머리줄: 제목 + 운영 상태. 운영 상태는 store.runtime을 구독해 갱신한다.
// 상태 이름은 services/ticket_runtime_manager.py의 _map_app_state 결과와 같다.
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
  toolsBox.append(operation, ...tools);
  header.append(heading, toolsBox);

  function render(state) {
    const offline = !state.connection.online;
    stateText.textContent = offline ? '백엔드 연결 끊김 · 다시 연결 중' : runtimeLabel(state.runtime.state);
    operation.dataset.state = offline ? 'OFFLINE' : state.runtime.state;
    stateText.title = offline ? '' : state.runtime.message || '';
  }
  render(store.get());
  const unsubscribe = store.subscribe(render);
  return { element: header, destroy: unsubscribe };
}
