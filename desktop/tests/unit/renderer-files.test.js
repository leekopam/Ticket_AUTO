'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { resolveRendererFile } = require('../../main/renderer-files');

const ROOT = path.resolve('C:/app/renderer');

test('renderer 폴더 안 파일은 절대 경로로 풀린다', () => {
  assert.equal(resolveRendererFile(ROOT, 'app://ticket/styles/tokens.css', 'ticket'), path.join(ROOT, 'styles', 'tokens.css'));
});

test('어떤 경로도 renderer 폴더 밖 파일로 풀리지 않는다', () => {
  // `..`는 URL 파서가 먼저 정규화하므로 폴더 안 경로가 되고, 역슬래시·드라이브 경로는 거부된다.
  for (const url of [
    'app://ticket/../main/main.js',
    'app://ticket/%2e%2e/main/main.js',
    'app://ticket/..%5c..%5cmain%5cmain.js',
    'app://ticket/C:/Windows/win.ini',
    'app://ticket/%5c%5cserver%5cshare%5cx',
  ]) {
    const resolved = resolveRendererFile(ROOT, url, 'ticket');
    assert.ok(resolved === null || resolved.startsWith(ROOT + path.sep), `${url} -> ${resolved}`);
  }
  assert.equal(resolveRendererFile(ROOT, 'app://ticket/..%5c..%5cmain%5cmain.js', 'ticket'), null);
});

test('다른 호스트·빈 경로·잘못된 인코딩은 거부한다', () => {
  assert.equal(resolveRendererFile(ROOT, 'app://other/index.html', 'ticket'), null);
  assert.equal(resolveRendererFile(ROOT, 'app://ticket/', 'ticket'), null);
  assert.equal(resolveRendererFile(ROOT, 'app://ticket/%E0%A4%A', 'ticket'), null);
});
