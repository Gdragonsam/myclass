// ===== 학생 화면 =====
const S = {
  classId: '', uid: '', sid: '',
  config: {}, students: {}, menus: {}, items: {},
  state: {}, timer: {}, pushed: {}, focus: {}, edits: {},
  focusWasOn: false, lastFocusMsg: '', lastTts: null,
  request: null,
  menuTab: '', localItem: '', guideIdx: {},
  lastActiveKey: null, lastCardKey: '',
  debounceUntil: 0, solvedTimer: null, timerEndedFor: 0, lastLogoutAt: null,
  studentsLoaded: false
};
const bag = makeListenerBag();
let reqRefOff = null;

// ----- 시작: 익명 로그인 → 학급 찾기 -----
// 교사 화면 안의 미리보기(?preview=1): 학생 화면을 그대로 보여 주되 아무것도 기록하지 않고 소리도 내지 않음
const PREVIEW = new URLSearchParams(location.search).get('preview') === '1';
if (PREVIEW) document.documentElement.classList.add('is-preview');

auth.onAuthStateChanged(user => {
  if (!user) {
    // 같은 브라우저에 교사가 로그인해 있으면 그 계정을 그대로 쓰고(교사 로그아웃 방지), 없을 때만 익명 로그인
    if (!PREVIEW) auth.signInAnonymously().catch(() => {
      $('loadingMsg').textContent = '연결할 수 없어요. 인터넷을 확인하고 새로고침해 주세요.';
    });
    else $('loadingMsg').textContent = '교사 로그인이 필요해요.';
    return;
  }
  S.uid = user.uid;
  start();
});

let started = false;
function start() {
  if (started) return;
  started = true;
  watchConnection($('connDot'));
  connectionListeners.push(online => { if (online && S.sid) markOnline(); });
  const c = getClassIdFromUrl() || localStorage.getItem('tt_class') || '';
  if (c) enterClass(c, true);
  else showScreen('screenCode');
  renderCode();
}

function showScreen(id) {
  ['screenLoading', 'screenCode', 'screenPick', 'screenMain'].forEach(s => $(s).classList.toggle('hidden', s !== id));
}

// ----- 입장코드 숫자판 -----
let code = '';
function pressDigit(d) {
  if (code.length >= 4) return;
  code += d;
  $('codeMsg').textContent = '';
  renderCode();
  if (code.length === 4) setTimeout(tryCode, 250);
}
function backDigit() { code = code.slice(0, -1); renderCode(); }
// 키보드(크롬북·노트북)로도 숫자 입력
document.addEventListener('keydown', e => {
  if ($('screenCode').classList.contains('hidden')) return;
  if (/^[0-9]$/.test(e.key)) { e.preventDefault(); pressDigit(e.key); }
  else if (e.key === 'Backspace') { e.preventDefault(); backDigit(); }
  else if (e.key === 'Escape') { e.preventDefault(); clearDigits(); }
});
function clearDigits() { code = ''; renderCode(); }
function renderCode() {
  $('codeDots').innerHTML = [0, 1, 2, 3]
    .map(i => `<span class="dot ${i < code.length ? 'filled' : ''}">${i < code.length ? esc(code[i]) : ''}</span>`).join('');
}
async function tryCode() {
  const ok = await enterClass(CLASS_KEY + '-' + code, false);
  if (!ok) {
    $('codeMsg').textContent = '번호가 맞지 않아요. 다시 눌러 볼까요?';
    code = '';
    renderCode();
  }
}

async function enterClass(c, fromSaved) {
  if (!isClassIdValid(c)) { showScreen('screenCode'); return false; }
  try {
    const snap = await db.ref(`classes/${c}/content/config`).once('value');
    if (!snap.exists()) {
      if (fromSaved) { localStorage.removeItem('tt_class'); showScreen('screenCode'); }
      return false;
    }
  } catch (e) {
    if (fromSaved) showScreen('screenCode');
    return false;
  }
  S.classId = c;
  if (!PREVIEW) localStorage.setItem('tt_class', c);
  listenClass();
  return true;
}

const P = sub => `classes/${S.classId}/${sub}`;

