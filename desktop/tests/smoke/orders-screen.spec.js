'use strict';
// 주문 검색 화면 스모크: 실제 백엔드의 현재 명단으로 목록·검색·상세를 확인한다(출력·초기화는 하지 않는다).
const { test, expect } = require('@playwright/test');
const { launchApp } = require('./launch');

test('주문 검색 화면이 실제 명단을 보여 주고 검색·필터·상세가 동작한다', async () => {
  const app = await launchApp();
  const page = await app.firstWindow();
  try {
    await expect(page.locator('#backend-overlay')).toBeHidden({ timeout: 30000 });
    await page.locator('[data-nav="orders"]').click();
    const total = page.locator('[data-order-total]');
    await expect(page.locator('#order-list')).not.toHaveAttribute('aria-busy', 'true', { timeout: 15000 });
    await expect(total).toHaveText(/^\d+$/);
    const totalCount = Number(await total.textContent());
    if (totalCount === 0) {
      // 새 설치 PC: 오류 대신 명단 선택 안내
      await expect(page.locator('#search-empty')).toContainText('명단 파일을 선택하세요');
      return;
    }
    await expect(page.locator('#order-list .order-row')).toHaveCount(totalCount);

    await page.locator('[data-filter="pending"]').click();
    await expect(page.locator('[data-filter="pending"]')).toHaveAttribute('aria-pressed', 'true');

    await page.locator('[data-filter="all"]').click();
    const first = page.locator('#order-list .order-row').first();
    const orderNumber = await first.getAttribute('data-order');
    await first.click();
    await expect(page.locator('#result .order-id')).toHaveText(orderNumber);
    await expect(page.locator('[data-station]')).not.toBeEmpty();

    await page.locator('input[type=search]').fill('존재하지않는검색어zz');
    await expect(page.locator('#search-empty')).toHaveText('일치하는 주문이 없어요.');
    // 남은 굿즈 수량: 실제 명단으로 채워지거나(상품별 N개) 모두 받았으면 '남은 상품 없음'
    await expect(page.locator('#goods-remaining')).toBeVisible();
    // 손으로 다시 읽기(기존 앱의 새로고침 버튼)
    await page.locator('#orders-refresh').click();
    await expect(page.locator('#order-list')).not.toHaveAttribute('aria-busy', 'true');
    const remainingRows = await page.locator('#goods-remaining-lines .goods-line').count();
    if (remainingRows === 0) await expect(page.locator('#goods-remaining-empty')).toBeVisible();
    else {
      await expect(page.locator('#goods-remaining-lines .goods-line strong').first()).toHaveText(/^\d+개$/);
      await expect(page.locator('#goods-remaining-empty')).toBeHidden(); // .info의 display가 hidden을 덮던 회귀 방지
    }
    await page.locator('#goods-remaining').screenshot({ path: test.info().outputPath('goods-remaining.png') });
    await page.screenshot({ path: test.info().outputPath('orders-screen.png') });
  } finally {
    await app.close();
  }
});
