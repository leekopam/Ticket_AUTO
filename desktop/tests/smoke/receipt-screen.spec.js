'use strict';
// 영수증 편집 스모크: 실제 저장된 일반·상품 양식을 편집기가 읽는지 확인한다(저장은 하지 않는다).
const { test, expect } = require('@playwright/test');
const { launchApp } = require('./launch');

test('영수증 편집이 실제 양식을 열고 일반·상품 양식을 바꿔 볼 수 있다', async () => {
  const app = await launchApp();
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await expect(page.locator('#backend-overlay')).toBeHidden({ timeout: 30000 });
    await page.locator('[data-nav="receipt"]').click();
    await expect(page.locator('#receipt-paper .receipt-element:not([hidden])').first()).toBeVisible({ timeout: 15000 });
    // 저장된 양식을 편집기 규칙으로 읽었어야 한다(기본 배치로 대체되면 경고가 뜬다).
    await expect(page.locator('#editor-status')).not.toContainText('읽지 못해');
    await expect(page.locator('#receipt-printer option').first()).not.toHaveText('창구 1 프린터');
    // 구분선 가운데 글자(실제 양식의 '주문자 정보' 등)가 편집기에도 보여야 한다
    await expect(page.locator('#receipt-paper .receipt-divider-text').first()).toBeVisible();
    // 실제 프린터 테스트 출력 버튼(누르면 실제 출력되므로 누르지 않는다)
    await page.locator('#receipt-test-open').click();
    await expect(page.locator('#receipt-test-printer')).toBeEnabled();
    await page.locator('#receipt-test-close').click();
    await page.screenshot({ path: test.info().outputPath('receipt-general.png') });

    await page.locator('#receipt-type').selectOption('product');
    await expect(page.locator('#receipt-type')).toHaveValue('product', { timeout: 15000 });
    await expect(page.locator('#receipt-paper .receipt-element:not([hidden])').first()).toBeVisible();
    await expect(page.locator('#editor-status')).not.toContainText('읽지 못해');
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
