// ===== 교사·보조 화면 =====
const T = {
  classId: '', uid: '', role: '', name: '',
  config: {}, students: {}, menus: {}, items: {},
  state: {}, timer: {}, pushed: {}, sessions: {}, requests: {}, focus: {}, edits: {},
  knownSent: new Set(), firstReq: true
};
const bag = makeListenerBag();
const isTeacher = () => T.role === 'teacher';
const P = sub => `classes/${T.classId}/${sub}`;

function showView(id) {
  ['viewLogin', 'viewClass', 'viewDash'].forEach(v => $(v).classList.toggle('hidden', v !== id));
}

// ----- 로그인 -----
auth.onAuthStateChanged(async user => {
  if (!user || user.isAnonymous) { showView('viewLogin'); return; }
  let role = null;
  try { role = (await db.ref('admins/' + user.uid).once('value')).val(); } catch (e) { role = null; }
  if (role !== 'teacher' && role !== 'aide') {
    showView('viewLogin');
    $('loginErr').textContent = `이 계정은 아직 교사·보조로 등록되지 않았어요. Firebase 콘솔에서 admins/${user.uid} 에 "teacher" 또는 "aide"를 넣어 주세요.`;
    return;
  }
  T.uid = user.uid;
  T.role = role;
  T.name = (user.email || '').split('@')[0];
  const c = getClassIdFromUrl() || localStorage.getItem('tt_teacher_class') || '';
  if (c) openClass(c); else showView('viewClass');
});

function login() {
  const email = $('loginEmail').value.trim(), pw = $('loginPw').value;
  $('loginErr').textContent = '';
  if (!email || !pw) { $('loginErr').textContent = '이메일과 비밀번호를 넣어 주세요.'; return; }
  auth.signInWithEmailAndPassword(email, pw).catch(e => {
    $('loginErr').textContent = e.code === 'auth/invalid-credential' || e.code === 'auth/wrong-password'
      ? '이메일 또는 비밀번호가 맞지 않아요.' : '로그인하지 못했어요. (' + e.code + ')';
  });
}
function logout() { bag.offAll(); auth.signOut(); }

// ----- 학급 열기 -----
function submitClass() { openClass($('classInput').value.trim()); }
function changeClass() { bag.offAll(); localStorage.removeItem('tt_teacher_class'); $('classInput').value = T.classId; showView('viewClass'); }

async function openClass(c) {
  $('classErr').textContent = '';
  if (!isClassIdValid(c)) { showView('viewClass'); $('classErr').textContent = '학급코드 형식이 맞지 않아요.'; return; }
  try {
    const snap = await db.ref(`classes/${c}/content/config`).once('value');
    if (!snap.exists()) { showView('viewClass'); $('classErr').textContent = '그 학급을 찾지 못했어요. 시트에서 「전체 다시 보내기」를 눌렀는지 확인해 주세요.'; return; }
  } catch (e) { showView('viewClass'); $('classErr').textContent = '읽지 못했어요. (' + (e.code || e.message) + ')'; return; }

  T.classId = c;
  localStorage.setItem('tt_teacher_class', c);
  T.knownSent = new Set();
  T.firstReq = true;
  bag.offAll();
  bag.on(P('content/config'), s => { T.config = s.val() || {}; renderHeader(); renderStudents(); renderToggles(); });
  bag.on(P('content/students'), s => { T.students = s.val() || {}; renderStudents(); });
  bag.on(P('content/menus'), s => { T.menus = s.val() || {}; renderItems(); renderNow(); });
  bag.on(P('content/items'), s => { T.items = s.val() || {}; renderItems(); renderNow(); renderFocus(); });
  bag.on(P('live/state'), s => { T.state = s.val() || {}; renderNow(); renderItems(); renderToggles(); });
  bag.on(P('live/timer'), s => { T.timer = s.val() || {}; renderTimer(); renderFocus(); });
  bag.on(P('live/focus'), s => { T.focus = s.val() || {}; renderFocus(); });
  bag.on(P('live/orderEdits'), s => { T.edits = s.val() || {}; renderItems(); renderNow(); renderEditNote(); });
  bag.on(P('live/pushed'), s => { T.pushed = s.val() || {}; renderPushList(); renderNow(); });
  bag.on(P('sessions'), s => { T.sessions = s.val() || {}; renderStudents(); });
  bag.on(P('requests'), s => { T.requests = s.val() || {}; notifyNewRequests(); renderStudents(); });

  $('controlCol').classList.toggle('hidden', !isTeacher());
  $('toolbar').classList.toggle('hidden', !isTeacher());
  $('focusCtrl').classList.toggle('hidden', !isTeacher());
  $('dashLayout').classList.toggle('aide', !isTeacher());
  setupPreview();
  $('rolePill').textContent = isTeacher() ? '👩‍🏫 교사' : '🤝 지원 인력';
  renderSoundBtn();
  restoreShare();
  if (!setupDrag.done) { setupDrag(); setupDrag.done = true; }
  renderEditNote();
  renderQr();
  showView('viewDash');
}

