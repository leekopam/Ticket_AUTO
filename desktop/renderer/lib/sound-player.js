// 효과음 재생기(화면): 백엔드의 sound.play 알림을 받아 Web Audio로 재생한다.
// Windows MCI는 100%보다 크게 낼 수 없어, 음량 키우기(150·200·300%)는 여기서 증폭한다.
// 구성: 원음 → 증폭 → 압축기(큰 소리만 강하게 누름) → 부드러운 상한(0.9 위를 1 아래로 둥글게) → 스피커.
// 실측(효과음 4개): 150% +4~5dB, 200% +5~6dB, 300% +7~8dB, 깨짐 0(원본부터 깨진 1개 제외). 근거: 시안 prd-redesign-v2
const SOFT_KNEE = 0.9;
const CURVE_SIZE = 4096;

let api = null;
let ctx = null;
let current = null; // 재생 중인 소스(새 재생·정지 때 멈춘다)
const buffers = new Map(); // 음원 경로 → 디코딩한 AudioBuffer(Promise). 같은 음원은 다시 받지 않는다.

export function configureSoundPlayer(deps) {
  api = deps.api;
}

function context() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function softCurve() {
  const curve = new Float32Array(CURVE_SIZE);
  for (let i = 0; i < CURVE_SIZE; i++) {
    const x = (i / (CURVE_SIZE - 1)) * 2 - 1;
    const a = Math.abs(x);
    curve[i] = Math.sign(x) * (a <= SOFT_KNEE ? a : SOFT_KNEE + (1 - SOFT_KNEE) * Math.tanh((a - SOFT_KNEE) / (1 - SOFT_KNEE)));
  }
  return curve;
}

function load(path) {
  if (!buffers.has(path)) {
    const pending = api.bytes(`/settings/sound/file?path=${encodeURIComponent(path)}`)
      .then((bytes) => context().decodeAudioData(bytes));
    pending.catch(() => buffers.delete(path)); // 실패한 음원은 다음에 다시 받는다
    buffers.set(path, pending);
  }
  return buffers.get(path);
}

/** 미리 받아 두기: 첫 스캔 소리가 늦지 않게(설정창이 음원 목록을 읽을 때 부른다) */
export function preloadSounds(paths) {
  if (!api) return;
  for (const path of paths) load(path).catch((error) => console.warn('효과음 미리 받기 실패', path, error));
}

export async function playSound({ path, boost = 100 }) {
  if (!api || !path) return;
  try {
    const buffer = await load(path);
    const audio = context();
    stopSound();
    const source = audio.createBufferSource();
    source.buffer = buffer;
    if (boost > 100) {
      const amp = audio.createGain();
      amp.gain.value = boost / 100;
      const limit = audio.createDynamicsCompressor();
      limit.threshold.value = -2;
      limit.knee.value = 0;
      limit.ratio.value = 20;
      limit.attack.value = 0.001;
      limit.release.value = 0.1;
      const soft = audio.createWaveShaper();
      soft.curve = softCurve();
      soft.oversample = '4x';
      source.connect(amp).connect(limit).connect(soft).connect(audio.destination);
    } else {
      source.connect(audio.destination);
    }
    source.onended = () => { if (current === source) current = null; };
    current = source;
    source.start();
  } catch (error) {
    // 재생 실패가 수령 처리를 막지 않게 하고 원인만 남긴다
    console.warn('효과음 재생 실패', path, error);
    window.ticketDesktop?.log?.(`효과음 재생 실패: ${path} ${error?.message || error}`);
  }
}

export function stopSound() {
  if (!current) return;
  try { current.stop(); } catch { /* 이미 끝난 소스 */ }
  current = null;
}