function listenClass() {
  bag.offAll();
  bag.on(P('content/config'), s => { S.config = s.val() || {}; renderLabels(); onStateChange(); });
  bag.on(P('content/menus'), s => { S.menus = s.val() || {}; renderMain(); });
  bag.on(P('content/items'), s => { S.items = s.val() || {}; renderMain(); applyFocus(); });
  bag.on(P('live/state'), s => { S.state = s.val() || {}; onStateChange(); });
  bag.on(P('live/timer'), s => { S.timer = s.val() || {}; tickTimer(); });
  bag.on(P('live/pushed'), s => { S.pushed = s.val() || {}; renderMain(); });
  bag.on(P('live/focus'), s => { S.focus = s.val() || {}; applyFocus(); });
  bag.on(P('live/orderEdits'), s => { S.edits = s.val() || {}; renderMain(); });
  bag.on(P('content/students'), s => {
    S.students = s.val() || {};
    if (PREVIEW) {
      if (!S.studentsLoaded) { S.studentsLoaded = true; startPreview(); }
      return;
    }
    if (!S.studentsLoaded) {
      S.studentsLoaded = true;
      const saved = localStorage.getItem('tt_sid_' + S.classId);
      if (saved && S.students[saved]) joinAs(saved, true);
      else showPick();
    } else if (S.sid && !S.students[S.sid]) {
      showPick(); // 명단에서 빠진 경우
    } else {
      if ($('screenPick').classList.contains('hidden')) renderMe();
      else renderPick();
    }
  });
}

// ----- 내 카드 고르기 -----
function showPick() {
  renderPick();
  showScreen('screenPick');
}
function renderPick() {
  $('pickClass').textContent = S.config.className || '';
  const list = sortedEntries(S.students);
  $('stuGrid').innerHTML = list.length
    ? list.map(st => `<button class="stu-card" onclick="joinAs('${esc(st.id)}')">
        <span class="emo">${esc(st.icon || '🙂')}</span><span class="nick">${esc(st.nick || st.id)}</span></button>`).join('')
    : '<p class="sub">아직 명단이 없어요. 선생님께 알려 주세요.</p>';
}
function changeMe() {
  if (!confirm('다른 친구로 바꿀까요?')) return;
  leaveSession();
  localStorage.removeItem('tt_sid_' + S.classId);
  showPick();
}

async function joinAs(sid, auto) {
  if (!S.students[sid]) return;
  leaveSession();
  S.sid = sid;
  localStorage.setItem('tt_sid_' + S.classId, sid);
  // 학생이 직접 카드를 누른 시각 (자동 재입장 때는 그대로 둠 → 그 사이 '모든 학생 로그아웃'이 있었으면 로그아웃됨)
  if (!auto) localStorage.setItem('tt_joined_' + S.classId, String(serverNow()));
  try {
    await db.ref(P('sessions/' + S.uid)).set({ sid, online: true, joinedAt: TS });
    markOnline();
  } catch (e) {
    toast('입장하지 못했어요. 다시 눌러 주세요.');
    return;
  }
  listenRequests();
  renderMe();
  renderMain();
  showScreen('screenMain');
  if (checkLogout()) return;
  playNotes([523.25, 659.25, 783.99], 0.12);
}

