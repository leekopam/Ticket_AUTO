// 설정 화면: 스캔 사운드(음원·규칙·미리 듣기·카운트)와 테스트 도구. API: /local/v1/settings
// 미리 듣기는 운영 PC 스피커로 재생한다(현장 소리와 같은 경로).
import { announce, button, confirmAction, el } from '../lib/dom.js';
import { createHeader } from '../lib/header.js';

const TRIGGERS = [['always', '기본 랜덤'], ['every_n', 'N번마다'], ['specific_counts', '특정 회차']];
const DEBUG_FLAGS = [
  ['count_scan_success_as_processed', 'QR 인식 성공을 사운드 누적 카운트에 반영', '수령 완료 대신 인식 시점에 카운트해요. 주문의 수령 상태는 바꾸지 않아요.'],
  ['play_sound_for_duplicate_received_qr', '중복 QR에도 기본 랜덤 효과음 재생', ''],
  ['offline_scan_mode', '오프라인 스캔 테스트 모드', '다음 QR부터 인식만 확인하고 수령 기록을 바꾸지 않아요. 끄면 기존 자동 수령으로 돌아가요.'],
];

let cleanup = [];

export function mount(root, { api, store }) {
  const header = createHeader({ title: '설정', store });
  const view = { sound: null, selected: -1, debug: null };
  const soundStatus = el('p', { id: 'sound-status', role: 'status', 'aria-live': 'polite' });

  // ── 음원 추가 ──
  const fileInput = el('input', { id: 'sound-files', type: 'file', accept: '.mp3,.wav,.m4a,audio/*', multiple: true });
  const addLabel = el('label', { className: 'btn secondary tools-file', id: 'sound-add' }, '음원 추가', fileInput);
  const stopButton = button('재생 중지', () => api.post('/settings/sound/stop'), { id: 'sound-stop' });
  const limits = el('p', { className: 'info' });
  const bundledChoice = el('select', { className: 'input', id: 'bundled-choice', 'aria-label': '프로젝트 음원' });
  const bundledAdd = button('선택 음원 추가', () => addBundled(), { id: 'bundled-add' });

  // ── 규칙 목록·편집 ──
  const soundEmpty = el('p', { id: 'sound-empty', className: 'info' }, '등록된 음원 없음');
  const soundList = el('select', { className: 'input', id: 'sound-list', size: 4, 'aria-describedby': 'sound-summary' });
  const summary = el('p', { className: 'info', id: 'sound-summary' });
  const nameField = el('input', { className: 'input', id: 'sound-name', maxLength: 100, required: true });
  const sourceField = el('input', { className: 'input', id: 'sound-source', readOnly: true });
  const triggerField = el('select', { className: 'input', id: 'sound-trigger' }, TRIGGERS.map(([v, l]) => el('option', { value: v }, l)));
  const weightField = el('input', { className: 'input', id: 'sound-weight', type: 'number', min: 0, max: 100, step: 0.01, required: true });
  const valueField = el('input', { className: 'input', id: 'sound-value', maxLength: 160, placeholder: 'N 또는 3, 10, 25' });
  const activeField = el('input', { id: 'sound-rule-active', type: 'checkbox' });
  const fields = el('fieldset', { id: 'sound-rule-fields', disabled: true },
    el('legend', {}, '선택한 음원 규칙'),
    el('label', {}, '이름', nameField), el('label', {}, '음원 파일', sourceField),
    el('label', {}, '조건', triggerField), el('label', {}, '기본 랜덤 확률 (%)', weightField),
    el('label', { id: 'sound-value-label' }, '조건값', valueField),
    el('label', { className: 'tools-check' }, activeField, '이 규칙 활성'),
    el('p', { className: 'info' }, '기본 랜덤 확률은 활성 규칙끼리 합계 100%로 맞춰요. 같은 회차에 조건이 겹치면 특정 회차 → N번마다 → 기본 랜덤 순이에요.'),
    el('div', { className: 'tools-buttons' },
      el('button', { className: 'btn primary', type: 'submit', 'aria-controls': 'sound-list' }, '규칙 저장'),
      button('변경 취소', () => drawRuleForm(), { id: 'sound-cancel' }),
      button('미리 듣기', () => preview(), { id: 'sound-preview' }),
      button('선택 삭제', () => removeSelected(), { id: 'sound-remove' })));
  const ruleForm = el('form', { id: 'sound-rule-form', className: 'tools-form' }, fields);
  const progress = el('p', { className: 'info', id: 'sound-progress', role: 'status', 'aria-live': 'polite' });

  const soundSection = el('details', { id: 'sound-settings', open: true }, el('summary', {}, '스캔 사운드'),
    el('div', { className: 'tools-buttons' }, addLabel, stopButton), limits,
    el('div', { className: 'tools-buttons' }, el('label', {}, '프로젝트 음원', bundledChoice), bundledAdd),
    soundEmpty, el('label', { for: 'sound-list' }, '등록된 음원'), soundList, summary, ruleForm,
    el('div', { className: 'tools-buttons' }, button('전체 음원 규칙 초기화…', () => resetRules(), { id: 'sound-reset' })),
    progress, button('사운드 카운트 초기화…', () => resetCount(), { id: 'sound-count-reset' }), soundStatus);

  // ── 테스트 도구 ──
  const debugStatus = el('p', { id: 'debug-status', role: 'status', 'aria-live': 'polite' });
  const debugInputs = {};
  const debugRows = DEBUG_FLAGS.map(([key, label, help]) => {
    const input = el('input', { type: 'checkbox', id: `debug-${key}` });
    input.addEventListener('change', () => saveDebug());
    debugInputs[key] = input;
    return [el('label', { className: 'tools-check' }, input, label), help ? el('p', { className: 'info' }, help) : null];
  });
  const testOrder = el('input', { className: 'input', id: 'test-order-id', maxLength: 16, required: true, 'aria-describedby': 'test-qr-help' });
  const testQrImage = el('div', { id: 'test-qr-image', className: 'tools-qr' });
  const testQrPayload = el('p', { className: 'info', id: 'test-qr-payload' });
  const testForm = el('form', { id: 'test-qr-form', className: 'tools-form' },
    el('label', {}, '테스트 주문번호', testOrder),
    el('p', { className: 'info', id: 'test-qr-help' }, '오프라인 스캔 테스트 모드에서 카메라에 비출 주문 QR을 만들어요.'),
    el('div', { className: 'tools-buttons' }, el('button', { className: 'btn secondary', type: 'submit', 'aria-controls': 'test-qr-image' }, '테스트 QR 생성')));
  const debugSection = el('details', { id: 'debug-tools' }, el('summary', {}, '테스트 도구'), el('p', { className: 'info' }, '모두 기본 OFF'),
    debugRows, testForm, testQrImage, testQrPayload, debugStatus);

  root.append(header.element, el('div', { className: 'work-content' }, el('main', { className: 'work-main' },
    el('section', { className: 'ticket-tools', 'aria-label': '사운드와 테스트 설정' }, soundSection, debugSection))));

  function selectedRule() {
    return view.sound?.rules[view.selected] || null;
  }

  function drawRuleForm() {
    const rule = selectedRule();
    fields.disabled = !rule;
    nameField.value = rule?.name || '';
    sourceField.value = rule?.sound_path || '';
    triggerField.value = rule?.trigger_type || 'always';
    weightField.value = rule ? String(rule.weight) : '';
    valueField.value = rule?.trigger_value || '';
    activeField.checked = rule ? rule.enabled : false;
    drawTriggerFields();
  }

  function drawTriggerFields() {
    const always = triggerField.value === 'always';
    weightField.disabled = !always;
    valueField.disabled = always;
    valueField.required = !always;
  }
  triggerField.addEventListener('change', drawTriggerFields);

  function drawSound() {
    const s = view.sound;
    limits.textContent = `MP3·WAV·M4A · 파일당 ${s.limits.file_mb}MB · 최대 ${s.limits.rules}개`;
    soundEmpty.hidden = s.rules.length > 0;
    addLabel.className = `btn ${s.rules.length ? 'secondary' : 'primary'} tools-file`;
    soundList.replaceChildren(...s.rules.map((rule, index) => el('option', { value: String(index), selected: index === view.selected },
      `${rule.enabled ? '' : '(꺼짐) '}${rule.name} · ${TRIGGERS.find(([v]) => v === rule.trigger_type)?.[1] || rule.trigger_type}${rule.trigger_type === 'always' ? ` ${rule.weight}%` : ` ${rule.trigger_value}`}`)));
    summary.textContent = s.rules.length ? `등록 ${s.rules.length}개 · 누적 성공 ${s.count}회` : '';
    bundledChoice.replaceChildren(...s.bundled.map((path) => el('option', { value: path }, path.split('/').pop())));
    bundledAdd.disabled = !s.bundled.length;
    progress.textContent = s.progress.length
      ? s.progress.map((p) => `${p.sound_name}: ${p.trigger_label} · 다음 ${p.next_target_count}회(${p.remaining_count}회 남음)`).join(' / ')
      : '';
    drawRuleForm();
  }

  soundList.addEventListener('change', () => { view.selected = Number(soundList.value); drawRuleForm(); });

  async function call(action, successText, target = soundStatus) {
    try {
      const result = await action();
      if (result?.rules) { view.sound = result; if (view.selected >= result.rules.length) view.selected = result.rules.length - 1; drawSound(); }
      if (successText) announce(target, successText);
      return result;
    } catch (error) {
      announce(target, error.message, { error: true });
      return null;
    }
  }

  function rulesWith(changedRule) {
    return view.sound.rules.map((rule, index) => (index === view.selected ? changedRule : rule));
  }

  ruleForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!ruleForm.reportValidity()) return;
    const rule = { name: nameField.value.trim(), sound_path: sourceField.value, enabled: activeField.checked,
      weight: Number(weightField.value || 0), trigger_type: triggerField.value, trigger_value: valueField.value.trim() };
    call(() => api.put('/settings/sound/rules', { rules: rulesWith(rule) }), '규칙을 저장했어요.');
  });

  fileInput.addEventListener('change', async () => {
    for (const file of fileInput.files) {
      const bytes = await file.arrayBuffer();
      const added = await call(() => api.upload(`/settings/sound/files?name=${encodeURIComponent(file.name)}`, bytes), `${file.name}을(를) 추가했어요.`);
      if (!added) break;
      view.selected = added.rules.length - 1;
      drawSound();
    }
    fileInput.value = '';
  });

  async function addBundled() {
    const added = await call(() => api.post('/settings/sound/bundled', { sound_path: bundledChoice.value }), '프로젝트 음원을 추가했어요.');
    if (added) { view.selected = added.rules.length - 1; drawSound(); }
  }

  function preview() {
    const rule = selectedRule();
    if (rule) call(() => api.post('/settings/sound/preview', { sound_path: rule.sound_path }), 'PC 스피커로 재생했어요.');
  }

  async function removeSelected() {
    const rule = selectedRule();
    if (!rule) return;
    if (!await confirmAction({ title: '음원 규칙 삭제', detail: `${rule.name} 규칙을 지워요. 음원 파일은 남아 다시 추가할 수 있어요.`, confirmLabel: '삭제', danger: true })) return;
    const rules = view.sound.rules.filter((_rule, index) => index !== view.selected);
    view.selected = -1;
    call(() => api.put('/settings/sound/rules', { rules }), '규칙을 삭제했어요.');
  }

  async function resetRules() {
    if (!await confirmAction({ title: '음원 규칙 초기화', detail: '등록된 음원 규칙을 모두 지워요. 수령 기록·테스트 설정·누적 카운트와 음원 파일은 그대로예요.', confirmLabel: '규칙 초기화', danger: true })) return;
    view.selected = -1;
    call(() => api.post('/settings/sound/rules-reset'), '음원 규칙을 초기화했어요.');
  }

  async function resetCount() {
    if (!await confirmAction({ title: '사운드 카운트 초기화', detail: '수령 기록·상품 수량은 그대로예요. 사운드 특수 회차 진행만 처음부터 시작해요.', confirmLabel: '카운트만 초기화' })) return;
    call(() => api.post('/settings/sound/count-reset'), '사운드 누적 카운트를 0으로 바꿨어요.');
  }

  async function saveDebug() {
    const body = Object.fromEntries(Object.entries(debugInputs).map(([key, input]) => [key, input.checked]));
    try {
      view.debug = await api.put('/settings/debug', body);
      announce(debugStatus, '테스트 도구 설정을 저장했어요.');
    } catch (error) {
      announce(debugStatus, error.message, { error: true });
      drawDebug();
    }
  }

  function drawDebug() {
    for (const [key, input] of Object.entries(debugInputs)) input.checked = Boolean(view.debug?.[key]);
  }

  testForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!testForm.reportValidity()) return;
    try {
      const { png_base64: png, payload } = await api.post('/settings/test-qr', { order_number: testOrder.value.trim() });
      testQrImage.replaceChildren(el('img', { src: `data:image/png;base64,${png}`, alt: `테스트 QR ${testOrder.value.trim().toUpperCase()}`, width: 180, height: 180 }));
      testQrPayload.textContent = payload;
      announce(debugStatus, '테스트 QR을 만들었어요. 오프라인 스캔 모드에서 카메라에 비춰 보세요.');
    } catch (error) {
      announce(debugStatus, error.message, { error: true });
    }
  });

  async function load() {
    try {
      const data = await api.get('/settings');
      view.sound = data.sound;
      view.debug = data.debug;
      drawSound();
      drawDebug();
    } catch (error) {
      announce(soundStatus, `설정을 불러오지 못했어요. ${error.message}`, { error: true });
    }
  }

  const off = store.subscribe((_state, area) => { if (area === 'settingsChanged' && !document.querySelector('dialog[open]') && !ruleForm.contains(document.activeElement)) load(); });
  cleanup = [off, header.destroy, () => api.post('/settings/sound/stop').catch(() => {})];
  load();
}

export function unmount() {
  for (const stop of cleanup) stop();
  cleanup = [];
}
