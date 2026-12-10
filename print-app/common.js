// 공통: Firebase, 로그인 상태, 유틸
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getFirestore, initializeFirestore, collection, doc, getDoc, getDocs, setDoc, query, where, orderBy, onSnapshot,
  writeBatch, runTransaction, deleteDoc, arrayUnion, arrayRemove, deleteField
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  getAuth, onAuthStateChanged, signInAnonymously, signInWithPopup, GoogleAuthProvider, signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import * as C from "./config.js";

export const fb = { collection, doc, getDoc, getDocs, setDoc, query, where, orderBy, onSnapshot, writeBatch, runTransaction, deleteDoc, arrayUnion, arrayRemove, deleteField, signInWithPopup, GoogleAuthProvider, signOut };
const app = initializeApp(C.firebaseConfig);
// 카카오톡·네이버·인스타그램 등 앱 안 브라우저는 실시간 연결이 멈추는 경우가 있어 롱 폴링 사용
const IN_APP = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|; wv\)/i.test(navigator.userAgent);
export const db = IN_APP ? initializeFirestore(app, { experimentalForceLongPolling: true }) : getFirestore(app);
export const auth = getAuth(app);
export const col = {
  req: collection(db, "printRequests"), counts: collection(db, "printCounts"), students: collection(db, "printStudents"),
  grants: collection(db, "printGrants"), staff: collection(db, "printStaff"), printers: collection(db, "printPrinters"),
  qna: collection(db, "printQna"), memos: collection(db, "printMemos"),
  notes: collection(db, "printNotes"), days: collection(db, "printDayCounts"), certs: collection(db, "printCerts") // 예약별 비고 (운영자 전용, 학생은 읽을 수 없음)
};
export const qnaPrivRef = (id) => doc(db, "printQna", id, "priv", "info");
export const qnaStlOf = (id) => collection(db, "printQna", id, "stl");
export const photosOf = (id) => collection(db, "printRequests", id, "photos");
export const settingsRef = doc(db, "printSettings", "main");

// 상태
export const STATUS = {
  booked: { label: "방문 예약", step: 0 }, onsite: { label: "현장 요청서 작성", step: 1 }, printing: { label: "출력", step: 2 },
  done: { label: "출력 완료", step: 2 }, received: { label: "수령 완료", step: 3 }, used: { label: "활용 사진 등록", step: 4 },
  surveyed: { label: "만족도 조사 완료", step: 5 }, noshow: { label: "노쇼", step: -1 }, canceled: { label: "취소", step: -1 }
};
export const STUDENT_STEPS = ["방문 예약", "현장 요청서 작성", "출력", "수령 완료", "활용 사진 등록", "만족도 조사"];
export const CERTS = ["소지", "미소지", "취득 준비 중"];
export const PRINTER_STATUS = {
  ok: "사용 가능", busy: "출력 중", admin: "관리자 사용 중", check: "점검 중", broken: "고장"
};

// 로그인
export const me = { uid: null, email: "", name: "", role: "student" };
export const isStaff = () => me.role === "manager" || me.role === "admin";
export const isAdmin = () => me.role === "admin";
export const actor = () => (isStaff() ? `${me.role}:${me.name}` : "student");
export function actorLabel(by) {
  if (!by || by === "student") return "학생";
  const [r, n] = by.split(":");
  return `${r === "admin" ? "관리자" : "매니저"} ${n || ""}`.trim();
}
export function startAuth(onReady) {
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      Object.assign(me, { uid: null, email: "", name: "", role: "student" });
      try { await signInAnonymously(auth); } catch { document.getElementById("app").innerHTML = `<p class="err" style="padding:24px">서버에 연결하지 못했습니다.</p>`; }
      return;
    }
    me.uid = user.uid;
    if (user.isAnonymous) Object.assign(me, { email: "", name: "", role: "student" });
    else {
      me.email = String(user.email || "").toLowerCase();
      const s = await getDoc(doc(col.staff, me.email)).catch(() => null);
      if (s && s.exists()) { me.role = s.data().role === "admin" ? "admin" : "manager"; me.name = s.data().name || me.email; }
      else { me.role = "unregistered"; me.name = ""; }
    }
    await getDoc(settingsRef).then((d) => applySite(d.exists() ? d.data() : {})).catch(() => {});
    onReady();
  });
}
export async function logout(msg) {
  try { await signOut(auth); } catch { /* 무시 */ }
  location.hash = "#/";
  if (msg) toast(msg);
}

