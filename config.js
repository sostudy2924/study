// ===============================================================
//  설정 파일 — 이 파일만 고치면 돼요! (안내서.txt 2~4단계)
// ===============================================================

// 1) Firebase — 친구들 기록을 함께, 오래 저장하는 곳
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyARbV97vj0C5z6MeqNs1qtMkQ3ES2qgdQM",
  authDomain: "study-ccafe.firebaseapp.com",
  projectId: "study-ccafe",
  storageBucket: "study-ccafe.firebasestorage.app",
  messagingSenderId: "952582252514",
  appId: "1:952582252514:web:ecde4685752ffed5327bbb"
};

// 2) 디스코드 로그인 — 디스코드 개발자 페이지의 Application ID (숫자)
//    비워 두면 이름을 직접 입력하는 방식으로 동작
window.DISCORD_CLIENT_ID = "1576928944572203061";

// 3) 디스코드 알림 — 채널 웹후크 주소 (비워 두면 알림 없음)
window.DISCORD_WEBHOOK = "";

// 4) 사이트 이름, 기본 하루 목표(분)
window.SITE_NAME = "공부방";
window.DEFAULT_GOAL_MIN = 180;
