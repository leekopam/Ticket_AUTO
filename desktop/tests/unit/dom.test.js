'use strict';
// el()은 브라우저 DOM이 필요하므로 최소 가짜 document로 자식 펼치기 규칙만 확인한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

class FakeNode {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attrs = {}; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(k, v) { this.attrs[k] = v; }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (tag) => new FakeNode(tag), createTextNode: (text) => ({ text }) };

test('중첩 배열 자식도 모두 노드로 붙인다', async () => {
  const { el } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'renderer', 'lib', 'dom.js')).href);
  const node = el('div', {}, [[el('label'), el('p')], [el('label'), null]], '끝');
  assert.equal(node.children.length, 4);
  assert.ok(node.children.slice(0, 3).every((child) => child instanceof FakeNode));
  assert.deepEqual(node.children[3], { text: '끝' });
});
