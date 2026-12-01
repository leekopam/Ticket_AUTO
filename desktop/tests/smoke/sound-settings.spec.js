'use strict';
// 현장 설정창 사운드 탭 스모크: 설정 API 응답을 가로채 실제 설정 파일을 바꾸지 않고
// 진행 표시, 목록 켜기·확률 입력·파일 위치 열기가 보내는 요청, 테스트 칸(오프라인 스캔·테스트 QR)을 확인한다.
const { test, expect } = require('@playwright/test');
const { launchApp } = require('./launch');

const rule = (name, extra = {}) => ({ name, sound_path: `Resources/sound/${name}.mp3`, enabled: true, weight: 50, trigger_type: 'always', trigger_value: '', ...extra });

const opts = { enabled: true, boost: 100 };
function soundState(rules) {
  return {
    rules,
    enabled: opts.enabled,
    boost: opts.boost,
    boost_levels: [100, 150, 200, 300],
    count: 7,
    progress: [{ sound_name: '특수', trigger_label: '10회마다', next_target_count: 10, remaining_count: 3, progress_value: 0.7, current_count: 7, trigger_type: 'every_n' }],
    bundled: [],
    limits: { file_mb: 10, rules: 20 },
  };
}

async function mockSettings(page) {
  const sent = [];
  sent.failNext = false;
  let rules = [rule('A'), rule('B'), rule('특수', { weight: 0, trigger_type: 'every_n', trigger_value: '10' })];
  await page.route((url) => url.pathname.startsWith('/local/v1/settings'), async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/test-qr')) { await route.continue(); return; }
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    if (request.method() !== 'GET') sent.push({ path, body });
    if (sent.failNext && request.method() === 'PUT') {
      sent.failNext = false;
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SAVE_FAILED', message: '사운드 규칙을 저장하지 못했어요.' } }) });
      return;
    }
    if (path.endsWith('/sound/rules')) rules = body.rules;
    if (path.endsWith('/sound/options')) Object.assign(opts, body);
    const json = path === '/local/v1/settings'
      ? { sound: soundState(rules), debug: { count_scan_success_as_processed: false, play_sound_for_duplicate_received_qr: false, offline_scan_mode: false } }
      : path.endsWith('/settings/debug') ? body
        : path.endsWith('/sound/reveal') || path.endsWith('/sound/stop') ? { ok: true } : soundState(rules);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
  });
  return sent;
}

const lastPut = (sent) => sent.filter((item) => item.path.endsWith('/sound/rules')).at(-1).body;