// 유틸
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const pad = (n) => String(n).padStart(2, "0");
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WD = ["일", "월", "화", "수", "목", "금", "토"];
export function dateLabel(s) {
  const [y, m, d] = String(s).split("-").map(Number);
  return `${m}/${d}(${WD[new Date(y, m - 1, d).getDay()]})`;
}
export function fmtTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// 그 날짜에 운영하는 시간 (관리자 설정의 요일별·날짜별 제한 시간 제외)
export function slotsFor(date, o = {}) {
  const [y, m, d] = date.split("-").map(Number), wd = new Date(y, m - 1, d).getDay();
  const off = [...((o.closedSlotsByWeekday || {})[wd] || []), ...((o.closedSlotsByDate || {})[date] || [])];
  return (o.slots && o.slots.length ? o.slots : C.SLOTS).filter((t) => !off.includes(t));
}
// o: 관리자 설정(printSettings/main) { daysAhead, closedWeekdays, closedDates } — 없으면 config.js 기본값
export function bookableDates(o = {}) {
  const ahead = o.daysAhead ?? C.BOOKING_DAYS_AHEAD, wk = o.closedWeekdays ?? C.CLOSED_WEEKDAYS, cd = o.closedDates ?? C.CLOSED_DATES;
  const out = [], t = new Date();
  t.setHours(0, 0, 0, 0);
  for (let i = 0; i <= ahead; i++) {
    const d = new Date(t);
    d.setDate(t.getDate() + i);
    const s = ymd(d);
    if (!wk.includes(d.getDay()) && !cd.includes(s)) out.push(s);
  }
  return out;
}
// 출력 가능 파일 수: 예약 파일 수에서 '출력 불가(파일 오류)'로 반려된 파일(printers[i] === 0)을 뺀 값
export const okFiles = (r) => Math.max(0, (Number(r.files) || 0) - (r.record?.printers || []).filter((n) => n === 0).length);
export function slotPast(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)) || 0) < new Date();
}
export function newId() {
  const d = new Date(), chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint32Array(6));
  return `P${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${[...r].map((x) => chars[x % chars.length]).join("")}`;
}
export async function pinKey(sn, pin) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sn}:${pin}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2800);
}
export function lsGet(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }
export function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 무시 */ } }
export const isSharedDevice = () => lsGet("print-shared-device", false) === true;

// 사진 압축 (위치정보 제거)
export function compressImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let max = 1280, q = 0.75, out = "";
      for (let i = 0; i < 6; i++) {
        const s = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        out = c.toDataURL("image/jpeg", q);
        if (out.length < 700000) return resolve(out);
        max = Math.round(max * 0.8); q = Math.max(0.5, q - 0.08);
      }
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("이미지 오류")); };
    img.src = url;
  });
}
export async function uploadPhotos(id, kind, files) {
  for (const f of files) await setDoc(doc(photosOf(id)), { kind, data: await compressImage(f), createdAt: Date.now(), by: actor() });
}
export async function loadPhotos(id) {
  const s = await getDocs(photosOf(id));
  return s.docs.map((d) => ({ ...d.data(), id: d.id })).sort((a, b) => a.createdAt - b.createdAt);
}

// 만족도 조사 문항 (별점은 고정, 아래 문항은 관리자가 수정: printSettings/main.surveyQuestions)
// 문항 유형 4종: 선택형(하나) · 복수 선택 · 점수형(1~5) · 서술형
export const SURVEY_TYPES = { choice: "선택형(하나)", multi: "복수 선택", scale: "점수형(1~5)", text: "서술형" };
export const SCALE = [1, 2, 3, 4, 5];
export const DEFAULT_SURVEY = [
  { id: "again", label: "다시 이용하실 건가요?", type: "choice", options: ["네", "보통", "아니요"], required: true },
  { id: "good", label: "좋았던 점을 모두 골라 주세요", type: "multi", options: ["예약이 편리함", "출력 품질", "근로학생 안내", "시설·장비 환경", "빠른 처리"], required: false },
  { id: "quality", label: "출력물 품질은 어떠셨나요?", type: "scale", required: true },
  { id: "comment", label: "개선했으면 하는 점", type: "text", required: false }
];
export const surveyQs = (st = {}) => (st.surveyQuestions && st.surveyQuestions.length ? st.surveyQuestions : DEFAULT_SURVEY);