// ----- 모든 학생 로그아웃 (교사가 누름) -----
// mode 'pick'  : 같은 반에서 카드 고르기 화면으로
// mode 'class' : 반에서 나가 입장코드 숫자판으로
function checkLogout(live) {
  if (PREVIEW || !S.classId) return false;
  const lo = S.state.logout;
  if (!lo || !lo.at) return false;
  const joined = Number(localStorage.getItem('tt_joined_' + S.classId) || 0);
  const affectsMe = S.sid && lo.at > joined;
  // 카드를 아직 안 고른 기기도, 반 나가기는 지금 막 눌렸을 때 따라감
  const pickingNow = !S.sid && live && lo.mode === 'class';
  if (!affectsMe && !pickingNow) return false;
  doLogout(lo.mode === 'class' ? 'class' : 'pick');
  return true;
}
function doLogout(mode) {
  const c = S.classId;
  stopSpeak();
  leaveSession();
  localStorage.removeItem('tt_sid_' + c);
  localStorage.removeItem('tt_joined_' + c);
  S.localItem = '';
  S.focusWasOn = false;
  $('focusLayer').classList.remove('show');
  if (mode === 'class') {
    bag.offAll();
    localStorage.removeItem('tt_class');
    S.classId = ''; S.students = {}; S.studentsLoaded = false; S.state = {}; S.lastActiveKey = null; S.lastLogoutAt = null;
    // QR 주소(?c=…)로 다시 들어오지 않게 주소창에서도 학급코드를 지움
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    $('blackout').classList.remove('show'); window.SILENCE = false;
    code = ''; renderCode();
    $('codeMsg').textContent = '';
    showScreen('screenCode');
  } else {
    showPick();
  }
}
function markOnline() {
  if (!S.sid || PREVIEW) return;
  const ref = db.ref(P('sessions/' + S.uid));
  ref.child('online').onDisconnect().set(false);
  // 시트 스크립트가 꺼진 기기 기록을 지웠을 수도 있으니, 다시 연결될 때 접속 기록을 통째로 다시 씀
  ref.set({ sid: S.sid, online: true, joinedAt: TS })
    .then(listenRequests)
    .catch(() => {});
}
// 세션이 기록된 뒤에야 내 요청을 읽을 수 있음 (보안 규칙)
function listenRequests() {
  if (!S.sid || PREVIEW) return;
  if (reqRefOff) { reqRefOff(); reqRefOff = null; }
  const ref = db.ref(P('requests/' + S.sid));
  const cb = snap => onRequest(snap.val());
  ref.on('value', cb, () => {});
  reqRefOff = () => ref.off('value', cb);
}
function leaveSession() {
  if (reqRefOff) { reqRefOff(); reqRefOff = null; }
  if (S.sid) {
    const ref = db.ref(P('sessions/' + S.uid));
    ref.child('online').onDisconnect().cancel();
    ref.remove().catch(() => {});
  }
  S.sid = '';
  S.request = null;
  renderRequest();
}
function startPreview() {
  S.sid = '__preview__';
  window.MUTED = true;
  $('meIcon').textContent = '👀';
  $('meNick').textContent = '미리보기';
  renderMain();
  applyFocus();
  showScreen('screenMain');
}
function renderMe() {
  if (PREVIEW) return;
  const me = S.students[S.sid] || {};
  window.MUTED = me.mute === true; // 학생명단 시트의 '소리끄기'가 켜진 학생은 이 기기에서 소리·음성 없음
  $('meIcon').textContent = me.icon || '🙂';
  $('meNick').textContent = me.nick || '';
}

// ----- 라벨 (설정 시트에서 바꾼 버튼명) -----
function renderLabels() {
  Object.keys(REQUEST_TYPES).forEach(t => { const el = $('lbl_' + t); if (el) el.textContent = requestLabel(S.config, t); });
  $('className').textContent = S.config.className || '다함께 톡톡 클래스';
  document.title = S.config.className || '다함께 톡톡 클래스';
}

// ----- 교사가 활동을 바꿨을 때 -----
function activeKey() { return `${S.state.activeType || 'none'}:${S.state.activeId || ''}`; }
function applyBlackout() {
  const on = S.state.blackout === true;
  const el = $('blackout');
  el.classList.toggle('show', on);
  el.setAttribute('aria-hidden', on ? 'false' : 'true');
  window.SILENCE = on; // 검정 화면일 때는 알림음도 내지 않음
  if (on && document.activeElement) document.activeElement.blur();
}
// 검정 화면에서는 누르기·스크롤이 아래로 전달되지 않게
['touchstart', 'touchmove', 'wheel', 'keydown'].forEach(ev => {
  document.addEventListener(ev, e => {
    if (S.state.blackout === true) { e.preventDefault(); e.stopPropagation(); }
  }, { capture: true, passive: false });
});

