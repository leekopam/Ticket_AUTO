'use strict';
// 티켓 확인 스모크: 실제 명단 현황과 운영 버튼 상태를 확인한다.
// 운영 시작(카메라 점유·위치폼 브라우저)은 하지 않는다 — 실기기 점검 항목.
const { test, expect } = require('@playwright/test');
const { launchApp } = require('./launch');

test('티켓 확인 화면이 명단 현황과 중지 상태의 조작을 보여 준다', async () => {
  const app = await launchApp();
  const page = await app.firstWindow();
  // 효과음 재생기는 받은 음원을 기억하므로, 앱이 처음 뜰 때 사운드 탭이 미리 받는 요청을 처음부터 잡는다
  const isSoundFile = (r) => r.url().includes('/settings/sound/file');
  const firstSoundFile = page.waitForResponse(isSoundFile, { timeout: 30000 }).catch(() => null);
  const firstSettings = page.waitForResponse((r) => new URL(r.url()).pathname === '/local/v1/settings' && r.request().method() === 'GET');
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
    // 카메라 고급 설정(드라이버 창)은 현장 설정창 카메라 탭에 있다(누르면 운영 중지 상태 안내만 나온다)
    await expect(page.locator('#camera-settings')).toBeAttached();
    // 위치폼 열기·재로그인은 명단 줄(운영 버튼 옆)에 있다
    await expect(page.locator('.operation-controls #witchform-open')).toBeVisible();
    await expect(page.locator('.operation-controls #witchform-relogin')).toBeVisible();

    // 현장 설정창: 탭으로 열고 닫으며, 열려도 본문 폭은 그대로다(본문 위 별도 층). 사운드 설정은 바꾸지 않는다.
    const doorTab = page.locator('#scan-door-tab');
    if ((await doorTab.getAttribute('aria-expanded')) === 'true') { await doorTab.click(); await expect(doorTab).toHaveAttribute('aria-expanded', 'false'); }
    const mainWidth = () => page.locator('.work-main').evaluate((node) => Math.round(node.getBoundingClientRect().width));
    const closedWidth = await mainWidth();
    await doorTab.click();
    await expect(doorTab).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#scan-settings')).toBeInViewport();
    expect(await mainWidth()).toBe(closedWidth);
    await page.locator('#scan-pane-tab-sound').click();
    await expect(page.locator('#snd-count')).toHaveText(/^누적 [\d,]+회$/, { timeout: 10000 });
    await page.locator('#scan-pane-tab-camera').click();
    await expect(page.locator('#camera')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('scan-settings-open.png') });
    await page.keyboard.press('Escape');
    await expect(doorTab).toHaveAttribute('aria-expanded', 'false');

    // 굿즈 칩 규칙: 처음 처리는 '굿즈 N'(강조), 중복(이미 지급)은 회색 '지급됨', 좁은 최근 처리 줄은 '지급됨'만
    const chips = await page.evaluate(async () => {
      const { goodsChip } = await import('./lib/goods.js');
      const given = goodsChip(3, { given: true });
      return [goodsChip(3).textContent, goodsChip(3).className, given.textContent, given.className, goodsChip(3, { given: true, compact: true }).textContent];
    });
    expect(chips).toEqual(['굿즈 3', 'goods-chip', '굿즈 3 · 지급됨', 'goods-chip is-given', '지급됨']);

    // 효과음 재생기(화면 Web Audio): 백엔드가 알려 준 실제 음원 경로로 받아 디코딩한다(스피커로 재생하지는 않는다).
    // 설치본(임시 데이터 폴더)에서도 경로가 그대로 풀리는지 확인한다.
    const { sound } = await (await firstSettings).json();
    let soundResponse = sound.rules.some((r) => r.enabled) ? await firstSoundFile : null;
    if (!soundResponse && sound.bundled[0]) { // 켜진 음원이 없는 새 설치: 프로젝트 음원으로 확인
      [soundResponse] = await Promise.all([
        page.waitForResponse(isSoundFile),
        page.evaluate(async (path) => (await import('./lib/sound-player.js')).preloadSounds([path]), sound.bundled[0]),
      ]);
    }
    if (soundResponse) {
      expect(soundResponse.status()).toBe(200);
      const seconds = await page.evaluate(async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
        return (await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes)).duration;
      }, (await soundResponse.body()).toString('base64'));
      expect(seconds).toBeGreaterThan(0.1);
    } else {
      test.info().annotations.push({ type: 'skip-part', description: '등록·프로젝트 음원이 없어 효과음 받기·디코딩 검사를 건너뜀' });
    }

    // 스캔 중지는 빨간 채움(시작 파랑과 짝). 중지 상태라 숨어 있어도 모양은 정해져 있다.
    await expect(page.locator('#change-roster')).toHaveClass(/\bstop\b/);
    await expect(page.locator('#start-operation')).toHaveClass(/\bprimary\b/);
    // 테스트 모드 배지: 실제 테스트 옵션(설정창 테스트 칸 스위치)과 같은 상태를 머리줄에 보인다(설정은 바꾸지 않는다)
    const switches = await page.locator('.snd-test input[role=switch]').evaluateAll((nodes) => nodes.map((n) => n.checked));
    const badge = page.locator('#test-mode-badge');
    if (switches.some(Boolean)) {
      await expect(badge).toHaveText(switches[2] ? '테스트 중 · 기록 안 함' : '테스트 중');
      // 다른 화면에서 눌러도 티켓 확인의 테스트 칸이 열린다
      await page.locator('[data-nav="orders"]').click();
      await expect(page.locator('h1')).toHaveText('주문 검색');
      await page.locator('#test-mode-badge').click();
      await expect(page.locator('h1')).toHaveText('티켓 확인');
      await expect(page.locator('#scan-door-tab')).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('.snd-test')).toHaveJSProperty('open', true);
      await expect(page.locator('.snd-test > summary')).toBeFocused();
      // 실제로 화면 안에 열려야 한다(첫 그리기 준비가 열기 요청을 덮어써 화면 밖에 남던 회귀)
      await expect(page.locator('#scan-settings')).toBeInViewport();
      await expect(page.locator('.snd-test > summary')).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath('scan-test-badge.png') });
      await page.keyboard.press('Escape');
      await expect(page.locator('#scan-door-tab')).toHaveAttribute('aria-expanded', 'false');
    } else {
      await expect(badge).toBeHidden();
    }
    // 현재 행사 주문(시안 D): 처리 결과 아래 목록·검색·필터, 행을 누르면 결과 카드에 그 주문을 보인다
    const scanOrders = page.locator('.list-workspace .scan-orders');
    await expect(scanOrders.locator('#scan-orders-title')).toHaveText('현재 행사 주문');
    const rosterText = await page.locator('#excel-filename').textContent();
    const rosterTotal = Number((rosterText.match(/주문 (\d+)건/) || [])[1] || 0);
    await expect(scanOrders.locator('[data-order-total]')).toHaveText(String(rosterTotal));
    await expect(scanOrders.locator('[data-filter]')).toHaveText(['전체', '미처리', '처리']);
    const rows = scanOrders.locator('#order-list .order-row');
    if (rosterTotal > 0) {
      await expect(rows).toHaveCount(rosterTotal);
      const first = rows.first();
      const orderNumber = await first.getAttribute('data-order');
      const name = await first.locator('.row-name').textContent();
      await first.click();
      await expect(first).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#result .order-name')).toHaveText(name);
      await expect(page.locator('#result .order-id')).toHaveText(orderNumber);
      await expect(page.locator('#result-status')).toHaveText(/^(처리|미처리)$/);
      // 주문번호 검색은 그 주문만 남긴다
      await scanOrders.locator('input[type=search]').fill(orderNumber);
      await expect(rows).toHaveCount(1);
      await scanOrders.locator('input[type=search]').fill('일치하지않는검색어');
      await expect(scanOrders.locator('#search-empty')).toHaveText('일치하는 주문이 없어요.');
      await scanOrders.locator('input[type=search]').fill('');
      await expect(rows).toHaveCount(rosterTotal);
      // 필터별 건수는 처리·미처리 현황 숫자와 같다
      const receivedCount = Number(await page.locator('[data-count="received"]').textContent());
      await scanOrders.locator('[data-filter="received"]').click();
      await expect(rows).toHaveCount(receivedCount);
      await scanOrders.locator('[data-filter="all"]').click();
      await expect(rows).toHaveCount(rosterTotal);
    } else {
      await expect(scanOrders.locator('#search-empty')).toHaveText('명단에 주문이 없어요.');
    }
    await page.screenshot({ path: test.info().outputPath('scan-screen.png') });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
