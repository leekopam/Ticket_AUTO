'use strict';
// 티켓 확인 스모크: 실제 명단 현황과 운영 버튼 상태를 확인한다.
// 운영 시작(카메라 점유·위치폼 브라우저)은 하지 않는다 — 실기기 점검 항목.
const { test, expect } = require('@playwright/test');
const { launchApp } = require('./launch');

test('티켓 확인 화면이 명단 현황과 중지 상태의 조작을 보여 준다', async () => {
  const app = await launchApp();
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await expect(page.locator('#backend-overlay')).toBeHidden({ timeout: 30000 });
    await expect(page.locator('h1')).toHaveText('티켓 확인');
    // 명단이 있으면 주문 수, 새 설치 PC(명단 없음)면 선택 안내와 운영 시작 비활성
    // 첫 조회 전에는 '명단 없음·0'이 아니라 불러오는 중으로 보인다(로딩과 빈 상태 구분)
    const early = await page.evaluate(() => [document.querySelector('#excel-filename').textContent, document.querySelector('[data-count="received"]').textContent]);
    if (early[0] === '불러오는 중') expect(early[1]).toBe('—');
    else expect(early[0]).not.toBe('');
    await expect(page.locator('#excel-filename')).toHaveText(/^(현재 명단 · 주문 \d+건|명단 파일을 선택하세요)$/, { timeout: 20000 });
    await expect(page.locator('#start-operation')).toBeVisible();
    if ((await page.locator('#excel-filename').textContent()) === '명단 파일을 선택하세요') {
      await expect(page.locator('#start-operation')).toBeDisabled();
    }
    await expect(page.locator('#change-roster')).toBeHidden();
    await expect(page.locator('#camera option').first()).toBeAttached();
    await expect(page.locator('#result .order-name')).toHaveText('다음 QR 대기');
    // 최근 처리 5건 영역: 백엔드 재시작 직후에는 빈 상태
    // 처리상태 이름은 처리·미처리(PRD F39)
    await expect(page.locator('.metric span')).toHaveText(['처리', '미처리']);
    await expect(page.locator('#recent-title')).toHaveText('최근 처리');
    await expect(page.locator('#recent-empty')).toBeVisible();
    // 카메라 고급 설정(드라이버 창)은 현장 도구에 있다(누르면 운영 중지 상태 안내만 나온다)
    await expect(page.locator('#camera-settings')).toBeAttached();
    await page.screenshot({ path: test.info().outputPath('scan-screen.png') });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
