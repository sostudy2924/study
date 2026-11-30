// 공부방 — 출석 달력 + 공부 타이머 + 장기 기록 (GitHub Pages용, 서버 없이 동작)
// 사람 구분: 디스코드 로그인(디스코드 고유 id) / 디스코드 설정 전엔 이름
// 저장: Firebase Firestore (영구 보관) / 체험 모드: 이 브라우저(localStorage)
const MAX_SEC = 6 * 3600;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
const KST_T = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });
const dayStr = (t = Date.now()) => KST.format(new Date(t));
const timeStr = (t = Date.now()) => KST_T.format(new Date(t));
const addDays = (d, n) => { const x = new Date(d + "T12:00:00+09:00"); x.setUTCDate(x.getUTCDate() + n); return dayStr(x); };
const fmt = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}시간 ${m}분` : m ? `${m}분` : s ? `${s}초` : "0분"; };
const clock = s => { s = Math.max(0, Math.floor(s)); return [s / 3600, s % 3600 / 60, s % 60].map(v => String(Math.floor(v)).padStart(2, "0")).join(":"); };
const key = n => encodeURIComponent(n).replace(/\./g, "%2E");
const toast = msg => { const t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 2400); };
const ls = { get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }, del: k => { try { localStorage.removeItem(k); } catch {} } };
const cfg = window.FIREBASE_CONFIG || {};
const CLIENT_ID = String(window.DISCORD_CLIENT_ID || "").trim();
const SITE = window.SITE_NAME || "공부방";
const DEF_GOAL = Number(window.DEFAULT_GOAL_MIN) || 180;
document.title = SITE; $("title").textContent = SITE;

/* ---------------- 저장소 ---------------- */
async function firebaseStore() {
  const V = "10.12.2";
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
  const db = F.getFirestore(initializeApp(cfg));
  const list = (q, cb) => F.onSnapshot(q, s => cb(s.docs.map(d => d.data())), e => { console.error(e); toast("연결 오류"); });
  return {
    label: "온라인",
    watchUsers: cb => list(F.collection(db, "users"), cb),
    saveUser: (id, data) => F.setDoc(F.doc(db, "users", key(id)), data, { merge: true }),
    watchAttendance: (from, to, cb) => list(F.query(F.collection(db, "attendance"), F.where("day", ">=", from), F.where("day", "<=", to)), cb),
    addAttendance: async r => {
      const ref = F.doc(db, "attendance", r.day + "_" + key(r.uid));
      if ((await F.getDoc(ref)).exists()) return false;
      await F.setDoc(ref, r); return true;
    },
    watchSessions: (from, cb) => list(F.query(F.collection(db, "sessions"), F.where("day", ">=", from)), cb),
    watchMySessions: (uid, cb) => list(F.query(F.collection(db, "sessions"), F.where("uid", "==", uid)), cb),
    addSession: r => F.addDoc(F.collection(db, "sessions"), r),
  };
}
function localStore() {
  const K = "study-site-demo";
  const d = ls.get(K) || {}; d.users ||= {}; d.att ||= {}; d.ses ||= [];
  const subs = new Set();
  const save = () => { ls.set(K, d); subs.forEach(f => f()); };
  const watch = f => { subs.add(f); f(); return () => subs.delete(f); };
  return {
    label: "체험 모드",
    watchUsers: cb => watch(() => cb(Object.values(d.users))),
    saveUser: async (id, data) => { d.users[key(id)] = { ...d.users[key(id)], ...data }; save(); },
    watchAttendance: (from, to, cb) => watch(() => cb(Object.values(d.att).filter(r => r.day >= from && r.day <= to))),
    addAttendance: async r => { const k = r.day + "_" + key(r.uid); if (d.att[k]) return false; d.att[k] = r; save(); return true; },
    watchSessions: (from, cb) => watch(() => cb(d.ses.filter(r => r.day >= from))),
    watchMySessions: (uid, cb) => watch(() => cb(d.ses.filter(r => r.uid === uid))),
    addSession: async r => { d.ses.push(r); save(); },
  };
}

/* ---------------- 디스코드 ---------------- */
const REDIRECT = location.origin + location.pathname;
function discordLoginUrl() {
  const state = Math.random().toString(36).slice(2);
  try { sessionStorage.setItem("oauth-state", state); } catch {}
  return "https://discord.com/oauth2/authorize?" + new URLSearchParams({ client_id: CLIENT_ID, response_type: "token", redirect_uri: REDIRECT, scope: "identify", state, prompt: "none" });
}
async function finishDiscordLogin() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.get("access_token") && !h.get("error")) return null;
  history.replaceState(null, "", REDIRECT + "#timer");   // 토큰을 주소창에서 바로 지움
  if (h.get("error")) { toast("로그인 취소"); return null; }
  let saved = null; try { saved = sessionStorage.getItem("oauth-state"); } catch {}
  if (saved && h.get("state") !== saved) { toast("로그인 오류"); return null; }
  try {
    const r = await fetch("https://discord.com/api/users/@me", { headers: { Authorization: `${h.get("token_type") || "Bearer"} ${h.get("access_token")}` } });
    if (!r.ok) throw new Error(r.status);
    const u = await r.json();
    return { id: "d:" + u.id, name: u.global_name || u.username, avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : "" };
  } catch (e) { console.error(e); toast("로그인 실패"); return null; }
}
async function notify(content) {
  const url = String(window.DISCORD_WEBHOOK || "").trim();
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(url)) return;
  try { await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) }); }
  catch (e) { console.warn(e); }
}

/* ---------------- 상태 ---------------- */
let store, me = null, users = [], att = [], ses = [], mine = [];
let view = dayStr().slice(0, 7), sel = dayStr(), period = "day", justStamped = "";
let unAtt = null, unMine = null;
const userOf = id => users.find(u => u.id === id);
const nameOf = id => userOf(id)?.name || id.replace(/^[dn]:/, "");
const avOf = id => { const a = userOf(id)?.avatar; return a && a.startsWith("https://cdn.discordapp.com/") ? `<img class="av" src="${esc(a)}" alt="">` : ""; };
const meUser = () => userOf(me?.id) || { id: me?.id, name: me?.name, subjects: ["자유 공부"], goal: DEF_GOAL, active: null };
const base = () => { const u = meUser(); return { id: me.id, name: me.name, avatar: me.avatar || "", subjects: u.subjects || ["자유 공부"], goal: u.goal || DEF_GOAL, active: u.active || null }; };

/* ---------------- 타이머 ---------------- */
function renderTimer() {
  if (!me) return;
  const u = meUser(), a = u.active;
  const subs = u.subjects?.length ? u.subjects : ["자유 공부"];
  const cur = $("subject").value;
  $("subject").innerHTML = subs.map(x => `<option>${esc(x)}</option>`).join("");
  if (subs.includes(cur)) $("subject").value = cur;
  if (a && subs.includes(a.subject)) $("subject").value = a.subject;
  $("subjects").innerHTML = subs.map((x, i) => `<span>${esc(x)}<button data-del="${i}" aria-label="${esc(x)} 삭제">✕</button></span>`).join("");
  $("start").disabled = !!a; $("stop").disabled = !a; $("cancel").hidden = !a; $("subject").disabled = !!a;
  $("status").textContent = a ? `${a.subject} · ${timeStr(a.start)}` : "대기";
  $("clock").classList.toggle("run", !!a);
  if (document.activeElement !== $("goal")) $("goal").value = u.goal || DEF_GOAL;
  tick();
}
function tick() {
  if (!me) return;
  const a = meUser().active;
  $("clock").textContent = clock(a ? (Date.now() - a.start) / 1000 : 0);
  renderFriends();
}
async function start() {
  const subject = $("subject").value;
  if (!subject) return toast("과목 없음");
  const now = Date.now();
  await store.saveUser(me.id, { ...base(), active: { subject, start: now } });
  const first = await store.addAttendance({ uid: me.id, name: me.name, day: dayStr(now), time: timeStr(now), memo: "", source: "타이머" });
  if (first) { justStamped = dayStr(now); celebrate(streakText(1)); }
  toast(first ? "시작 · 출석" : "시작");
  notify(`**${me.name}** 시작 · ${subject}` + (first ? " · 출석" : ""));
}
async function stop() {
  const a = meUser().active; if (!a) return;
  const raw = Math.floor((Date.now() - a.start) / 1000), sec = Math.max(1, Math.min(raw, MAX_SEC));
  const before = mine.filter(x => x.day === dayStr()).reduce((t, x) => t + x.sec, 0);
  await store.addSession({ uid: me.id, name: me.name, subject: a.subject, start: a.start, end: Date.now(), sec, day: dayStr(a.start) });
  await store.saveUser(me.id, { active: null });
  toast(raw > MAX_SEC ? `저장 (최대 ${fmt(MAX_SEC)})` : `저장 · ${fmt(sec)}`);
  notify(`**${me.name}** 종료 · ${a.subject} ${fmt(sec)} · 오늘 ${fmt(before + (dayStr(a.start) === dayStr() ? sec : 0))}`);
}
async function cancel() { if (meUser().active) { await store.saveUser(me.id, { active: null }); toast("취소"); } }
async function addSubject() {
  const n = $("newSubj").value.trim(); if (!n) return;
  const b = base();
  if (b.subjects.includes(n)) return toast("중복");
  await store.saveUser(me.id, { ...b, subjects: [...b.subjects, n] });
  $("newSubj").value = ""; $("subject").value = n; toast("추가");
}
async function delSubject(i) {
  const b = base(), n = b.subjects[i];
  if (b.active?.subject === n) return toast("공부 중");
  await store.saveUser(me.id, { ...b, subjects: b.subjects.filter((_, j) => j !== i) });
}

/* ---------------- 오늘 / 7일 / 순위 ---------------- */
function renderStats() {
  if (!me) return;
  const today = dayStr(), goal = (meUser().goal || DEF_GOAL) * 60;
  const bySub = {};
  mine.filter(x => x.day === today).forEach(x => bySub[x.subject] = (bySub[x.subject] || 0) + x.sec);
  const total = Object.values(bySub).reduce((a, b) => a + b, 0);
  const pct = Math.min(100, Math.round(total / goal * 100) || 0);
  $("todayLabel").textContent = `${Number(today.slice(5, 7))}월 ${Number(today.slice(8))}일`;
  $("todayTotal").textContent = fmt(total);
  $("goalBar").style.transform = `scaleX(${pct / 100})`;
  $("goalText").textContent = `${pct}%`;
  const rows = Object.entries(bySub).sort((a, b) => b[1] - a[1]);
  $("todayRows").innerHTML = rows.length ? rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${fmt(v)}</td></tr>`).join("") : `<tr><td class="empty" colspan="2">없음</td></tr>`;
  const days = [...Array(7)].map((_, i) => addDays(today, i - 6));
  const per = days.map(d => mine.filter(x => x.day === d).reduce((t, x) => t + x.sec, 0));
  const max = Math.max(...per, 3600);
  $("week").innerHTML = days.map((d, i) => `<div class="${d === today ? "now" : ""}" title="${fmt(per[i])}"><span class="num">${per[i] ? (Math.round(per[i] / 360) / 10) + "h" : ""}</span><b style="height:${per[i] / max * 100}%"></b></div>`).join("");
  $("weekdays").innerHTML = days.map(d => `<span>${d === today ? "오늘" : d.slice(5).replace("-", "/")}</span>`).join("");
  $("weekTotal").textContent = fmt(per.reduce((a, b) => a + b, 0));
  renderFriends(); renderHistory();
}
function renderFriends() {
  if (!me) return;
  const today = dayStr(), from = period === "day" ? today : period === "week" ? addDays(today, -6) : today.slice(0, 7) + "-01";
  const tot = {};
  ses.filter(x => x.day >= from).forEach(x => tot[x.uid] = (tot[x.uid] || 0) + x.sec);
  users.forEach(u => { if (u.id && !(u.id in tot)) tot[u.id] = 0; });
  const rows = Object.entries(tot).map(([id, t]) => { const a = userOf(id)?.active; return [id, t + (a ? Math.min((Date.now() - a.start) / 1000, MAX_SEC) : 0), a]; }).sort((a, b) => b[1] - a[1]);
  $("friends").innerHTML = rows.length ? rows.map(([id, t, a], i) =>
    `<li><span class="rk">${i + 1}</span><span>${a ? '<i class="dot" aria-label="공부 중"></i>' : ""}${avOf(id)}${esc(nameOf(id))}${id === me.id ? ' <span class="label">(나)</span>' : ""}${a ? `<span class="sm">${esc(a.subject)}</span>` : ""}</span><span class="num">${fmt(t)}</span></li>`).join("")
    : `<li><span></span><span class="empty">없음</span><span></span></li>`;
}
function copyToday() {
  const today = dayStr(), by = {};
  mine.filter(x => x.day === today).forEach(x => by[x.subject] = (by[x.subject] || 0) + x.sec);
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  const text = `${me.name} ${today}\n` + (Object.entries(by).map(([k, v]) => `• ${k} ${fmt(v)}`).join("\n") || "• 없음") + `\n총 ${fmt(total)} / 목표 ${fmt((meUser().goal || DEF_GOAL) * 60)}`;
  navigator.clipboard.writeText(text).then(() => toast("복사"), () => toast("복사 실패"));
}

