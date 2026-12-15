// ===== 공통: Firebase 초기화, 화면 도우미, 타이머, 소리, 복사 =====
firebase.initializeApp(FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.database();
const TS = firebase.database.ServerValue.TIMESTAMP;

const $ = id => document.getElementById(id);

// 서버 시간 보정 (기기 시계가 달라도 타이머가 같게 보이도록)
let serverOffset = 0;
db.ref('.info/serverTimeOffset').on('value', s => { serverOffset = s.val() || 0; });
const serverNow = () => Date.now() + serverOffset;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function safeUrl(u) {
  const v = String(u || '').trim();
  return /^https?:\/\//i.test(v) ? v : '';
}
function sortedEntries(obj) {
  return Object.entries(obj || {})
    .map(([id, v]) => Object.assign({ id }, v))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}
function getClassIdFromUrl() {
  const c = new URLSearchParams(location.search).get('c');
  return c && /^[A-Za-z0-9_-]{3,60}$/.test(c) ? c : '';
}
function isClassIdValid(c) { return /^[A-Za-z0-9_-]{3,60}$/.test(c || ''); }

// ===== 교사가 드래그로 바꾼 순서(시트 반영 전까지 live/orderEdits에 있음)를 덮어써서 보여 줌 =====
function withEdits(base, edits) {
  const out = {};
  Object.entries(base || {}).forEach(([id, v]) => {
    const e = edits && edits[id];
    out[id] = e ? Object.assign({}, v, { order: e.order }, e.menuId ? { menuId: e.menuId } : {}) : v;
  });
  return out;
}

// ===== 상태 버튼(AAC) 정의 =====
const REQUEST_TYPES = {
  help:   { icon: '🙋', cls: 'yellow', fallback: '도와주세요' },
  done:   { icon: '✅', cls: 'green',  fallback: '다 했어요' },
  rest:   { icon: '🎧', cls: 'blue',   fallback: '쉬고 싶어요' },
  device: { icon: '🔧', cls: 'orange', fallback: '기기가 안 돼요' }
};
const STATUS_STEPS = ['sent', 'seen', 'coming', 'solved'];
function requestLabel(config, type) {
  return (config && config.labels && config.labels[type]) || (REQUEST_TYPES[type] || {}).fallback || type;
}

// ===== 타이머 =====
function timerInfo(t) {
  t = t || {};
  const status = t.status || 'idle';
  let rem = Number(t.remainingSec) || 0;
  if (status === 'running') rem = Math.max(0, Math.ceil(((t.endTime || 0) - serverNow()) / 1000));
  const dur = Math.max(1, Number(t.durationSec) || rem || 1);
  return { status, rem, dur, ratio: status === 'idle' ? 1 : Math.min(1, rem / dur), ended: status === 'running' && rem === 0 };
}
function fmt(sec) {
  return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
}
function pieColor(r) { return r > 0.5 ? '#22C55E' : r > 0.2 ? '#EAB308' : '#F97316'; }

// 원형 파이 게이지: 남은 비율에 따라 초록 → 노랑 → 주황
function renderPie(el, t, size) {
  const info = timerInfo(t);
  const r = 42, C = 2 * Math.PI * r;
  const off = C * (1 - info.ratio);
  const color = info.ended ? '#F97316' : pieColor(info.ratio);
  const label = info.ended ? '끝!' : fmt(info.rem);
  el.innerHTML = `<svg viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="남은 시간 ${label}">
    <circle cx="50" cy="50" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="12"/>
    <circle cx="50" cy="50" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-linecap="round"
      stroke-dasharray="${C}" stroke-dashoffset="${off}" transform="rotate(-90 50 50)"
      style="transition: stroke-dashoffset .9s linear, stroke .5s"/>
    <text x="50" y="${info.ended ? 48 : 57}" text-anchor="middle" font-size="${info.ended ? 22 : 20}" font-weight="800" fill="#1E293B">${label}</text>
    ${info.ended ? '<text x="50" y="72" text-anchor="middle" font-size="16">🔔</text>' : ''}
  </svg>`;
  return info;
}

// ===== 소리 (태블릿은 첫 터치 전에는 소리가 막혀서, 터치할 때 미리 깨워 둡니다) =====
let audioCtx = null;
let soundOn = localStorage.getItem('tt_sound') !== 'off';
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* 소리 미지원 기기 */ }
}
document.addEventListener('pointerdown', unlockAudio, { passive: true });

