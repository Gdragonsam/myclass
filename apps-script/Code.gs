/**
 * 다함께 톡톡 클래스 · 시트 ↔ Firebase 동기화 (1단계)
 *
 * - 시트(설정·상단메뉴·하위목록·학생명단)를 고치면 Firebase content/ 에 바로 덮어씁니다.
 * - Firebase logs/ 에 쌓인 요청 기록을 5분마다 수업로그 시트로 옮깁니다.
 * - Firebase 접근은 시트 소유자의 OAuth 토큰으로 합니다. (소유자 계정을 Firebase 프로젝트 구성원으로 추가해야 함)
 */

const SHEETS = {
  settings: '설정',
  menus: '상단메뉴',
  items: '하위목록',
  students: '학생명단',
  logs: '수업로그',
  gallery: '전시회'
};
const SYNC_SHEETS = [SHEETS.settings, SHEETS.menus, SHEETS.items, SHEETS.students];
const TZ = 'Asia/Seoul';

// ===== 시트 메뉴 =====
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📡 톡톡 클래스')
    .addItem('🔄 전체 다시 보내기', 'syncAllFromMenu')
    .addItem('📥 수업 로그 지금 가져오기', 'pullFromFirebase')
    .addItem('📱 학생 접속 주소·학급코드 보기', 'showClassInfo')
    .addSeparator()
    .addItem('🚪 모든 학생 로그아웃 (카드 고르기 화면으로)', 'logoutAllPick')
    .addItem('🚪 모든 학생 로그아웃 (입장코드 화면으로)', 'logoutAllClass')
    .addItem('🧹 지금 학급 말고 예전 학급 지우기', 'cleanupOldClasses')
    .addSeparator()
    .addItem('🔧 자동 반영 점검·복구', 'checkAndRepair')
    .addItem('⚙️ 처음 설정하기 (시트·트리거 만들기)', 'setupInitialSheets')
    .addToUi();
}

// ===== 처음 설정 =====
function setupInitialSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  ensureSheet_(ss, SHEETS.settings, ['항목키', '값', '설명'], defaultSettings_());
  ensureSheet_(ss, SHEETS.menus, ['메뉴ID', '메뉴명', '아이콘', '표시순서', '사용여부'], defaultMenus_());
  ensureSheet_(ss, SHEETS.items,
    ['버튼ID', '상위메뉴ID', '유형(링크/프롬프트/가이드)', '버튼명', 'URL', '복사용프롬프트', '아이콘', '안내문구', '시각자료(이미지URL, 여러 장은 줄바꿈)', '주의팁', '표시순서', '사용여부'],
    defaultItems_());
  ensureSheet_(ss, SHEETS.students, ['학생ID', '실명(시트에만 보관)', '별명(화면 표시)', '아이콘(이모지)', '실습ID', '실습PW', '소리끄기(기본)'], defaultStudents_());
  ensureSheet_(ss, SHEETS.logs, ['기록시각', '학생ID', '별명', '요청유형', '처리자', '보낸시각', '해결시각', '걸린시간(분)'], []);
  ensureSheet_(ss, SHEETS.gallery, ['작품ID', '학생ID', '작품제목', '작품URL', '표지이미지URL', '칭찬스티커수', '칭찬문장집계'], []);

  installTriggers_();

  const url = getSetting_('FirebaseURL');
  if (!url) {
    SpreadsheetApp.getUi().alert('시트를 만들었어요.\n\n[설정] 시트의 FirebaseURL 값을 넣은 뒤\n메뉴 「📡 톡톡 클래스 → 🔄 전체 다시 보내기」를 눌러 주세요.');
    return;
  }
  syncAllFromMenu();
}