/* ---------------- 장기 기록 ---------------- */
function renderHistory() {
  if (!me) return;
  const today = dayStr(), byDay = {}, bySub = {};
  mine.forEach(x => { byDay[x.day] = (byDay[x.day] || 0) + x.sec; bySub[x.subject] = (bySub[x.subject] || 0) + x.sec; });
  const all = Object.values(byDay).reduce((a, b) => a + b, 0);
  const month = Object.entries(byDay).filter(([d]) => d.startsWith(today.slice(0, 7))).reduce((a, [, v]) => a + v, 0);
  const days = Object.keys(byDay).sort();
  let best = 0, run = 0, prev = "";
  days.forEach(d => { run = prev && addDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; });
  $("hAll").textContent = fmt(all); $("hMonth").textContent = fmt(month);
  $("hDays").textContent = `${days.length}일`; $("hStreak").textContent = `${best}일`;
  // 1년 잔디 (53주)
  const startDay = (() => { let d = addDays(today, -364); const wd = new Date(d + "T12:00:00+09:00").getUTCDay(); return addDays(d, -wd); })();
  const C = 12, G = 3, cells = [];
  const lvl = s => s === 0 ? 0 : s < 1800 ? 1 : s < 3600 * 2 ? 2 : s < 3600 * 4 ? 3 : 4;
  const fill = ["var(--faint)", "color-mix(in srgb,var(--green) 30%,var(--faint))", "color-mix(in srgb,var(--green) 55%,var(--faint))", "color-mix(in srgb,var(--green) 80%,var(--faint))", "var(--green)"];
  let d = startDay, i = 0, studied = 0;
  while (d <= today) {
    const w = Math.floor(i / 7), r = i % 7, s = byDay[d] || 0; if (s) studied++;
    cells.push(`<rect x="${w * (C + G)}" y="${r * (C + G) + 16}" width="${C}" height="${C}" rx="2" fill="${fill[lvl(s)]}"><title>${d} ${fmt(s)}</title></rect>`);
    if (r === 0 && d.slice(8) <= "07") cells.push(`<text x="${w * (C + G)}" y="11" font-size="10" fill="var(--sub)">${Number(d.slice(5, 7))}월</text>`);
    d = addDays(d, 1); i++;
  }
  const W = Math.ceil(i / 7) * (C + G);
  $("heat").innerHTML = `<svg width="${W}" height="${7 * (C + G) + 16}" role="img" aria-label="1년 공부 기록">${cells.join("")}</svg>`;
  $("hYear").textContent = `${studied}일`;
  // 월별 12개월
  const ms = [...Array(12)].map((_, k) => { const x = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 - (11 - k), 1)); return x.toISOString().slice(0, 7); });
  const mv = ms.map(m => Object.entries(byDay).filter(([dd]) => dd.startsWith(m)).reduce((a, [, v]) => a + v, 0));
  const mx = Math.max(...mv, 3600);
  $("months").innerHTML = ms.map((m, k) => `<div class="${m === today.slice(0, 7) ? "now" : ""}" title="${m} ${fmt(mv[k])}"><span class="num">${mv[k] ? Math.round(mv[k] / 3600) + "h" : ""}</span><b style="height:${mv[k] / mx * 100}%"></b></div>`).join("");
  $("mlabels").innerHTML = ms.map(m => `<span>${Number(m.slice(5))}</span>`).join("");
  const sr = Object.entries(bySub).sort((a, b) => b[1] - a[1]);
  $("hSubjects").innerHTML = sr.length ? sr.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${fmt(v)}</td></tr>`).join("") : `<tr><td class="empty" colspan="2">없음</td></tr>`;
}
function exportCsv() {
  const q = v => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [["날짜", "과목", "시작", "종료", "분"], ...[...mine].sort((a, b) => a.start - b.start).map(x => [x.day, x.subject, timeStr(x.start), timeStr(x.end), Math.round(x.sec / 60)])];
  const blob = new Blob(["﻿" + rows.map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `공부기록_${me.name}_${dayStr()}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- 출석 축하 애니메이션 ---------------- */