function renderHeader() {
  $('tClassName').textContent = T.config.className || '다함께 톡톡 클래스';
  document.title = (T.config.className || '톡톡 클래스') + ' · ' + (isTeacher() ? '교사' : '보조');
}

// ----- 활동 순서와 진행 -----
function effMenus() { return withEdits(T.menus, T.edits.menus); }
function effItems() { return withEdits(T.items, T.edits.items); }
function sequence() {
  const out = [];
  const items = sortedEntries(effItems());
  sortedEntries(effMenus()).filter(m => m.enabled !== false).forEach(m => {
    items.filter(i => i.menuId === m.id && i.enabled !== false).forEach(i => out.push(Object.assign({ menuName: m.name, menuIcon: m.icon }, i)));
  });
  return out;
}
const TYPE_LABEL = { link: '링크', prompt: '프롬프트', guide: '가이드' };

// 차시(상단 메뉴)별 펼치기·접기. 펼친 상태는 이 브라우저에 기억
let openGroups = null;
let lastActiveMenu = '';
function loadOpenGroups() {
  if (openGroups) return;
  try { openGroups = new Set(JSON.parse(localStorage.getItem('tt_open_groups') || '[]')); } catch (e) { openGroups = new Set(); }
}
function saveOpenGroups() { try { localStorage.setItem('tt_open_groups', JSON.stringify([...openGroups])); } catch (e) {} }
function toggleGroup(id) {
  loadOpenGroups();
  if (openGroups.has(id)) openGroups.delete(id); else openGroups.add(id);
  saveOpenGroups();
  renderItems();
}
function setAllGroups(open) {
  loadOpenGroups();
  if (open) sortedEntries(T.menus).forEach(m => openGroups.add(m.id)); else openGroups.clear();
  saveOpenGroups();
  renderItems();
}

function renderItems() {
  if (!isTeacher()) return;
  loadOpenGroups();
  const seq = sequence();
  if (!seq.length) { $('itemList').innerHTML = '<p class="muted">시트의 상단메뉴·하위목록에 항목이 없어요.</p>'; return; }
  // 지금 띄운 활동이 다른 차시로 바뀌면 그 차시를 자동으로 펼침
  const active = T.state.activeType === 'item' ? seq.find(i => i.id === T.state.activeId) : null;
  if (active && active.menuId !== lastActiveMenu) { openGroups.add(active.menuId); saveOpenGroups(); }
  lastActiveMenu = active ? active.menuId : lastActiveMenu;

  const groups = [];
  seq.forEach((it, i) => {
    let g = groups[groups.length - 1];
    if (!g || g.id !== it.menuId) { g = { id: it.menuId, name: it.menuName, icon: it.menuIcon, items: [] }; groups.push(g); }
    g.items.push(Object.assign({ n: i + 1 }, it));
  });
  $('itemList').innerHTML = groups.map(g => {
    const open = openGroups.has(g.id);
    const hasActive = active && active.menuId === g.id;
    return `<div class="menu-group">
      <button class="mg-toggle ${hasActive ? 'has-active' : ''}" draggable="true" data-menu="${esc(g.id)}" onclick="toggleGroup('${esc(g.id)}')" aria-expanded="${open}" title="끌어서 차시 순서 바꾸기">
        <span class="caret">${open ? '▾' : '▸'}</span><span>${esc(g.icon || '📁')} ${esc(g.name)}</span>
        <span class="cnt">${hasActive ? '● ' : ''}${g.items.length}</span></button>
      ${open ? g.items.map(it => {
        const on = active && active.id === it.id;
        return `<button class="item-row ${on ? 'on' : ''}" draggable="true" data-item="${esc(it.id)}" data-menu="${esc(g.id)}" onclick="setActive('item','${esc(it.id)}')" title="끌어서 순서 바꾸기">
          <span class="grip" aria-hidden="true">⋮⋮</span><span class="num">${it.n}</span><span>${esc(it.icon || '⭐')} ${esc(it.name)}</span><span class="type">${TYPE_LABEL[it.type] || ''}</span></button>`;
      }).join('') : ''}
    </div>`;
  }).join('');
  const onRow = $('itemList').querySelector('.item-row.on');
  if (onRow && onRow.offsetParent) onRow.scrollIntoView({ block: 'nearest' }); // 지금 활동이 목록에서 보이도록
}

