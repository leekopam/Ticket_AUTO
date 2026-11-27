'use strict';
// Electron 앱 스모크 테스트(실제 Python 백엔드 사용, 카메라·위치폼은 시작하지 않음)
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'tests/smoke',
  timeout: 90000,
  workers: 1,
  reporter: 'list',
});
