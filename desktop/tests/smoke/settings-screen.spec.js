'use strict';
// 설정 화면 스모크: 실제 백엔드 설정을 읽어 사운드·테스트 도구를 보여 주고, 테스트 QR을 만든다.
// 음원 추가·규칙 저장·초기화는 실제 설정 파일을 바꾸므로 하지 않는다(계약 테스트가 맡는다).
const { test, expect, _electron: electron } = require('@playwright/test');
const path = require('node:path');

const APP_DIR = path.join(__dirname, '..', '..');

test('설정 화면이 실제 설정을 불러오고 테스트 QR을 만든다', async () => {
  const app = await electron.launch({ args: [APP_DIR] });
  const page = await app.firstWindow();
  try {
    await expect(page.locator('#backend-overlay')).toBeHidden({ timeout: 30000 });
    await page.locator('[data-nav="settings"]').click();
    await expect(page.locator('h1')).toHaveText('설정');
    // 실제 조회가 성공해야 채워지는 문구
    await expect(page.locator('#sound-settings p.info').first()).toContainText('파일당 10MB');
    await page.locator('#debug-tools summary').click();
    // 체크박스 3개가 실제 요소로 그려져야 한다(배열이 문자열로 찍히던 회귀 방지).
    await expect(page.locator('#debug-tools input[type=checkbox]')).toHaveCount(3);
    await expect(page.locator('#debug-tools')).not.toContainText('[object');
    await page.locator('#test-order-id').fill('demo-002');
    await page.getByRole('button', { name: '테스트 QR 생성' }).click();
    await expect(page.locator('#test-qr-image img')).toBeVisible();
    await expect(page.locator('#test-qr-payload')).toHaveText(/test_order=DEMO-002$/);
    await page.screenshot({ path: test.info().outputPath('settings-screen.png'), fullPage: true });
  } finally {
    await app.close();
  }
});
