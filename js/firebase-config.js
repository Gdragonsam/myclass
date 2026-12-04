// ===== Firebase 프로젝트 설정 =====
// Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹)에서 복사한 값을 그대로 붙여넣으세요.
const FIREBASE_CONFIG = {
  apiKey: "여기에_apiKey",
  authDomain: "프로젝트ID.firebaseapp.com",
  databaseURL: "https://프로젝트ID-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "프로젝트ID",
  appId: "여기에_appId"
};

// 설정 시트의 '학급키'와 반드시 같아야 합니다.
// 학생이 QR 없이 주소만 열면 [학급키-입장코드 4자리]로 학급을 찾습니다.
const CLASS_KEY = 'tokclass';