function celebrate(text) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const p = $("party"), cols = ["var(--stamp)", "var(--green)"];
  $("partyText").textContent = text || "";
  $("paws").innerHTML = [...Array(12)].map((_, i) => {
    const a = i / 12 * Math.PI * 2 + Math.random() * .4, d = 120 + Math.random() * 110;
    return `<svg style="--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;--r:${Math.round(a * 57 + 90)}deg;fill:${cols[i % 2]}"><use href="#paw"/></svg>`;
  }).join("");
  p.hidden = false; p.classList.remove("go"); void p.offsetWidth; p.classList.add("go");
  setTimeout(() => { document.querySelector(".wrap").classList.add("thud"); }, 780);
  setTimeout(() => document.querySelector(".wrap").classList.remove("thud"), 1150);
  clearTimeout(celebrate.t); celebrate.t = setTimeout(() => { p.hidden = true; p.classList.remove("go"); }, 2500);
}

/* ---------------- 출석 달력 ---------------- */
function watchMonth() { if (unAtt) unAtt(); unAtt = store.watchAttendance(view + "-01", view + "-31", l => { att = l; renderCal(); }); }
function streakText(add) { const n = streakOf(me.id) + (att.some(r => r.uid === me.id && r.day === dayStr()) ? 0 : add); return n > 1 ? `${n}일 연속` : "오늘"; }
function streakOf(id) {
  const set = new Set(att.filter(r => r.uid === id).map(r => r.day));
  let d = dayStr(); if (!set.has(d)) d = addDays(d, -1);
  let c = 0; while (set.has(d)) { c++; d = addDays(d, -1); }
  return c;
}
function renderCal() {
  if (!me) return;
  const [y, m] = view.split("-").map(Number), today = dayStr();
  $("monthLabel").textContent = `${y}년 ${m}월`;
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const byDay = {}; att.forEach(r => (byDay[r.day] ||= []).push(r));
  let h = "일월화수목금토".split("").map(w => `<div class="w">${w}</div>`).join("");
  for (let i = 0; i < first; i++) h += `<button class="blank" tabindex="-1" aria-hidden="true"></button>`;
  for (let d = 1; d <= last; d++) {
    const ds = `${view}-${String(d).padStart(2, "0")}`, l = byDay[ds] || [], my = l.some(r => r.uid === me.id);
    h += `<button data-day="${ds}" class="${ds === today ? "today" : ""} ${ds === sel ? "sel" : ""}" aria-label="${m}월 ${d}일 ${l.length}명">${d}${l.length ? `<span class="stamp${my ? " me" : ""}${ds === justStamped ? " new" : ""}">${l.length > 1 ? `<i>${l.length}</i>` : ""}</span>` : ""}</button>`;
  }
  $("cal").innerHTML = h; justStamped = "";
  const dl = (byDay[sel] || []).sort((a, b) => a.time.localeCompare(b.time));
  $("dayTitle").textContent = sel === today ? "출석자" : `${Number(sel.slice(5, 7))}/${Number(sel.slice(8))} 출석자`;
  $("dayList").innerHTML = dl.length ? dl.map((r, i) => `<li><span class="rk">${i + 1}</span><span>${avOf(r.uid)}${esc(nameOf(r.uid))}${r.memo ? `<span class="sm">${esc(r.memo)}</span>` : ""}</span><span class="num label">${esc(r.time)}</span></li>`).join("") : `<li><span></span><span class="empty">없음</span><span></span></li>`;
  const cnt = {}; att.forEach(r => cnt[r.uid] = (cnt[r.uid] || 0) + 1);
  const rk = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
  $("rank").innerHTML = rk.length ? rk.map(([id, c], i) => { const s = streakOf(id); return `<li><span class="rk">${i + 1}</span><span>${avOf(id)}${esc(nameOf(id))}${s > 1 ? `<span class="sm">${s}일 연속</span>` : ""}</span><span class="num">${c}일</span></li>`; }).join("") : `<li><span></span><span class="empty">없음</span><span></span></li>`;
  const done = att.some(r => r.uid === me.id && r.day === today), thisMonth = view === today.slice(0, 7), st = streakOf(me.id);
  $("checkin").disabled = done || !thisMonth;
  $("checkin").textContent = done ? "완료" : "출석";
  $("streak").textContent = thisMonth && st > 1 ? `${st}일 연속` : "";
}
async function checkin() {
  const now = Date.now(), memo = $("memo").value.trim().slice(0, 60);
  const ok = await store.addAttendance({ uid: me.id, name: me.name, day: dayStr(now), time: timeStr(now), memo, source: "웹" });
  if (!ok) return toast("이미 출석");
  justStamped = dayStr(now); $("memo").value = ""; celebrate(streakText(1)); toast("출석");
  notify(`**${me.name}** 출석 · ${timeStr(now)}` + (memo ? `\n> ${memo}` : ""));
}