// ----- 음성 읽어주기 -----
function ttsOn() {
  const v = S.state.tts !== undefined ? S.state.tts : S.config.tts;
  return v === true && !window.MUTED && ttsAvailable();
}
function readCard() {
  const it = S.currentItem;
  if (!it) return;
  const parts = [it.name, it.note, it.tip ? '조심해요. ' + it.tip : ''].filter(Boolean);
  speak(parts.join('. '));
}

// ----- 집중 모드 -----
function applyFocus() {
  const on = S.focus.on === true && !!S.sid;
  const layer = $('focusLayer');
  layer.classList.toggle('show', on);
  layer.setAttribute('aria-hidden', on ? 'false' : 'true');
  if (on) {
    const id = S.focus.itemId || '';
    const item = id && S.items[id] ? Object.assign({ id }, S.items[id]) : null;
    renderFocusBoard($('focusBoard'), { item, slideIndex: S.focus.slideIndex, message: S.focus.message, timer: S.timer, timerSize: 240 });
    const msg = S.focus.message || FOCUS_DEFAULT_MSG;
    if ((!S.focusWasOn || msg !== S.lastFocusMsg) && ttsOn()) speak(msg);
    if (!S.focusWasOn && document.activeElement) document.activeElement.blur();
    S.lastFocusMsg = msg;
  }
  S.focusWasOn = on;
}

function onStateChange() {
  const lo = S.state.logout;
  const loAt = lo && lo.at ? lo.at : 0;
  const liveLogout = S.lastLogoutAt !== null && S.lastLogoutAt !== undefined && loAt !== S.lastLogoutAt;
  S.lastLogoutAt = loAt;
  if (checkLogout(liveLogout)) return;
  applyBlackout();
  const ttsNow = ttsOn();
  if (S.lastTts === true && !ttsNow) stopSpeak(); // 교사가 TTS를 끄면 바로 멈춤
  S.lastTts = ttsNow;
  const key = activeKey();
  if (S.lastActiveKey !== null && key !== S.lastActiveKey) {
    S.localItem = ''; // 선생님을 따라가기
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (S.state.activeType !== 'none' && S.state.blackout !== true) playNotes([660, 880], 0.12);
  }
  S.lastActiveKey = key;
  renderMain();
}
function followTeacher() { S.localItem = ''; renderMain(); window.scrollTo({ top: 0, behavior: 'smooth' }); }

function enabledMenus() { return sortedEntries(withEdits(S.menus, S.edits.menus)).filter(m => m.enabled !== false); }
function enabledItems(menuId) { return sortedEntries(withEdits(S.items, S.edits.items)).filter(i => i.menuId === menuId && i.enabled !== false); }

function teacherItem() {
  if (S.state.activeType === 'item') {
    const it = S.items[S.state.activeId];
    return it ? Object.assign({ id: S.state.activeId }, it) : null;
  }
  if (S.state.activeType === 'push') {
    const p = S.pushed[S.state.activeId];
    return p ? Object.assign({ id: 'push_' + S.state.activeId, icon: '⚡' }, p) : null;
  }
  return null;
}

// ----- 화면 그리기 -----
function renderMain() {
  if (!S.sid) return;
  const showMenu = S.state.showMenu === true;
  $('menuArea').classList.toggle('hidden', !showMenu);
  if (!showMenu) S.localItem = '';

  const tItem = teacherItem();
  const local = S.localItem && S.items[S.localItem] ? Object.assign({ id: S.localItem }, S.items[S.localItem]) : null;
  const current = local || tItem;
  $('backTeacher').classList.toggle('hidden', !(local && tItem && local.id !== tItem.id));

  if (showMenu) renderMenu(current);
  renderCard(current, !local && !!tItem);
}