// ----- 활동 순서 드래그 앤 드롭 → live/orderEdits → 시트 스크립트가 1분 안에 시트 표시순서에 기록 -----
let drag = null;
function renderEditNote() {
  const n = Object.keys((T.edits || {}).items || {}).length + Object.keys((T.edits || {}).menus || {}).length;
  $('editNote').textContent = n ? `순서 바꾼 것 ${n}개 · 시트에 저장 중(1분 안)` : '끌어서 순서를 바꿀 수 있어요';
  $('editNote').classList.toggle('saving', !!n);
}
function clearDropMarks() { document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach(el => el.classList.remove('drop-before', 'drop-after', 'drop-into')); }
function dropSide(el, e) { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? 'before' : 'after'; }
function setupDrag() {
  const box = $('itemList');
  box.addEventListener('dragstart', e => {
    const row = e.target.closest('[data-item]'), head = e.target.closest('.mg-toggle');
    if (row) drag = { kind: 'item', id: row.dataset.item };
    else if (head) drag = { kind: 'menu', id: head.dataset.menu };
    else return;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', drag.id); } catch (err) {}
    (row || head).classList.add('dragging');
  });
  box.addEventListener('dragend', () => { drag = null; clearDropMarks(); document.querySelectorAll('.dragging').forEach(el => el.classList.remove('dragging')); });
  box.addEventListener('dragover', e => {
    if (!drag) return;
    const row = e.target.closest('[data-item]'), head = e.target.closest('.mg-toggle');
    clearDropMarks();
    if (drag.kind === 'item' && row && row.dataset.item !== drag.id) { e.preventDefault(); row.classList.add('drop-' + dropSide(row, e)); }
    else if (drag.kind === 'item' && head) { e.preventDefault(); head.classList.add('drop-into'); }
    else if (drag.kind === 'menu' && head && head.dataset.menu !== drag.id) { e.preventDefault(); head.classList.add('drop-' + dropSide(head, e)); }
  });
  box.addEventListener('drop', e => {
    if (!drag) return;
    e.preventDefault();
    const row = e.target.closest('[data-item]'), head = e.target.closest('.mg-toggle');
    if (drag.kind === 'item' && row) moveItem(drag.id, row.dataset.menu, row.dataset.item, dropSide(row, e));
    else if (drag.kind === 'item' && head) moveItem(drag.id, head.dataset.menu, null, 'after');
    else if (drag.kind === 'menu' && head) moveMenu(drag.id, head.dataset.menu, dropSide(head, e));
    drag = null; clearDropMarks();
  });
}
function moveItem(id, toMenu, targetId, side) {
  if (!isTeacher()) return;
  const all = sortedEntries(effItems());
  const list = all.filter(i => i.menuId === toMenu && i.id !== id).map(i => i.id);
  let at = targetId ? list.indexOf(targetId) + (side === 'after' ? 1 : 0) : list.length;
  if (at < 0) at = list.length;
  list.splice(at, 0, id);
  const upd = {};
  list.forEach((iid, k) => {
    const cur = effItems()[iid] || {};
    if (iid === id || cur.order !== k + 1 || cur.menuId !== toMenu) upd[`items/${iid}`] = { order: k + 1, menuId: toMenu, at: TS };
  });
  if (!Object.keys(upd).length) return;
  loadOpenGroups(); openGroups.add(toMenu); saveOpenGroups();
  db.ref(P('live/orderEdits')).update(upd)
    .then(() => toast(effItems()[id] && T.items[id] && T.items[id].menuId !== toMenu ? '다른 차시로 옮겼어요. 시트에도 곧 반영돼요.' : '순서를 바꿨어요. 시트에도 곧 반영돼요.'))
    .catch(e => toast('바꾸지 못했어요: ' + e.code));
}
function moveMenu(id, targetId, side) {
  if (!isTeacher()) return;
  const list = sortedEntries(effMenus()).map(m => m.id).filter(m => m !== id);
  list.splice(list.indexOf(targetId) + (side === 'after' ? 1 : 0), 0, id);
  const upd = {};
  list.forEach((mid, k) => { if ((effMenus()[mid] || {}).order !== k + 1 || mid === id) upd[`menus/${mid}`] = { order: k + 1, at: TS }; });
  db.ref(P('live/orderEdits')).update(upd)
    .then(() => toast('차시 순서를 바꿨어요. 시트에도 곧 반영돼요.'))
    .catch(e => toast('바꾸지 못했어요: ' + e.code));
}