/* ---------------- 로그인 / 화면 ---------------- */
function route() {
  const v = ["#calendar", "#history"].includes(location.hash) ? location.hash.slice(1) : "timer";
  for (const n of ["timer", "calendar", "history"]) { $("view-" + n).hidden = v !== n; $("tab-" + n).classList.toggle("on", v === n); }
}
function setMe(u) {
  me = u; if (u) ls.set("study-site-me", u); else ls.del("study-site-me");
  $("intro").hidden = !!u; $("app").hidden = !u; $("whoLine").hidden = !u;
  if (!u) {
    $("discordLogin").hidden = !CLIENT_ID; $("nameForm").hidden = !!CLIENT_ID;
    if (CLIENT_ID) $("discordLogin").href = discordLoginUrl();
    return;
  }
  $("me").textContent = u.name;
  $("meAv").hidden = !u.avatar; if (u.avatar) $("meAv").src = u.avatar;
  store.saveUser(u.id, { id: u.id, name: u.name, avatar: u.avatar || "" });   // 닉네임·사진만 갱신 (과목·목표는 그대로)
  if (unMine) unMine();
  unMine = store.watchMySessions(u.id, l => { mine = l; renderStats(); });
  renderTimer(); renderCal();
}
async function boot() {
  const ready = cfg.apiKey && cfg.projectId;
  try { store = ready ? await firebaseStore() : localStore(); }
  catch (e) { console.error(e); store = localStore(); toast("연결 실패"); }
  $("mode").textContent = store.label + (String(window.DISCORD_WEBHOOK || "").trim() ? " · 디스코드" : "");
  const fromDiscord = CLIENT_ID ? await finishDiscordLogin() : null;
  store.watchUsers(l => { users = l; renderTimer(); renderCal(); });
  store.watchSessions(addDays(dayStr(), -40).slice(0, 7) + "-01", l => { ses = l; renderFriends(); });
  watchMonth();
  let saved = ls.get("study-site-me");
  if (CLIENT_ID && saved && !saved.id?.startsWith("d:")) saved = null;   // 디스코드 로그인 켠 뒤엔 이름 계정 사용 안 함
  setMe(fromDiscord || saved);
  route();
}
$("nameForm").addEventListener("submit", e => {
  e.preventDefault(); const n = $("nameInput").value.trim().slice(0, 20); if (!n) return;
  setMe({ id: "n:" + n, name: n, avatar: "" });
});
$("rename").onclick = () => setMe(null);
$("start").onclick = start; $("stop").onclick = stop; $("cancel").onclick = cancel;
$("addSubj").onclick = addSubject; $("newSubj").addEventListener("keydown", e => { if (e.key === "Enter") addSubject(); });
$("subjects").addEventListener("click", e => { const b = e.target.closest("[data-del]"); if (b) delSubject(+b.dataset.del); });
$("goal").addEventListener("change", () => { const g = Math.max(10, Math.min(1440, +$("goal").value || DEF_GOAL)); store.saveUser(me.id, { ...base(), goal: g }); });
$("copy").onclick = copyToday; $("export").onclick = exportCsv;
$("checkin").onclick = checkin;
$("period").addEventListener("click", e => { const b = e.target.closest("[data-p]"); if (!b) return; period = b.dataset.p; [...$("period").children].forEach(x => x.classList.toggle("on", x === b)); renderFriends(); });
$("prev").onclick = () => { const [y, m] = view.split("-").map(Number); view = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); watchMonth(); };
$("next").onclick = () => { const [y, m] = view.split("-").map(Number); view = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); watchMonth(); };
$("cal").addEventListener("click", e => { const b = e.target.closest("[data-day]"); if (b) { sel = b.dataset.day; renderCal(); } });
addEventListener("hashchange", route);
boot();
setInterval(tick, 1000);
