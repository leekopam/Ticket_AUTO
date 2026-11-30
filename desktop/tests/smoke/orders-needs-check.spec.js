'use strict';
// 확인 필요 주문 확정(PRD F17·F27): 설치본을 합성 명단(확인필요 1건)으로 띄워 PC 확정 흐름을 확인한다.
// 개발 실행은 저장소 명단을 쓰므로 데이터를 넣을 수 없어 설치본에서만 돈다.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launchApp } = require('./launch');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'needs-check-roster.xlsx');

test.skip(process.env.TICKET_AUTO_PACKAGED !== '1', '설치본 전용(합성 명단을 데이터 폴더에 넣어야 함)');

test('확인 필요 주문은 사유와 확정 버튼을 보이고 처리로 확정하면 처리로 바뀐다', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-auto-needs-check-'));
  fs.mkdirSync(path.join(dataDir, 'Resources', 'data'), { recursive: true });
  fs.copyFileSync(FIXTURE, path.join(dataDir, 'Resources', 'data', 'data.xlsx'));
  const app = await launchApp({ dataDir });
  const page = await app.firstWindow();
  try {
    await expect(page.locator('[data-operation-state]')).toHaveText('중지됨', { timeout: 30000 });
    await page.locator('[data-nav="orders"]').click();
    const row = page.locator('.order-row[data-order="CHECK0001_AAAA0001"]');
    await expect(row.locator('.row-check')).toHaveText('확인 필요');
    await expect(page.locator('.order-row[data-order="CHECK0002_AAAA0002"] .row-check')).toHaveCount(0);
    await row.click();
    const block = page.locator('#order-needs-check');
    await expect(block).toBeVisible();
    await expect(page.locator('#result-status')).toHaveText('미처리');
    await page.screenshot({ path: test.info().outputPath('needs-check-before.png') });

    await block.locator('[data-action="resolve-received"]').click();
    const dialog = page.locator('dialog.confirm-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '처리로 확정' }).click();
    await expect(page.locator('#result-status')).toHaveText('처리');
    await expect(block).toBeHidden();
    await expect(row.locator('.row-check')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('needs-check-after.png') });
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