function ensureSheet_(ss, name, headers, rows) {
  let sh = ss.getSheetByName(name);
  if (sh) return sh; // 이미 있으면 건드리지 않음
  sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#EEF2FF');
  sh.setFrozenRows(1);
  if (rows.length) {
    // 입장코드처럼 0으로 시작하는 숫자가 사라지지 않게 텍스트로
    sh.getRange(2, 1, rows.length, headers.length).setNumberFormat('@').setValues(rows);
  }
  sh.autoResizeColumns(1, headers.length);
  return sh;
}

function installTriggers_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const names = ['syncOnEdit', 'syncOnChange', 'pullFromFirebase', 'autoSyncIfChanged'];
  ScriptApp.getProjectTriggers().forEach(t => { if (names.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  // 단순 onEdit는 외부 주소 호출이 막혀 있어서 설치형 트리거로 만듭니다.
  ScriptApp.newTrigger('syncOnEdit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('syncOnChange').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('pullFromFirebase').timeBased().everyMinutes(5).create();
  // 안전망: 1분마다 시트 내용이 바뀌었는지 보고, 바뀌었으면 앱에 보냄
  ScriptApp.newTrigger('autoSyncIfChanged').timeBased().everyMinutes(1).create();
}

// ===== 기본 데이터 =====
function defaultSettings_() {
  const code = String(Math.floor(1000 + Math.random() * 9000));
  return [
    ['학급명', '다함께 톡톡 클래스', '학생·교사 화면 맨 위에 보이는 이름'],
    ['학급키', 'myclass', '영문·숫자·밑줄(_)만, 하이픈 불가. firebase-config.js의 CLASS_KEY와 같아야 함'],
    ['입장코드', code, '숫자 4자리. 바꾸면 QR도 바뀜 (전체 다시 보내기 필요)'],
    ['FirebaseURL', '', '예: https://프로젝트ID-default-rtdb.asia-southeast1.firebasedatabase.app'],
    ['학생메뉴표시', 'OFF', '처음 시작할 때 학생 메뉴 표시 여부 (수업 중에는 교사 화면에서 바꿈)'],
    ['상태버튼명_도움', '도와주세요', '하단 노란 버튼'],
    ['상태버튼명_완료', '다 했어요', '하단 초록 버튼'],
    ['상태버튼명_휴식', '쉬고 싶어요', '하단 파란 버튼'],
    ['상태버튼명_기기', '기기가 안 돼요', '하단 주황 버튼'],
    ['전시회메뉴명', '우리 반 전시회', '4단계에서 사용'],
    ['TTS사용여부', 'OFF', '2단계에서 사용']
  ];
}

function defaultMenus_() {
  return [
    ['M01', '1~2차시 AI 탐험', '🧭', '1', 'ON'],
    ['M02', '3차시 마음 그리기', '🎨', '2', 'ON'],
    ['M03', '4~5차시 마음 시화', '🌈', '3', 'ON'],
    ['M04', '6~7차시 이야기 구상', '💭', '4', 'ON'],
    ['M05', '8~11차시 그림책 제작', '📖', '5', 'ON'],
    ['M06', '12차시 북 콘서트', '🎤', '6', 'ON']
  ];
}

function defaultItems_() {
  // [버튼ID, 상위메뉴ID, 유형, 버튼명, URL, 복사용프롬프트, 아이콘, 안내문구, 시각자료, 주의팁, 표시순서, 사용여부]
  // URL이 비어 있는 항목은 실제 주소를 넣어 주세요.
  return [
    ['I0101', 'M01', '가이드', '크롬 로그인', '', '', '🔑', '선생님과 함께 로그인해요', '', '비밀번호는 친구에게 보여 주지 않아요', '1', 'ON'],
    ['I0102', 'M01', '링크', '예시 영상 보기', '', '', '🎬', '단군신화 이야기와 AI 노래를 들어요', '', '', '2', 'ON'],
    ['I0103', 'M01', '링크', 'Gemini 열기', 'https://gemini.google.com', '', '✨', 'AI 친구와 이야기해요', '', '', '3', 'ON'],
    ['I0104', 'M01', '프롬프트', '스무고개 주문', 'https://gemini.google.com',
      '나는 초등학생이야. 동물 하나를 생각하고 나와 스무고개 놀이를 해 줘. 한 번에 질문 하나씩, 쉬운 말로 해 줘.',
      '❓', '주문을 복사해서 Gemini에 붙여 넣어요', '', '', '4', 'ON'],
    ['I0105', 'M01', '링크', 'Say What You See', '', '', '👀', '그림을 보고 말로 설명해요', '', '영어로 써야 해요. 번역기를 함께 써요', '5', 'ON'],
    ['I0106', 'M01', '링크', '파파고 번역기', 'https://papago.naver.com', '', '🦜', '한국어를 영어로 바꿔요', '', '', '6', 'ON'],
    ['I0107', 'M01', '링크', '구글 번역기', 'https://translate.google.com', '', '🌐', '한국어를 영어로 바꿔요', '', '', '7', 'ON'],
    ['I0108', 'M01', '링크', '패들렛', 'https://padlet.com', '', '📌', '내 생각을 붙여요', '', '', '8', 'ON'],

    ['I0201', 'M02', '링크', 'AutoDraw', 'https://www.autodraw.com', '', '✏️', '그리면 AI가 그림을 도와줘요', '', '', '1', 'ON'],
    ['I0202', 'M02', '가이드', 'AutoDraw 따라 하기', 'https://www.autodraw.com', '', '🪜', '한 단계씩 따라 해요', '', '', '2', 'ON'],
    ['I0203', 'M02', '링크', '그림일기 공유 보드', '', '', '🖼️', '내 그림을 친구들과 나눠요', '', '', '3', 'ON'],

    ['I0301', 'M03', '링크', '부웅 퀴즈', '', '', '🚗', '퀴즈를 풀어요', '', '', '1', 'ON'],
    ['I0302', 'M03', '링크', 'Gemini 열기', 'https://gemini.google.com', '', '✨', 'AI 친구와 시를 써요', '', '', '2', 'ON'],
    ['I0303', 'M03', '프롬프트', '동시 주문', 'https://gemini.google.com',
      '우리 반 친구와 함께 노는 날에 대한 짧고 따뜻한 동시를 4줄로 써 줘. 초등학생이 읽기 쉬운 말로 써 줘.',
      '📝', '주문을 복사해서 붙여 넣어요', '', '', '3', 'ON'],
    ['I0304', 'M03', '프롬프트', '수채화 그림 주문', 'https://gemini.google.com',
      '따뜻한 수채화 그림을 그려 줘. 웃고 있는 아이와 강아지가 꽃밭을 걷는 모습, 밝은 색, 부드러운 느낌.',
      '🖌️', '주문을 복사해서 붙여 넣어요', '', '무서운 말, 친구를 놀리는 말, 유명한 캐릭터 이름은 쓰지 않아요', '4', 'ON'],

    ['I0401', 'M04', '링크', '캔바 열기', 'https://www.canva.com', '', '🧩', '캐릭터를 만들어요', '', '', '1', 'ON'],
    ['I0402', 'M04', '가이드', '감정의 시간여행 규칙', '', '', '🎲', '보드게임 규칙을 그림으로 봐요', '', '', '2', 'ON'],
    ['I0403', 'M04', '프롬프트', '동화책 개요 주문', 'https://gemini.google.com',
      '주인공은 마음이 따뜻한 아이야. 친구를 도와주는 이야기를 12페이지 그림책으로 만들려고 해. 한 페이지에 한두 문장씩, 쉬운 말로 개요를 써 줘.',
      '📚', '주문을 복사해서 붙여 넣어요', '', '', '3', 'ON'],

    ['I0501', 'M05', '링크', '그림책 템플릿', '', '', '📗', '캔바 그림책 틀을 열어요', '', '', '1', 'ON'],
    ['I0502', 'M05', '가이드', '표지·캐릭터·말풍선', '', '', '🪜', '한 단계씩 따라 해요', '', '', '2', 'ON'],
    ['I0503', 'M05', '가이드', 'Magic Write·Magic Media', '', '', '🪄', '캔바 AI 도구 쓰는 법', '', '', '3', 'ON'],
    ['I0504', 'M05', '링크', 'SUNO 노래 만들기', 'https://suno.com', '', '🎵', '그림책 노래를 만들어요', '', '', '4', 'ON'],

    ['I0601', 'M06', '링크', '우리 반 전시회', '', '', '🖼️', '친구들의 그림책을 봐요', '', '', '1', 'ON'],
    ['I0602', 'M06', '가이드', '칭찬 남기기', '', '', '💌', '친구 작품에 칭찬을 골라요', '', '', '2', 'ON']
  ];
}

function defaultStudents_() {
  return [
    ['S01', '', '해님', '🌞', '', '', 'OFF'],
    ['S02', '', '토끼', '🐰', '', '', 'OFF'],
    ['S03', '', '고래', '🐳', '', '', 'OFF'],
    ['S04', '', '별님', '⭐', '', '', 'OFF']
  ];
}

// ===== 설정 읽기 =====
function readSettings_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.settings);
  const map = {};
  if (!sh) return map;
  const vals = sh.getDataRange().getValues();
  for (let i = 1; i < vals.length; i++) {
    const k = String(vals[i][0] || '').trim();
    if (k) map[k] = vals[i][1];
  }
  return map;
}
function getSetting_(key) { const v = readSettings_()[key]; return v === undefined || v === null ? '' : String(v).trim(); }

function classId_(s) {
  s = s || readSettings_();
  const key = String(s['학급키'] || 'myclass').trim().replace(/[^A-Za-z0-9_]/g, '');
  const code = String(s['입장코드'] || '').trim().replace(/\D/g, '').padStart(4, '0').slice(-4);
  if (!key) throw new Error('설정 시트의 학급키를 영문·숫자로 넣어 주세요.');
  return key + '-' + code;
}

function isOn_(v, def) {
  if (v === true) return true;
  if (v === false) return false;
  const t = String(v === undefined || v === null ? '' : v).trim();
  if (!t) return def;
  return /^(on|o|y|yes|true|사용|켬|예)$/i.test(t);
}
// 표시순서가 비어 있거나 숫자가 아니면 시트의 줄 순서(아래일수록 뒤)를 씀
function orderOf_(v, rowIndex) {
  const n = Number(String(v === undefined || v === null ? '' : v).trim());
  return String(v || '').trim() !== '' && !isNaN(n) ? n : 1000 + rowIndex;
}
function key_(v) { return String(v || '').trim().replace(/[.#$\[\]\/]/g, '_'); }
const TYPE_MAP = { '링크': 'link', '프롬프트': 'prompt', '가이드': 'guide', link: 'link', prompt: 'prompt', guide: 'guide' };

// ===== 시트 → Firebase content 만들기 =====
function buildContent_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const s = readSettings_();
  const content = {
    config: {
      className: String(s['학급명'] || '다함께 톡톡 클래스'),
      labels: {
        help: String(s['상태버튼명_도움'] || '도와주세요'),
        done: String(s['상태버튼명_완료'] || '다 했어요'),
        rest: String(s['상태버튼명_휴식'] || '쉬고 싶어요'),
        device: String(s['상태버튼명_기기'] || '기기가 안 돼요')
      },
      galleryName: String(s['전시회메뉴명'] || '우리 반 전시회'),
      tts: isOn_(s['TTS사용여부'], false)
    },
    menus: {}, items: {}, students: {},
    version: Date.now()
  };

  rows_(ss, SHEETS.menus).forEach((r, i) => {
    const id = key_(r[0]);
    if (!id) return;
    content.menus[id] = { name: String(r[1] || id), icon: String(r[2] || ''), order: orderOf_(r[3], i), enabled: isOn_(r[4], true) };
  });

  rows_(ss, SHEETS.items).forEach((r, i) => {
    const id = key_(r[0]);
    if (!id) return;
    content.items[id] = {
      menuId: key_(r[1]),
      type: TYPE_MAP[String(r[2] || '').trim()] || 'link',
      name: String(r[3] || id),
      url: String(r[4] || '').trim(),
      prompt: String(r[5] || ''),
      icon: String(r[6] || ''),
      note: String(r[7] || ''),
      images: String(r[8] || '').split(/\r?\n/).map(x => x.trim()).filter(x => /^https?:\/\//i.test(x)),
      tip: String(r[9] || ''),
      order: orderOf_(r[10], i),
      enabled: isOn_(r[11], true)
    };
  });

  rows_(ss, SHEETS.students).forEach((r, i) => {
    const id = key_(r[0]);
    if (!id) return;
    // 실명(r[1])과 실습 계정(r[4], r[5])은 Firebase로 보내지 않습니다.
    content.students[id] = { nick: String(r[2] || ('학생' + (i + 1))), icon: String(r[3] || '🙂'), mute: isOn_(r[6], false), order: i + 1 };
  });

  return { content, settings: s };
}

function rows_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
}

// ===== 동기화 =====
function syncAll() {
  const built = buildContent_();
  const cid = classId_(built.settings);
  fb_('put', `classes/${cid}/content`, built.content);
  // 학급키·입장코드를 바꿨으면 예전 학급을 정리해서 반이 두 개로 늘지 않게 함
  const props = PropertiesService.getScriptProperties();
  const last = props.getProperty('LAST_CLASS_ID');
  if (last && last !== cid) {
    try { retireClass_(last); } catch (e) { console.error('예전 학급 정리 실패', e); }
  }
  props.setProperty('LAST_CLASS_ID', cid);
  props.setProperty('LAST_DIGEST', sheetDigest_());
  props.setProperty('LAST_SYNC_AT', String(Date.now()));
  // 수업 상태가 아직 없으면 기본값 만들기 (수업 중 상태는 덮어쓰지 않음)
  const state = fb_('get', `classes/${cid}/live/state`);
  if (!state) fb_('put', `classes/${cid}/live/state`, { activeType: 'none', activeId: '', showMenu: isOn_(built.settings['학생메뉴표시'], false) });
  return cid;
}

function syncAllFromMenu() {
  try {
    const cid = syncAll();
    SpreadsheetApp.getActiveSpreadsheet().toast(`학급코드 ${cid} 로 보냈어요.`, '📡 톡톡 클래스', 5);
  } catch (e) {
    SpreadsheetApp.getUi().alert('보내지 못했어요.\n\n' + e.message);
  }
}

function syncWithLock_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return;
  try {
    Utilities.sleep(300); // 연속 입력을 한 번에 모으기
    syncAll();
  } catch (e) {
    console.error(e);
    try { SpreadsheetApp.getActiveSpreadsheet().toast('앱에 반영하지 못했어요: ' + e.message, '⚠️ 톡톡 클래스', 8); } catch (ignore) {}
  } finally {
    lock.releaseLock();
  }
}

// 시트(설정·상단메뉴·하위목록·학생명단) 내용의 지문
function sheetDigest_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const text = SYNC_SHEETS.map(n => {
    const sh = ss.getSheetByName(n);
    return sh ? JSON.stringify(sh.getDataRange().getDisplayValues()) : '';
  }).join('§');
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8));
}

