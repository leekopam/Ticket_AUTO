'use strict';
// 티켓 확인 스모크: 실제 명단 현황과 운영 버튼 상태를 확인한다.
// 운영 시작(카메라 점유·위치폼 브라우저)은 하지 않는다 — 실기기 점검 항목.
const { test, expect, _electron: electron } = require('@playwright/test');
const path = require('node:path');

const APP_DIR = path.join(__dirname, '..', '..');

test('티켓 확인 화면이 명단 현황과 중지 상태의 조작을 보여 준다', async () => {
  const app = await electron.launch({ args: [APP_DIR] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await expect(page.locator('#backend-overlay')).toBeHidden({ timeout: 30000 });
    await expect(page.locator('h1')).toHaveText('티켓 확인');
    await expect(page.locator('#excel-filename')).toHaveText(/^현재 명단 · 주문 \d+건$/, { timeout: 20000 });
    await expect(page.locator('#start-operation')).toBeVisible();
    await expect(page.locator('#change-roster')).toBeHidden();
    await expect(page.locator('#camera option').first()).toBeAttached();
    await expect(page.locator('#result .order-name')).toHaveText('다음 QR 대기');
    await page.screenshot({ path: test.info().outputPath('scan-screen.png') });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
