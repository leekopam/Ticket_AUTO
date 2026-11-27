// 이벤트 WebSocket: 첫 메시지로 토큰 인증, 끊기면 점점 늘린 간격으로 재연결.
// 연결·재연결 직후, seq가 건너뛰거나 system.resync를 받으면 스냅샷을 다시 받는다.
const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 5000;

export function connectEvents({ url, token, onEvent, resync, onConnectionChange, WebSocketImpl = WebSocket }) {
  let socket = null;
  let lastSeq = null;
  let retryMs = RECONNECT_MIN_MS;
  let closed = false;
  let retryTimer = null;

  function open() {
    socket = new WebSocketImpl(url);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ token })));
    socket.addEventListener('message', (event) => handle(JSON.parse(event.data)));
    socket.addEventListener('close', () => {
      onConnectionChange(false);
      if (!closed) retryTimer = setTimeout(open, retryMs);
      retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS);
    });
  }

  // 스냅샷을 받는 동안 온 이벤트는 모아 두었다가, 스냅샷 seq보다 새 것만 순서대로 적용한다.
  let pending = null;

  async function runResync() {
    pending = [];
    try {
      lastSeq = await resync();
    } catch {
      lastSeq = null; // 다음 이벤트에서 다시 맞춘다.
    }
    const buffered = pending;
    pending = null;
    for (const message of buffered) handle(message);
  }

  function handle(message) {
    if (message.type === 'system.ready') {
      retryMs = RECONNECT_MIN_MS;
      onConnectionChange(true);
      runResync();
      return;
    }
    if (pending) {
      pending.push(message);
      return;
    }
    if (message.type === 'system.resync' || lastSeq === null || message.seq > lastSeq + 1) {
      runResync();
      return;
    }
    if (message.seq <= lastSeq) return; // 스냅샷에 이미 반영된 이벤트
    lastSeq = message.seq;
    onEvent(message);
  }

  open();
  return {
    close() {
      closed = true;
      clearTimeout(retryTimer);
      socket?.close();
    },
  };
}