// 1분마다 실행: 마지막으로 보낸 뒤 시트가 바뀌었으면 보냄
function autoSyncIfChanged() {
  if (!getSetting_('FirebaseURL')) return;
  // 교사 화면에서 드래그로 바꾼 순서가 있으면 먼저 시트에 기록하고 보냄
  try { if (applyOrderEdits_()) return; } catch (e) { console.error('순서 반영 실패', e); }
  const last = PropertiesService.getScriptProperties().getProperty('LAST_DIGEST');
  if (last && last === sheetDigest_()) return;
  syncWithLock_();
}

// ===== 교사 화면 드래그 순서 → 시트 표시순서(·상위메뉴ID) =====
// live/orderEdits = { items: {버튼ID: {order, menuId, at}}, menus: {메뉴ID: {order, at}} }
function applyOrderEdits_() {
  const cid = classId_();
  const edits = fb_('get', `classes/${cid}/live/orderEdits`);
  if (!edits || (!edits.items && !edits.menus)) return false;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return false;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let changed = 0;
    const writeCol = (sheetName, map, orderCol, menuCol) => {
      const sh = ss.getSheetByName(sheetName);
      if (!sh || sh.getLastRow() < 2 || !map) return;
      const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => key_(r[0]));
      Object.keys(map).forEach(id => {
        const i = ids.indexOf(id);
        if (i < 0) return;
        const e = map[id] || {};
        if (e.order !== undefined) { sh.getRange(i + 2, orderCol).setValue(String(e.order)); changed++; }
        if (menuCol && e.menuId) sh.getRange(i + 2, menuCol).setValue(String(e.menuId));
      });
    };
    writeCol(SHEETS.items, edits.items, 11, 2);   // K열 표시순서, B열 상위메뉴ID
    writeCol(SHEETS.menus, edits.menus, 4, 0);    // D열 표시순서
    SpreadsheetApp.flush();
    syncAll();
    // 시트에 기록한 것만 지움 (그 사이 교사가 또 바꾼 것은 남겨 둠)
    const now = fb_('get', `classes/${cid}/live/orderEdits`) || {};
    const del = {};
    ['items', 'menus'].forEach(kind => {
      Object.keys(edits[kind] || {}).forEach(id => {
        const a = (edits[kind][id] || {}).at, b = ((now[kind] || {})[id] || {}).at;
        if (a === b) del[`${kind}/${id}`] = null;
      });
    });
    if (Object.keys(del).length) fb_('patch', `classes/${cid}/live/orderEdits`, del);
    return changed > 0;
  } finally {
    lock.releaseLock();
  }
}