// ---------- Q&A ----------
export const QNA_CATS = ["출력물", "출력 가능여부", "기타"];
export const STL_MAX_BYTES = 4 * 1024 * 1024; // STL 최대 4MB (Firestore 문서 여러 개로 나눠 저장)
export const STL_CHUNK = 700000; // base64 글자 수 기준 조각 크기 (문서 1MiB 한도 아래)
export const BUILD_VOLUME = [295, 195, 165]; // 메이커봇 리플리케이터+ 출력 가능 크기(mm)
export const maskName = (n = "") => (n.length <= 1 ? n : n.length === 2 ? n[0] + "*" : n[0] + "*".repeat(n.length - 2) + n[n.length - 1]);
// STL(바이너리·ASCII) 크기(mm)와 삼각형 수
export function stlInfo(buf) {
  const dv = new DataView(buf), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  const add = (x, y, z) => { [x, y, z].forEach((v, i) => { if (v < mn[i]) mn[i] = v; if (v > mx[i]) mx[i] = v; }); };
  let tris = 0;
  const n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  if (n > 0 && 84 + n * 50 === buf.byteLength) {
    tris = n;
    for (let i = 0; i < n; i++) for (let v = 0; v < 3; v++) { const o = 84 + i * 50 + 12 + v * 12; add(dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)); }
  } else {
    const t = new TextDecoder().decode(buf);
    if (!/^\s*solid/.test(t)) return null;
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m, k = 0;
    while ((m = re.exec(t))) { add(Number(m[1]), Number(m[2]), Number(m[3])); k++; }
    tris = Math.floor(k / 3);
  }
  if (!tris || !isFinite(mn[0])) return null;
  return { tris, dims: mx.map((v, i) => Math.round((v - mn[i]) * 10) / 10) };
}
export const fitsBuild = (dims) => { const d = [...dims].sort((a, b) => b - a), b = [...BUILD_VOLUME].sort((a, b) => b - a); return d.every((v, i) => v <= b[i]); };
export function bufToB64(buf) { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
export function b64ToBlob(b64) { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], { type: "model/stl" }); }

// 예약 화면 하단 '당일' 안내 (관리 화면에서 수정: printSettings/main.notice)
export const DEFAULT_NOTICE = "출력 파일을 STL 파일로 변환하여 USB에 담아 오세요.\n출력 설정 확인 후 출력을 진행합니다.\n출력 오류로 압출기 고장이 잦습니다.";
export const noticeOf = (st = {}) => (typeof st.notice === "string" && st.notice.trim() ? st.notice : DEFAULT_NOTICE);