function renderMenu(current) {
  const menus = enabledMenus();
  if (!menus.length) { $('tabs').innerHTML = ''; $('chips').innerHTML = ''; return; }
  if (!S.menuTab || !menus.some(m => m.id === S.menuTab)) {
    S.menuTab = (current && current.menuId && menus.some(m => m.id === current.menuId)) ? current.menuId : menus[0].id;
  }
  $('tabs').innerHTML = menus.map(m => `<button class="tab ${m.id === S.menuTab ? 'on' : ''}" onclick="selectTab('${esc(m.id)}')">
    <span>${esc(m.icon || '📁')}</span><span>${esc(m.name)}</span></button>`).join('');
  $('chips').innerHTML = enabledItems(S.menuTab).map(i => `<button class="chip ${current && current.id === i.id ? 'on' : ''}" onclick="openItem('${esc(i.id)}')">
    <span>${esc(i.icon || '⭐')}</span><span>${esc(i.name)}</span></button>`).join('');
}
function selectTab(id) { S.menuTab = id; renderMain(); }
function openItem(id) { S.localItem = id; renderMain(); }

function renderCard(item, isTeacher) {
  const box = $('activity');
  const cardKey = item ? item.id + '|' + (isTeacher ? 't' : 'l') : 'none';
  const anim = cardKey !== S.lastCardKey ? ' fade-in' : '';
  S.lastCardKey = cardKey;

  if (!item) {
    box.innerHTML = `<div class="card wait${anim}"><div class="emo">😊</div>
      <h2 class="card-title">선생님을 기다려요</h2><p class="card-note">곧 활동이 나타나요</p></div>`;
    return;
  }
  const type = item.type || 'link';
  const url = safeUrl(item.url);
  let html = `<div class="card${anim}">`;
  html += `<span class="card-badge">${isTeacher ? '📡 지금 활동' : '🧭 내가 고른 활동'}</span>`;
  html += `<div class="card-icon">${esc(item.icon || '⭐')}</div>`;
  html += `<h2 class="card-title">${esc(item.name || '')}</h2>`;
  if (item.note) html += `<p class="card-note">${esc(item.note)}</p>`;

  if (type === 'prompt') {
    html += `<div class="prompt-box">${esc(item.prompt || '')}</div>`;
    html += `<button class="big-btn copy" id="copyBtn" onclick="copyPrompt()">📋 주문 복사하기</button>`;
    if (url) html += `<button class="big-btn second" onclick="openLink()">▶ 사이트 열기</button>`;
  } else if (type === 'guide') {
    const imgs = (item.images || []).map(safeUrl).filter(Boolean);
    if (imgs.length) {
      const idx = Math.min(S.guideIdx[item.id] || 0, imgs.length - 1);
      html += `<img class="guide-img" src="${esc(imgs[idx])}" alt="${esc(item.name)} ${idx + 1}단계" />`;
      html += `<div class="guide-nav">
        <button onclick="guideStep(-1)" aria-label="이전 단계" ${idx === 0 ? 'disabled' : ''}>◀</button>
        <span class="step">${idx + 1} / ${imgs.length}</span>
        <button onclick="guideStep(1)" aria-label="다음 단계" ${idx === imgs.length - 1 ? 'disabled' : ''}>▶</button></div>`;
    }
    if (url) html += `<button class="big-btn" onclick="openLink()">▶ 활동 시작하기</button>`;
  } else if (url) {
    html += `<button class="big-btn" onclick="openLink()">▶ 활동 시작하기</button>`;
  }
  if (item.tip) html += `<div class="tip">⚠️ ${esc(item.tip)}</div>`;
  if (ttsOn()) html += `<button class="tts-btn" onclick="readCard()">🔊 들어보기</button>`;
  html += `</div>`;
  box.innerHTML = html;
  S.currentItem = item;
}

function openLink() {
  const url = S.currentItem && safeUrl(S.currentItem.url);
  if (url) window.open(url, '_blank', 'noopener');
}
let copyLockUntil = 0;
async function copyPrompt() {
  if (Date.now() < copyLockUntil || !S.currentItem) return;
  copyLockUntil = Date.now() + 1500;
  const ok = await copyText(S.currentItem.prompt || '');
  const btn = $('copyBtn');
  if (btn) {
    btn.textContent = ok ? '✔ 복사했어요!' : '😥 복사가 안 돼요';
    btn.disabled = true;
    setTimeout(() => { if ($('copyBtn')) { $('copyBtn').textContent = '📋 주문 복사하기'; $('copyBtn').disabled = false; } }, 1500);
  }
  if (ok) playNotes([784, 1047], 0.1);
  else toast('글자를 길게 눌러 직접 복사해 주세요.');
}
function guideStep(d) {
  const it = S.currentItem;
  if (!it) return;
  const n = (it.images || []).filter(u => safeUrl(u)).length;
  S.guideIdx[it.id] = Math.max(0, Math.min(n - 1, (S.guideIdx[it.id] || 0) + d));
  renderMain();
}