// 설치형 onEdit: 셀을 고치면 실행
function syncOnEdit(e) {
  const name = e && e.range ? e.range.getSheet().getName() : '';
  if (SYNC_SHEETS.indexOf(name) < 0) return;
  syncWithLock_();
}

// 설치형 onChange: 행 삽입·삭제, 정렬 등 onEdit가 놓치는 변경
function syncOnChange(e) {
  const t = e && e.changeType;
  if (!t || t === 'EDIT') return; // 일반 수정은 syncOnEdit가 처리
  syncWithLock_();
}

// ===== Firebase → 수업로그 시트 =====
function pullFromFirebase() {
  let cid;
  try { cid = classId_(); } catch (e) { return; }
  if (!getSetting_('FirebaseURL')) return;
  pullLogsFor_(cid);
  cleanStaleSessions_(cid);
}

// 한 학급의 해결된 요청 기록을 수업로그 시트로 옮기고 Firebase에서 지움
function pullLogsFor_(cid) {
  const logs = fb_('get', `classes/${cid}/logs`);
  if (!logs) return;
  const labels = { help: '도움', done: '완료', rest: '휴식', device: '기기' };
  const fmtTime = ms => ms ? Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd HH:mm:ss') : '';
  const entries = Object.keys(logs).map(k => Object.assign({ _k: k }, logs[k])).sort((a, b) => (a.solvedAt || 0) - (b.solvedAt || 0));
  const rows = entries.map(l => [
    fmtTime(Date.now()), l.sid || '', l.nick || '', labels[l.type] || l.type || '', l.seenBy || '',
    fmtTime(l.sentAt), fmtTime(l.solvedAt),
    l.sentAt && l.solvedAt ? Math.round((l.solvedAt - l.sentAt) / 6000) / 10 : ''
  ]);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.logs);
  if (!sh) return;
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  // 옮긴 기록은 Firebase에서 지움
  const del = {};
  entries.forEach(l => { del[l._k] = null; });
  fb_('patch', `classes/${cid}/logs`, del);
}

