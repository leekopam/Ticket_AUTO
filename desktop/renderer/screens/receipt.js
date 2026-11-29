// 영수증 편집 화면: 시안 편집기(receipt/receipt-editor.js)를 실제 양식·출력 설정 API(/local/v1/receipt)에 연결한다.
// 편집기는 window.ticketReceiptBackend만 보고 저장·설정·보관 양식을 처리한다.
import { announce, confirmAction, el } from '../lib/dom.js';
import { createHeader } from '../lib/header.js';

const EDITOR_SCRIPTS = ['receipt/qrcodegen-v1.8.0-es6.js', 'receipt/receipt-format.js', 'receipt/receipt-editor.js'];
// 편집기가 쓰는 출력 설정 이름 ↔ 실제 앱 설정 이름
const SETTING_NAMES = {
  eventTitle: 'event_title', dpi: 'printer_dpi', marginTop: 'margin_top', marginBottom: 'margin_bottom',
  qrTemplate: 'qr_payload_template', productReceipt: 'print_product_receipt', showLogo: 'show_logo', showQr: 'show_qr',
  autoPrint: 'qr_scan_auto_print_enabled',
};

let current = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = el('script', { src, onload: () => resolve(script), onerror: () => reject(new Error(`${src}를 불러오지 못했어요.`)) });
    document.body.append(script);
  });
}

function editorSettings(settings) {
  return Object.fromEntries(Object.entries(SETTING_NAMES).map(([editorName, appName]) => [editorName, settings[appName]]));
}

function appSettings(editor) {
  const { autoPrint, productReceipt, ...rest } = editor; // 자동 출력·상품 영수증 추가 출력은 체크박스가 바로 저장한다
  return Object.fromEntries(Object.entries(rest).map(([name, value]) => [SETTING_NAMES[name], value]).filter(([name]) => name));
}

/** 편집기 마크업의 시연용 프린터·상품 목록을 실제 목록으로 바꾼다. */
function fillOutputChoices(root, data) {
  const printer = root.querySelector('#receipt-printer');
  const names = data.printers.names.length ? data.printers.names : [data.settings.printer_name || ''];
  printer.replaceChildren(...names.map((name) => el('option', { value: name }, name || '프린터 없음')));
  const legend = [...root.querySelectorAll('legend')].find((node) => node.textContent === '입장권으로 분류할 상품');
  const fieldset = legend.parentElement;
  fieldset.replaceChildren(legend, ...(data.products.length
    ? data.products.map((name) => el('label', { className: 'receipt-check' }, el('input', { type: 'checkbox', dataset: { ticketProduct: name } }), name))
    : [el('p', { className: 'info' }, '명단을 선택하면 상품 목록이 보여요.')]));
}

export async function mount(root, ctx, kind = 'general') {
  const { api, store } = ctx;
  const header = createHeader({ title: '영수증 편집', store });
  const status = el('p', { className: 'info', role: 'status' }, '양식을 불러오는 중이에요.');
  const host = el('div', { className: 'work-content' }, status);
  root.append(header.element, host);
  const controller = new AbortController();
  const scripts = [];
  current = { header, controller, scripts };

  try {
    const [data, body] = await Promise.all([
      api.get(`/receipt?kind=${kind}`),
      fetch('receipt/receipt-editor-body.html').then((response) => response.text()),
    ]);
    if (controller.signal.aborted) return;
    host.replaceChildren();
    host.insertAdjacentHTML('beforeend', body); // 앱에 포함된 고정 마크업(사용자 데이터 아님)
    fillOutputChoices(host, data);
    for (const src of EDITOR_SCRIPTS.slice(0, 2)) scripts.push(await loadScript(src));

    let settings = data.settings;
    const read = (layout) => window.ReceiptFormat.read(layout, editorSettings(settings));
    let initialModel = null;
    let readError = '';
    try {
      initialModel = await read(data.layout);
    } catch (error) {
      readError = error.message; // 아래에서 편집기 상태줄로 알린다
    }
    const saveSettings = async (patch) => {
      settings = (await api.put('/receipt/settings', patch)).settings;
      window.ticketReceiptBackend.settings = settings;
      return settings;
    };
    window.ticketReceiptBackend = {
      kind, settings, initialModel, products: data.products, signal: controller.signal,
      printerNames: data.printers.names, defaultPrinter: data.printers.default,
      saveSettings,
      confirm: confirmAction,
      switchKind: (next) => { unmount(); root.replaceChildren(); mount(root, ctx, next); },
      async save(model) {
        await api.put(`/receipt/layout?kind=${kind}`, await window.ReceiptFormat.write(model));
        // 실제 출력은 앱 설정의 용지 폭을 쓰므로 양식과 함께 맞춘다.
        await saveSettings({ ...appSettings(model.settings), paper_width: String(model.width) });
      },
      testPrint: () => api.post(`/receipt/test-print?kind=${kind}`),
      // 실제 출력 렌더러(파이썬)로 저장 전 배치를 그린다. 편집기 HTML 미리보기와 다를 수 있는 줄바꿈·밀림을 확인한다.
      render: async (model) => (await api.post(`/receipt/preview?kind=${kind}`, {
        ...await window.ReceiptFormat.write(model),
        output_settings: { ...appSettings(model.settings), paper_width: String(model.width) },
      })).images,
      library: {
        list: async () => (await api.get('/receipt/library')).items,
        save: async (name, model) => api.put(`/receipt/library/${encodeURIComponent(name)}`, await window.ReceiptFormat.write(model)),
        open: async (name) => read((await api.get(`/receipt/library/${encodeURIComponent(name)}`)).layout),
        remove: async (name) => api.post(`/receipt/library/${encodeURIComponent(name)}/delete`),
      },
    };
    scripts.push(await loadScript(EDITOR_SCRIPTS[2]));
    if (!initialModel) {
      const warning = host.querySelector('#editor-status');
      if (warning) announce(warning, `저장된 양식을 편집기에서 읽지 못해 기본 배치를 보여 줘요(${readError}). 저장하면 기존 양식을 덮어써요.`, { error: true });
    }
  } catch (error) {
    host.replaceChildren(el('p', { role: 'alert' }, `영수증 편집을 열지 못했어요. ${error.message}`));
  }
}

export function unmount() {
  if (!current) return;
  current.controller.abort();
  current.header.destroy();
  for (const script of current.scripts) script.remove();
  delete window.ticketReceiptBackend;
  current = null;
}
