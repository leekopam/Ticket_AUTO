// 티켓 확인 사이드 패널의 '사운드' 탭: 특수 효과음 진행 · 기본 랜덤 확률 · 음원 목록(펼침 편집) · 추가 · 테스트.
// 설정 화면과 같은 API(/local/v1/settings)를 쓴다. 확률 재분배는 서버가 한다(켜기·조건·삭제는 균등, 확률 입력은 그 값 유지).
import { confirmAction, el } from '../lib/dom.js';
import { preloadSounds } from '../lib/sound-player.js';

// 아이콘: Lucide 모양(ISC 라이선스) SVG 고정 문자열. 이모지·특수 기호는 OS마다 모양이 달라 쓰지 않는다.
const PATHS = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  shuffle: '<path d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6A4 4 0 0 1 16.1 6H22"/><path d="m18 2 4 4-4 4"/><path d="M2 6h1.9c1.5 0 2.9.9 3.6 2.2"/><path d="M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8"/><path d="m18 14 4 4-4 4"/>',
  repeat: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};
const svg = (name, size = 16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
const TYPE_ICON = { always: 'shuffle', every_n: 'repeat', specific_counts: 'target' };
const TYPE_LABEL = [['always', '랜덤'], ['every_n', 'N회마다'], ['specific_counts', '특정 회차']];
const COLORS = 6; // 기본 랜덤 음원 색 구간 수(넘으면 반복)
const NEAR_LEFT = 3; // 이 횟수 이하로 남으면 곧 닿는 목표로 노랗게 표시
const SOUND_EXT = /\.(mp3|wav|m4a)$/i;

const specificCounts = (value) => [...new Set(String(value).replaceAll(';', ',').split(',').map((x) => Number(x.trim())).filter((n) => Number.isSafeInteger(n) && n > 0))].sort((a, b) => a - b);
const iconBtn = (label, icon, onclick, props = {}) => el('button', { type: 'button', title: label, 'aria-label': label, onclick, innerHTML: svg(icon), ...props, className: `icon-btn ${props.className || ''}` });
const typeIcon = (type) => el('span', { className: 'snd-type', innerHTML: svg(TYPE_ICON[type] || 'shuffle', 14) });

function switchInput(label, checked, onchange) {
  const input = el('input', { type: 'checkbox', role: 'switch', checked, 'aria-label': label });
  input.addEventListener('change', () => onchange(input.checked));
  return input;
}

// 더보기 메뉴: 브라우저 기본 팝오버(바깥 클릭·Esc로 닫힘, 한 번에 하나만). 버튼 아래(모자라면 위)에 놓는다.
let menuSeq = 0;
function moreMenu(label, items) {
  const menu = el('div', { className: 'snd-menu', id: `snd-menu-${++menuSeq}`, role: 'menu', 'aria-label': label });
  menu.popover = 'auto';
  const trigger = el('button', { type: 'button', className: 'icon-btn snd-more', title: '더보기', 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': 'false', innerHTML: svg('more'), dataset: { action: 'more' } });
  trigger.popoverTargetElement = menu;
  for (const { text, onclick, danger, disabled } of items) {
    menu.append(el('button', { type: 'button', role: 'menuitem', className: danger ? 'is-danger' : '', disabled, onclick: () => { menu.hidePopover(); onclick(); } }, text));
  }
  // 열리기 직전에는 숨겨 두고, 크기를 잰 뒤 버튼 기준으로 놓는다(가운데에 번쩍 뜨지 않게)
  menu.addEventListener('beforetoggle', (event) => { if (event.newState === 'open') menu.classList.add('is-placing'); });
  menu.addEventListener('toggle', (event) => {
    const open = event.newState === 'open';
    trigger.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const b = trigger.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const below = b.bottom + 4 + m.height <= innerHeight - 8;
    menu.style.left = `${Math.max(8, Math.min(b.right - m.width, innerWidth - m.width - 8))}px`;
    menu.style.top = `${below ? b.bottom + 4 : Math.max(8, b.top - 4 - m.height)}px`;
    menu.classList.remove('is-placing');
    menu.querySelector('button:not(:disabled)')?.focus();
  });
  return [trigger, menu];
}

// 입력 검증(서버 저장 전): 이름·확률·조건값
function validate(draft) {
  if (!draft.name.trim()) return '이름을 입력하세요.';
  if (draft.trigger_type === 'always' && (!Number.isFinite(draft.weight) || draft.weight < 0 || draft.weight > 100)) return '확률은 0~100 사이로 입력하세요.';
  if (draft.trigger_type === 'every_n' && !(Number.isSafeInteger(Number(draft.trigger_value)) && Number(draft.trigger_value) > 0)) return 'N은 1 이상의 정수로 입력하세요.';
  if (draft.trigger_type === 'specific_counts' && !specificCounts(draft.trigger_value).length) return '회차를 하나 이상 추가하세요.';
  return '';
}

const OPEN_FOCUS_DELAY_MS = 400; // 설정창 첫 그리기 준비(몇 프레임)와 열림 움직임(250ms)이 끝난 뒤

export function createSoundPanel({ api }) {
  const view = { sound: null, debug: null, editAt: -1, draft: null, error: '', playing: '', busy: false, flash: new Set(), prevProgress: new Map(), listKey: '', pendingFocus: null };
  const status = el('p', { className: 'snd-status', role: 'status' });

  // ── ① 제어 줄: 자동 효과음 켜기 · 누적 횟수 · 재생 중지 · 더보기(초기화) ──
  const countText = el('span', { id: 'snd-count' });
  const [moreBtn, moreMenuEl] = moreMenu('사운드 더보기', [
    { text: '카운트 초기화', onclick: () => confirmThen({ title: '사운드 카운트 초기화', detail: '특수 효과음 진행만 0회부터 다시 셉니다. 수령 기록은 그대로예요.', confirmLabel: '카운트 초기화' }, () => api.post('/settings/sound/count-reset'), moreBtn) },
    { text: '전체 규칙 초기화', danger: true, onclick: () => confirmThen({ title: '전체 음원 규칙 초기화', detail: '등록한 음원 규칙을 모두 지웁니다. 수령 기록·누적 카운트와 음원 파일은 그대로예요.', confirmLabel: '전체 초기화', danger: true }, () => api.post('/settings/sound/rules-reset'), moreBtn) },
  ]);
  const enabledSwitch = switchInput('자동 효과음', true, (on) => saveOptions({ enabled: on }, enabledSwitch));
  const control = el('div', { className: 'snd-control' },
    el('label', { className: 'snd-switch' }, enabledSwitch, el('span', {}, '자동 효과음')),
    countText, iconBtn('재생 중지', 'stop', () => stopPreview(), { className: 'snd-stop' }), moreBtn);
  // 음량 키우기(공연장이 시끄러울 때): 원래 음원 대비 %. 누르면 바로 저장, 좌우 화살표로도 바꾼다.
  const boostChips = el('div', { className: 'snd-boost-chips' });
  const boostRow = el('div', { className: 'snd-boost', role: 'radiogroup', 'aria-labelledby': 'snd-boost-title' },
    el('span', { id: 'snd-boost-title', className: 'snd-boost-title' }, '음량'), boostChips);
  boostChips.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || !view.sound) return;
    event.preventDefault();
    const levels = view.sound.boost_levels;
    const i = levels.indexOf(view.sound.boost) + (event.key === 'ArrowRight' ? 1 : -1);
    const next = levels[Math.max(0, Math.min(levels.length - 1, i))];
    if (next !== view.sound.boost) saveOptions({ boost: next }, null, next);
  });

  // ── ② 다음 특수 효과음 ──
  const progressList = el('div', { className: 'snd-progress', role: 'list' });
  const progressSection = el('section', { className: 'snd-block', 'aria-labelledby': 'snd-progress-title' },
    el('h3', { id: 'snd-progress-title' }, '다음 특수 효과음'), progressList);

  // ── ③ 기본 랜덤 확률 ──
  const stack = el('div', { className: 'snd-stack', role: 'img' });
  const equalize = el('button', { type: 'button', className: 'btn secondary small', onclick: () => saveRules(view.sound.rules, 'equal') }, '균등');
  const randomSection = el('section', { className: 'snd-block', 'aria-labelledby': 'snd-random-title' },
    el('div', { className: 'snd-block-head' }, el('h3', { id: 'snd-random-title' }, '기본 랜덤'), equalize), stack);

  // ── ④ 음원 목록 + ⑤ 추가 칸 ──
  const list = el('div', { className: 'snd-list', role: 'list', 'aria-label': '등록 음원' });
  const menuHost = el('div'); // 줄별 팝오버 메뉴 보관(최상위 층에 뜨므로 위치는 상관없음)
  const fileInput = el('input', { type: 'file', accept: '.mp3,.wav,.m4a,audio/*', multiple: true, className: 'snd-file', 'aria-label': '음원 파일 추가' });
  const dropMeta = el('span', { className: 'snd-drop-meta' });
  const dropError = el('span', { className: 'snd-drop-error', role: 'alert' });
  const drop = el('label', { className: 'snd-drop' }, fileInput, el('strong', { innerHTML: `${svg('plus', 14)} 음원 추가` }), dropMeta, dropError);
  const bundledSelect = el('select', { className: 'input', 'aria-label': '프로젝트 음원' });
  bundledSelect.addEventListener('change', () => { if (bundledSelect.value) addBundled(bundledSelect.value); });
  fileInput.addEventListener('change', () => { const batch = [...fileInput.files]; fileInput.value = ''; addFiles(batch); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); addFiles([...e.dataTransfer.files]); });
  const listSection = el('section', { className: 'snd-block', 'aria-labelledby': 'snd-list-title' },
    el('h3', { id: 'snd-list-title' }, '음원'), list, drop, bundledSelect);

  // ── ⑥ 테스트(접힘): 사운드 두 가지 + 오프라인 스캔 + 테스트 QR(설정 화면에서 옮김). 하나라도 켜지면 접혀 있어도 배지로 보인다 ──
  const testBadge = el('span', { className: 'snd-chip is-test', hidden: true }, '테스트 중');
  const dbgCount = switchInput('QR 인식만으로 카운트', false, (on) => saveDebug({ count_scan_success_as_processed: on }));
  const dbgDup = switchInput('중복 QR에도 재생', false, (on) => saveDebug({ play_sound_for_duplicate_received_qr: on }));
  const dbgOffline = switchInput('오프라인 스캔 · 기록 안 함', false, (on) => saveDebug({ offline_scan_mode: on }));
  // 테스트 QR: 명단 주문번호로 위치폼 QR과 같은 형식을 만든다(화면에 띄워 카메라로 비춰 본다)
  const qrInput = el('input', { className: 'input', maxLength: 16, required: true, placeholder: '주문번호', 'aria-label': '테스트 주문번호', autocomplete: 'off' });
  const qrOut = el('div', { className: 'snd-test-qr', role: 'status', 'aria-live': 'polite' });
  const qrForm = el('form', { className: 'snd-test-form' }, qrInput, el('button', { type: 'submit', className: 'btn secondary small' }, 'QR 생성'));
  qrForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = qrInput.value.trim().toUpperCase();
    if (!id) { qrOut.replaceChildren(el('p', { className: 'snd-error' }, '주문번호를 입력하세요')); return; }
    try {
      const { png_base64: png } = await api.post('/settings/test-qr', { order_number: id });
      qrOut.replaceChildren(el('img', { src: `data:image/png;base64,${png}`, alt: `테스트 QR ${id}`, width: 160, height: 160 }), el('small', {}, id));
    } catch (error) {
      qrOut.replaceChildren(el('p', { className: 'snd-error' }, error.message));
    }
  });
  qrInput.addEventListener('input', () => qrOut.replaceChildren());
  const testSection = el('details', { className: 'snd-test' }, el('summary', {}, '테스트 ', testBadge),
    el('label', { className: 'snd-switch' }, dbgCount, el('span', {}, 'QR 인식만으로 카운트')),
    el('label', { className: 'snd-switch' }, dbgDup, el('span', {}, '중복 QR에도 재생')),
    el('label', { className: 'snd-switch' }, dbgOffline, el('span', {}, '오프라인 스캔 · 기록 안 함')),
    qrForm, qrOut);

  const element = el('div', { className: 'snd-panel' }, control, boostRow, moreMenuEl, status, progressSection, randomSection, listSection, menuHost, testSection);

  // ── 서버 호출: 가장 최근 요청의 결과만 상태 문구에 쓴다 ──
  let callSeq = 0;
  async function call(action) {
    const seq = ++callSeq;
    try {
      const result = await action();
      if (result?.rules) applySound(result);
      if (seq === callSeq) status.textContent = '';
      return result;
    } catch (error) {
      if (seq === callSeq) status.textContent = error.message;
      return null;
    }
  }

  // 저장 중에는 목록 조작을 잠근다(응답 전 목록으로 다음 요청을 만들어 앞선 변경을 덮어쓰지 않게)
  async function saveRules(rules, rebalance = 'normalize', editedIndex = undefined) {
    if (view.busy) return null;
    view.busy = true;
    draw(true);
    const result = await call(() => api.put('/settings/sound/rules', { rules, rebalance, edited_index: editedIndex }));
    view.busy = false;
    draw(true);
    return result;
  }
  const isPoolMember = (rule) => rule.enabled && rule.trigger_type === 'always';

  async function addFiles(batch) {
    if (!batch.length || view.busy) return;
    const bad = batch.find((f) => !SOUND_EXT.test(f.name));
    if (bad) { setAddError('MP3·WAV·M4A 파일만 추가할 수 있어요.'); return; }
    view.busy = true;
    setAddError('');
    draw(true);
    for (const file of batch) {
      const bytes = await file.arrayBuffer();
      const added = await call(() => api.upload(`/settings/sound/files?name=${encodeURIComponent(file.name)}`, bytes));
      if (!added) { setAddError(status.textContent); status.textContent = ''; break; }
    }
    view.busy = false;
    draw(true);
  }

  async function addBundled(path) {
    setAddError('');
    const added = await call(() => api.post('/settings/sound/bundled', { sound_path: path }));
    if (!added) { setAddError(status.textContent); status.textContent = ''; }
    bundledSelect.value = '';
  }
  function setAddError(text) { dropError.textContent = text; }

  async function saveDebug(patch) {
    const body = { ...view.debug, ...patch };
    try {
      view.debug = await api.put('/settings/debug', body);
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    }
    drawDebug();
  }

  // 미리 듣기는 PC 스피커로 재생한다. 끝난 시점을 알 수 없어 정지를 누르거나 다른 음원을 재생할 때까지 재생 중으로 표시한다.
  async function preview(rule) {
    const ok = await call(() => api.post('/settings/sound/preview', { sound_path: rule.sound_path }));
    view.playing = ok ? rule.sound_path : '';
    draw(true);
  }
  async function stopPreview() {
    await call(() => api.post('/settings/sound/stop'));
    view.playing = '';
    draw(true);
  }

  async function confirmThen(options, run, returnTo) {
    if (!await confirmAction(options)) { returnTo?.focus(); return; }
    await call(run);
    if (returnTo?.isConnected) returnTo.focus();
  }

  function conditionText(r) {
    if (r.trigger_type === 'always') return `${r.weight}%`;
    if (r.trigger_type === 'every_n') return `${Number(r.trigger_value).toLocaleString()}회마다`;
    return `${specificCounts(r.trigger_value).join('·')}회`;
  }
  const poolIndex = (rules, at) => rules.slice(0, at + 1).filter((r) => r.trigger_type === 'always').length - 1;

  // ── 그리기 ──
  function drawProgress(sound) {
    const items = [...sound.progress].sort((a, b) => a.remaining_count - b.remaining_count);
    progressSection.hidden = !items.length;
    progressList.replaceChildren(...items.map((p) => {
      const near = p.remaining_count > 0 && p.remaining_count <= NEAR_LEFT;
      return el('div', { className: `snd-prog${near ? ' is-near' : ''}${view.flash.has(p.sound_name) ? ' is-hit' : ''}`, role: 'listitem' },
        el('span', { className: 'snd-prog-name' }, typeIcon(p.trigger_type), el('span', {}, p.sound_name)),
        el('span', { className: 'snd-prog-left' }, `${p.remaining_count.toLocaleString()} 남음`),
        el('progress', { max: 1, value: p.progress_value, 'aria-label': `${p.sound_name} 다음 ${p.next_target_count}회까지 ${p.remaining_count}회 남음` }),
        el('span', { className: 'snd-prog-next' }, `다음 ${p.next_target_count.toLocaleString()}회`));
    }));
  }

  function drawStack(sound) {
    const pool = sound.rules.map((r, i) => [r, i]).filter(([r]) => isPoolMember(r));
    randomSection.hidden = !pool.length;
    // 이미 균등하면 누를 이유가 없으므로 숨긴다(소수점 반올림 차이 허용)
    equalize.hidden = pool.length < 2 || pool.every(([r]) => Math.abs(r.weight - 100 / pool.length) < 0.02);
    equalize.disabled = view.busy;
    stack.setAttribute('aria-label', pool.map(([r]) => `${r.name} ${r.weight}%`).join(', '));
    // 막대 안에는 글자를 넣지 않는다(작은 글자 대비 부족). 비율 숫자는 같은 색 점이 붙은 음원 목록에 있다.
    stack.replaceChildren(...pool.map(([r, i]) => el('span', { className: `snd-seg c${poolIndex(sound.rules, i) % COLORS}`, style: `flex-basis:${r.weight}%`, title: `${r.name} ${r.weight}%` })));
  }

  // 목록은 바뀐 경우에만 다시 그린다(스캔으로 누적만 늘면 그대로 → 열린 메뉴·입력 커서가 유지됨)
  function drawList(sound, force) {
    const key = JSON.stringify([sound.rules, view.busy, view.editAt, view.playing]);
    if (!force && key === view.listKey) return;
    view.listKey = key;
    const focused = document.activeElement;
    // 저장 중에는 조작이 잠겨(disabled) 초점이 빠진다. 잠금이 풀린 다음 그리기에서 같은 조작으로 되돌린다.
    const focusKey = list.contains(focused) ? [focused.closest('[data-rule]')?.dataset.rule, focused.dataset.action, focused.selectionStart, focused.selectionEnd]
      : focused === document.body ? view.pendingFocus : null;
    view.pendingFocus = null;
    menuHost.replaceChildren();
    list.replaceChildren(...sound.rules.map((r, i) => row(sound, r, i)));
    if (focusKey?.[0] !== undefined) {
      const target = list.querySelector(`[data-rule="${focusKey[0]}"] [data-action="${focusKey[1]}"]`);
      if (target?.disabled) view.pendingFocus = focusKey;
      target?.focus();
      if (target?.setSelectionRange && typeof focusKey[2] === 'number') try { target.setSelectionRange(focusKey[2], focusKey[3]); } catch { /* 숫자 입력칸은 선택 범위 미지원 */ }
    }
    dropMeta.textContent = `MP3·WAV·M4A · ${sound.limits.file_mb}MB · ${sound.rules.length}/${sound.limits.rules}`;
    const full = sound.rules.length >= sound.limits.rules;
    drop.classList.toggle('is-busy', view.busy);
    drop.classList.toggle('is-full', full);
    fileInput.disabled = view.busy || full;
    bundledSelect.disabled = view.busy || full || !sound.bundled.length;
    bundledSelect.replaceChildren(el('option', { value: '' }, '프로젝트 음원 선택'), ...sound.bundled.map((path) => el('option', { value: path }, path.split('/').pop().replace(/\.[^.]+$/, ''))));
  }

  function row(sound, r, i) {
    const editing = view.editAt === i;
    const playing = view.playing === r.sound_path;
    const marker = r.trigger_type === 'always'
      ? el('span', { className: `snd-dot c${poolIndex(sound.rules, i) % COLORS}`, 'aria-hidden': 'true' })
      : typeIcon(r.trigger_type);
    const play = iconBtn(`${r.name} 미리 듣기`, playing ? 'stop' : 'play', () => (playing ? stopPreview() : preview(r)), { className: 'snd-play', dataset: { action: 'play' }, 'aria-pressed': String(playing) });
    const name = el('button', { type: 'button', className: 'snd-name', dataset: { action: 'edit' }, 'aria-expanded': String(editing), disabled: view.busy, onclick: () => toggleEdit(i) }, r.name);
    const chip = el('button', { type: 'button', className: 'snd-chip is-cond', dataset: { action: 'cond' }, title: '조건 변경', disabled: view.busy, onclick: () => toggleEdit(i) }, conditionText(r));
    const active = switchInput(`${r.name} 사용`, r.enabled, (on) => saveRules(sound.rules.map((x, j) => (j === i ? { ...x, enabled: on } : x)), 'equal'));
    active.dataset.action = 'toggle';
    active.disabled = view.busy;
    const [more, menu] = moreMenu(`${r.name} 더보기`, [
      { text: '위로', disabled: view.busy || i === 0, onclick: () => move(i, -1) },
      { text: '아래로', disabled: view.busy || i === sound.rules.length - 1, onclick: () => move(i, 1) },
      { text: '파일 위치 열기', onclick: () => call(() => api.post('/settings/sound/reveal', { sound_path: r.sound_path })) },
      { text: '삭제', danger: true, disabled: view.busy, onclick: () => remove(i) },
    ]);
    menuHost.append(menu);
    const line = el('div', { className: 'snd-row-line' }, marker, play, name, chip, el('label', { className: 'snd-switch is-compact' }, active), more);
    return el('div', { className: `snd-row${r.enabled ? '' : ' is-off'}${editing ? ' is-editing' : ''}${playing ? ' is-playing' : ''}`, role: 'listitem', dataset: { rule: String(i) } }, line, editing ? editor(r, i) : null);
  }

  function move(i, step) {
    const rules = [...view.sound.rules];
    rules.splice(i + step, 0, rules.splice(i, 1)[0]);
    saveRules(rules, 'normalize');
  }

  async function remove(i) {
    const rule = view.sound.rules[i];
    if (!await confirmAction({ title: '음원 삭제', detail: `${rule.name} 음원을 목록에서 지웁니다. 음원 파일은 남아 다시 추가할 수 있어요.`, confirmLabel: '삭제', danger: true })) return;
    if (view.editAt === i) view.editAt = -1;
    saveRules(view.sound.rules.filter((_r, j) => j !== i), isPoolMember(rule) ? 'equal' : 'normalize');
  }

  function toggleEdit(i) {
    if (view.editAt === i) { view.editAt = -1; draw(true); focusRow(i, 'edit'); return; }
    const r = view.sound.rules[i];
    view.editAt = i;
    view.draft = { name: r.name, trigger_type: r.trigger_type, trigger_value: r.trigger_value, weight: r.weight, counts: specificCounts(r.trigger_value) };
    view.error = '';
    draw(true);
    focusRow(i, 'ed-name');
  }
  const focusRow = (i, action) => list.querySelector(`[data-rule="${i}"] [data-action="${action}"]`)?.focus();

  // 펼침 편집: 이름 · 조건(세 칸) · 값(단위 붙은 입력 / 회차 칩) · 취소·저장
  function editor(r, i) {
    const d = view.draft;
    const nameIn = el('input', { className: 'input', value: d.name, maxLength: 100, 'aria-label': '이름', dataset: { action: 'ed-name' } });
    nameIn.addEventListener('input', () => { d.name = nameIn.value; });
    const seg = el('div', { className: 'snd-seg-ctl', role: 'radiogroup', 'aria-label': '조건' }, TYPE_LABEL.map(([v, label]) => {
      const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(d.trigger_type === v), dataset: { action: `ed-type-${v}` }, innerHTML: svg(TYPE_ICON[v], 14) });
      b.append(label);
      // 조건을 바꾸면 값 칸은 원래 조건일 때만 원래 값을 채운다(다른 조건의 값이 섞이지 않게)
      b.onclick = () => { d.trigger_type = v; d.trigger_value = v === r.trigger_type ? r.trigger_value : ''; view.error = ''; draw(true); focusRow(i, `ed-type-${v}`); };
      return b;
    }));
    let valueField;
    if (d.trigger_type === 'always') {
      const w = el('input', { className: 'input', type: 'number', min: 0, max: 100, step: 1, value: d.weight, 'aria-label': '확률', dataset: { action: 'ed-weight' } });
      w.addEventListener('input', () => { d.weight = Number(w.value); });
      valueField = el('label', { className: 'snd-unit' }, w, el('span', {}, '%'));
    } else if (d.trigger_type === 'every_n') {
      const n = el('input', { className: 'input', type: 'number', min: 1, step: 1, value: d.trigger_value, 'aria-label': 'N', dataset: { action: 'ed-n' } });
      n.addEventListener('input', () => { d.trigger_value = n.value; });
      valueField = el('label', { className: 'snd-unit' }, n, el('span', {}, '회마다'));
    } else {
      const add = el('input', { className: 'input', type: 'number', min: 1, step: 1, placeholder: '회차', 'aria-label': '회차 추가', dataset: { action: 'ed-count' } });
      const commitCount = () => {
        const v = Number(add.value);
        if (Number.isSafeInteger(v) && v > 0 && !d.counts.includes(v)) d.counts = [...d.counts, v].sort((a, b) => a - b);
        draw(true);
        focusRow(i, 'ed-count');
      };
      add.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commitCount(); } });
      const countChip = (c) => {
        const b = el('button', { type: 'button', className: 'snd-chip is-count', 'aria-label': `${c}회 빼기`, innerHTML: svg('x', 12), onclick: () => { d.counts = d.counts.filter((x) => x !== c); draw(true); } });
        b.prepend(String(c));
        return b;
      };
      valueField = el('div', { className: 'snd-counts' }, d.counts.map(countChip),
        el('span', { className: 'snd-unit' }, add, el('span', {}, '회'), iconBtn('회차 추가', 'plus', commitCount)));
    }
    const cancel = el('button', { type: 'button', className: 'btn secondary small', onclick: () => { view.editAt = -1; draw(true); focusRow(i, 'edit'); } }, '취소');
    const save = el('button', { type: 'button', className: 'btn primary small', dataset: { action: 'ed-save' } }, '저장');
    save.onclick = async () => {
      const rule = {
        ...r,
        name: d.name.trim(),
        trigger_type: d.trigger_type,
        trigger_value: d.trigger_type === 'always' ? '' : d.trigger_type === 'every_n' ? String(d.trigger_value).trim() : d.counts.join(', '),
        weight: d.trigger_type === 'always' ? Number(d.weight) : r.weight,
      };
      view.error = validate(rule);
      if (view.error) { draw(true); return; }
      const poolChanged = rule.trigger_type !== r.trigger_type;
      const weightEdited = rule.weight !== r.weight && isPoolMember(rule);
      const result = await saveRules(view.sound.rules.map((x, j) => (j === i ? rule : x)), poolChanged ? 'equal' : weightEdited ? 'edit' : 'normalize', i);
      if (result) { view.editAt = -1; draw(true); focusRow(i, 'edit'); }
    };
    const box = el('div', { className: 'snd-editor' }, nameIn, seg, valueField,
      view.error ? el('p', { className: 'snd-error', role: 'alert' }, view.error) : null,
      el('div', { className: 'snd-editor-foot' }, cancel, save));
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel.click(); } });
    return box;
  }

  function drawDebug() {
    const d = view.debug || {};
    dbgCount.checked = !!d.count_scan_success_as_processed;
    dbgDup.checked = !!d.play_sound_for_duplicate_received_qr;
    dbgOffline.checked = !!d.offline_scan_mode;
    testBadge.hidden = !(d.count_scan_success_as_processed || d.play_sound_for_duplicate_received_qr || d.offline_scan_mode);
  }

  // 켜기·음량 저장. 실패하면 화면을 저장된 값으로 되돌린다.
  async function saveOptions(patch, focusAfter, focusBoost) {
    try {
      applySound(await api.put('/settings/sound/options', patch));
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
      draw();
    }
    if (focusAfter) focusAfter.focus();
    if (focusBoost) boostChips.querySelector(`[data-boost="${focusBoost}"]`)?.focus();
  }

  function drawOptions(sound) {
    enabledSwitch.checked = sound.enabled;
    // 꺼져 있으면 아래 설정은 편집할 수 있게 두고, 쓰지 않는 상태임을 흐림으로 보인다
    element.classList.toggle('is-sound-off', !sound.enabled);
    const key = `${sound.boost_levels.join()}:${sound.boost}`;
    if (boostChips.dataset.key === key) return;
    const hadFocus = boostChips.contains(document.activeElement);
    boostChips.dataset.key = key;
    boostChips.replaceChildren(...sound.boost_levels.map((v) => el('button', {
      type: 'button', className: 'snd-boost-chip', role: 'radio', 'aria-checked': String(v === sound.boost), tabIndex: v === sound.boost ? 0 : -1,
      dataset: { boost: String(v) }, onclick: () => { if (v !== view.sound.boost) saveOptions({ boost: v }, null, v); },
    }, `${v}%`)));
    if (hadFocus) boostChips.querySelector('[aria-checked="true"]')?.focus();
  }

  function draw(force = false) {
    const sound = view.sound;
    if (!sound) return;
    drawOptions(sound);
    countText.textContent = `누적 ${sound.count.toLocaleString()}회`;
    drawProgress(sound);
    drawStack(sound);
    drawList(sound, force);
  }

  // 새 사운드 상태 반영. 누적이 늘어 직전 목표에 닿은 규칙은 잠깐 반짝인다.
  function applySound(sound) {
    if (view.sound && sound.count > view.sound.count) {
      for (const p of view.sound.progress) if (p.next_target_count <= sound.count) view.flash.add(p.sound_name);
      if (view.flash.size) setTimeout(() => { view.flash.clear(); draw(); }, 1600);
    }
    if (view.editAt >= sound.rules.length) view.editAt = -1;
    view.sound = sound;
    preloadSounds(sound.rules.filter((r) => r.enabled).map((r) => r.sound_path)); // 첫 스캔 소리가 늦지 않게
    draw();
  }

  // 화면을 열 때·스캔 결과·설정 변경 때 다시 읽는다. 보조 기능이라 실패해도 수령 흐름은 막지 않는다.
  let loadSeq = 0;
  async function load() {
    const seq = ++loadSeq;
    try {
      const data = await api.get('/settings');
      if (seq !== loadSeq) return;
      view.debug = data.debug;
      drawDebug();
      applySound(data.sound);
    } catch (error) {
      if (seq === loadSeq) status.textContent = `사운드 설정을 불러오지 못했어요. ${error.message}`;
    }
  }

  // 머리줄 배지에서 열 때: 테스트 칸을 펼치고, 설정창이 다 열린 뒤 그 칸으로 초점을 옮긴다
  function openTest() {
    testSection.open = true;
    setTimeout(() => {
      testSection.scrollIntoView({ block: 'nearest' });
      testSection.querySelector('summary').focus({ preventScroll: true });
    }, OPEN_FOCUS_DELAY_MS);
  }

  return { element, load, openTest };
}