// 꺼진 기기의 접속 기록(online:false)과 12시간 넘은 기록 지우기
function cleanStaleSessions_(cid) {
  const sessions = fb_('get', `classes/${cid}/sessions`);
  if (!sessions) return 0;
  const limit = Date.now() - 12 * 60 * 60 * 1000;
  const del = {};
  Object.keys(sessions).forEach(uid => {
    const x = sessions[uid] || {};
    if (!x.sid || x.online === false || (x.joinedAt && x.joinedAt < limit)) del[uid] = null;
  });
  const n = Object.keys(del).length;
  if (n) fb_('patch', `classes/${cid}/sessions`, del);
  return n;
}

// 예전 학급: 남은 로그는 시트로 옮기고, 학생 기기는 입장코드 화면으로 보낸 뒤 지움
function retireClass_(cid) {
  if (!cid) return;
  try { pullLogsFor_(cid); } catch (e) { console.error(e); }
  fb_('delete', `classes/${cid}`);
}

// ===== 모든 학생 로그아웃 (시트 메뉴에서도 가능) =====
function logoutAllPick() { logoutAll_('pick'); }
function logoutAllClass() { logoutAll_('class'); }
function logoutAll_(mode) {
  const ui = SpreadsheetApp.getUi();
  try {
    const cid = classId_();
    const label = mode === 'class' ? '입장코드 화면으로 (반에서 나가기)' : '카드 고르기 화면으로';
    if (ui.alert('🚪 모든 학생 로그아웃', `학급 ${cid} 의 모든 학생을 ${label} 보낼까요?\n남은 도움 요청과 접속 기록도 지워져요.`, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    fb_('delete', `classes/${cid}/requests`);
    fb_('patch', `classes/${cid}/live/state`, { logout: { at: { '.sv': 'timestamp' }, mode: mode } });
    fb_('delete', `classes/${cid}/sessions`);
    SpreadsheetApp.getActiveSpreadsheet().toast('모든 학생을 로그아웃했어요.', '🚪 톡톡 클래스', 5);
  } catch (e) {
    ui.alert('로그아웃하지 못했어요.\n\n' + e.message);
  }
}

// ===== 예전 학급 지우기: 지금 설정(학급키-입장코드)과 다른 학급을 모두 정리 =====
function cleanupOldClasses() {
  const ui = SpreadsheetApp.getUi();
  try {
    const cid = classId_();
    const all = fb_('get', 'classes', undefined, 'shallow=true') || {};
    const old = Object.keys(all).filter(k => k !== cid);
    if (!old.length) { ui.alert(`지금 학급(${cid}) 하나만 있어요. 지울 학급이 없어요.`); return; }
    const msg = `지금 학급: ${cid}\n\n아래 학급을 지울까요? 남은 수업 로그는 시트로 옮긴 뒤 지워요.\n그 학급에 들어가 있던 학생 기기는 입장코드 화면으로 돌아가요.\n\n- ${old.join('\n- ')}`;
    if (ui.alert('🧹 예전 학급 지우기', msg, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    old.forEach(retireClass_);
    PropertiesService.getScriptProperties().setProperty('LAST_CLASS_ID', cid);
    const n = cleanStaleSessions_(cid);
    ui.alert(`정리했어요.\n지운 학급: ${old.join(', ')}\n지금 학급의 꺼진 기기 기록 ${n}개도 지웠어요.`);
  } catch (e) {
    ui.alert('정리하지 못했어요.\n\n' + e.message);
  }
}

// ===== 자동 반영 점검·복구 =====
function checkAndRepair() {
  const ui = SpreadsheetApp.getUi();
  const lines = [];
  try {
    installTriggers_();
    const names = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
    lines.push('✅ 자동 반영 트리거 다시 설치: ' + names.join(', '));
    const cid = syncAll();
    const sent = fb_('get', `classes/${cid}/content/items`, undefined, 'shallow=true') || {};
    lines.push(`✅ 학급 ${cid} 로 지금 보냄 (하위 항목 ${Object.keys(sent).length}개)`);

    // 하위목록 점검
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const menuIds = rows_(ss, SHEETS.menus).map(r => key_(r[0])).filter(Boolean);
    const seen = {};
    const warn = [];
    rows_(ss, SHEETS.items).forEach((r, i) => {
      const row = i + 2, id = key_(r[0]);
      if (!id) { if (r.some(c => String(c).trim() !== '')) warn.push(`${row}행: 버튼ID가 비어 있어 앱에 안 나와요`); return; }
      if (seen[id]) warn.push(`${row}행 ${id}: 버튼ID가 ${seen[id]}행과 겹쳐요 (아래 줄이 위 줄을 덮어써요)`);
      seen[id] = row;
      const mid = key_(r[1]);
      if (menuIds.indexOf(mid) < 0) warn.push(`${row}행 ${id}: 상위메뉴ID "${r[1]}"가 상단메뉴 시트에 없어서 앱에 안 나와요`);
      if (!isOn_(r[11], true)) warn.push(`${row}행 ${id}: 사용여부가 "${r[11]}"라서 꺼져 있어요 (ON이면 보임)`);
      if (!String(r[3] || '').trim()) warn.push(`${row}행 ${id}: 버튼명이 비어 있어요`);
      if (String(r[10] || '').trim() === '') warn.push(`${row}행 ${id}: 표시순서가 비어 있어 시트 줄 순서대로 맨 뒤에 놓여요`);
    });
    lines.push(warn.length ? '\n⚠️ 하위목록에서 확인할 것\n- ' + warn.slice(0, 15).join('\n- ') + (warn.length > 15 ? `\n… 외 ${warn.length - 15}개` : '') : '✅ 하위목록 문제 없음');
    lines.push('\n이제 셀을 고치면 몇 초 안에, 늦어도 1분 안에 앱에 반영돼요.');
    ui.alert('🔧 자동 반영 점검 결과', lines.join('\n'), ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('🔧 자동 반영 점검', lines.join('\n') + '\n\n❌ 문제가 있어요: ' + e.message, ui.ButtonSet.OK);
  }
}

// ===== 안내 =====
function showClassInfo() {
  const cid = classId_();
  const s = readSettings_();
  SpreadsheetApp.getUi().alert(
    `학급코드: ${cid}\n입장코드(학생용 숫자): ${String(s['입장코드'] || '')}\n\n` +
    `학생 주소: https://(GitHub아이디).github.io/(저장소이름)/?c=${cid}\n` +
    `교사 주소: https://(GitHub아이디).github.io/(저장소이름)/teacher.html?c=${cid}\n\n` +
    `교사 화면에 로그인하면 QR이 자동으로 만들어져요.`);
}

// ===== Firebase REST =====
function fb_(method, path, body, query) {
  const base = getSetting_('FirebaseURL').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) throw new Error('설정 시트에 FirebaseURL(https://…)을 넣어 주세요.');
  const url = `${base}/${path}.json?access_token=${encodeURIComponent(ScriptApp.getOAuthToken())}${query ? '&' + query : ''}`;
  const opt = { method: method, contentType: 'application/json', muteHttpExceptions: true };
  if (body !== undefined) opt.payload = JSON.stringify(body);
  const res = UrlFetchApp.fetch(url, opt);
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code >= 300) {
    if (code === 401 || code === 403) throw new Error('Firebase 권한이 없어요. 시트 소유자 계정을 Firebase 프로젝트 구성원(편집자)으로 추가했는지 확인해 주세요. (' + code + ')');
    throw new Error('Firebase 오류 ' + code + ': ' + text.slice(0, 200));
  }
  return text ? JSON.parse(text) : null;
}