// ----- 타이머 -----
function tickTimer() {
  if (S.focus.on === true && S.sid) {
    const id = S.focus.itemId || '';
    renderFocusBoard($('focusBoard'), { item: id && S.items[id] ? Object.assign({ id }, S.items[id]) : null, slideIndex: S.focus.slideIndex, message: S.focus.message, timer: S.timer, timerSize: 240 });
  }
  const el = $('timerFloat');
  const info = timerInfo(S.timer);
  if (info.status === 'idle') { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  renderPie(el, S.timer, 112);
  if (info.ended && S.timerEndedFor !== S.timer.endTime) {
    S.timerEndedFor = S.timer.endTime;
    if (serverNow() - S.timer.endTime < 5000) { playNotes([523.25, 659.25, 783.99, 1046.5], 0.18); toast('🔔 시간이 끝났어요!'); }
  }
}
setInterval(tickTimer, 500);

// ----- 상태 버튼과 요청 응답 -----
function sendRequest(type) {
  if (!S.sid || PREVIEW) return;
  if (Date.now() < S.debounceUntil) return;
  S.debounceUntil = Date.now() + 1500;
  $('bottomBar').classList.add('locked');
  setTimeout(() => $('bottomBar').classList.remove('locked'), 1500);

  if (S.request && S.request.type === type && S.request.status !== 'solved') {
    toast('이미 보냈어요. 조금만 기다려요 😊');
    return;
  }
  db.ref(P('requests/' + S.sid)).set({ type, status: 'sent', sentAt: TS, updatedAt: TS })
    .then(() => playNotes([660, 990], 0.12))
    .catch(() => toast('보내지 못했어요. 다시 눌러 주세요.'));
}
function cancelRequest() {
  if (!S.sid) return;
  db.ref(P('requests/' + S.sid)).remove();
}
function onRequest(val) {
  const prev = S.request;
  S.request = val;
  if (val && prev && prev.status !== val.status && (val.status === 'seen' || val.status === 'coming' || val.status === 'solved')) {
    playNotes(val.status === 'solved' ? [784, 988, 1175] : [880, 1047], 0.12);
    if (ttsOn()) speak(STATUS_TEXT[val.status]('').replace(/[^\p{L}\p{N}\s!.,]/gu, '').trim());
  }
  clearTimeout(S.solvedTimer);
  if (val && val.status === 'solved') {
    S.solvedTimer = setTimeout(() => {
      if (S.request && S.request.status === 'solved') db.ref(P('requests/' + S.sid)).remove().catch(() => {});
    }, 3500);
  }
  renderRequest();
}
const STATUS_TEXT = {
  sent: label => `${label} — 보냈어요. 잠깐 기다려요`,
  seen: () => '👀 선생님이 봤어요',
  coming: () => '🏃 선생님이 가고 있어요',
  solved: () => '✅ 해결했어요!'
};
function renderRequest() {
  const el = $('reqBanner');
  const r = S.request;
  if (!r || !REQUEST_TYPES[r.type]) { el.classList.add('hidden'); return; }
  const def = REQUEST_TYPES[r.type];
  const step = Math.max(0, STATUS_STEPS.indexOf(r.status));
  el.className = `req-banner req-${def.cls}`;
  el.innerHTML = `<span class="emo">${def.icon}</span>
    <div class="txt">${esc((STATUS_TEXT[r.status] || STATUS_TEXT.sent)(requestLabel(S.config, r.type)))}
      <div class="steps" aria-hidden="true">${STATUS_STEPS.map((_, i) => `<span class="${i <= step ? 'on' : ''}"></span>`).join('')}</div></div>
    ${r.status !== 'solved' ? '<button class="cancel" onclick="cancelRequest()">취소</button>' : ''}`;
}
