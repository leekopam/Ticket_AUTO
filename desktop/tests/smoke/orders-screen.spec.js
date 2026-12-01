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
    // 목록 줄에는 주문번호를 보이지 않는다(상세에서만)
    await expect(page.locator('#order-list .row-meta')).toHaveCount(0);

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
    // 상품별 수량: 실제 명단으로 채워지거나(상품별 N개 / 전체) 굿즈가 없으면 '추가 구매 상품 없음'
    await expect(page.locator('#goods-remaining')).toBeVisible();
    // 손으로 다시 읽기(기존 앱의 새로고침 버튼)
    await page.locator('#orders-refresh').click();
    await expect(page.locator('#order-list')).not.toHaveAttribute('aria-busy', 'true');
    const remainingRows = await page.locator('#goods-remaining-lines > div').count();
    if (remainingRows === 0) await expect(page.locator('#goods-remaining-empty')).toBeVisible();
    else {
      // 한 줄 칸: '남은 수량개 / 전체'
      await expect(page.locator('#goods-remaining-lines dd').first()).toHaveText(/^\d+개 \/ \d+$/);
      await expect(page.locator('#goods-remaining-empty')).toBeHidden(); // .info의 display가 hidden을 덮던 회귀 방지
      // 펼치기 버튼은 접힌 높이를 넘치거나 이름이 잘렸을 때만 보인다
      const overflowing = await page.locator('#goods-remaining-lines').evaluate((node) => node.scrollHeight > node.clientHeight + 1
        || [...node.querySelectorAll('dt')].some((dt) => dt.scrollWidth > dt.clientWidth + 1));
      if (overflowing) await expect(page.locator('#goods-expand')).toBeVisible();
      else await expect(page.locator('#goods-expand')).toBeHidden();
    }
    // 누가 처리했는지: 처리된 행마다 처리 기기(PC 또는 휴대폰 이름), 상세 맨 위에 '처리 기기 · 시각'
    await expect(page.locator('[data-filter]')).toHaveText(['전체', '미처리', '처리', '굿즈 구매']);
    await page.locator('input[type=search]').fill(''); // 앞 단계의 없는 검색어를 지워야 처리된 행이 보인다
    await expect(page.locator('#search-empty')).toBeHidden(); // 검색 반영(0.2초 지연)을 기다린 뒤 필터를 누른다
    await page.locator('[data-filter="received"]').click();
    await expect(page.locator('#order-list')).not.toHaveAttribute('aria-busy', 'true');
    const receivedRows = page.locator('#order-list .order-row');
    // 실제 명단에 처리된 주문이 있을 때 확인(새 설치 PC처럼 처리 기록이 없으면 건너뜀)
    if (await receivedRows.count()) {
      await expect(receivedRows.first().locator('.badge')).toHaveText('처리');
      await expect(receivedRows.first().locator('.row-device')).not.toHaveText('');
      await receivedRows.first().click();
      await expect(page.locator('#order-processed')).toHaveText(/^처리 .+/);
    }
    // 굿즈 구매 필터: 입장권만 산 주문은 빠지고, 줄마다 '굿즈 N' 칩(수량 합)이 붙는다
    await page.locator('[data-filter="goods"]').click();
    await expect(page.locator('[data-filter="goods"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#order-list')).not.toHaveAttribute('aria-busy', 'true');
    const goodsRows = page.locator('#order-list .order-row');
    const goodsCount = await goodsRows.count();
    await expect(page.locator('#order-list .order-row .goods-chip')).toHaveCount(goodsCount);
    if (goodsCount) {
      await goodsRows.first().click();
      await expect(page.locator('#result .goods-flag')).toHaveText(/^굿즈 \d+$/);
    }
    // 입장권 분류: 팝업은 화면 가운데, 취소하면 아무것도 바뀌지 않는다(실제 설정은 저장하지 않는다)
    const classify = page.locator('#ticket-classify');
    if (await classify.isEnabled()) {
      const label = await classify.textContent();
      await classify.click();
      const dialog = page.locator('.ticket-classify-dialog');
      await expect(dialog).toBeVisible();
      const offset = await dialog.evaluate((node) => { const r = node.getBoundingClientRect(); return Math.round(Math.abs((r.left + r.right) / 2 - innerWidth / 2) + Math.abs((r.top + r.bottom) / 2 - innerHeight / 2)); });
      expect(offset).toBeLessThanOrEqual(2);
      await page.locator('.ticket-classify-item input').first().click();
      await dialog.getByRole('button', { name: '취소' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(classify).toHaveText(label);
      await expect(classify).toBeFocused();
    }
    await page.locator('[data-filter="all"]').click();
    // 배치: 상품별 수량이 맨 위 전체 폭, 그 아래 왼쪽 목록·오른쪽 상세(넓은 창)
    const [goods, list, detail] = await Promise.all(['#goods-remaining', '#order-list', '#result'].map((s) => page.locator(s).boundingBox()));
    expect(goods.y).toBeLessThan(list.y);
    if ((await page.evaluate(() => innerWidth)) >= 1000) expect(detail.x).toBeGreaterThan(list.x);
    await page.locator('#goods-remaining').screenshot({ path: test.info().outputPath('goods-remaining.png') });
    await page.screenshot({ path: test.info().outputPath('orders-screen.png') });
  } finally {
    await app.close();
  }
});
