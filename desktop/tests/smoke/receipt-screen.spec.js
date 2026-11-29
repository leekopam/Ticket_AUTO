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
    // 실제 출력 렌더러 미리보기(읽기 전용 API)
    await page.locator('#receipt-test-render').click();
    await expect(page.locator('#receipt-test-render-image')).toBeVisible({ timeout: 15000 });
    await page.locator('#receipt-test-close').click();
    // 기존 앱처럼 저장 높이보다 아래에 놓인 요소가 있어도 읽기 실패 대신 높이를 늘려 연다
    const grown = await page.evaluate(() => window.ReceiptFormat.read({
      version: 1, meta: { name: 't', paper_width: '58', canvas_width_px: 384, canvas_height_px: 300 },
      elements: [{ id: 'a', type: 'text', x: 300, y: 500, w: 200, h: 40, text_template: '가' }],
    }, {}).then((model) => model.height));
    expect(grown).toBe(540);
    // 변수 버튼: 고른 글자 요소의 커서 위치에 변수를 넣는다(저장하지 않는다)
    await page.locator('#receipt-paper .receipt-element[data-kind="text"]').first().click();
    const details = page.locator('details', { has: page.locator('#variable-buttons') });
    await details.locator('summary').click();
    await expect(page.locator('#variable-buttons [data-variable]')).toHaveCount(9);
    await page.locator('#element-text').focus();
    await page.locator('#element-text').press('End');
    await page.locator('#variable-buttons [data-variable="{{order_number}}"]').click();
    await expect(page.locator('#element-text')).toHaveValue(/\{\{order_number\}\}$/);
    // 화면 입력칸만이 아니라 모델에도 들어가야 저장된다: 다른 요소로 갔다 돌아와도 값이 남는다
    const textIndex = await page.locator('#receipt-element').inputValue();
    await page.locator('#receipt-element').selectOption('0');
    await page.locator('#receipt-element').selectOption(textIndex);
    await expect(page.locator('#element-text')).toHaveValue(/\{\{order_number\}\}$/);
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
