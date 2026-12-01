// 굿즈 구매 표시: 쇼핑백 아이콘 + '굿즈 N'(N = 입장권을 뺀 상품 수량 합).
// 색만으로 구분하지 않도록 아이콘과 글자를 함께 쓴다(WCAG 1.4.1). 티켓 확인·주문 검색 공용.
import { el } from './dom.js';

const BAG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';

// given: 이미 처리된 주문을 다시 찍음(중복) — 굿즈를 이미 건넸으니 강조를 끄고 '지급됨'으로 말한다(두 번 건네기 방지).
// compact: 좁은 최근 처리 줄에서는 지급된 건을 '지급됨'만으로 줄인다.
export function goodsChip(quantity, { given = false, compact = false } = {}) {
  const text = given ? (compact ? '지급됨' : `굿즈 ${quantity} · 지급됨`) : `굿즈 ${quantity}`;
  return el('span', { className: given ? 'goods-chip is-given' : 'goods-chip' }, el('span', { className: 'goods-chip-icon', innerHTML: BAG }), text);
}