function renderNow() {
  if (!isTeacher()) return;
  const st = T.state;
  let html = '<div class="m">📡 지금 학생 화면</div><div class="t">해제됨 · 선생님을 기다려요</div>';
  if (st.activeType === 'item' && T.items[st.activeId]) {
    const it = effItems()[st.activeId];
    const seq = sequence(), idx = seq.findIndex(i => i.id === st.activeId);
    html = `<div class="m">📡 지금 학생 화면 · ${idx >= 0 ? `${idx + 1} / ${seq.length} · ` : ''}${TYPE_LABEL[it.type] || ''}</div><div class="t">${esc(it.icon || '⭐')} ${esc(it.name)}</div>`;
  } else if (st.activeType === 'push' && T.pushed[st.activeId]) {
    const p = T.pushed[st.activeId];
    html = `<div class="m">📡 지금 학생 화면 · 바로 공유 · ${TYPE_LABEL[p.type] || ''}</div><div class="t">⚡ ${esc(p.name)}</div>`;
  }
  $('nowCard').innerHTML = html;
}

function setActive(type, id) {
  if (!isTeacher()) return;
  db.ref(P('live/state')).update({ activeType: id ? type : 'none', activeId: id || '', updatedAt: TS })
    .catch(e => toast('바꾸지 못했어요: ' + e.code));
}
function clearActive() { setActive('none', ''); }
function move(step) {
  if (!isTeacher()) return;
  const seq = sequence();
  if (!seq.length) return;
  const idx = T.state.activeType === 'item' ? seq.findIndex(i => i.id === T.state.activeId) : -1;
  const next = idx < 0 ? (step > 0 ? 0 : seq.length - 1) : idx + step;
  if (next < 0 || next >= seq.length) { toast(step > 0 ? '마지막 활동이에요.' : '첫 번째 활동이에요.'); return; }
  setActive('item', seq[next].id);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeQr(); closeLogout(); return; }
  if (!isTeacher() || $('viewDash').classList.contains('hidden')) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const fwd = ['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key), back = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key);
  if (fwd || back) {
    e.preventDefault();
    if (T.focus.on) focusStep(fwd ? 1 : -1); // 집중 모드에서는 슬라이드 넘기기
    else move(fwd ? 1 : -1);
  }
  else if (['b', 'B', 'ㅠ', '.'].includes(e.key)) { e.preventDefault(); toggleBlackout(); } // 발표 리모컨의 '화면 끄기' 버튼도 보통 B나 . 키
});

// ----- 수업 옵션 -----
function renderBlackout() {
  const on = T.state.blackout === true;
  $('blackBtn').classList.toggle('on', on);
  $('blackBtn').textContent = on ? '🔆 학생 화면 다시 켜기' : '⬛ 학생 화면 끄기 (주목)';
  $('blackBtn').classList.toggle('hidden', !isTeacher());
  $('blackBanner').classList.toggle('hidden', !on);
}
function toggleBlackout() {
  if (!isTeacher()) return;
  const next = !(T.state.blackout === true);
  db.ref(P('live/state')).update({ blackout: next, updatedAt: TS })
    .then(() => toast(next ? '⬛ 학생 화면을 껐어요. 설명이 끝나면 다시 켜 주세요.' : '🔆 학생 화면을 다시 켰어요.'))
    .catch(e => toast('바꾸지 못했어요: ' + e.code));
}

