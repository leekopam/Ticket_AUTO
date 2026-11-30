'use strict';
// 연결 화면 스모크: 실제 백엔드와 연결해 상태·목록·확인 창을 확인한다.
// 휴대폰 연결 서버는 LAN 포트를 열어 방화벽 창이 뜰 수 있으므로 시작하지 않는다.
const { test, expect } = require('@playwright/test');
const { launchApp } = require('./launch');

test('연결 화면이 서버·품질·휴대폰 영역을 보여 주고 위험 작업은 확인을 거친다', async () => {
  const app = await launchApp();
  const page = await app.firstWindow();
  try {
    await expect(page.locator('[data-operation-state]')).toHaveText('중지됨', { timeout: 30000 });
    await page.locator('[data-nav="setup"]').click();
    await expect(page.locator('h1')).toHaveText('연결');
    await expect(page.locator('#server-title')).toHaveText('PC 서버');
    await expect(page.locator('#server-toggle')).toHaveText('서버 시작');
    await expect(page.locator('#device-refresh')).toContainText('3초마다 갱신');
    // 실제 HTTP 조회가 성공해야 채워지는 값(사전 요청·CORS 회귀 방지)
    await expect(page.locator('#device-count')).toHaveText(/^연결 \d+ \/ 등록 \d+( · (끊김|승인 대기|차단) \d+)*$/);
    await expect(page.locator('#device-list')).toHaveAttribute('data-empty', /휴대폰/);
    // 인터넷 품질은 누르지 않아도 자동으로 갱신된다(서버가 꺼져 있으면 자동 측정을 쉰다)
    await expect(page.locator('[data-network-status]')).toHaveText('일시중지', { timeout: 10000 });

    // 전체 차단: 기기가 있으면 확인 창이 떠야 하고, 취소하면 아무것도 바뀌지 않는다. 없으면 안내만 한다.
    await page.locator('.net-options summary').click();
    const deviceCount = await page.locator('#device-list > .device-card').count();
    await page.locator('#block-all').click();
    if (deviceCount > 0) {
      const dialog = page.locator('dialog.confirm-dialog');
      await expect(dialog).toBeVisible();
      // 확인 창은 화면 가운데에 떠야 한다(왼쪽 위 붙음 회귀 방지)
      const box = await dialog.boundingBox();
      expect(box.x).toBeGreaterThan(0);
      expect(box.y).toBeGreaterThan(0);
      await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
      await dialog.getByRole('button', { name: '취소' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('#device-status')).toBeEmpty();
    } else {
      await expect(page.locator('#device-status')).toHaveText('차단할 휴대폰이 없어요.');
    }

    // 기기가 있으면: 이름은 연필로 그 자리에서 고치고(Esc 취소), 제거는 팝업에서 차단·등록 제거를 고른다(처음 초점 취소)
    if (deviceCount > 0) {
      const card = page.locator('#device-list > .device-card').first();
      await card.locator('[data-action="rename"]').click();
      const nameInput = card.locator('[data-action="rename-input"]');
      await expect(nameInput).toBeFocused();
      await nameInput.press('Escape');
      await expect(card.locator('[data-action="rename"]')).toBeFocused();

      await card.locator('[data-action="remove"]').click();
      const removeDialog = page.locator('dialog.remove-dialog');
      await expect(removeDialog).toBeVisible();
      await expect(removeDialog.locator('.remove-option.is-danger')).toContainText('등록 제거');
      await expect(removeDialog.getByRole('button', { name: '취소' })).toBeFocused();
      await removeDialog.getByRole('button', { name: '취소' }).click();
      await expect(removeDialog).toHaveCount(0);
      await expect(page.locator('#device-list > .device-card')).toHaveCount(deviceCount);
    }

    // 연결 QR은 73칸이라 280px 미만이면 휴대폰이 읽지 못한다(144px 회귀 방지). 서버를 켜지 않으므로 영역만 펼쳐 크기를 잰다.
    const qrWidth = await page.evaluate(() => {
      document.querySelector('#pair-ticket').hidden = false;
      return document.querySelector('#pair-code').getBoundingClientRect().width;
    });
    expect(qrWidth).toBeGreaterThanOrEqual(280);

    await page.screenshot({ path: test.info().outputPath('setup-screen.png'), fullPage: true });
  } finally {
    await app.close();
  }
});
