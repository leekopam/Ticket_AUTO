'use strict';
// 스캔 사운드 조작 스모크: 설정 API 응답을 가로채 실제 설정 파일을 바꾸지 않고
// 목록 켜기·끄기, 확률 입력, 순서 이동, 파일 위치 열기가 보내는 요청과 티켓 확인 화면의 진행 표시를 확인한다.
const { test, expect } = require('@playwright/test');
const { launchApp } = require('./launch');

const rule = (name, extra = {}) => ({ name, sound_path: `Resources/sound/${name}.mp3`, enabled: true, weight: 50, trigger_type: 'always', trigger_value: '', ...extra });

function soundState(rules) {
  return {
    rules,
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
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    if (request.method() !== 'GET') sent.push({ path, body });
    if (sent.failNext && request.method() === 'PUT') {
      sent.failNext = false;
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SAVE_FAILED', message: '사운드 규칙을 저장하지 못했어요.' } }) });
      return;
    }
    if (path.endsWith('/sound/rules')) rules = body.rules;
    const json = path === '/local/v1/settings'
      ? { sound: soundState(rules), debug: { count_scan_success_as_processed: false, play_sound_for_duplicate_received_qr: false, offline_scan_mode: false } }
      : path.endsWith('/sound/reveal') || path.endsWith('/sound/stop') ? { ok: true } : soundState(rules);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
  });
  return sent;
}

const lastPut = (sent) => sent.filter((item) => item.path.endsWith('/sound/rules')).at(-1).body;

test('음원 목록 켜기·확률·순서·위치 열기와 티켓 확인 진행 표시', async () => {
  const app = await launchApp();
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await expect(page.locator('#backend-overlay')).toBeHidden({ timeout: 30000 });
    const sent = await mockSettings(page);
    await page.locator('[data-nav="settings"]').click();
    const cards = page.locator('#rule-cards [data-rule]');
    await expect(cards).toHaveCount(3);

    // 목록에서 바로 끄기: 기본 랜덤끼리 똑같이 나누는 equal
    await page.getByRole('checkbox', { name: 'B 사용' }).uncheck();
    await expect.poll(() => sent.length).toBe(1);
    expect(lastPut(sent).rebalance).toBe('equal');
    expect(lastPut(sent).rules[1].enabled).toBe(false);
    await expect(page.getByRole('checkbox', { name: 'B 사용' })).toBeFocused();

    // 확률 입력: 고친 값을 지키는 edit
    await cards.nth(0).getByRole('button').click();
    await page.locator('#sound-weight').fill('70');
    await page.getByRole('button', { name: '규칙 저장' }).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(lastPut(sent)).toMatchObject({ rebalance: 'edit', edited_index: 0 });
    expect(lastPut(sent).rules[0].weight).toBe(70);

    // 순서 이동: 선택이 함께 움직인다
    await cards.nth(2).getByRole('button').click();
    await expect(page.locator('#sound-later')).toBeDisabled();
    await page.locator('#sound-earlier').click();
    await expect.poll(() => sent.length).toBe(3);
    expect(lastPut(sent).rules.map((r) => r.name)).toEqual(['A', '특수', 'B']);
    await expect(cards.nth(1).getByRole('button')).toHaveAttribute('aria-pressed', 'true');

    // 응답까지 기다린다: 늦게 온 성공 응답이 다음 단계의 실패 문구를 지우던 간헐 실패 방지
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/sound/reveal')),
      page.locator('#sound-reveal').click(),
    ]);
    expect(sent.length).toBe(4);
    expect(sent.at(-1)).toEqual({ path: '/local/v1/settings/sound/reveal', body: { sound_path: 'Resources/sound/특수.mp3' } });
    // 저장 실패: 체크는 원래대로, 선택은 옮기지 않는다(다음 저장이 다른 규칙을 덮어쓰지 않게)
    sent.failNext = true;
    await page.getByRole('checkbox', { name: 'A 사용' }).uncheck();
    await expect(page.locator('#sound-status')).toContainText('저장하지 못했어요');
    await expect(page.getByRole('checkbox', { name: 'A 사용' })).toBeChecked();
    await expect(cards.nth(1).getByRole('button')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sound-name')).toHaveValue('특수');

    await page.locator('#sound-settings').screenshot({ path: test.info().outputPath('sound-settings.png') });

    // 티켓 확인 화면의 현장 설정창 사운드 탭: 누적 횟수와 특수 효과음 진행, 같은 음원 목록
    await page.locator('[data-nav="scan"]').click();
    const doorTab = page.locator('#scan-door-tab');
    if ((await doorTab.getAttribute('aria-expanded')) !== 'true') await doorTab.click();
    await page.locator('#scan-pane-tab-sound').click();
    await expect(page.locator('#snd-count')).toHaveText('누적 7회');
    const prog = page.locator('.snd-prog');
    await expect(prog.locator('.snd-prog-name')).toHaveText('특수');
    await expect(prog.locator('.snd-prog-left')).toHaveText('3 남음');
    await expect(prog.locator('.snd-prog-next')).toHaveText('다음 10회');
    await expect(prog.locator('progress')).toHaveJSProperty('value', 0.7);
    await expect(page.locator('.snd-row .snd-name')).toHaveText(['A', '특수', 'B']);
    // 긴 이름이어도 줄이 목록 폭을 넘지 않는다(넘치면 스위치·더보기가 잘리던 회귀)
    const rowFits = await page.evaluate(() => {
      document.querySelector('.snd-row .snd-name').textContent = '[테토] 아리가또 (일본어) 공연 입장 축하 음성 아주 긴 이름';
      const list = document.querySelector('.snd-list').getBoundingClientRect();
      return [...document.querySelectorAll('.snd-row-line')].every((line) => line.querySelector('.snd-more').getBoundingClientRect().right <= list.right);
    });
    expect(rowFits).toBe(true);
    await page.locator('.snd-row .snd-name').first().evaluate((node) => { node.textContent = 'A'; });
    await page.locator('#scan-settings').screenshot({ path: test.info().outputPath('scan-sound-panel.png') });

    // 설정창에서도 같은 규칙으로 저장한다: 켜기는 equal, 확률 입력은 edit(고친 줄 번호), 위치 열기는 그 음원
    const before = sent.length;
    await page.getByRole('switch', { name: 'B 사용' }).click();
    await expect.poll(() => sent.length).toBe(before + 1);
    expect(lastPut(sent).rebalance).toBe('equal');
    expect(lastPut(sent).rules[2].enabled).toBe(true);
    await page.locator('.snd-row').nth(0).locator('[data-action="edit"]').click();
    await page.locator('[data-action="ed-weight"]').fill('40');
    await page.locator('[data-action="ed-save"]').click();
    await expect.poll(() => sent.length).toBe(before + 2);
    expect(lastPut(sent)).toMatchObject({ rebalance: 'edit', edited_index: 0 });
    expect(lastPut(sent).rules[0].weight).toBe(40);
    await page.locator('.snd-row').nth(1).locator('[data-action="more"]').click();
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/sound/reveal')),
      page.getByRole('menuitem', { name: '파일 위치 열기' }).click(),
    ]);
    expect(sent.at(-1)).toEqual({ path: '/local/v1/settings/sound/reveal', body: { sound_path: 'Resources/sound/특수.mp3' } });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