function ttsValue() { return T.state.tts !== undefined ? T.state.tts === true : T.config.tts === true; }
function renderToggles() {
  renderBlackout();
  const on = T.state.showMenu === true;
  $('menuToggle').textContent = on ? 'ON' : 'OFF';
  $('menuToggle').classList.toggle('on', on);
  const tts = ttsValue();
  $('ttsToggle').textContent = tts ? 'ON' : 'OFF';
  $('ttsToggle').classList.toggle('on', tts);
}
function toggleTts() {
  if (!isTeacher()) return;
  const next = !ttsValue();
  db.ref(P('live/state')).update({ tts: next, updatedAt: TS })
    .then(() => toast(next ? '🔊 음성 읽어주기를 켰어요.' : '🔇 음성 읽어주기를 껐어요.'));
}

// ----- 집중 모드 -----
const focusRef = () => db.ref(P('live/focus'));
function guideItems() { return sequence().filter(i => i.type === 'guide'); }
function focusItem() {
  const id = T.focus.on ? (T.focus.itemId || '') : $('focusItem').value;
  return id && T.items[id] ? Object.assign({ id }, T.items[id]) : null;
}
function renderFocus() {
  if (!isTeacher()) return;
  const sel = $('focusItem');
  const guides = guideItems();
  const current = T.focus.on ? (T.focus.itemId || '') : (sel.value || (T.state.activeType === 'item' && T.items[T.state.activeId] && T.items[T.state.activeId].type === 'guide' ? T.state.activeId : ''));
  sel.innerHTML = '<option value="">슬라이드 없이 (안내 문구만)</option>' + guides.map(g => {
    const n = focusImages(g).length;
    return `<option value="${esc(g.id)}">${esc(g.icon || '🪜')} ${esc(g.name)} (${n ? n + '장' : '그림 없음'})</option>`;
  }).join('');
  sel.value = guides.some(g => g.id === current) ? current : '';
  if (T.focus.on && document.activeElement !== $('focusMsg')) $('focusMsg').value = T.focus.message || '';

  const on = T.focus.on === true;
  $('focusBtn').textContent = on ? '■ 집중 모드 끄기' : '👀 집중 모드 켜기';
  $('focusBtn').classList.toggle('btn-primary', !on);
  $('focusBtn').classList.toggle('btn-dark', on);
  $('focusBanner').classList.toggle('hidden', !on);
  const count = focusImages(focusItem()).length;
  const r = { count, index: Math.max(0, Math.min(Number(T.focus.slideIndex) || 0, count - 1)) };
  $('focusPrev').title = on && count ? `${r.index + 1} / ${count}` : '';
  $('focusPrev').disabled = !on || r.index <= 0;
  $('focusNext').disabled = !on || r.index >= r.count - 1;
}
function toggleFocus() { if (T.focus.on) stopFocus(); else startFocus(); }
function startFocus() {
  if (!isTeacher()) return;
  focusRef().set({ on: true, itemId: $('focusItem').value || '', slideIndex: 0, message: $('focusMsg').value.trim() || FOCUS_DEFAULT_MSG, updatedAt: TS })
    .then(() => toast('👀 집중 모드를 켰어요.'))
    .catch(e => toast('켜지 못했어요: ' + e.code));
}
function stopFocus() {
  if (!isTeacher()) return;
  focusRef().update({ on: false, updatedAt: TS }).then(() => toast('집중 모드를 껐어요.'));
}
function focusStep(d) {
  if (!isTeacher() || !T.focus.on) return;
  const n = focusImages(focusItem()).length;
  if (!n) return;
  const next = Math.max(0, Math.min(n - 1, (Number(T.focus.slideIndex) || 0) + d));
  if (next === (Number(T.focus.slideIndex) || 0)) { toast(d > 0 ? '마지막 장이에요.' : '첫 장이에요.'); return; }
  focusRef().update({ slideIndex: next, updatedAt: TS });
}
function onFocusItemChange() {
  if (T.focus.on) focusRef().update({ itemId: $('focusItem').value || '', slideIndex: 0, updatedAt: TS });
  else renderFocus();
}
function onFocusMsgChange() {
  if (T.focus.on) focusRef().update({ message: $('focusMsg').value.trim() || FOCUS_DEFAULT_MSG, updatedAt: TS });
  else renderFocus();
}
function toggleMenu() {
  if (!isTeacher()) return;
  db.ref(P('live/state')).update({ showMenu: !(T.state.showMenu === true), updatedAt: TS });
}