// 관리 화면에서 바꾸는 운영 값 (printSettings/main). 없으면 config.js 기본값
export const MAX_FILES_LIMIT = 5; // 보안 규칙상 1인 최대 5개
export const site = {
  maxFiles: C.MAX_FILES_PER_BOOKING, noShowMinutes: C.NO_SHOW_MINUTES, cancelMinutes: C.CANCEL_MINUTES, usageDays: C.USAGE_DAYS, dayFiles: C.DAY_FILES, dayHard: C.DAY_HARD, noShowLimit: C.NOSHOW_LIMIT, semesterStart: "", materials: [...C.MATERIALS], purposes: [...C.PURPOSES],
  location: C.LOCATION, contact: C.CONTACT, hours: C.HOURS_TEXT, kakaoUrl: C.KAKAO_CHANNEL_URL
};
const strList = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : null);
export function applySite(st = {}) {
  const n = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
  site.maxFiles = n(st.maxFiles, 1, MAX_FILES_LIMIT) ?? C.MAX_FILES_PER_BOOKING;
  site.noShowMinutes = n(st.noShowMinutes, 5, 180) ?? C.NO_SHOW_MINUTES;
  site.cancelMinutes = n(st.cancelMinutes, 0, 180) ?? C.CANCEL_MINUTES;
  if (site.cancelMinutes > site.noShowMinutes) site.cancelMinutes = site.noShowMinutes;
  site.usageDays = n(st.usageDays, 1, 60) ?? C.USAGE_DAYS;
  site.dayFiles = n(st.dayFiles, 1, 25) ?? C.DAY_FILES;
  site.dayHard = Math.max(site.dayFiles, n(st.dayHard, 1, 25) ?? C.DAY_HARD);
  site.noShowLimit = n(st.noShowLimit, 1, 20) ?? C.NOSHOW_LIMIT;
  site.semesterStart = typeof st.semesterStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(st.semesterStart) ? st.semesterStart : "";
  site.materials = strList(st.materials)?.length ? strList(st.materials) : [...C.MATERIALS];
  site.purposes = strList(st.purposes)?.length ? strList(st.purposes) : [...C.PURPOSES];
  const t = (v, d) => (typeof v === "string" && v.trim() ? v.trim() : d);
  site.location = t(st.location, C.LOCATION); site.contact = t(st.contact, C.CONTACT); site.hours = t(st.hours, C.HOURS_TEXT);
  site.kakaoUrl = typeof st.kakaoUrl === "string" ? (/^https:\/\//.test(st.kakaoUrl.trim()) ? st.kakaoUrl.trim() : "") : C.KAKAO_CHANNEL_URL;
}

// 예약 시각 + N분 (현지 시각)
export function slotAt(r, plusMin = 0) {
  const [y, m, d] = r.date.split("-").map(Number);
  return new Date(y, m - 1, d, Number(r.time.slice(0, 2)), (Number(r.time.slice(3, 5)) || 0) + plusMin);
}
export const canCancel = (r) => r.status === "booked" && new Date() < slotAt(r, site.cancelMinutes);
export const noShowDue = (r) => r.status === "booked" && new Date() >= slotAt(r, site.noShowMinutes);

// 수령 후 활용 사진 기한이 지난 예약 (다음 예약 전에 활용 사진 등록 필요)
export const usageOverdue = (r) => r.status === "received" && !r.usagePhotoCount && !!r.receivedAt && Date.now() - r.receivedAt > site.usageDays * 86400000;
export const usageDueAt = (r) => (r.receivedAt || 0) + site.usageDays * 86400000;

// 사진 파일 이름: 날짜_학번_이름_종류번호.jpg
const fnSafe = (v) => String(v ?? "").replace(/[\\/:*?"<>|\s]+/g, "");
export const photoName = (r, kindLabel, n) => `${fnSafe(r.date)}_${fnSafe(r.studentNo)}_${fnSafe(r.name)}_${kindLabel}${n}.jpg`;
export function downloadDataUrl(dataUrl, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0))], { type: "image/jpeg" })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// 크게 보기: list = [{data, name}] · 좌우 넘김 · 내려받기
export function viewPhotos(list, start = 0) {
  if (!list.length) return;
  let i = start;
  const box = document.createElement("div");
  box.className = "o-modal pv";
  const draw = () => {
    const p = list[i];
    box.innerHTML = `<div class="pv-in"><div class="pv-top"><span>${i + 1} / ${list.length} · ${esc(p.name)}</span><button type="button" class="o-btn small" data-x>닫기</button></div>
      <div class="pv-img">${list.length > 1 ? `<button type="button" class="pv-nav" data-d="-1" aria-label="이전">‹</button>` : ""}<img src="${p.data}" alt="${esc(p.name)}">${list.length > 1 ? `<button type="button" class="pv-nav r" data-d="1" aria-label="다음">›</button>` : ""}</div>
      <div class="o-row pv-bot"><button type="button" class="o-btn primary" data-dl>이 사진 내려받기</button></div></div>`;
  };
  box.onclick = (e) => {
    if (e.target === box || e.target.closest("[data-x]")) { box.remove(); document.removeEventListener("keydown", key); return; }
    const d = e.target.closest("[data-d]"); if (d) { i = (i + Number(d.dataset.d) + list.length) % list.length; draw(); return; }
    if (e.target.closest("[data-dl]")) downloadDataUrl(list[i].data, list[i].name);
  };
  const key = (e) => { if (e.key === "Escape") box.click(); if (e.key === "ArrowRight" || e.key === "ArrowLeft") { i = (i + (e.key === "ArrowRight" ? 1 : -1) + list.length) % list.length; draw(); } };
  document.addEventListener("keydown", key);
  draw(); document.body.appendChild(box);
}
// 여러 장 한 번에: zip 하나로 내려받기 (압축 없이 묶기만, 외부 라이브러리 없음)
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u) => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function makeZip(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, 0, 2], [12, 0x21, 2], [14, crc, 4], [18, n, 4], [22, n, 4], [26, name.length, 2], [28, 0, 2]]
      .forEach(([o, v, z]) => (z === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true)));
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, 0, 2], [14, 0x21, 2], [16, crc, 4], [20, n, 4], [24, n, 4], [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]]
      .forEach(([o, v, z]) => (z === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true)));
    parts.push(h, name, f.data); central.push(c, name); off += 30 + name.length + n;
  }
  const size = central.reduce((a, x) => a + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, off, 4]].forEach(([o, v, z]) => (z === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true)));
  return new Blob([...parts, ...central, e], { type: "application/zip" });
}
export function downloadZip(list, zipName) {
  if (!list.length) return toast("내려받을 사진이 없습니다.");
  if (list.length === 1) return downloadDataUrl(list[0].data, list[0].name);
  const blob = makeZip(list.map((p) => ({ name: p.name, data: Uint8Array.from(atob(p.data.split(",")[1]), (c) => c.charCodeAt(0)) }))), a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = zipName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// 3D프린터운용기능사 취득확인서: printCerts/{학번} = 상태(가벼움), printCerts/{학번}/file/main = 파일
export const CERT_STATE = { pending: "확인 대기", approved: "확인 완료", rejected: "반려" };
export const certFileRef = (sn) => doc(db, "printCerts", sn, "file", "main");
export const CERT_PDF_MAX = 650 * 1024;
export async function readCertFile(file) {
  if (file.type === "application/pdf") {
    if (file.size > CERT_PDF_MAX) throw new Error("PDFBIG");
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
    return { kind: "pdf", data };
  }
  if (!file.type.startsWith("image/")) throw new Error("TYPE");
  return { kind: "image", data: await compressImage(file) };
}
// 학생이 제출: 파일 + 상태(확인 대기)를 한 번에
export async function submitCert(sn, name, f) {
  const b = writeBatch(db);
  b.set(certFileRef(sn), { kind: f.kind, data: f.data, uploadedAt: Date.now() });
  b.set(doc(db, "printCerts", sn), { status: "pending", kind: f.kind, name: String(name || "").slice(0, 20), uploadedAt: Date.now() });
  await b.commit();
}
export const certErrMsg = (e) => (e.message === "PDFBIG" ? "PDF는 650KB 이하만 올릴 수 있습니다. 사진(캡처)으로 올려 주세요." : e.message === "TYPE" ? "사진 또는 PDF 파일만 올릴 수 있습니다." : "확인서를 올리지 못했습니다.");

// 파일별 이름·프린터: record.printers[i] ↔ record.fileNames[i]
// printers[i] === 0 이면 파일 오류로 출력 불가(반려), fileErrors[i] = 사유
export const isFileErr = (rec, i) => rec?.printers?.[i] === 0;
// 파일별 출력 상태 (record.fileStates[i]). 출력 불가는 printers[i] === 0 으로 판단
export const FILE_STATE = { printing: "출력 중", done: "출력 완료", reprint: "재출력", error: "출력 오류", reject: "출력 불가" };
export const fileState = (rec, i) => (rec?.printers?.[i] === 0 ? "reject" : rec?.fileStates?.[i] || "");
export const fileList = (rec = {}) => (rec.printers || []).map((n, i) => n === 0
  ? `${rec.fileNames?.[i] || `파일${i + 1}`} 출력 불가(반려)${rec.fileErrors?.[i] ? `: ${rec.fileErrors[i]}` : ""}`
  : `${n}번${rec.fileNames?.[i] ? ` ${rec.fileNames[i]}` : ""}${rec.fileStates?.[i] ? ` · ${FILE_STATE[rec.fileStates[i]] || ""}` : ""}`);

// 이번 학기 시작일: 관리 화면 값, 없으면 3/1(1학기)·9/1(2학기) 자동
export function semesterStart(d = new Date()) {
  if (site.semesterStart && site.semesterStart <= ymd(d)) return site.semesterStart;
  const y = d.getFullYear(), m = d.getMonth() + 1;
  return m >= 9 ? `${y}-09-01` : m >= 3 ? `${y}-03-01` : `${y - 1}-09-01`;
}
// 이번 학기 노쇼 (취소된 노쇼는 status가 바뀌어 빠짐)
export const semesterNoShows = (rows) => rows.filter((r) => r.status === "noshow" && r.date && r.date >= semesterStart());
