// 영수증 편집 화면. 내용은 해당 화면 단계에서 시안을 실제 데이터에 연결해 채운다.
import { createHeader } from '../lib/header.js';

let header = null;

export function mount(root, { store }) {
  header = createHeader({ title: '영수증 편집', store });
  root.append(header.element);
}

export function unmount() {
  header?.destroy();
  header = null;
}