test('현장 설정창 사운드 탭: 진행 표시·켜기·확률·위치 열기·테스트 도구', async () => {
  const app = await launchApp();
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await expect(page.locator('#backend-overlay')).toBeHidden({ timeout: 30000 });
    const sent = await mockSettings(page);

    // 티켓 확인 화면의 현장 설정창 사운드 탭: 누적 횟수와 특수 효과음 진행, 같은 음원 목록
    // 설정 화면은 없앴다: 메뉴에 없고, 옛 주소는 티켓 확인으로 간다
    await expect(page.locator('[data-nav="settings"]')).toHaveCount(0);
    // 다른 화면을 거쳐 옛 주소로 들어오면 티켓 확인을 새로 그린다(모의 설정으로 사운드 탭을 다시 읽는다)
    await page.locator('[data-nav="orders"]').click();
    await expect(page.locator('h1')).toHaveText('주문 검색');
    await page.evaluate(() => { location.hash = '#settings'; });
    await expect(page.locator('h1')).toHaveText('티켓 확인');
    await expect(page.locator('[data-nav="scan"]')).toHaveAttribute('aria-current', 'page');
    const doorTab = page.locator('#scan-door-tab');
    if ((await doorTab.getAttribute('aria-expanded')) !== 'true') await doorTab.click();
    await page.locator('#scan-pane-tab-sound').click();
    await expect(page.locator('#snd-count')).toHaveText('누적 7회');
    const prog = page.locator('.snd-prog');
    await expect(prog.locator('.snd-prog-name')).toHaveText('특수');
    await expect(prog.locator('.snd-prog-left')).toHaveText('3 남음');
    await expect(prog.locator('.snd-prog-next')).toHaveText('다음 10회');
    await expect(prog.locator('progress')).toHaveJSProperty('value', 0.7);
    await expect(page.locator('.snd-row .snd-name')).toHaveText(['A', 'B', '특수']);
    // 긴 이름이어도 줄이 목록 폭을 넘지 않는다(넘치면 스위치·더보기가 잘리던 회귀)
    const rowFits = await page.evaluate(() => {
      document.querySelector('.snd-row .snd-name').textContent = '[테토] 아리가또 (일본어) 공연 입장 축하 음성 아주 긴 이름';
      const list = document.querySelector('.snd-list').getBoundingClientRect();
      return [...document.querySelectorAll('.snd-row-line')].every((line) => line.querySelector('.snd-more').getBoundingClientRect().right <= list.right);
    });
    expect(rowFits).toBe(true);
    await page.locator('.snd-row .snd-name').first().evaluate((node) => { node.textContent = 'A'; });
    await page.locator('#scan-settings').screenshot({ path: test.info().outputPath('scan-sound-panel.png') });

    // 저장 규칙: 켜기·끄기는 equal, 확률 입력은 edit(고친 줄 번호), 위치 열기는 그 음원
    const before = sent.length;
    await page.getByRole('switch', { name: 'B 사용' }).click();
    await expect.poll(() => sent.length).toBe(before + 1);
    expect(lastPut(sent).rebalance).toBe('equal');
    expect(lastPut(sent).rules[1].enabled).toBe(false);
    await expect(page.getByRole('switch', { name: 'B 사용' })).toBeFocused();
    await page.locator('.snd-row').nth(0).locator('[data-action="edit"]').click();
    await page.locator('[data-action="ed-weight"]').fill('40');
    await page.locator('[data-action="ed-save"]').click();
    await expect.poll(() => sent.length).toBe(before + 2);
    expect(lastPut(sent)).toMatchObject({ rebalance: 'edit', edited_index: 0 });
    expect(lastPut(sent).rules[0].weight).toBe(40);
    await page.locator('.snd-row').nth(2).locator('[data-action="more"]').click();
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/sound/reveal')),
      page.getByRole('menuitem', { name: '파일 위치 열기' }).click(),
    ]);
    expect(sent.at(-1)).toEqual({ path: '/local/v1/settings/sound/reveal', body: { sound_path: 'Resources/sound/특수.mp3' } });

    // 자동 효과음 켜기·끄기와 음량 키우기: 누르면 바로 저장, 꺼지면 아래 설정이 흐려진다(편집은 가능)
    await page.getByRole('switch', { name: '자동 효과음' }).click();
    await expect.poll(() => sent.filter((item) => item.path.endsWith('/sound/options')).length).toBe(1);
    expect(sent.at(-1).body).toEqual({ enabled: false });
    await expect(page.locator('.snd-panel')).toHaveClass(/is-sound-off/);
    await page.getByRole('switch', { name: '자동 효과음' }).click();
    await expect(page.locator('.snd-panel')).not.toHaveClass(/is-sound-off/);
    await page.getByRole('radio', { name: '200%' }).click();
    await expect(page.getByRole('radio', { name: '200%' })).toHaveAttribute('aria-checked', 'true');
    expect(sent.at(-1).body).toEqual({ boost: 200 });
    await page.getByRole('radio', { name: '200%' }).press('ArrowRight');
    await expect(page.getByRole('radio', { name: '300%' })).toBeFocused();
    expect(sent.at(-1).body).toEqual({ boost: 300 });

    // 테스트 칸(설정 화면에서 옮김): 오프라인 스캔 켜기와 테스트 QR 생성
    await page.locator('.snd-test > summary').click();
    await page.getByRole('switch', { name: '오프라인 스캔 · 기록 안 함' }).click();
    await expect.poll(() => sent.filter((item) => item.path.endsWith('/settings/debug')).length).toBe(1);
    expect(sent.at(-1).body).toMatchObject({ offline_scan_mode: true });
    await expect(page.getByRole('switch', { name: '오프라인 스캔 · 기록 안 함' })).toBeChecked();
    await expect(page.locator('.snd-test .is-test')).toBeVisible();
    await page.getByRole('textbox', { name: '테스트 주문번호' }).fill('demo-002');
    await page.getByRole('button', { name: 'QR 생성' }).click();
    await expect(page.locator('.snd-test-qr img')).toHaveAttribute('alt', '테스트 QR DEMO-002');
    await page.locator('#scan-settings').screenshot({ path: test.info().outputPath('scan-test-tools.png') });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