// ----- 즉석 보내기 -----
function renderPushForm() {
  const isPrompt = $('pushType').value === 'prompt';
  $('pushUrlBox').classList.toggle('hidden', isPrompt);
  $('pushPromptBox').classList.toggle('hidden', !isPrompt);
}
function sendPush() {
  if (!isTeacher()) return;
  const type = $('pushType').value;
  const name = $('pushTitle').value.trim();
  const url = safeUrl($('pushUrl').value);
  const prompt = $('pushPrompt').value.trim();
  if (!name) { toast('제목을 넣어 주세요.'); return; }
  if (type === 'link' && !url) { toast('https:// 로 시작하는 주소를 넣어 주세요.'); return; }
  if (type === 'prompt' && !prompt) { toast('복사할 문장을 넣어 주세요.'); return; }
  const ref = db.ref(P('live/pushed')).push();
  ref.set({ name, type, url: type === 'link' ? url : '', prompt: type === 'prompt' ? prompt : '', createdAt: TS })
    .then(() => {
      setActive('push', ref.key);
      $('pushTitle').value = ''; $('pushUrl').value = ''; $('pushPrompt').value = '';
      toast('⚡ 학생 화면에 공유했어요.');
    })
    .catch(e => toast('보내지 못했어요: ' + e.code));
}
function rememberShare() { try { localStorage.setItem('tt_share_open', $('sharePanel').open ? '1' : '0'); } catch (e) {} }
function restoreShare() { try { $('sharePanel').open = localStorage.getItem('tt_share_open') === '1'; } catch (e) {} }
function renderPushList() {
  const list = Object.entries(T.pushed || {}).map(([id, v]) => Object.assign({ id }, v)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  $('shareCount').textContent = list.length ? `공유한 것 ${list.length}개` : '';
  $('pushList').innerHTML = list.map(p => `<div class="row" style="justify-content:space-between;border-top:1px solid #E2E8F0;padding-top:6px;margin-top:6px">
      <span>⚡ ${esc(p.name)} <span class="muted">${TYPE_LABEL[p.type] || ''}</span></span>
      <span class="row"><button class="btn" onclick="setActive('push','${esc(p.id)}')">다시 띄우기</button>
      <button class="btn btn-danger" onclick="deletePush('${esc(p.id)}')">삭제</button></span></div>`).join('');
}
function deletePush(id) {
  if (!isTeacher()) return;
  if (T.state.activeType === 'push' && T.state.activeId === id) clearActive();
  db.ref(P('live/pushed/' + id)).remove();
}

// ----- 타이머 -----
const timerRef = () => db.ref(P('live/timer'));
function renderTimer() {
  if (!isTeacher()) return;
  renderPie($('tTimer'), T.timer, 52);
  const st = (T.timer || {}).status;
  $('pauseBtn').textContent = st === 'running' ? '⏸ 멈춤' : '▶ 시작';
}
function startTimer(sec) {
  if (!isTeacher()) return;
  timerRef().set({ status: 'running', durationSec: sec, remainingSec: sec, endTime: serverNow() + sec * 1000 });
}
function startCustom() {
  const m = parseInt($('customMin').value, 10);
  if (!m || m < 1) { toast('몇 분인지 넣어 주세요.'); return; }
  startTimer(Math.min(m, 120) * 60);
}
function togglePause() {
  if (!isTeacher()) return;
  const t = T.timer || {}, now = serverNow();
  if (t.status === 'running') {
    timerRef().update({ status: 'paused', remainingSec: Math.max(0, Math.ceil((t.endTime - now) / 1000)), endTime: 0 });
  } else if ((t.status === 'paused' || t.status === 'idle') && (t.remainingSec || 0) > 0) {
    timerRef().update({ status: 'running', durationSec: t.durationSec || t.remainingSec, endTime: now + t.remainingSec * 1000 });
  } else {
    startTimer(t.durationSec || 300);
  }
}
function adjustTimer(delta) {
  if (!isTeacher()) return;
  const t = T.timer || {}, now = serverNow();
  if (t.status === 'running') {
    const rem = Math.max(0, Math.ceil((t.endTime - now) / 1000) + delta);
    timerRef().update({ durationSec: Math.max(t.durationSec || 60, rem), remainingSec: rem, endTime: now + rem * 1000 });
  } else {
    const rem = Math.max(0, (t.remainingSec || 0) + delta);
    timerRef().update({ status: t.status || 'idle', remainingSec: rem, durationSec: Math.max(rem, 60) });
  }
}
function resetTimer() {
  if (!isTeacher()) return;
  const d = (T.timer || {}).durationSec || 300;
  timerRef().set({ status: 'idle', durationSec: d, remainingSec: d, endTime: 0 });
}

// ----- 학생 현황과 요청 처리 -----
function onlineSids() {
  const set = new Set();
  Object.values(T.sessions || {}).forEach(s => { if (s && s.online && s.sid) set.add(s.sid); });
  return set;
}
function ago(ms) {
  if (!ms) return '';
  const sec = Math.max(0, Math.floor((serverNow() - ms) / 1000));
  return sec < 60 ? `${sec}초 전` : `${Math.floor(sec / 60)}분 ${sec % 60}초 전`;
}
const REQ_STATUS_TEXT = { sent: '새 요청', seen: '봤어요', coming: '가는 중', solved: '해결됨' };

function renderStudents() {
  if ($('viewDash').classList.contains('hidden')) return;
  const open = Object.values(T.requests || {}).filter(r => r && r.status !== 'solved').length;
  $('reqCount').textContent = open ? `요청 ${open}건` : '';
  const online = onlineSids();
  const list = sortedEntries(T.students);
  $('onlineCount').textContent = list.filter(s => online.has(s.id)).length;
  $('totalCount').textContent = list.length;
  // 요청이 있는 학생을 앞으로
  list.sort((a, b) => (T.requests[b.id] ? 1 : 0) - (T.requests[a.id] ? 1 : 0));
  $('stuPanel').innerHTML = list.map(st => {
    const on = online.has(st.id);
    const r = T.requests[st.id];
    let req = '';
    if (r && REQUEST_TYPES[r.type]) {
      const def = REQUEST_TYPES[r.type];
      const btns = [];
      if (r.status === 'sent') btns.push(`<button class="btn" onclick="setReq('${esc(st.id)}','seen')">👀 봤어요</button>`);
      if (r.status === 'sent' || r.status === 'seen') btns.push(`<button class="btn" onclick="setReq('${esc(st.id)}','coming')">🏃 가는 중</button>`);
      if (r.status !== 'solved') btns.push(`<button class="btn btn-primary" onclick="solveReq('${esc(st.id)}')">✅ 해결</button>`);
      req = `<div class="t-req req-${def.cls}">
        <div class="what">${def.icon} ${esc(requestLabel(T.config, r.type))}</div>
        <div class="meta">${REQ_STATUS_TEXT[r.status] || ''} · ${ago(r.sentAt)}${r.handler ? ' · ' + esc(r.handler) : ''}</div>
        <div class="row">${btns.join('')}</div></div>`;
    }
    return `<div class="t-stu ${on ? '' : 'offline'} ${r ? 'has-req' : ''}">
      <div class="top"><span class="emo">${esc(st.icon || '🙂')}</span><span class="nick">${esc(st.nick || st.id)}</span>
      <span class="conn-dot ${on ? 'on' : ''}" title="${on ? '접속 중' : '미접속'}"></span></div>
      ${on ? '' : '<div class="off">미접속</div>'}${req}</div>`;
  }).join('') || '<p class="muted">학생명단 시트가 비어 있어요.</p>';
}
setInterval(() => { if (Object.keys(T.requests || {}).length) renderStudents(); renderTimer(); if (isTeacher() && (T.timer || {}).status === 'running') renderFocus(); }, 1000);

function setReq(sid, status) {
  db.ref(P('requests/' + sid)).update({ status, handler: T.name, updatedAt: TS })
    .catch(e => toast('바꾸지 못했어요: ' + e.code));
}
async function solveReq(sid) {
  const r = T.requests[sid];
  if (!r) return;
  const st = T.students[sid] || {};
  try {
    await db.ref(P('logs')).push({
      sid, nick: st.nick || '', type: r.type, sentAt: r.sentAt || null,
      seenBy: T.name, solvedAt: TS
    });
    await db.ref(P('requests/' + sid)).update({ status: 'solved', handler: T.name, updatedAt: TS });
    // 학생 화면에 "해결했어요"가 잠깐 보인 뒤 지워짐 (학생이 먼저 지울 수도 있음)
    setTimeout(() => {
      const cur = T.requests[sid];
      if (cur && cur.status === 'solved') db.ref(P('requests/' + sid)).remove().catch(() => {});
    }, 5000);
  } catch (e) {
    toast('처리하지 못했어요: ' + e.code);
  }
}
function notifyNewRequests() {
  let fresh = 0;
  Object.entries(T.requests || {}).forEach(([sid, r]) => {
    if (!r || r.status !== 'sent') return;
    const key = sid + ':' + r.sentAt;
    if (!T.knownSent.has(key)) {
      T.knownSent.add(key);
      if (!T.firstReq) fresh++;
    }
  });
  T.firstReq = false;
  if (fresh) { playNotes([880, 1174.66], 0.12); toast('🙋 새 요청이 왔어요'); }
}

// ----- 모든 학생 로그아웃 -----
function openLogout() { if (isTeacher()) $('logoutModal').classList.remove('hidden'); }
function closeLogout() { $('logoutModal').classList.add('hidden'); }
async function logoutAll(mode) {
  if (!isTeacher()) return;
  closeLogout();
  const online = onlineSids().size;
  try {
    // 남은 도움 요청 지우기 (학생별 경로를 한 번에)
    const clear = {};
    Object.keys(T.requests || {}).forEach(sid => { clear[sid] = null; });
    if (Object.keys(clear).length) await db.ref(P('requests')).update(clear);
    await db.ref(P('live/state')).update({ logout: { at: TS, mode }, updatedAt: TS });
    toast(mode === 'class'
      ? `🚪 모든 학생을 반에서 내보냈어요. (접속 중 ${online}대)`
      : `🚪 모든 학생을 카드 고르기 화면으로 보냈어요. (접속 중 ${online}대)`);
  } catch (e) {
    toast('로그아웃하지 못했어요: ' + (e.code || e.message));
  }
}

// ----- 학생 화면 미리보기: 실제 학생 화면(index.html)을 그대로 띄워 축소해서 보여 줌 -----
const PREVIEW_W = 1024, PREVIEW_H = 768;
let previewRO = null;
function setupPreview() {
  const frame = $('previewFrame');
  const u = new URL('index.html', location.href);
  u.search = '?c=' + encodeURIComponent(T.classId) + '&preview=1';
  if (frame.dataset.src !== u.toString()) { frame.dataset.src = u.toString(); frame.src = u.toString(); }
  if (!previewRO) {
    previewRO = new ResizeObserver(fitPreview);
    previewRO.observe($('previewBox'));
  }
  fitPreview();
}
function fitPreview() {
  const box = $('previewBox'), frame = $('previewFrame');
  const W = box.clientWidth, H = box.clientHeight;
  if (!W || !H) return;
  const s = Math.min(W / PREVIEW_W, H / PREVIEW_H);
  frame.style.transform = `translate(${(W - PREVIEW_W * s) / 2}px, ${(H - PREVIEW_H * s) / 2}px) scale(${s})`;
}

// ----- 소리 -----
function renderSoundBtn() { $('soundBtn').textContent = soundOn ? '🔔 알림음 켬' : '🔕 알림음 끔'; }
function toggleSound() { setSound(!soundOn); renderSoundBtn(); if (soundOn) playNotes([523.25, 659.25], 0.12); }

// ----- QR -----
function studentUrl() {
  const u = new URL('index.html', location.href);
  u.search = '?c=' + encodeURIComponent(T.classId);
  return u.toString();
}
function entryCode() { const m = T.classId.match(/-(\d{4})$/); return m ? m[1] : '—'; }
function renderQr() {
  const url = studentUrl();
  $('qrSmall').innerHTML = '';
  if (window.QRCode) new QRCode($('qrSmall'), { text: url, width: 116, height: 116, correctLevel: QRCode.CorrectLevel.M });
  else $('qrSmall').textContent = 'QR 라이브러리를 불러오지 못했어요.';
  $('studentUrl').textContent = url;
  $('entryCode').textContent = entryCode();
}
function openQr() {
  const size = Math.floor(Math.min(window.innerHeight * 0.75, window.innerWidth * 0.85) - 48);
  $('qrBig').innerHTML = '';
  if (window.QRCode) new QRCode($('qrBig'), { text: studentUrl(), width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
  $('qrClassName').textContent = T.config.className || '다함께 톡톡 클래스';
  $('qrEntryCode').textContent = entryCode();
  $('qrOverlay').classList.remove('hidden');
}
function closeQr() { $('qrOverlay').classList.add('hidden'); }
async function copyUrl() { toast((await copyText(studentUrl())) ? '📋 주소를 복사했어요.' : '복사하지 못했어요.'); }

watchConnection($('connDot'));
