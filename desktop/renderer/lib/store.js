// 영역별 상태 저장소. 스냅샷·이벤트·명령 응답으로만 바뀌고, 화면은 구독해 다시 그린다.
export function createStore(initial) {
  let state = { ...initial };
  const listeners = new Set();

  return {
    get: () => state,
    /** 영역 하나를 바꾼다. 같은 객체면 알리지 않는다. */
    set(area, value) {
      if (state[area] === value) return;
      state = { ...state, [area]: value };
      for (const listener of listeners) listener(state, area);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
