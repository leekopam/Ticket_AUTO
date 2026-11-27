// 화면 공용 DOM 도우미. 데이터는 항상 textContent로 넣어 HTML로 해석되지 않게 한다.

/** el('button', { className: 'btn', type: 'button', onclick }, '텍스트' | Node ...) */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('aria-') || key === 'role' || key === 'for') node.setAttribute(key, value === true ? '' : String(value));
    else node[key] = value;
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function button(text, onclick, { variant = 'secondary', ...props } = {}) {
  return el('button', { className: `btn ${variant}`, type: 'button', onclick, ...props }, text);
}

/**
 * 되돌리기 어려운 작업 확인. 확인하면 true. 취소 버튼에 처음 초점을 둬 Enter 실수로 실행되지 않게 한다.
 */
export function confirmAction({ title, detail, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    const dialog = el('dialog', { className: 'pc-paper confirm-dialog', 'aria-label': title });
    const cancel = button('취소', () => dialog.close('cancel'));
    const confirm = button(confirmLabel, () => dialog.close('confirm'), { variant: danger ? 'danger' : 'primary' });
    dialog.append(el('h2', { className: 'h2' }, title), el('p', {}, detail), el('div', { className: 'net-tools' }, cancel, confirm));
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'confirm');
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

/** 작업 결과·오류를 role=status 영역에 알린다. */
export function announce(target, text, { error = false } = {}) {
  target.textContent = text;
  target.classList.toggle('is-error', error);
}