// ===== 음성 읽어주기(TTS): 브라우저 내장 한국어 음성 =====
const TTS = { ok: 'speechSynthesis' in window, voice: null, loaded: false, unlocked: false };
function loadVoices() {
  if (!TTS.ok) return;
  const vs = speechSynthesis.getVoices();
  if (vs.length) TTS.loaded = true;
  TTS.voice = vs.find(v => /^ko/i.test(v.lang)) || null;
}
if (TTS.ok) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}
// 음성 목록을 아직 못 받았으면(아이패드 등) 일단 가능하다고 보고, 받았는데 한국어가 없으면 불가
function ttsAvailable() { return TTS.ok && (!TTS.loaded || !!TTS.voice); }
function unlockSpeech() {
  if (!TTS.ok || TTS.unlocked) return;
  TTS.unlocked = true;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (e) {}
}
document.addEventListener('pointerdown', unlockSpeech, { passive: true });
function speak(text) {
  if (!ttsAvailable() || window.SILENCE || window.MUTED || !text) return false;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text));
    u.lang = 'ko-KR';
    if (TTS.voice) u.voice = TTS.voice;
    u.rate = 0.9;
    speechSynthesis.speak(u);
    return true;
  } catch (e) { return false; }
}
function stopSpeak() { if (TTS.ok) try { speechSynthesis.cancel(); } catch (e) {} }

// ===== 집중 보드: 교사 미리보기와 학생 화면이 같은 함수로 그려져 1:1로 같게 보임 =====
const FOCUS_DEFAULT_MSG = '선생님 화면을 함께 봐요';
function focusImages(item) { return ((item && item.images) || []).map(safeUrl).filter(Boolean); }
function renderFocusBoard(el, opt) {
  const item = opt.item || null;
  const imgs = focusImages(item);
  const idx = imgs.length ? Math.max(0, Math.min(Number(opt.slideIndex) || 0, imgs.length - 1)) : 0;
  const msg = opt.message || FOCUS_DEFAULT_MSG;
  const key = [item ? item.id : '', idx, msg, imgs[idx] || ''].join('|');
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    const slide = imgs.length
      ? `<img class="fb-img" src="${esc(imgs[idx])}" alt="${esc((item && item.name) || '')} ${idx + 1}단계">`
      : `<div class="fb-empty"><div class="fb-emo">${esc((item && item.icon) || '👀')}</div>${item ? `<div class="fb-name">${esc(item.name)}</div>` : ''}</div>`;
    el.innerHTML = `<div class="fb-top"><span class="fb-msg">👀 ${esc(msg)}</span></div>
      <div class="fb-main"><div class="fb-slide">${slide}</div><div class="fb-timer"></div></div>
      <div class="fb-step">${imgs.length ? `<b>${idx + 1}</b> / ${imgs.length}` : ''}${item && imgs.length ? ` · ${esc(item.name)}` : ''}</div>`;
  }
  const tEl = el.querySelector('.fb-timer');
  const info = timerInfo(opt.timer);
  tEl.classList.toggle('hidden', info.status === 'idle');
  if (info.status !== 'idle') renderPie(tEl, opt.timer, opt.timerSize || 220);
  return { count: imgs.length, index: idx };
}
function playNotes(notes, gap) {
  gap = gap || 0.16;
  if (!soundOn || window.SILENCE || window.MUTED) return;
  unlockAudio();
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  notes.forEach((f, i) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    const s = t0 + i * gap;
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(0.25, s + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, s + gap * 1.8);
    o.connect(g).connect(audioCtx.destination);
    o.start(s);
    o.stop(s + gap * 2);
  });
}
function setSound(on) {
  soundOn = on;
  localStorage.setItem('tt_sound', on ? 'on' : 'off');
}

// ===== 복사 (clipboard API가 막히면 예전 방식으로 다시 시도) =====
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* 아래 방식으로 다시 시도 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

// ===== 알림 문구, 연결 상태 =====
function toast(msg) {
  let el = $('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2400);
}

const connectionListeners = [];
let isOnline = false;
function watchConnection(dotEl) {
  let offTimer = null;
  db.ref('.info/connected').on('value', s => {
    isOnline = s.val() === true;
    if (dotEl) {
      dotEl.classList.toggle('on', isOnline);
      dotEl.title = isOnline ? '연결됨' : '다시 연결하는 중';
    }
    const bar = $('offlineBar');
    clearTimeout(offTimer);
    if (bar) {
      if (isOnline) bar.classList.remove('show');
      else offTimer = setTimeout(() => bar.classList.add('show'), 2500); // 처음 연결 중에는 깜박이지 않게
    }
    connectionListeners.forEach(fn => fn(isOnline));
  });
}

// 구독 해제를 위해 모아 두기
function makeListenerBag() {
  const list = [];
  return {
    on(path, cb) {
      const ref = db.ref(path);
      ref.on('value', cb, err => console.warn('읽기 실패', path, err && err.code));
      list.push([ref, cb]);
    },
    offAll() {
      list.forEach(([ref, cb]) => ref.off('value', cb));
      list.length = 0;
    }
  };
}
