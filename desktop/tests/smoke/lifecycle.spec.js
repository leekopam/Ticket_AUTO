'use strict';
const { test, expect, _electron: electron } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DESKTOP_LOG = path.join(__dirname, '..', '..', '..', '.runtime', 'desktop.log');
const logSize = () => (fs.existsSync(DESKTOP_LOG) ? fs.statSync(DESKTOP_LOG).size : 0);
const logSince = (offset) => (fs.existsSync(DESKTOP_LOG) ? fs.readFileSync(DESKTOP_LOG).subarray(offset).toString('utf8') : '');

const APP_DIR = path.join(__dirname, '..', '..');
const BACKEND_EXIT_TIMEOUT_MS = 20000;

/** 이번 Electron이 띄운 백엔드(python -m backend.app) 프로세스 수. */
function backendProcessCount(parentPid) {
  const script = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'python.exe' -and $_.CommandLine -like '*-m backend.app*' -and $_.ParentProcessId -eq ${parentPid} }).Count`;
  return Number(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim());
}

async function expectBackendGone(parentPid) {
  await expect.poll(() => backendProcessCount(parentPid), { timeout: BACKEND_EXIT_TIMEOUT_MS }).toBe(0);
}

test('시작하면 백엔드에 연결되어 운영 상태를 보여 주고, 닫으면 백엔드도 끝난다', async () => {
  const app = await electron.launch({ args: [APP_DIR] });
  const page = await app.firstWindow();
  // Playwright가 띄운 프로세스와 실제 main 프로세스가 다를 수 있어 main에서 직접 읽는다.
  const electronPid = await app.evaluate(() => process.pid);

  await expect(page.locator('[data-operation-state]')).toHaveText('중지됨', { timeout: 30000 });
  await expect(page.locator('#backend-overlay')).toBeHidden();
  await expect(page.locator('[data-nav="scan"]')).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ path: test.info().outputPath('scan-shell.png') });

  await page.locator('[data-nav="orders"]').click();
  await expect(page.locator('h1')).toHaveText('주문 검색');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'orders');

  expect(backendProcessCount(electronPid)).toBe(1);
  const logOffset = logSize();
  await app.close();
  await expectBackendGone(electronPid);
  // 강제 종료 없이 정상 종료되어야 한다(열린 WebSocket·표준입력 잠금 회귀 방지).
  const log = logSince(logOffset);
  expect(log).not.toContain('정상 종료 시간 초과');
  expect(log).not.toContain('Fatal Python error');
});

test('Electron이 비정상 종료되어도 백엔드가 스스로 끝난다', async () => {
  const app = await electron.launch({ args: [APP_DIR] });
  const page = await app.firstWindow();
  const electronPid = await app.evaluate(() => process.pid);
  await expect(page.locator('[data-operation-state]')).toHaveText('중지됨', { timeout: 30000 });
  expect(backendProcessCount(electronPid)).toBe(1);

  execFileSync('taskkill', ['/PID', String(electronPid), '/F']); // 트리 아님: main만 강제 종료
  await expectBackendGone(electronPid);
});
