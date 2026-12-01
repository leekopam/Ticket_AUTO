// 티켓 확인 화면 오른쪽 현장 설정창(슬라이딩 도어): 게임식 아이콘 탭으로 열고 닫는다.
// 본문 폭은 그대로 두고 본문 위 별도 층으로 미끄러져 겹친다(비모달 — 스캔·조작은 계속된다).
// 패널 안 탭: 사운드 | 카메라. 열림·탭 선택은 이 PC에서만 기억한다(localStorage).
import { el } from '../lib/dom.js';

const OPEN_KEY = 'ticket-scan-settings-open';
const PANE_KEY = 'ticket-scan-settings-pane';
const GEAR = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
const CHEVRON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m15 18-6-6 6-6"/></svg>';

const readPref = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const writePref = (key, value) => { try { localStorage.setItem(key, value); } catch { /* 저장 못 해도 이번 화면에서는 동작 */ } };
const twoFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

// content: 본문(.work-content), header: 머리줄(덮지 않을 기준), panes: [{ key, label, element }]
export function createScanDoor({ content, header, panes }) {
  const title = el('h2', { className: 'h2', id: 'scan-settings-title', tabIndex: -1 }, '현장 설정');

  // 패널 안 탭(카메라 | 사운드). 좌우 화살표로 이동(탭 목록 키보드 규약)
  const tabs = panes.map(({ key, label, element }) => {
    const button = el('button', { type: 'button', role: 'tab', id: `scan-pane-tab-${key}`, 'aria-controls': `scan-pane-${key}`, onclick: () => showPane(key) }, label);
    const pane = el('div', { className: 'scan-pane', id: `scan-pane-${key}`, role: 'tabpanel', 'aria-labelledby': button.id }, element);
    return { key, button, pane };
  });
  const tabList = el('div', { className: 'scan-pane-tabs', role: 'tablist', 'aria-label': '현장 설정 종류' }, tabs.map((t) => t.button));
  tabList.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const i = tabs.findIndex((t) => t.button === document.activeElement);
    const next = tabs[(i + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    showPane(next.key);
    next.button.focus();
  });
  function showPane(key) {
    for (const t of tabs) {
      const on = t.key === key;
      t.button.setAttribute('aria-selected', String(on));
      t.button.tabIndex = on ? 0 : -1;
      t.pane.hidden = !on;
    }
    writePref(PANE_KEY, key);
  }
  const savedPane = readPref(PANE_KEY, tabs[0].key);
  showPane(tabs.some((t) => t.key === savedPane) ? savedPane : tabs[0].key);

  // 제목·탭은 스크롤해도 위에 고정
  const panel = el('aside', { className: 'scan-settings', id: 'scan-settings', 'aria-labelledby': 'scan-settings-title' },
    el('div', { className: 'scan-settings-top' }, el('div', { className: 'scan-settings-head' }, title), tabList),
    tabs.map((t) => t.pane));

  // 게임식 아이콘 탭: 톱니바퀴 + 화살표, 설정창 왼쪽 가장자리에 붙어 함께 움직인다(화살표는 CSS로 돈다)
  const tab = el('button', { type: 'button', className: 'scan-door-tab', id: 'scan-door-tab', title: '현장 설정', 'aria-label': '현장 설정', 'aria-controls': 'scan-settings', innerHTML: `${GEAR}<span class="scan-door-chevron">${CHEVRON}</span>` });
  const door = el('div', { className: 'scan-door' }, tab, el('div', { className: 'scan-door-track' }, panel));
  const frame = el('div', { className: 'scan-frame' }, content, door);

  // 머리줄은 가리지 않고 그 아래부터 덮는다. 탭은 본문 시작 높이(명단 줄의 버튼과 겹치지 않게).
  function placeDoor() {
    const top = Math.max(0, header.getBoundingClientRect().bottom);
    door.style.setProperty('--door-top', `${top}px`);
    door.style.setProperty('--tab-top', `${Math.max(16, content.getBoundingClientRect().top - top + 16)}px`);
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const isOpen = () => frame.dataset.settings === 'open';
  let focusAfterOpen = false;
  function setOpen(open, { focus = false } = {}) {
    frame.dataset.settings = open ? 'open' : 'closed';
    panel.inert = !open; // 닫힌 창 안으로 Tab 초점이 들어가지 않게 잠근다
    tab.setAttribute('aria-expanded', String(open));
    writePref(OPEN_KEY, open ? '1' : '0');
    focusAfterOpen = open && focus;
    if (focusAfterOpen && reduced.matches) { focusAfterOpen = false; title.focus({ preventScroll: true }); }
  }
  // 열기 애니메이션이 끝난 뒤에 제목으로 초점을 옮긴다(움직이는 도중 초점 이동 비용을 피함)
  door.addEventListener('transitionend', (event) => {
    if (!focusAfterOpen || !isOpen() || event.target !== door) return;
    focusAfterOpen = false;
    title.focus({ preventScroll: true });
  });
  tab.addEventListener('click', () => setOpen(!isOpen(), { focus: true }));

  // 메뉴(팝오버)·확인 창이 열려 있으면 Esc는 그것만 닫는다(브라우저 기본). 설정창은 그대로 둔다.
  function onKeydown(event) {
    if (event.key !== 'Escape' || !isOpen() || document.querySelector(':popover-open, dialog[open]')) return;
    setOpen(false);
    tab.focus();
  }
  document.addEventListener('keydown', onKeydown);
  addEventListener('resize', placeDoor);
  addEventListener('scroll', placeDoor, { passive: true, capture: true });

  // 화면에 붙은 뒤 호출: 첫 열기 멈칫 방지까지 포함해 기억된 상태로 놓는다.
  // 문 층을 열린 자리에서 처음 그리는 비용(시안 실측 28~35ms)을 미리 치르려고, 실제 문을 거의 투명하게
  // 열린 자리에 두 프레임 그린 뒤 애니메이션 없이 닫는다(시안 실측 7~21ms). 상태·키보드 잠금은 바꾸지 않는다.
  let starting = false;
  let pendingPane = null; // 첫 그리기 준비 중 들어온 열기 요청(준비가 끝나면 연다)
  function start() {
    starting = true;
    placeDoor();
    const remembered = readPref(OPEN_KEY, '0') === '1';
    frame.classList.add('no-motion');
    setOpen(remembered);
    if (!remembered) {
      door.style.opacity = '0.01';
      door.style.pointerEvents = 'none';
      frame.dataset.settings = 'open';
    }
    twoFrames().then(async () => {
      if (!remembered) {
        frame.dataset.settings = 'closed';
        door.style.opacity = '';
        door.style.pointerEvents = '';
        await twoFrames(); // 닫힌 자리에 먼저 놓인 뒤 애니메이션을 켠다(닫히는 움직임이 보이지 않게)
      }
      frame.classList.remove('no-motion');
      placeDoor();
      starting = false;
      if (pendingPane) { const key = pendingPane; pendingPane = null; openPane(key); }
    });
  }

  function destroy() {
    document.removeEventListener('keydown', onKeydown);
    removeEventListener('resize', placeDoor);
    removeEventListener('scroll', placeDoor, { capture: true });
  }

  // 머리줄 '테스트 중' 배지 등 밖에서 특정 탭으로 연다
  // 첫 그리기 준비(미리 그린 뒤 닫기) 중이면 그 닫기가 덮어쓰지 않게 준비가 끝난 뒤 연다.
  function openPane(key) {
    showPane(key);
    if (starting) { pendingPane = key; return; }
    setOpen(true);
  }

  return { element: frame, start, destroy, openPane };
}
