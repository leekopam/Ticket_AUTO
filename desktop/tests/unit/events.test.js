'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const modUrl = pathToFileURL(path.join(__dirname, '..', '..', 'renderer', 'lib', 'events.js')).href;

class FakeSocket {
  constructor(url) { this.url = url; this.sent = []; this.handlers = {}; FakeSocket.last = this; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.handlers.close?.(); }
  emit(message) { this.handlers.message({ data: JSON.stringify(message) }); }
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function setup(snapshotSeqs) {
  const { connectEvents } = await import(modUrl);
  const received = [];
  let resyncCalls = 0;
  let release;
  const client = connectEvents({
    url: 'ws://x', token: 't',
    onEvent: (m) => received.push(m.seq),
    resync: () => new Promise((resolve) => { const seq = snapshotSeqs[resyncCalls++]; release = () => resolve(seq); }),
    onConnectionChange: () => {},
    WebSocketImpl: FakeSocket,
  });
  const socket = FakeSocket.last;
  socket.handlers.open();
  return { client, socket, received, resyncCount: () => resyncCalls, release: () => release() };
}

test('첫 메시지로 토큰을 보낸다', async () => {
  const { socket, client } = await setup([0]);
  assert.deepEqual(socket.sent, [{ token: 't' }]);
  client.close();
});

test('스냅샷 중 온 이벤트는 스냅샷보다 새 것만 순서대로 적용한다', async () => {
  const { socket, received, release, client } = await setup([2]);
  socket.emit({ type: 'system.ready', seq: 0, data: {} });
  socket.emit({ type: 'runtime.state', seq: 2, data: {} });
  socket.emit({ type: 'runtime.state', seq: 3, data: {} });
  release();
  await tick();
  assert.deepEqual(received, [3]);
  client.close();
});

test('seq가 건너뛰면 스냅샷을 다시 받는다', async () => {
  const { socket, received, release, resyncCount, client } = await setup([1, 5]);
  socket.emit({ type: 'system.ready', seq: 0, data: {} });
  release();
  await tick();
  socket.emit({ type: 'runtime.state', seq: 2, data: {} });
  socket.emit({ type: 'runtime.state', seq: 4, data: {} });
  assert.equal(resyncCount(), 2);
  release();
  await tick();
  socket.emit({ type: 'runtime.state', seq: 6, data: {} });
  assert.deepEqual(received, [2, 6]);
  client.close();
});
