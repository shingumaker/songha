// 운영자 화면 (깔끔한 업무용): 로그인, 콘솔(운영자 메모·댓글), Q&A 답변, 이용기록 입력, 노쇼, 프린터 23대, 전체 현황, 통계, 운영자 관리
import * as C from "./config.js";
import {
  db, auth, fb, col, settingsRef, me, isAdmin, actor, actorLabel, STATUS, CERTS, PRINTER_STATUS, esc, dateLabel, fmtTime, ymd,
  toast, logout, lsSet, isSharedDevice, uploadPhotos, loadPhotos, photosOf, surveyQs, DEFAULT_SURVEY, SURVEY_TYPES, SCALE,
  newId, noticeOf, DEFAULT_NOTICE, site, applySite, MAX_FILES_LIMIT, noShowDue, slotAt, QNA_CATS, qnaPrivRef, qnaStlOf, fitsBuild, BUILD_VOLUME, b64ToBlob,
  photoName, viewPhotos, downloadZip, usageOverdue, usageDueAt,
  CERT_STATE, certFileRef, downloadDataUrl, fileList, isFileErr, semesterNoShows, semesterStart, okFiles, FILE_STATE, fileState
} from "./common.js";

const $app = () => document.getElementById("app");
let unsubs = [];
export function clear() { unsubs.forEach((u) => u()); unsubs = []; }
const today = () => ymd(new Date());
// 기록 화면에서 '목록으로' 돌아갈 곳 (콘솔 또는 전체 현황)
let lastList = "#/staff";
const listHash = () => lastList;
// 자격증 취득확인서 상태 (학번별). 콘솔·전체 현황·기록에서 구독
let certMap = {};
const watchCerts = (cb) => unsubs.push(fb.onSnapshot(col.certs, (q) => { certMap = Object.fromEntries(q.docs.map((d) => [d.id, d.data()])); cb(); }, () => {}));
const certTag = (r) => {
  if (r.cert !== "소지") return "";
  const c = certMap[r.studentNo], st = c?.status || "none";
  const label = { none: "확인서 미제출", pending: "확인서 확인 대기", approved: "확인서 ✓", rejected: "확인서 반려" }[st];
  return ` <button type="button" class="o-ctag ${st}" data-cert-sn="${esc(r.studentNo)}" data-cert-name="${esc(r.name)}"${st === "none" ? " disabled" : ""}>${label}</button>`;
};
// 확인서 보기 · 확인 완료 · 반려
async function openCert(sn, name) {
  const box = document.createElement("div");
  box.className = "o-modal pv";
  box.innerHTML = `<div class="pv-in"><div class="pv-top"><b>자격증 취득확인서 · ${esc(name)} ${esc(sn)}</b><button type="button" class="o-btn small" data-x>닫기</button></div><p class="o-muted">불러오는 중…</p><div></div></div>`;
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box || e.target.closest("[data-x]")) close(); };
  document.body.appendChild(box);
  const [meta, file] = await Promise.all([fb.getDoc(fb.doc(col.certs, sn)).then((d) => d.data()).catch(() => null), fb.getDoc(certFileRef(sn)).then((d) => d.data()).catch(() => null)]);
  const body = box.querySelector(".pv-in > p");
  if (!file) { body.textContent = "제출된 확인서가 없습니다."; return; }
  const fname = `${sn}_${String(name).replace(/[\\/:*?"<>|\s]+/g, "")}_자격증확인서.${file.kind === "pdf" ? "pdf" : "jpg"}`;
  const blob = () => new Blob([Uint8Array.from(atob(file.data.split(",")[1]), (c) => c.charCodeAt(0))], { type: file.kind === "pdf" ? "application/pdf" : "image/jpeg" });
  body.outerHTML = `<div class="pv-img cert">${file.kind === "pdf" ? `<div class="o-pdf"><p>PDF 파일입니다.</p><button type="button" class="o-btn" data-open>새 창에서 열기</button></div>` : `<img src="${file.data}" alt="취득확인서">`}</div>
    <p class="o-muted">상태: <b>${CERT_STATE[meta?.status] || "-"}</b> · 제출 ${fmtTime(file.uploadedAt)}${meta?.reviewedBy ? ` · 처리 ${esc(actorLabel(meta.reviewedBy))} ${fmtTime(meta.reviewedAt)}` : ""}${meta?.note ? ` · 사유: ${esc(meta.note)}` : ""}</p>
    <div class="o-row pv-bot"><button type="button" class="o-btn primary" data-ok>확인 완료</button><button type="button" class="o-btn" data-no>반려</button><button type="button" class="o-btn ghost" data-dl>내려받기</button></div>`;
  const set = async (status, note = "") => {
    try { await fb.setDoc(fb.doc(col.certs, sn), { ...(meta || {}), status, note, reviewedBy: actor(), reviewedAt: Date.now() }); toast(status === "approved" ? "확인 완료로 처리했습니다." : "반려했습니다. 학생 현황판에 다시 올리라는 안내가 나옵니다."); close(); }
    catch (e) { console.error(e); toast("처리하지 못했습니다."); }
  };
  box.querySelector("[data-ok]").onclick = () => set("approved");
  box.querySelector("[data-no]").onclick = () => { const n = prompt("반려 사유 (학생에게 보입니다)", "본인 확인서가 아니거나 알아볼 수 없음"); if (n !== null) set("rejected", n.trim().slice(0, 100)); };
  box.querySelector("[data-dl]").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob()); a.download = fname; document.body.appendChild(a); a.click(); a.remove(); };
  const op = box.querySelector("[data-open]"); if (op) op.onclick = () => window.open(URL.createObjectURL(blob()), "_blank");
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-cert-sn]"); if (b && !b.disabled) openCert(b.dataset.certSn, b.dataset.certName); });
// 노쇼: 이번 학기 학생별 횟수 · 건별 '노쇼 취소' (콘솔·관리 화면 공용)
function noShowSummary(all) {
  const from = semesterStart(), list = semesterNoShows(all), by = {};
  list.forEach((r) => { (by[r.studentNo] ||= { name: r.name, sn: r.studentNo, list: [] }).list.push(r); });
  const rows = Object.values(by).sort((a, b) => b.list.length - a.list.length);
  const blocked = rows.filter((x) => x.list.length >= site.noShowLimit).length;
  const html = `<p class="o-muted">이번 학기(${dateLabel(from)}부터) 기준 · ${site.noShowLimit}회 이상이면 이번 학기 예약 불가 · 실제로 왔거나 사유가 있으면 '노쇼 취소'</p>` + (rows.length ? `<table class="o-table"><thead><tr><th>학번</th><th>이름</th><th>이번 학기</th><th>노쇼 예약</th></tr></thead><tbody>
    ${rows.map((x) => `<tr><td>${esc(x.sn)}</td><td>${esc(x.name)}</td><td><b class="${x.list.length >= site.noShowLimit ? "o-warn" : ""}">${x.list.length}회${x.list.length >= site.noShowLimit ? " · 예약 불가" : ""}</b></td>
      <td>${x.list.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).map((r) => `<div class="o-nsrow"><span>${dateLabel(r.date)} ${esc(r.time || "")} · ${esc(actorLabel((r.history || []).slice(-1)[0]?.by))}</span><button type="button" class="o-btn small" data-nsx="${esc(r.id)}">노쇼 취소</button></div>`).join("")}</td></tr>`).join("")}</tbody></table>` : `<p class="o-muted">이번 학기 노쇼 기록이 없습니다.</p>`);
  return { rows, total: list.length, blocked, html };
}
async function cancelNoShow(id) {
  const box = document.createElement("div");
  box.className = "o-modal";
  box.innerHTML = `<form class="o-modal-in o-form"><b>노쇼 취소</b>
    <label class="o-radio"><input type="radio" name="to" value="onsite" checked>실제로 방문함 → '현장 요청서 작성' 단계로</label>
    <label class="o-radio"><input type="radio" name="to" value="canceled">사유 인정 → '취소'로 처리 (노쇼 횟수에서 빠짐)</label>
    <label>사유 *<input name="why" required maxlength="100" placeholder="예: 지각 방문 후 정상 이용, 시스템 오류"></label>
    <div class="o-row"><button class="o-btn primary">노쇼 취소</button><button type="button" class="o-btn" data-x>닫기</button></div></form>`;
  box.onclick = (e) => { if (e.target === box || e.target.closest("[data-x]")) box.remove(); };
  box.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, to = f.to.value, why = f.why.value.trim();
    try {
      await fb.writeBatch(db).update(fb.doc(col.req, id), { status: to, noShowVoid: { why, by: actor(), at: Date.now() }, updatedAt: Date.now(), history: hist(to, `노쇼 취소: ${why}`) }).commit();
      toast(to === "onsite" ? "노쇼를 취소하고 요청서 작성 단계로 바꿨습니다." : "노쇼를 취소(사유 인정)했습니다."); box.remove();
    } catch (err) { console.error(err); toast("처리하지 못했습니다."); }
  };
  document.body.appendChild(box); box.querySelector("[name=why]").focus();
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-nsx]"); if (b) cancelNoShow(b.dataset.nsx); });
const nameLink = (r) => `<a class="o-name" href="#/staff/record/${esc(r.id)}">${esc(r.name)}</a>`;

// 휴대폰에서 표를 카드로 보여 주기 위해 각 칸에 머리글 이름을 붙임 (CSS가 사용)
let labeler = null;
function labelTables() {
  document.querySelectorAll(".ops table.o-table").forEach((t) => {
    const heads = [...t.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    t.querySelectorAll("tbody tr").forEach((tr) => [...tr.children].forEach((td, i) => { if (heads[i] && !td.dataset.label) td.dataset.label = heads[i]; }));
  });
}
function shell(inner, back = false) {
  $app().innerHTML = `<div class="ops">
    <header class="o-top"><div class="o-wrap">
      ${back ? `<a href="${listHash()}" class="o-link">‹ 목록</a>` : `<b>3D프린터 운영</b>`}
      <nav class="o-nav">
        <a href="#/staff">콘솔</a><a href="#/staff/board">전체 현황</a><a href="#/staff/printers">프린터</a><a href="#/staff/survey">만족도</a><a href="#/staff/qna">Q&amp;A</a>
        ${isAdmin() ? `<a href="#/staff/admin">관리</a>` : ""}
        <span class="o-role">${me.role === "admin" ? "관리자" : "매니저"} · ${esc(me.name)}</span>
        <button class="o-btn ghost" id="out">로그아웃</button>
      </nav></div></header>
    <main class="o-wrap">${inner}</main></div>`;
  if (!labeler) { labeler = new MutationObserver(labelTables); labeler.observe($app(), { childList: true, subtree: true }); }
  document.getElementById("out").onclick = () => logout("로그아웃했습니다.");
}
// 사진 촬영·앨범 선택기 (이용기록 입력 / 사진 추가 화면 공용)
const shotsHtml = () => `<div class="o-shots">
    <label class="o-shot-btn"><input type="file" id="cam" accept="image/*" capture="environment" hidden>📷 카메라로 촬영</label>
    <label class="o-shot-btn"><input type="file" id="alb" accept="image/*" multiple hidden>🖼 앨범에서 선택</label>
  </div><div class="o-thumbs" id="thumbs"></div>`;
function makeShots(maxFn) {
  let shots = [];
  const draw = () => {
    const el = document.getElementById("thumbs"); if (!el) return;
    el.querySelectorAll("img").forEach((i) => URL.revokeObjectURL(i.src));
    el.innerHTML = shots.map((f, i) => `<div class="o-thumb"><img src="${URL.createObjectURL(f)}" alt="사진 ${i + 1}"><button type="button" data-rm="${i}" aria-label="사진 ${i + 1} 삭제">×</button></div>`).join("")
      + (shots.length ? `<span class="o-muted">${shots.length}/${maxFn()}장 · 저장할 때 올라갑니다</span>` : "");
  };
  const add = (input) => {
    const a = [...input.files].filter((f) => f.type.startsWith("image/"));
    input.value = "";
    if (shots.length + a.length > maxFn()) toast(`사진은 ${maxFn()}장까지입니다.`);
    shots = [...shots, ...a].slice(0, Math.max(0, maxFn()));
    draw();
  };
  return {
    files: () => shots.slice(0, Math.max(0, maxFn())),
    reset: () => { shots = []; draw(); },
    bind: () => {
      document.getElementById("cam").onchange = (e) => add(e.target);
      document.getElementById("alb").onchange = (e) => add(e.target);
      document.getElementById("thumbs").onclick = (e) => { const b = e.target.closest("[data-rm]"); if (b) { shots.splice(Number(b.dataset.rm), 1); draw(); } };
      draw();
    }
  };
}
const badge = (s) => `<span class="o-badge ob-${s}">${STATUS[s]?.label || s}</span>`;
// 휴대폰 화면: 예약 목록을 한눈에 보는 짧은 카드로
const isNarrow = () => window.matchMedia("(max-width: 640px)").matches;
const mCard = (r, { head, sub, extra = "", actions = "", past = false }) => `<div class="m-item${past ? " o-past" : ""}">
  <div class="m-top"><b>${head}</b>${badge(r.status)}${waitTag(r)}</div>
  <div class="m-mid"><b>${nameLink(r)}</b> <span>${esc(r.studentNo)}</span> · 파일 ${Number(r.files) || 0}개 · 자격증 ${esc(r.cert || "-")}${certTag(r)}</div>
  ${sub ? `<div class="m-sub">${sub}</div>` : ""}${extra}${actions.trim() ? `<div class="m-act">${actions}</div>` : ""}</div>`;
const waitTag = (r) => (r.overDay && ["booked", "onsite", "printing"].includes(r.status) ? ` <span class="o-wait" title="하루 기본 파일 수를 넘어 출력 대기로 접수">출력 대기</span>` : "");
const hist = (status, memo = "") => fb.arrayUnion({ status, at: Date.now(), by: actor(), memo });

// ---------- 로그인 ----------
export function login() {
  $app().innerHTML = `<div class="ops"><main class="o-wrap o-login">
    <h1>운영자 로그인</h1><p class="o-muted">관리자가 등록한 구글 계정만 들어갈 수 있습니다.</p>
    ${me.role === "unregistered" ? `<p class="o-alert">${esc(me.email)} 계정은 등록되어 있지 않습니다.</p>` : ""}
    <button class="o-btn primary" id="g">구글 계정으로 로그인</button>
    ${me.role === "unregistered" ? `<button class="o-btn" id="o2">다른 계정으로</button>` : ""}
    <p><a href="#/">학생 화면으로</a></p></main></div>`;
  document.getElementById("g").onclick = async () => {
    try { const p = new fb.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" }); await fb.signInWithPopup(auth, p); }
    catch { toast("로그인하지 못했습니다."); }
  };
  const o2 = document.getElementById("o2");
  if (o2) o2.onclick = () => logout();
}

// ---------- 공통 데이터 구독 ----------
// 노쇼 자동 처리: 예약 시각 + 기준 분이 지나도록 '방문 예약' 상태면 노쇼로 바꿈 (운영자 화면이 열려 있을 때 1분마다 확인)
const autoNoShowBusy = new Set();
async function autoNoShow(list) {
  const due = list.filter((r) => r.date && r.time && noShowDue(r) && !autoNoShowBusy.has(r.id));
  if (!due.length) return;
  due.forEach((r) => autoNoShowBusy.add(r.id));
  try {
    const b = fb.writeBatch(db);
    due.slice(0, 400).forEach((r) => b.update(fb.doc(col.req, r.id), { status: "noshow", updatedAt: Date.now(),
      history: fb.arrayUnion({ status: "noshow", at: Date.now(), by: actor(), memo: `자동 처리(예약 ${site.noShowMinutes}분 경과)` }) }));
    await b.commit();
  } catch (e) { console.error(e); }
  finally { due.forEach((r) => autoNoShowBusy.delete(r.id)); }
}
// 목록이 오래 안 오면(카카오톡 등 앱 안 브라우저) 안내
function slowBanner() {
  if (document.getElementById("slowBox")) return;
  const inApp = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent), kakao = /KAKAOTALK/i.test(navigator.userAgent);
  const box = document.createElement("div"); box.id = "slowBox"; box.className = "o-alert o-slow";
  box.innerHTML = `목록을 불러오는 데 시간이 걸리고 있습니다. ${inApp ? "카카오톡 등 <b>앱 안 브라우저</b>에서는 잘 안 될 수 있어요." : "네트워크를 확인해 주세요."}
    <div class="o-row">${kakao ? `<a class="o-btn small primary" href="kakaotalk://web/openExternal?url=${encodeURIComponent(location.href)}">기본 브라우저로 열기</a>` : ""}<button type="button" class="o-btn small" onclick="location.reload()">새로고침</button></div>`;
  document.querySelector(".ops main")?.prepend(box);
}
function watchAll(cb) {
  let last = [], got = false;
  const slow = setTimeout(() => { if (!got) slowBanner(); }, 8000);
  unsubs.push(() => clearTimeout(slow));
  const t = setInterval(() => autoNoShow(last), 60000);
  unsubs.push(() => clearInterval(t));
  unsubs.push(fb.onSnapshot(fb.query(col.req, fb.orderBy("createdAt", "desc")), (s) => { got = true; document.getElementById("slowBox")?.remove(); last = s.docs.map((d) => d.data()); autoNoShow(last).catch(() => {}); cb(last); }, () => toast("목록을 불러오지 못했습니다.")));
}
function watchPrinters(cb) {
  unsubs.push(fb.onSnapshot(col.printers, (s) => {
    const m = {}; s.docs.forEach((d) => { m[d.id] = d.data(); });
    cb(C.PRINTERS.map((p) => ({ ...p, ...(m[p.id] || { status: "ok" }) })));
  }, () => {}));
}

// ---------- 콘솔 ----------
export function console_() {
  let all = [], printers = [], notes = {};
  lastList = "#/staff";
  const noteOf = (r) => notes[r.id] ?? r.staffNote ?? "";
  shell(`<div class="o-head"><h1>콘솔 <small>${dateLabel(today())}</small></h1><span id="pr" class="o-muted"></span></div>
    <div class="o-kpis" id="k"></div>
    <section class="o-card o-form" id="memoBox"><h2>${dateLabel(today())} 출력 주의사항 <small class="o-muted">운영자끼리만 보입니다 · 댓글 가능 · 개인정보 금지</small></h2>
      <form id="mf" class="o-memo-new"><textarea name="text" rows="2" maxlength="2000" required placeholder="출력할 때 주의할 점 (장비 이상, 재료 부족, 설정 변경 등)"></textarea><button class="o-btn primary">주의사항 남기기</button></form>
      <div id="ml"><p class="o-muted">불러오는 중…</p></div></section>
    <section class="o-card"><h2>오늘 방문 예약</h2><div id="t"></div></section>
    <section class="o-card o-fold"><button type="button" class="o-foldbtn" id="nsBtn" aria-expanded="false"><b>노쇼 기록</b><span id="nsCnt"></span><i>펼치기 ▾</i></button><div id="ns" hidden></div></section>`);
  let nsOpen = false;
  document.getElementById("nsBtn").onclick = () => {
    nsOpen = !nsOpen; const b = document.getElementById("nsBtn");
    b.setAttribute("aria-expanded", nsOpen); b.querySelector("i").textContent = nsOpen ? "접기 ▴" : "펼치기 ▾";
    document.getElementById("ns").hidden = !nsOpen;
  };
  memoBoard();
  const draw = () => {
    // 오늘 방문 예약: 취소·노쇼는 빼고 시간순, 예약 시간대(1시간)가 지난 건 맨 아래 (출력 진행 중은 제외)
    const isPast = (r) => !["onsite", "printing"].includes(r.status) && new Date() >= slotAt(r, 60);
    const td = all.filter((r) => r.date === today() && r.time && !["canceled", "noshow"].includes(r.status))
      .sort((a, b) => (isPast(a) - isPast(b)) || a.time.localeCompare(b.time));
    const cnt = (f) => all.filter(f).length;
    document.getElementById("k").innerHTML = [
      ["오늘 예약", td.length], ["출력 중", cnt((r) => r.status === "printing")], ["기록 입력 대기", cnt((r) => r.status === "onsite")],
      ["수령 대기", cnt((r) => r.status === "done")], ["활용·설문 대기", cnt((r) => ["received", "used"].includes(r.status))], ["누적 완료", cnt((r) => r.status === "surveyed")]
    ].map(([l, n]) => `<div class="o-kpi"><b>${n}</b><span>${l}</span></div>`).join("");
    const ok = printers.filter((p) => p.status === "ok").length;
    document.getElementById("pr").textContent = printers.length ? `사용 가능 프린터 ${ok}/${C.PRINTERS.length}` : "";
    // 비고 입력 중에는 표를 다시 그리지 않음 (입력 내용 보존)
    const acts = (r) => `${r.status === "booked" ? `<button class="o-btn small primary" data-onsite="${r.id}">방문·요청서 작성</button><button class="o-btn small" data-noshow="${r.id}">노쇼</button>` : ""}
      ${["onsite", "printing"].includes(r.status) ? `<a class="o-btn small primary" href="#/staff/record/${esc(r.id)}">이용기록 입력</a>` : ""}
      ${r.status === "done" ? `<button class="o-btn small" data-recv="${r.id}">수령 처리</button>` : ""}
      ${PHOTO_ADD_STATUS.includes(r.status) ? `<a class="o-btn small" href="#/staff/photos/${esc(r.id)}">사진 추가</a>` : ""}`;
    const noteIn = (r) => `<input class="o-note" data-note="${esc(r.id)}" value="${esc(noteOf(r))}" maxlength="200" placeholder="비고 입력" aria-label="${esc(r.name)} 비고">`;
    if (document.activeElement?.dataset?.note) { /* 비고 입력 중: 다시 그리지 않음 */ }
    else if (isNarrow()) document.getElementById("t").innerHTML = td.length ? `<div class="m-list">${td.map((r) => mCard(r, { head: esc(r.time) + (isPast(r) ? ` <small class="o-muted">지난 시간</small>` : ""), past: isPast(r), extra: `<div class="m-note">${noteIn(r)}</div>`, actions: acts(r) })).join("")}</div>` : `<p class="o-muted">오늘 예약이 없습니다.</p>`;
    else document.getElementById("t").innerHTML = td.length ? `<table class="o-table"><thead><tr><th>시간</th><th>학번</th><th>이름</th><th>자격증</th><th>파일</th><th>상태</th><th>비고</th><th></th></tr></thead><tbody>
      ${td.map((r) => `<tr class="${isPast(r) ? "o-past" : ""}"><td>${esc(r.time)}${isPast(r) ? ` <small class="o-muted">지남</small>` : ""}</td><td>${esc(r.studentNo)}</td><td>${nameLink(r)}</td><td>${esc(r.cert)}${certTag(r)}</td><td>${r.files}</td><td>${badge(r.status)}${waitTag(r)}</td>
      <td><input class="o-note" data-note="${esc(r.id)}" value="${esc(noteOf(r))}" maxlength="200" placeholder="비고 입력" aria-label="${esc(r.name)} 비고"></td>
      <td class="o-actions">${r.status === "booked" ? `<button class="o-btn small primary" data-onsite="${r.id}">방문·요청서 작성</button><button class="o-btn small" data-noshow="${r.id}">노쇼</button>` : ""}
      ${["onsite", "printing"].includes(r.status) ? `<a class="o-btn small primary" href="#/staff/record/${esc(r.id)}">이용기록 입력</a>` : ""}
      ${r.status === "done" ? `<button class="o-btn small" data-recv="${r.id}">수령 처리</button>` : ""}
      ${PHOTO_ADD_STATUS.includes(r.status) ? `<a class="o-btn small" href="#/staff/photos/${esc(r.id)}">사진 추가</a>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="o-muted">오늘 예약이 없습니다.</p>`;
    const nsx = noShowSummary(all);
    document.getElementById("nsCnt").textContent = nsx.rows.length ? `이번 학기 ${nsx.rows.length}명 · ${nsx.total}건${nsx.blocked ? ` · 예약 불가 ${nsx.blocked}명` : ""}` : "이번 학기 없음";
    document.getElementById("ns").innerHTML = nsx.html;
  };
  $app().onchange = async (e) => {
    const n = e.target.closest("[data-note]"); if (!n) return;
    const r = all.find((x) => x.id === n.dataset.note), v = n.value.trim();
    if (!r || v === noteOf(r)) return;
    try {
      const b = fb.writeBatch(db);
      b.set(fb.doc(col.notes, r.id), { text: v, by: actor(), at: Date.now() });
      if ("staffNote" in r) b.update(fb.doc(col.req, r.id), { staffNote: fb.deleteField() }); // 예전 위치(학생도 읽을 수 있던 곳)에서 옮김
      await b.commit(); n.classList.add("saved"); setTimeout(() => n.classList.remove("saved"), 1200); toast("비고를 저장했습니다."); }
    catch { toast("비고를 저장하지 못했습니다."); }
  };
  $app().onkeydown = (e) => { if (e.key === "Enter" && e.target.dataset?.note) e.target.blur(); };
  $app().onclick = async (e) => {
    const t = e.target.closest("[data-onsite],[data-noshow],[data-recv]");
    if (!t) return;
    const id = t.dataset.onsite || t.dataset.noshow || t.dataset.recv, r = all.find((x) => x.id === id), ref = fb.doc(col.req, id);
    try {
      if (t.dataset.onsite) { await fb.writeBatch(db).update(ref, { status: "onsite", updatedAt: Date.now(), history: hist("onsite") }).commit(); location.hash = `#/staff/record/${id}`; }
      if (t.dataset.noshow) {
        const [y, m, d] = r.date.split("-").map(Number), due = new Date(y, m - 1, d, Number(r.time.slice(0, 2)), (Number(r.time.slice(3, 5)) || 0) + site.noShowMinutes);
        if (new Date() < due && !confirm(`예약 후 ${site.noShowMinutes}분이 지나지 않았습니다. 그래도 노쇼로 처리할까요?`)) return;
        await fb.writeBatch(db).update(ref, { status: "noshow", updatedAt: Date.now(), history: hist("noshow") }).commit();
      }
      if (t.dataset.recv) await fb.writeBatch(db).update(ref, { status: "received", receivedAt: Date.now(), updatedAt: Date.now(), history: hist("received", "대리 수령 확인") }).commit();
    } catch (err) { console.error(err); toast("처리하지 못했습니다."); }
  };
  unsubs.push(fb.onSnapshot(col.notes, (q) => { notes = Object.fromEntries(q.docs.map((d) => [d.id, d.data().text || ""])); draw(); }, () => {}));
  watchAll((x) => { all = x; draw(); });
  watchCerts(() => { if (all.length) draw(); });
  watchPrinters((p) => { printers = p; draw(); });
}

// ---------- 이용기록 입력 (장비 선택 → 자동 출력 중) · 완료 후 기록 보기·수정 ----------
// 하루 파일 수 합계(printDayCounts)를 '출력 가능' 파일 기준으로 다시 맞춤. 반려 파일은 하루 한도에서 빠짐
async function syncDay(r) {
  try {
    const dRef = fb.doc(col.days, `${r.studentNo}_${r.date}`), dc = await fb.getDoc(dRef);
    if (!dc.exists()) return;
    const all = await fb.getDocs(fb.query(col.req, fb.where("studentNo", "==", r.studentNo)));
    const sum = all.docs.map((d) => d.data()).filter((x) => x.date === r.date && !["canceled", "noshow"].includes(x.status)).reduce((a, x) => a + okFiles(x), 0);
    if ((dc.data().count || 0) !== sum) await fb.writeBatch(db).update(dRef, { count: sum }).commit();
  } catch (e) { console.warn("하루 파일 수 갱신 실패", e); }
}
const FORM_STATUS = ["onsite", "printing", "done", "received", "used", "surveyed"];
const AFTER_DONE = ["done", "received", "used", "surveyed"];
// 사진 목록 → 크게 보기·내려받기용 이름 붙이기
const namedPhotos = (r, all) => {
  const d = all.filter((p) => p.kind === "done"), u = all.filter((p) => p.kind === "usage");
  return [...d.map((p, i) => ({ ...p, name: photoName(r, "완료사진", i + 1) })), ...u.map((p, i) => ({ ...p, name: photoName(r, "활용사진", i + 1) }))];
};
const thumbRow = (list, offset = 0) => `<div class="o-thumbs">${list.map((p, i) => `<button type="button" class="o-thumb pv-open" data-pv="${offset + i}" aria-label="${esc(p.name)} 크게 보기"><img src="${p.data}" alt=""></button>`).join("")}</div>`;
export function record(id) {
  let pickedInit = false;
  // picked[i] = 파일 i+1을 출력하는 프린터 번호 (아직 없으면 null), names[i] = 파일 이름
  let names = [], errs = [], sts = [];
  let r = null, printers = [], picked = [], renderedStatus = null, opNow = "", noteText = "", photos = [];
  const shots = makeShots(() => Math.max(0, C.MAX_PHOTOS - photos.filter((p) => p.kind === "done").length));
  shell(`<div id="rc"><p class="o-muted">불러오는 중…</p></div>`, true);
  const drawPhotos = async () => {
    photos = r ? namedPhotos(r, await loadPhotos(id).catch(() => [])) : [];
    const el = document.getElementById("rph"); if (!el) return;
    const d = photos.filter((p) => p.kind === "done"), u = photos.filter((p) => p.kind === "usage");
    el.innerHTML = `<div class="o-prow"><h2>사진 <small class="o-muted">눌러서 크게 보기 · 파일 이름: 날짜_학번_이름</small></h2>
        <div class="o-row">${photos.length ? `<button type="button" class="o-btn small" id="dlAll">사진 모두 받기 (${photos.length}장)</button>` : ""}${isAdmin() && photos.length ? `<a class="o-btn small ghost" href="#/staff/photos/${esc(id)}">사진 관리(삭제)</a>` : ""}</div></div>
      <h3 class="o-sub">출력 완료 사진 <small class="o-muted">${d.length}/${C.MAX_PHOTOS}장</small></h3>
      ${d.length ? thumbRow(d) : `<p class="o-muted">아직 없습니다.${FORM_STATUS.includes(r.status) ? " 아래 '출력 완료 사진'에서 올려 주세요." : ""}</p>`}
      <h3 class="o-sub">활용 사진 <small class="o-muted">학생이 등록 · ${u.length}장</small></h3>
      ${u.length ? `${r.usageNote ? `<p class="o-usage">${esc(r.usageNote)}</p>` : ""}${thumbRow(u, d.length)}` : `<p class="o-muted">${r.status === "received" && r.receivedAt ? `아직 없습니다. 등록 기한 ${fmtTime(usageDueAt(r))}` : "아직 없습니다."}</p>`}`;
    const dl = document.getElementById("dlAll");
    if (dl) dl.onclick = () => downloadZip(photos, `${photoName(r, "사진", "").replace(/_사진\.jpg$/, "")}.zip`);
    const left = C.MAX_PHOTOS - d.length, up = document.getElementById("rup");
    if (up) { up.hidden = left <= 0; const t = document.getElementById("rupn"); if (t) t.textContent = left > 0 ? `${left}장 더 올릴 수 있어요 · 출력물만 나오게` : ""; }
  };
  const draw = () => {
    if (!r) return;
    const rec = r.record || {};
    if (!pickedInit) {
      picked = Array.from({ length: r.files }, (_, i) => rec.printers?.[i] ?? null);
      names = Array.from({ length: r.files }, (_, i) => rec.fileNames?.[i] || "");
      errs = Array.from({ length: r.files }, (_, i) => rec.fileErrors?.[i] || "");
      sts = Array.from({ length: r.files }, (_, i) => fileState(rec, i));
      pickedInit = true;
    }
    // 출력 중 장비 옮기기: 이 예약이 쓰던 프린터(출력 중)도 목록에 보이게
    const mine = rec.printers || [];
    const avail = printers.filter((p) => p.status === "ok" || picked.includes(p.no) || (r.status === "printing" && mine.includes(p.no)));
    const moved = r.status === "printing" && picked.some((n, i) => n !== (mine[i] ?? null));
    const chips = avail.map((p) => `<button type="button" class="o-pchip ${picked.includes(p.no) ? "on" : ""}" data-no="${p.no}">${esc(p.name)}<small>${p.no === 23 ? "스케치 스프린트" : "리플리케이터+"}</small></button>`).join("") || `<p class="o-muted">사용 가능한 프린터가 없습니다.</p>`;
    // 입력 중인 내용이 지워지지 않도록, 상태가 같으면 장비 목록만 갱신
    if (document.getElementById("rf") && renderedStatus === r.status) {
      document.getElementById("pp").innerHTML = chips;
      document.getElementById("pcount").textContent = `${full().length}/${r.files} 선택`;
      syncFiles(avail);
      const mv = document.getElementById("moveBox"); if (mv) mv.hidden = !moved;
      return;
    }
    if (document.getElementById("rph") && renderedStatus === r.status) return;
    renderedStatus = r.status;
    const editOnly = AFTER_DONE.includes(r.status), form = FORM_STATUS.includes(r.status);
    document.getElementById("rc").innerHTML = `<div class="o-head"><div class="o-row"><a class="o-btn small" href="${listHash()}">← 목록으로</a><h1>${form ? (editOnly ? "이용기록" : "이용기록 입력") : "예약 정보"}</h1></div>${badge(r.status)}${waitTag(r)}</div>
    <div class="o-info"><span>예약 <b>${r.date ? dateLabel(r.date) : "-"} ${esc(r.time || "")}</b></span><span>학번 <b>${esc(r.studentNo)}</b></span><span>이름 <b>${esc(r.name)}</b></span><span>자격증 <b>${esc(r.cert)}</b><span id="rcert">${certTag(r)}</span></span><span>파일 <b>${r.files}개</b></span>${rec.operator ? `<span>출력 담당 <b>${esc(rec.operator)}</b></span>` : ""}${noteText || r.staffNote ? `<span>비고 <b>${esc(noteText || r.staffNote)}</b></span>` : ""}${usageOverdue(r) ? `<span class="o-warn">활용 사진 기한 지남 (다음 예약 전 등록 필요)</span>` : ""}</div>
    <section class="o-card" id="rph"><p class="o-muted">사진 불러오는 중…</p></section>
    ${form ? `<form class="o-card o-form" id="rf">
      <h2>요청서 내용</h2>
      <div class="o-grid">
        <label>학과/소속<input name="dept" value="${esc(rec.dept || "")}"></label>
        <label>출력물 이름 *<input name="title" required value="${esc(rec.title || "")}"></label>
        <label>사용 목적 *<select name="purpose" required>${["", ...site.purposes, ...(rec.purpose && !site.purposes.includes(rec.purpose) ? [rec.purpose] : [])].map((o) => `<option ${rec.purpose === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>
        <label>재료 · 색상<input name="material" list="matList" value="${esc(rec.material || site.materials[0] || "")}"><datalist id="matList">${site.materials.map((m) => `<option value="${esc(m)}">`).join("")}</datalist></label>
        <label>수량<input name="qty" type="number" min="1" value="${esc(rec.qty || 1)}"></label>
        <label>출력 시작<input name="start" type="time" value="${esc(rec.start || "")}"></label>
        <label>출력 종료(예정)<input name="end" type="time" value="${esc(rec.end || "")}"></label>
      </div>
      <h2>사용 장비 <small class="o-muted">파일 1개 = 프린터 1대 · 오른쪽에서 파일별 상태(출력 중·완료·재출력·오류·불가) 바로 저장 · <span id="pcount">${full().length}/${r.files} 선택</span> · 아래 프린터를 누르면 빈 파일에 차례로 배정</small></h2>
      <div class="o-files" id="ff">${names.map((nm, i) => `<div class="o-file"><b>파일 ${i + 1}</b>
        <input data-fname="${i}" value="${esc(nm)}" maxlength="60" placeholder="파일 이름 (예: 담장${i + 1}.stl)" aria-label="파일 ${i + 1} 이름">
        <select data-slot="${i}" aria-label="파일 ${i + 1} 프린터"></select>
        <select data-fst="${i}" class="o-fst" aria-label="파일 ${i + 1} 출력 상태"></select>
        <input class="o-ferr" data-ferr="${i}" value="${esc(errs[i])}" maxlength="100" placeholder="출력 오류 사유 (선택, 학생에게 보임)" aria-label="파일 ${i + 1} 오류 사유" hidden></div>`).join("")}</div>
      <div class="o-printers" id="pp">${chips}</div>
      ${r.status === "printing" ? `<div class="o-row o-move" id="moveBox" ${moved ? "" : "hidden"}><span>장비를 옮겼나요? 바뀐 장비로 저장하면 이전 장비는 '사용 가능', 새 장비는 '출력 중'이 됩니다.</span><button type="button" class="o-btn primary" id="moveBtn">장비 변경 저장</button><button type="button" class="o-btn" id="moveUndo">되돌리기</button></div>
      <p class="o-muted o-movehint">출력 중 다른 프린터로 옮겼다면 장비를 다시 골라 '장비 변경 저장'을 누르세요.</p>` : ""}
      ${editOnly ? "" : `<div class="o-row">
        <button type="button" class="o-btn primary" id="startBtn" ${r.status === "onsite" ? "" : "disabled"}>출력 시작 · 담당자 선택 (장비 자동 '출력 중')</button>
      </div>`}
      <h2>출력 결과</h2>
      <div class="o-row">${["성공", "부분 실패·재출력", "실패"].map((x) => `<label class="o-radio"><input type="radio" name="result" value="${x}" ${rec.result === x ? "checked" : ""}>${x}</label>`).join("")}</div>
      <div id="rup"><h2>출력 완료 사진 올리기 <small class="o-muted" id="rupn">최대 ${C.MAX_PHOTOS}장 · 출력물만 나오게</small></h2>
      ${shotsHtml()}</div>
      <label>메모 <small class="o-muted">개인정보 금지</small><textarea name="memo" rows="2">${esc(rec.memo || "")}</textarea></label>
      <label class="o-check"><input type="checkbox" name="signed" ${rec.signed ? "checked" : ""} required>학생이 현장 요청서를 작성·서명했고 내용이 일치합니다.</label>
      <div class="o-row o-savebar"><button class="o-btn primary">${editOnly ? "기록 수정 저장" : "출력 완료 · 이용기록 저장"}</button>${editOnly ? "" : `<button type="button" class="o-btn" id="saveOnly">임시 저장</button>`}<a class="o-btn ghost" href="${listHash()}">목록으로</a></div>
    </form>` : `<p class="o-muted">${r.status === "booked" ? "아직 방문 전입니다. 콘솔에서 '방문·요청서 작성'을 누르면 이용기록을 입력할 수 있습니다." : r.status === "noshow" ? `노쇼로 처리된 예약입니다. 실제로 방문했거나 사유가 있으면 <button type="button" class="o-btn small" data-nsx="${esc(r.id)}">노쇼 취소</button>` : "이용기록이 없는 예약입니다."}</p>`}`;
    document.getElementById("rph").onclick = (e) => { const b = e.target.closest("[data-pv]"); if (b) viewPhotos(photos, Number(b.dataset.pv)); };
    drawPhotos();
    if (form) { bind(); syncFiles(avail); }
  };
  const formData = () => {
    const f = new FormData(document.getElementById("rf")), v = (k) => String(f.get(k) || "").trim();
    return { dept: v("dept"), title: v("title"), purpose: v("purpose"), material: v("material"), qty: Number(v("qty")) || 1, start: v("start"), end: v("end"),
      result: v("result"), memo: v("memo"), signed: !!f.get("signed"), printers: ready() ? [...picked] : full(), fileNames: names.map((x) => x.trim()), fileErrors: errs.map((x, i) => (picked[i] === 0 ? x.trim() : "")), fileStates: states(), operator: opNow || r.record?.operator || "", by: actor(), at: Date.now() };
  };
  // 파일별 출력 상태: 출력 불가는 프린터 0과 같이 움직임
  const states = () => picked.map((n, i) => (n === 0 ? "reject" : sts[i] || ""));
  const setFileState = async (i, v) => {
    const was = picked[i], live = !["onsite"].includes(r.status);
    if (v === "reject") picked[i] = 0; else if (was === 0) { picked[i] = null; if (v) toast(`파일 ${i + 1}의 프린터를 다시 골라 주세요.`); }
    sts[i] = v;
    if (live && picked[i] != null) {
      const b = fb.writeBatch(db), no = picked[i];
      b.update(fb.doc(col.req, r.id), { "record.printers": [...picked], "record.fileStates": states(), "record.fileErrors": errs.map((x, k) => (picked[k] === 0 ? x.trim() : "")), updatedAt: Date.now(),
        history: hist(r.status, `${names[i]?.trim() || "파일" + (i + 1)} ${FILE_STATE[v] || "상태 지움"}`) });
      if (r.status === "printing") {
        if (was > 0 && (v === "reject" || ["done", "error"].includes(v))) b.set(fb.doc(col.printers, `p${was}`), { status: "ok", updatedAt: Date.now(), by: actor() });
        if (no > 0 && ["printing", "reprint"].includes(v)) b.set(fb.doc(col.printers, `p${no}`), { status: "busy", reqId: r.id, user: r.name, studentNo: r.studentNo, fileIdx: i + 1, fileTotal: picked.length, fileName: names[i] || "", endAt: formData().end, operator: opNow || r.record?.operator || "", updatedAt: Date.now(), by: actor() });
      }
      try { await b.commit(); toast(`파일 ${i + 1}: ${FILE_STATE[v] || "상태 지움"}`); if (v === "reject" || was === 0) syncDay(r); }
      catch (err) { console.error(err); toast("상태를 저장하지 못했습니다."); }
    }
    draw();
  };
  const full = () => picked.filter((n) => n != null), ready = () => full().length === r.files;
  // 파일별 프린터 선택 상자: 다른 파일이 쓰는 프린터는 빼고 보여 줌
  const syncFiles = (avail) => {
    document.querySelectorAll("#ff [data-slot]").forEach((sel) => {
      const i = Number(sel.dataset.slot), cur = picked[i];
      sel.innerHTML = `<option value="">프린터 선택</option>` + avail.filter((p) => p.no === cur || !picked.includes(p.no)).map((p) => `<option value="${p.no}" ${p.no === cur ? "selected" : ""}>${esc(p.name)} 사용</option>`).join("")
        + `<option value="0" ${cur === 0 ? "selected" : ""}>출력 불가(반려)</option>`;
      sel.classList.toggle("on", cur > 0);
      sel.classList.toggle("err", cur === 0);
      const e = document.querySelector(`#ff [data-ferr="${i}"]`); if (e) e.hidden = cur !== 0;
      const st = document.querySelector(`#ff [data-fst="${i}"]`), sv = cur === 0 ? "reject" : sts[i] || "";
      if (st) { st.innerHTML = `<option value="">상태 —</option>` + Object.entries(FILE_STATE).map(([k, t]) => `<option value="${k}" ${k === sv ? "selected" : ""}>${t}</option>`).join(""); st.className = `o-fst fs-${sv}`; }
    });
  };
  const setPrinters = (batch, status) => picked.forEach((no, i) => no > 0 && batch.set(fb.doc(col.printers, `p${no}`), status === "busy"
    ? { status: "busy", reqId: r.id, user: r.name, studentNo: r.studentNo, fileIdx: i + 1, fileTotal: picked.length, fileName: names[i] || "", endAt: formData().end, operator: opNow || r.record?.operator || "", updatedAt: Date.now(), by: actor() }
    : { status: "ok", updatedAt: Date.now(), by: actor() }));
  // 고른 사진 올리기 (임시 저장 · 완료 저장 · 기록 수정 모두)
  const pushShots = async () => {
    const files = shots.files(); if (!files.length) return 0;
    await uploadPhotos(r.id, "done", files);
    shots.reset();
    return files.length;
  };
  const doneCount = () => photos.filter((p) => p.kind === "done").length;
  const bind = () => {
    shots.bind();
    document.getElementById("pp").onclick = (e) => {
      const b = e.target.closest("[data-no]"); if (!b) return;
      const no = Number(b.dataset.no);
      const at = picked.indexOf(no), empty = picked.indexOf(null);
      if (at >= 0) picked[at] = null;
      else if (empty >= 0) picked[empty] = no;
      else toast(`파일 ${r.files}개 → 프린터 ${r.files}대까지. 먼저 다른 프린터를 빼거나 파일별 선택 상자에서 바꾸세요.`);
      draw();
    };
    const ff = document.getElementById("ff");
    ff.oninput = (e) => {
      const t = e.target.closest("[data-fname]"); if (t) names[Number(t.dataset.fname)] = t.value;
      const er = e.target.closest("[data-ferr]"); if (er) errs[Number(er.dataset.ferr)] = er.value;
    };
    ff.onchange = async (e) => {
      const fs = e.target.closest("[data-fst]");
      if (fs) return setFileState(Number(fs.dataset.fst), fs.value);
      const t = e.target.closest("[data-slot]"); if (!t) return;
      const i = Number(t.dataset.slot), was = picked[i];
      picked[i] = t.value ? Number(t.value) : null;
      if (picked[i] === 0) sts[i] = "reject"; else if (was === 0) sts[i] = r.status === "printing" ? "printing" : "";
      draw();
    };
    const mb = document.getElementById("moveBtn");
    if (mb) mb.onclick = async () => {
      if (!ready()) return toast(`파일 ${r.files}개 모두 프린터를 정해 주세요.`);
      const old = r.record?.printers || [], off = old.filter((n) => n > 0 && !picked.includes(n)), on = picked.filter((n) => n > 0 && !old.includes(n));
      const desc = on.length || off.length ? `${off.map((n) => n + "번").join(",")} → ${on.map((n) => n + "번").join(",")}` : "파일·프린터 배정 변경";
      const b = fb.writeBatch(db), op = r.record?.operator || "";
      off.forEach((no) => b.set(fb.doc(col.printers, `p${no}`), { status: "ok", updatedAt: Date.now(), by: actor() }));
      picked.forEach((no, i) => no > 0 && b.set(fb.doc(col.printers, `p${no}`), { status: "busy", reqId: r.id, user: r.name, studentNo: r.studentNo, fileIdx: i + 1, fileTotal: picked.length, fileName: names[i] || "", endAt: formData().end, operator: op, updatedAt: Date.now(), by: actor() }));
      b.update(fb.doc(col.req, r.id), { "record.printers": [...picked], "record.fileNames": names.map((x) => x.trim()), "record.fileErrors": errs.map((x, i) => (picked[i] === 0 ? x.trim() : "")), "record.fileStates": states(), updatedAt: Date.now(), history: hist("printing", `장비 변경 ${desc}`) });
      mb.disabled = true;
      try { await b.commit(); toast(`장비를 바꿨습니다: ${desc}`); syncDay(r); }
      catch (err) { console.error(err); toast("장비를 바꾸지 못했습니다."); }
      mb.disabled = false;
    };
    const mu = document.getElementById("moveUndo");
    if (mu) mu.onclick = () => { picked = Array.from({ length: r.files }, (_, i) => r.record?.printers?.[i] ?? null); draw(); };
    const sb = document.getElementById("startBtn");
    if (sb) sb.onclick = async () => {
      if (!ready()) return toast(`파일 ${r.files}개 모두 프린터를 정해 주세요.`);
      const op = await pickOperator(r.record?.operator); if (!op) return;
      opNow = op;
      const b = fb.writeBatch(db);
      sts = picked.map((n, i) => (n === 0 ? "reject" : sts[i] || "printing"));
      b.update(fb.doc(col.req, r.id), { status: "printing", record: formData(), updatedAt: Date.now(), history: hist("printing", `${picked.map((n, i) => (n === 0 ? `${names[i]?.trim() || "파일" + (i + 1)} 출력 오류(반려)` : `${n}번${names[i] ? " " + names[i].trim() : ""}`)).join(", ")} · 담당 ${op}`) });
      setPrinters(b, "busy");
      try { await b.commit(); toast("출력을 시작했습니다."); syncDay(r); } catch (e) { console.error(e); toast("저장하지 못했습니다."); }
    };
    const so = document.getElementById("saveOnly");
    if (so) so.onclick = async () => {
      so.disabled = true;
      try {
        const n = await pushShots();
        await fb.writeBatch(db).update(fb.doc(col.req, r.id), { record: formData(), ...(n ? { donePhotoCount: doneCount() + n } : {}), updatedAt: Date.now() }).commit();
        syncDay(r); toast(n ? `임시 저장했습니다. 사진 ${n}장도 올렸습니다.` : "임시 저장했습니다."); await drawPhotos();
      } catch (err) { console.error(err); toast("저장하지 못했습니다."); }
      so.disabled = false;
    };
    document.getElementById("rf").onsubmit = async (e) => {
      e.preventDefault();
      const editOnly = AFTER_DONE.includes(r.status);
      if (!editOnly) sts = sts.map((s, i) => (picked[i] === 0 ? "reject" : ["", "printing", "reprint"].includes(s) ? "done" : s)); // 완료 저장: 진행 중인 파일은 출력 완료로
      const fd = formData();
      if (!fd.result) return toast("출력 결과를 선택해 주세요.");
      if (!ready()) return toast(`파일 ${r.files}개 모두 프린터를 정해 주세요.`);
      const btn = e.target.querySelector("button.primary:not([type=button])"), label = btn?.textContent;
      if (btn) { btn.disabled = true; btn.textContent = shots.files().length ? "사진 올리는 중…" : "저장 중…"; }
      try {
        const n = await pushShots();
        const b = fb.writeBatch(db);
        if (editOnly) b.update(fb.doc(col.req, r.id), { record: fd, donePhotoCount: doneCount() + n, updatedAt: Date.now() });
        else {
          b.update(fb.doc(col.req, r.id), { status: "done", record: fd, donePhotoCount: doneCount() + n, doneAt: Date.now(), updatedAt: Date.now(), history: hist("done", fd.result) });
          setPrinters(b, "ok");
          // 장비를 옮기고 '장비 변경 저장'을 안 눌렀어도 이전 장비까지 '사용 가능'으로
          (r.record?.printers || []).filter((n) => n > 0 && !picked.includes(n)).forEach((no) => b.set(fb.doc(col.printers, `p${no}`), { status: "ok", updatedAt: Date.now(), by: actor() }));
        }
        await b.commit(); syncDay(r);
        toast(editOnly ? (n ? `기록을 저장했습니다. 사진 ${n}장을 올렸습니다.` : "기록을 저장했습니다.") : "이용기록을 저장했습니다.");
        if (editOnly) { await drawPhotos(); if (btn) { btn.disabled = false; btn.textContent = label; } }
        else location.hash = listHash();
      } catch (err) {
        console.error(err); toast("저장하지 못했습니다.");
        if (btn) { btn.disabled = false; btn.textContent = label; }
      }
    };
  };
  unsubs.push(fb.onSnapshot(fb.doc(col.req, id), (s) => { r = s.exists() ? s.data() : null; if (!r) { document.getElementById("rc").innerHTML = `<p>없는 예약입니다. <a href="${listHash()}">목록으로</a></p>`; return; } draw(); }));
  fb.getDoc(fb.doc(col.notes, id)).then((d) => { if (d.exists() && d.data().text) { noteText = d.data().text; renderedStatus = null; draw(); } }).catch(() => {});
  watchPrinters((p) => { printers = p; draw(); });
  watchCerts(() => { const el = document.getElementById("rcert"); if (el && r) el.innerHTML = certTag(r); });
}

// ---------- 출력 완료 후 사진 추가 ----------
const PHOTO_ADD_STATUS = ["done", "received", "used", "surveyed"];
export function photosPage(id) {
  let r = null, have = [], usage = [];
  const left = () => C.MAX_PHOTOS - have.length;
  const shots = makeShots(left);
  shell(`<div id="pc"><p class="o-muted">불러오는 중…</p></div>`, true);
  const thumbs = (list) => `<div class="o-thumbs">${list.map((p, i) => `<div class="o-thumb"><img src="${p.data}" alt="사진 ${i + 1}" data-pid="${esc(p.id)}" class="pv-open">${isAdmin()
    ? `<button type="button" data-del="${esc(p.id)}" data-kind="${esc(p.kind)}" aria-label="사진 ${i + 1} 삭제">×</button>` : ""}</div>`).join("")}</div>`;
  const delPhoto = async (pid, kind) => {
    if (!isAdmin() || !confirm("이 사진을 삭제할까요? 삭제하면 되돌릴 수 없습니다.")) return;
    try {
      await fb.deleteDoc(fb.doc(photosOf(id), pid));
      const n = (kind === "usage" ? usage : have).filter((p) => p.id !== pid).length;
      await fb.writeBatch(db).update(fb.doc(col.req, id), { [kind === "usage" ? "usagePhotoCount" : "donePhotoCount"]: n, updatedAt: Date.now() }).commit();
      toast("사진을 삭제했습니다."); draw();
    } catch (err) { console.error(err); toast("삭제하지 못했습니다."); }
  };
  const draw = async () => {
    const all = await loadPhotos(id).catch(() => []);
    have = all.filter((p) => p.kind === "done"); usage = all.filter((p) => p.kind === "usage");
    const el = document.getElementById("pc"); if (!el) return;
    if (!r) { el.innerHTML = "<p>없는 예약입니다.</p>"; return; }
    if (!PHOTO_ADD_STATUS.includes(r.status)) { el.innerHTML = `<p class="o-muted">출력 완료 후에 사진을 추가할 수 있습니다. <a href="#/staff/record/${esc(id)}">이용기록 입력으로</a></p>`; return; }
    el.innerHTML = `<div class="o-head"><div class="o-row"><a class="o-btn small" href="#/staff/record/${esc(id)}">← 기록으로</a><h1>출력 완료 사진 추가</h1></div>${badge(r.status)}</div>
      <div class="o-info"><span>예약 <b>${dateLabel(r.date)} ${esc(r.time)}</b></span><span>학번 <b>${esc(r.studentNo)}</b></span><span>이름 <b>${esc(r.name)}</b></span><span>출력물 <b>${esc(r.record?.title || "-")}</b></span></div>
      <form class="o-card o-form" id="pf">
        <h2>등록된 사진 <small class="o-muted">${have.length}/${C.MAX_PHOTOS}장</small></h2>
        ${have.length ? thumbs(have) : `<p class="o-muted">아직 없습니다.</p>`}
        ${isAdmin() && usage.length ? `<h2>학생 활용 사진 <small class="o-muted">얼굴·학생증 등 개인정보가 보이면 삭제하세요</small></h2>${thumbs(usage)}` : ""}
        ${isAdmin() && all.length ? `<p class="o-muted">관리자: 사진의 × 를 눌러 삭제할 수 있습니다. 삭제한 사진은 되돌릴 수 없습니다.</p>` : ""}
        ${left() > 0 ? `<h2>사진 추가 <small class="o-muted">${left()}장 더 올릴 수 있어요 · 출력물만 나오게</small></h2>${shotsHtml()}
        <div class="o-row o-savebar"><button class="o-btn primary">사진 올리기</button><a class="o-btn" href="${listHash()}">목록으로</a></div>`
        : `<p class="o-muted">사진이 ${C.MAX_PHOTOS}장 모두 등록되어 더 올릴 수 없습니다.</p>`}
      </form>`;
    el.querySelectorAll("[data-del]").forEach((b) => { b.onclick = () => delPhoto(b.dataset.del, b.dataset.kind); });
    const named = namedPhotos(r, all);
    el.querySelectorAll("[data-pid]").forEach((im) => { im.onclick = () => viewPhotos(named, Math.max(0, named.findIndex((p) => p.id === im.dataset.pid))); });
    if (left() <= 0) return;
    shots.bind();
    document.getElementById("pf").onsubmit = async (e) => {
      e.preventDefault();
      const files = shots.files();
      if (!files.length) return toast("사진을 촬영하거나 선택해 주세요.");
      const btn = e.target.querySelector("button.primary");
      btn.disabled = true; btn.textContent = "사진 올리는 중…";
      try {
        await uploadPhotos(id, "done", files);
        await fb.writeBatch(db).update(fb.doc(col.req, id), { donePhotoCount: have.length + files.length, updatedAt: Date.now() }).commit();
        shots.reset(); toast(`사진 ${files.length}장을 올렸습니다.`); draw();
      } catch (err) { console.error(err); toast("올리지 못했습니다."); btn.disabled = false; btn.textContent = "사진 올리기"; }
    };
  };
  fb.getDoc(fb.doc(col.req, id)).then((s) => { r = s.exists() ? s.data() : null; draw(); }).catch(() => { document.getElementById("pc").innerHTML = "<p>불러오지 못했습니다.</p>"; });
}

// ---------- 활용 사진 미리보기 (팝업) ----------
async function previewUsage(id) {
  const box = document.createElement("div");
  box.className = "o-modal"; box.innerHTML = `<div class="o-modal-in"><div class="o-prow"><b>활용 사진</b><button class="o-btn small" data-x>닫기</button></div><p class="o-muted">불러오는 중…</p></div>`;
  box.onclick = (e) => { if (e.target === box || e.target.closest("[data-x]")) box.remove(); };
  document.body.appendChild(box);
  const all = await loadPhotos(id).catch(() => []), us = all.filter((p) => p.kind === "usage");
  const r = await fb.getDoc(fb.doc(col.req, id)).then((s) => s.data()).catch(() => ({}));
  box.querySelector(".o-muted").outerHTML = `<p class="o-muted">${esc(r?.name || "")} · ${esc(r?.record?.title || "")}</p>
    ${r?.usageNote ? `<p>${esc(r.usageNote)}</p>` : ""}
    <div class="o-prev">${us.map((p, i) => `<img src="${p.data}" alt="" class="pv-open" data-i="${i}">`).join("") || "<p class='o-muted'>활용 사진이 없습니다.</p>"}</div>
    <div class="o-row"><a class="o-btn small primary" href="#/staff/record/${esc(id)}">기록 보기</a>${us.length ? `<button type="button" class="o-btn small" data-zip>모두 받기</button>` : ""}${isAdmin() ? `<a class="o-btn small" href="#/staff/photos/${esc(id)}">사진 관리(삭제)</a>` : ""}</div>`;
  const named = us.map((p, i) => ({ ...p, name: photoName(r || {}, "활용사진", i + 1) }));
  box.querySelectorAll("[data-i]").forEach((im) => { im.onclick = () => viewPhotos(named, Number(im.dataset.i)); });
  const z = box.querySelector("[data-zip]"); if (z) z.onclick = () => downloadZip(named, `${photoName(r || {}, "활용사진", "").replace(/\.jpg$/, "")}.zip`);
  box.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => box.remove()));
}

// ---------- 만족도 조사: 현황 · 내려받기 · 문항 수정 ----------
export function surveyPage() {
  let all = [], st = {}, qs = surveyQs(), d1 = "", d2 = "";
  shell(`<div class="o-head"><h1>만족도 조사</h1><div class="o-row"><input type="date" id="d1"> ~ <input type="date" id="d2"><button class="o-btn primary" id="sx">결과 엑셀 내려받기</button></div></div>
    <div class="o-kpis" id="sk"></div><div id="sc"></div>
    <section class="o-card"><h2>응답 목록</h2><div id="sl2"></div></section>
    ${isAdmin() ? `<section class="o-card o-form"><h2>문항 수정 <small class="o-muted">별점(전체 만족도)은 맨 위 고정 · ▲▼로 순서 변경 · '문항 저장'을 눌러야 반영</small></h2><div id="qe"></div>
      <div class="o-row"><button type="button" class="o-btn" id="qadd">문항 추가</button><button type="button" class="o-btn ghost" id="qreset">기본 문항으로</button><button type="button" class="o-btn primary" id="qsave">문항 저장</button></div></section>` : ""}`);
  const q = (id) => document.getElementById(id);
  const ans = (r, qq) => r.survey?.answers?.[qq.id] ?? (qq.id === "again" ? r.survey?.again : qq.id === "comment" ? r.survey?.comment : "") ?? "";
  const rows = () => all.filter((r) => r.survey && (!d1 || r.date >= d1) && (!d2 || r.date <= d2)).sort((a, b) => (b.survey.at || 0) - (a.survey.at || 0));
  const draw = () => {
    const sv = rows(), n = sv.length, avg = n ? (sv.reduce((a, r) => a + r.survey.rating, 0) / n).toFixed(2) : "-";
    q("sk").innerHTML = [["응답 수", n], ["평균 별점", avg], ...[5, 4, 3, 2, 1].map((k) => [`★${k}`, sv.filter((r) => r.survey.rating === k).length])]
      .map(([l, v]) => `<div class="o-kpi"><b>${v}</b><span>${l}</span></div>`).join("");
    const bar = (o, k, tot) => `<div class="o-bar"><span>${esc(o)}</span><i style="width:${Math.round((k / (tot || 1)) * 100)}%"></i><b>${k}명 (${Math.round((k / (tot || 1)) * 100)}%)</b></div>`;
    q("sc").innerHTML = qs.filter((qq) => qq.type !== "text").map((qq) => {
      const vals = sv.map((r) => String(ans(r, qq) || "")).filter(Boolean);
      if (qq.type === "scale") {
        const nums = vals.map(Number).filter((x) => x >= 1 && x <= 5), a = nums.length ? (nums.reduce((x, y) => x + y, 0) / nums.length).toFixed(2) : "-";
        return `<section class="o-card"><h2>${esc(qq.label)} <small class="o-muted">점수형 · 평균 ${a}점 · ${nums.length}명</small></h2>${SCALE.slice().reverse().map((k) => bar(k + "점", nums.filter((x) => x === k).length, nums.length)).join("")}</section>`;
      }
      const picks = qq.type === "multi" ? vals.flatMap((v) => v.split(", ")) : vals;
      return `<section class="o-card"><h2>${esc(qq.label)} <small class="o-muted">${SURVEY_TYPES[qq.type] || ""} · ${vals.length}명 응답</small></h2>${(qq.options || []).map((o) => bar(o, picks.filter((x) => x === o).length, vals.length)).join("")}</section>`;
    }).join("");
    q("sl2").innerHTML = n ? `<table class="o-table"><thead><tr><th>응답일</th><th>이름</th><th>출력물</th><th>별점</th>${qs.map((qq) => `<th>${esc(qq.label)}</th>`).join("")}<th></th></tr></thead><tbody>
      ${sv.map((r) => `<tr><td>${r.survey.at ? fmtTime(r.survey.at) : esc(r.date)}</td><td>${esc(r.name)}</td><td>${esc(r.record?.title || "")}</td><td>★${r.survey.rating}</td>${qs.map((qq) => `<td>${esc(ans(r, qq))}</td>`).join("")}
      <td class="o-actions">${r.usagePhotoCount ? `<button type="button" class="o-btn small" data-usage="${esc(r.id)}">활용 사진</button>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="o-muted">응답이 없습니다.</p>`;
  };
  const drawQe = () => {
    if (!q("qe")) return;
    q("qe").innerHTML = qs.map((qq, i) => `<div class="o-qrow" data-i="${i}"><input data-k="label" value="${esc(qq.label)}" placeholder="질문">
      <select data-k="type">${Object.entries(SURVEY_TYPES).map(([v, l]) => `<option value="${v}" ${qq.type === v ? "selected" : ""}>${l}</option>`).join("")}</select>
      <input data-k="options" value="${esc((qq.options || []).join(", "))}" placeholder="${qq.type === "scale" ? "1점 · 5점 설명 (예: 매우 불만족, 매우 만족)" : "보기 (쉼표로 구분)"}" ${qq.type === "text" ? "hidden" : ""}>
      <label class="o-check"><input type="checkbox" data-k="required" ${qq.required ? "checked" : ""}>필수</label><span class="o-qmove"><button type="button" class="o-btn small" data-mv="${i}" data-d="-1" ${i === 0 ? "disabled" : ""} aria-label="위로">▲</button><button type="button" class="o-btn small" data-mv="${i}" data-d="1" ${i === qs.length - 1 ? "disabled" : ""} aria-label="아래로">▼</button></span><button type="button" class="o-btn small ghost" data-del="${i}">삭제</button></div>`).join("");
  };
  const readQe = () => [...document.querySelectorAll(".o-qrow")].map((el, i) => {
    const g = (k) => el.querySelector(`[data-k="${k}"]`);
    return { id: qs[i]?.id || "q" + Date.now().toString(36) + i, label: g("label").value.trim(), type: g("type").value,
      options: g("options").value.split(",").map((x) => x.trim()).filter(Boolean), required: g("required").checked };
  });
  $app().onclick = (e) => {
    const u = e.target.closest("[data-usage]"); if (u) return previewUsage(u.dataset.usage);
    const d = e.target.closest("[data-del]"); if (d) { qs = readQe(); qs.splice(Number(d.dataset.del), 1); drawQe(); }
    const mv = e.target.closest("[data-mv]");
    if (mv) { qs = readQe(); const i = Number(mv.dataset.mv), j = i + Number(mv.dataset.d); if (j >= 0 && j < qs.length) { [qs[i], qs[j]] = [qs[j], qs[i]]; drawQe(); } }
  };
  $app().onchange = (e) => { if (e.target.dataset?.k === "type") { qs = readQe(); drawQe(); } };
  q("d1").onchange = (e) => { d1 = e.target.value; draw(); }; q("d2").onchange = (e) => { d2 = e.target.value; draw(); };
  q("sx").onclick = async () => {
    const XLSX = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
    const sv = rows(), wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sv.map((r) => ({ 응답일: r.survey.at ? fmtTime(r.survey.at) : "", 예약일: r.date, 학번: r.studentNo, 이름: r.name,
      출력물: r.record?.title || "", 별점: r.survey.rating, ...Object.fromEntries(qs.map((qq) => [qq.label, ans(r, qq)])), 활용내용: r.usageNote || "" }))), "응답");
    const sum = [{ 항목: "응답 수", 값: sv.length }, { 항목: "평균 별점", 값: sv.length ? +(sv.reduce((a, r) => a + r.survey.rating, 0) / sv.length).toFixed(2) : "" }];
    qs.forEach((qq) => {
      const vals = sv.map((r) => String(ans(r, qq) || "")).filter(Boolean);
      if (qq.type === "scale") { const nums = vals.map(Number).filter((x) => x >= 1 && x <= 5); sum.push({ 항목: `${qq.label} - 평균 점수`, 값: nums.length ? +(nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2) : "" }); SCALE.forEach((k) => sum.push({ 항목: `${qq.label} - ${k}점`, 값: nums.filter((x) => x === k).length })); }
      else if (qq.type === "multi") (qq.options || []).forEach((o) => sum.push({ 항목: `${qq.label} - ${o}`, 값: vals.filter((v) => v.split(", ").includes(o)).length }));
      else if (qq.type === "choice") (qq.options || []).forEach((o) => sum.push({ 항목: `${qq.label} - ${o}`, 값: vals.filter((v) => v === o).length }));
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sum), "요약");
    XLSX.writeFile(wb, `만족도조사_${d1 || "전체"}_${d2 || today()}.xlsx`);
  };
  if (isAdmin()) {
    q("qadd").onclick = () => { qs = [...readQe(), { id: "q" + Date.now().toString(36), label: "", type: "choice", options: ["네", "아니요"], required: false }]; drawQe(); };
    q("qreset").onclick = () => { qs = DEFAULT_SURVEY.map((x) => ({ ...x })); drawQe(); };
    q("qsave").onclick = async () => {
      const nq = readQe();
      if (nq.some((x) => !x.label || (["choice", "multi"].includes(x.type) && x.options.length < 2))) return toast("질문을 입력하고, 선택형·복수 선택은 보기를 2개 이상 넣어 주세요.");
      try { await fb.setDoc(settingsRef, { ...st, capacity: st.capacity || C.DEFAULT_CAPACITY_PER_HOUR, surveyQuestions: nq }); st.surveyQuestions = nq; qs = nq; toast("문항을 저장했습니다."); draw(); drawQe(); }
      catch { toast("저장하지 못했습니다."); }
    };
  }
  fb.getDoc(settingsRef).then((s) => { st = s.exists() ? s.data() : {}; qs = surveyQs(st); draw(); drawQe(); }).catch(() => {});
  watchAll((x) => { all = x; draw(); });
}


// ---------- 운영자 메모 + 댓글 (콘솔 하단) ----------
function memoBoard() {
  const box = document.getElementById("memoBox"), ml = document.getElementById("ml");
  const mine = (x) => x.byEmail === me.email;
  let showOld = false;
  const one = (m) => `<article class="o-memo" data-m="${esc(m.id)}">
      <div class="o-prow"><b>${esc(actorLabel(m.by))}</b><small class="o-muted">${fmtTime(m.createdAt)}${m.updatedAt ? " · 수정됨" : ""}</small>
        <span class="o-actions">${mine(m) || isAdmin() ? `<button type="button" class="o-btn small ghost" data-medit>수정</button><button type="button" class="o-btn small ghost" data-mdel>삭제</button>` : ""}</span></div>
      <p class="o-memo-text">${esc(m.text)}</p>
      <div class="o-comments">${(m.comments || []).map((c, i) => `<div class="o-comment"><b>${esc(actorLabel(c.by))}</b> <span>${esc(c.text)}</span> <small class="o-muted">${fmtTime(c.at)}</small>
        ${c.byEmail === me.email || isAdmin() ? `<button type="button" class="o-btn small ghost" data-cdel="${i}">삭제</button>` : ""}</div>`).join("")}</div>
      <form class="o-cform"><input name="c" maxlength="500" placeholder="댓글 달기" required><button class="o-btn small">등록</button></form>
    </article>`;
  // 오늘 메모는 펼쳐서, 이전 메모는 토글로 날짜별
  const render = (list) => {
    const td = today(), now = list.filter((m) => ymd(new Date(m.createdAt)) === td), old = list.filter((m) => ymd(new Date(m.createdAt)) !== td);
    const byDay = {}; old.forEach((m) => { (byDay[ymd(new Date(m.createdAt))] ||= []).push(m); });
    ml.innerHTML = (now.length ? now.map(one).join("") : `<p class="o-muted">오늘 남긴 주의사항이 없습니다.</p>`)
      + (old.length ? `<button type="button" class="o-foldbtn o-oldbtn" data-mold aria-expanded="${showOld}"><b>이전 주의사항·메모</b><span>${old.length}건</span><i>${showOld ? "접기 ▴" : "펼치기 ▾"}</i></button>
        ${showOld ? `<div class="o-oldmemos">${Object.keys(byDay).sort().reverse().map((d) => `<h3 class="o-sub">${dateLabel(d)}</h3>${byDay[d].map(one).join("")}`).join("")}</div>` : ""}` : "");
  };
  let memos = [];
  unsubs.push(fb.onSnapshot(fb.query(col.memos, fb.orderBy("createdAt", "desc")), (q) => { memos = q.docs.map((d) => d.data()); render(memos); },
    () => { ml.innerHTML = `<p class="o-alert">메모를 불러오지 못했습니다. (Firestore 규칙 게시가 필요할 수 있습니다)</p>`; }));
  box.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === "mf") {
      const text = f.text.value.trim(); if (!text) return;
      const id = newId();
      try { await fb.setDoc(fb.doc(col.memos, id), { id, text, by: actor(), byEmail: me.email, createdAt: Date.now(), comments: [] }); f.reset(); }
      catch { toast("메모를 남기지 못했습니다."); }
      return;
    }
    const m = f.closest("[data-m]"); if (!m) return;
    const text = f.c.value.trim(); if (!text) return;
    try { await fb.setDoc(fb.doc(col.memos, m.dataset.m), { comments: fb.arrayUnion({ text, by: actor(), byEmail: me.email, at: Date.now() }) }, { merge: true }); }
    catch { toast("댓글을 달지 못했습니다."); }
  });
  box.addEventListener("click", async (e) => {
    if (e.target.closest("[data-mold]")) { showOld = !showOld; render(memos); return; }
    const m = e.target.closest("[data-m]"); if (!m) return;
    const memo = memos.find((x) => x.id === m.dataset.m); if (!memo) return;
    const ref = fb.doc(col.memos, memo.id);
    try {
      if (e.target.closest("[data-mdel]")) { if (confirm("메모를 삭제할까요? 댓글도 함께 지워집니다.")) await fb.deleteDoc(ref); }
      else if (e.target.closest("[data-medit]")) { const t = prompt("메모 수정", memo.text); if (t && t.trim() && t.trim() !== memo.text) await fb.setDoc(ref, { text: t.trim(), updatedAt: Date.now() }, { merge: true }); }
      else { const c = e.target.closest("[data-cdel]"); if (c && confirm("댓글을 삭제할까요?")) await fb.setDoc(ref, { comments: fb.arrayRemove(memo.comments[Number(c.dataset.cdel)]) }, { merge: true }); }
    } catch { toast("처리하지 못했습니다."); }
  });
}

// ---------- 출력 담당자 선택 (출력 시작 시) ----------
async function pickOperator(current = "") {
  let names = [];
  try { names = (await fb.getDocs(col.staff)).docs.map((d) => d.data().name).filter(Boolean); } catch { /* 규칙 게시 전: 본인만 */ }
  if (me.name && !names.includes(me.name)) names.unshift(me.name);
  names = [...new Set(names)].sort((a, b) => (a === (current || me.name) ? -1 : b === (current || me.name) ? 1 : a.localeCompare(b, "ko")));
  return new Promise((done) => {
    const box = document.createElement("div");
    box.className = "o-modal";
    box.innerHTML = `<div class="o-modal-in"><b>누가 출력을 걸었나요?</b><p class="o-muted">출력 담당자를 선택하면 출력이 시작됩니다.</p>
      <div class="o-oplist">${names.map((n) => `<button type="button" class="o-btn ${n === (current || me.name) ? "primary" : ""}" data-op="${esc(n)}">${esc(n)}</button>`).join("")}</div>
      <button type="button" class="o-btn ghost" data-x>취소</button></div>`;
    const close = (v) => { box.remove(); done(v); };
    box.onclick = (e) => { const b = e.target.closest("[data-op]"); if (b) return close(b.dataset.op); if (e.target === box || e.target.closest("[data-x]")) close(""); };
    document.body.appendChild(box);
  });
}

// ---------- Q&A: 답변 · 삭제 ----------
export function qnaPage() {
  let all = [], cat = "all", only = "open", open = "";
  const priv = {}, stlCache = {};
  shell(`<div class="o-head"><h1>Q&amp;A</h1><div class="o-row" id="qf"></div></div><div id="ql"><p class="o-muted">불러오는 중…</p></div>`);
  const q = (id) => document.getElementById(id);
  const draw = () => {
    const n = (f) => all.filter(f).length;
    q("qf").innerHTML = [["open", `답변 대기 ${n((x) => !x.answer)}`], ["all", `전체 ${all.length}`]].map(([k, l]) => `<button class="o-chip ${only === k ? "on" : ""}" data-only="${k}">${l}</button>`).join("")
      + ["all", ...QNA_CATS].map((c) => `<button class="o-chip ${cat === c ? "on" : ""}" data-cat="${esc(c)}">${c === "all" ? "모든 구분" : esc(c)}</button>`).join("");
    const list = all.filter((x) => (only === "all" || !x.answer) && (cat === "all" || x.category === cat));
    q("ql").innerHTML = list.length ? list.map((x) => {
      const p = priv[x.id], a = x.answer, isOpen = open === x.id, poss = x.category === "출력 가능여부";
      return `<article class="o-card o-qna ${a ? "" : "wait"}" data-q="${esc(x.id)}">
        <div class="o-prow"><span><span class="o-tag">${esc(x.category)}</span> <span class="o-tag ${x.isPublic ? "" : "lock"}">${x.isPublic ? "공개" : "비공개"}</span> ${a ? `<span class="o-tag ok">답변 완료</span>` : `<span class="o-tag wait">답변 대기</span>`}</span>
          <small class="o-muted">${fmtTime(x.createdAt)}</small></div>
        <h2>${esc(x.title)}</h2>
        <p class="o-muted">작성자 ${p ? `<b>${esc(p.name)}</b> (${esc(p.studentNo)})` : esc(x.nameMasked)}</p>
        ${x.body ? `<p class="o-memo-text">${esc(x.body)}</p>` : ""}
        ${x.stl ? `<div class="o-stl"><b>📦 ${esc(x.stl.name)}</b> <span>${(x.stl.size / 1024 / 1024).toFixed(2)}MB · ${x.stl.dims.join(" × ")} mm · 삼각형 ${x.stl.tris.toLocaleString()}개</span>
          <span class="o-tag ${fitsBuild(x.stl.dims) ? "ok" : "no"}">${fitsBuild(x.stl.dims) ? "출력 크기 안" : `출력 크기 초과(최대 ${BUILD_VOLUME.join("×")}mm)`}</span>
          <button type="button" class="o-btn small" data-dl>STL 내려받기</button></div>` : ""}
        ${a ? `<div class="o-answer">${poss ? `<b class="${a.verdict === "가능" ? "v-ok" : "v-no"}">${a.verdict === "가능" ? "✅ 출력 가능" : "⛔ 출력 불가능"}</b>` : ""}${a.text ? `<p class="o-memo-text">${esc(a.text)}</p>` : ""}<small class="o-muted">${esc(actorLabel(a.by))} · ${fmtTime(a.at)}</small></div>` : ""}
        ${isOpen ? `<form class="o-form o-aform">
          ${poss ? `<div class="o-row">${["가능", "불가능"].map((v) => `<label class="o-radio"><input type="radio" name="verdict" value="${v}" required ${a?.verdict === v ? "checked" : ""}>출력 ${v}</label>`).join("")}</div>
            <label>코멘트 (선택)<textarea name="text" rows="2" maxlength="2000">${esc(a?.text || "")}</textarea></label>`
          : `<label>답변<textarea name="text" rows="3" maxlength="2000" required>${esc(a?.text || "")}</textarea></label>`}
          <div class="o-row"><button class="o-btn primary">${a ? "답변 수정" : "답변 등록"}</button><button type="button" class="o-btn ghost" data-close>닫기</button></div></form>` : ""}
        <div class="o-row">${isOpen ? "" : `<button type="button" class="o-btn small primary" data-ans>${a ? "답변 수정" : "답변하기"}</button>`}<button type="button" class="o-btn small ghost" data-del>삭제</button></div>
      </article>`;
    }).join("") : `<p class="o-muted">해당하는 질문이 없습니다.</p>`;
  };
  const loadPriv = (list) => list.filter((x) => !priv[x.id]).forEach((x) => fb.getDoc(qnaPrivRef(x.id)).then((d) => { if (d.exists()) { priv[x.id] = d.data(); draw(); } }).catch(() => {}));
  const stlB64 = async (x) => stlCache[x.id] ||= (await fb.getDocs(qnaStlOf(x.id))).docs.map((d) => d.data()).sort((a, b) => a.i - b.i).map((d) => d.data).join("");
  $app().onclick = async (e) => {
    const o = e.target.closest("[data-only]"); if (o) { only = o.dataset.only; return draw(); }
    const c = e.target.closest("[data-cat]"); if (c) { cat = c.dataset.cat; return draw(); }
    const card = e.target.closest("[data-q]"); if (!card) return;
    const x = all.find((y) => y.id === card.dataset.q); if (!x) return;
    if (e.target.closest("[data-ans]")) { open = x.id; return draw(); }
    if (e.target.closest("[data-close]")) { open = ""; return draw(); }
    if (e.target.closest("[data-dl]")) {
      try { const url = URL.createObjectURL(b64ToBlob(await stlB64(x))); const a = document.createElement("a"); a.href = url; a.download = x.stl.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); }
      catch { toast("파일을 받지 못했습니다."); }
      return;
    }
    if (e.target.closest("[data-del]")) {
      if (!confirm(`'${x.title}' 질문을 삭제할까요? 첨부 파일과 답변도 지워집니다.`)) return;
      try {
        const b = fb.writeBatch(db);
        if (x.stl) (await fb.getDocs(qnaStlOf(x.id))).docs.forEach((d) => b.delete(d.ref));
        b.delete(qnaPrivRef(x.id)); b.delete(fb.doc(col.qna, x.id));
        await b.commit(); toast("삭제했습니다.");
      } catch { toast("삭제하지 못했습니다."); }
    }
  };
  $app().onsubmit = async (e) => {
    const card = e.target.closest("[data-q]"); if (!card) return;
    e.preventDefault();
    const x = all.find((y) => y.id === card.dataset.q), f = new FormData(e.target);
    const answer = { text: String(f.get("text") || "").trim(), by: actor(), at: Date.now() };
    if (x.category === "출력 가능여부") { answer.verdict = String(f.get("verdict") || ""); if (!answer.verdict) return toast("출력 가능/불가능을 선택해 주세요."); }
    else if (!answer.text) return toast("답변을 입력해 주세요.");
    try { await fb.setDoc(fb.doc(col.qna, x.id), { answer, updatedAt: Date.now() }, { merge: true }); open = ""; toast("답변을 등록했습니다."); }
    catch { toast("저장하지 못했습니다."); }
  };
  unsubs.push(fb.onSnapshot(fb.query(col.qna, fb.orderBy("createdAt", "desc")), (s) => { all = s.docs.map((d) => d.data()); loadPriv(all); draw(); },
    () => { q("ql").innerHTML = `<p class="o-alert">Q&amp;A를 불러오지 못했습니다. (Firestore 규칙 게시가 필요할 수 있습니다)</p>`; }));
}

// ---------- 프린터 23대 ----------
export function printersPage() {
  let list = [], filter = "all";
  shell(`<div class="o-head"><h1>프린터 가능 현황</h1><div class="o-row" id="f"></div></div>
    <p class="o-muted">이용기록에서 장비를 고르면 자동으로 '출력 중', 출력 완료를 저장하면 '사용 가능'으로 바뀝니다. 점검·고장·관리자 사용은 여기서 바꿉니다.</p>
    <div class="o-pgrid" id="g"></div>`);
  const draw = () => {
    const cnt = (k) => list.filter((p) => p.status === k).length;
    document.getElementById("f").innerHTML = [["all", "전체", list.length], ...Object.entries(PRINTER_STATUS).map(([k, l]) => [k, l, cnt(k)])]
      .map(([k, l, n]) => `<button class="o-chip ${filter === k ? "on" : ""}" data-f="${k}">${l} ${n}</button>`).join("");
    document.getElementById("g").innerHTML = list.filter((p) => filter === "all" || p.status === filter).map((p) => `
      <div class="o-pcard ps-${p.status}"><div class="o-prow"><b>${esc(p.name)}</b><span class="o-dot"></span></div>
        <small>${esc(p.model)}${p.material ? " · " + esc(p.material) : ""}</small>
        <span class="o-pstat">${PRINTER_STATUS[p.status]}</span>
        <small>${p.status === "busy" ? `${esc(p.user)} ${esc(p.studentNo)} · 파일 ${p.fileIdx}/${p.fileTotal}${p.fileName ? ` <b>${esc(p.fileName)}</b>` : ""}${p.endAt ? " · " + esc(p.endAt) + " 종료" : ""}${p.operator ? " · 담당 " + esc(p.operator) : ""}` : esc(p.note || "")}</small>
        <select data-p="${p.id}" aria-label="${esc(p.name)} 상태">${Object.entries(PRINTER_STATUS).map(([k, l]) => `<option value="${k}" ${p.status === k ? "selected" : ""} ${k === "busy" ? "disabled" : ""}>${l}</option>`).join("")}</select>
      </div>`).join("");
  };
  $app().onclick = (e) => { const b = e.target.closest("[data-f]"); if (b) { filter = b.dataset.f; draw(); } };
  $app().onchange = async (e) => {
    const s = e.target.closest("[data-p]"); if (!s) return;
    const st = s.value, note = st === "ok" ? "" : prompt(st === "admin" ? "사용 목적" : "사유", "") || "";
    try { await fb.setDoc(fb.doc(col.printers, s.dataset.p), { status: st, note: st === "admin" ? `${me.name} · ${note}` : note, updatedAt: Date.now(), by: actor() }); }
    catch { toast("변경하지 못했습니다."); }
  };
  watchPrinters((p) => { list = p; draw(); });
}

// ---------- 전체 현황 ----------
const boardState = { q: "", st: "all" };
export function board() {
  let all = [], { q, st } = boardState;
  lastList = "#/staff/board";
  shell(`<div class="o-head"><h1>전체 이용 현황</h1><input class="o-search" id="q" placeholder="학번·이름·출력물 검색" value="${esc(q)}"></div>
    <div class="o-row" id="tabs"></div><div class="o-card"><div id="tb"></div></div>`);
  const draw = () => {
    const keys = ["all", ...Object.keys(STATUS)];
    document.getElementById("tabs").innerHTML = keys.map((k) => `<button class="o-chip ${st === k ? "on" : ""}" data-s="${k}">${k === "all" ? "전체" : STATUS[k].label} ${k === "all" ? all.length : all.filter((r) => r.status === k).length}</button>`).join("");
    const rows = all.filter((r) => (st === "all" || r.status === st) && (!q || [r.studentNo, r.name, r.record?.title].join(" ").includes(q)));
    const bActs = (r) => `${r.usagePhotoCount ? `<button type="button" class="o-btn small" data-usage="${esc(r.id)}">활용 사진</button>` : ""}${FORM_STATUS.includes(r.status) ? `<a class="o-btn small primary" href="#/staff/record/${esc(r.id)}">기록</a>` : ""}${PHOTO_ADD_STATUS.includes(r.status) ? `<a class="o-btn small" href="#/staff/photos/${esc(r.id)}">사진 추가</a>` : ""}`;
    if (isNarrow()) {
      document.getElementById("tb").innerHTML = rows.length ? `<div class="m-list">${rows.map((r) => mCard(r, { head: `${r.date ? dateLabel(r.date) : "-"} ${esc(r.time || "")}`,
        sub: [r.record?.printers?.length ? esc(fileList(r.record).join(", ")) : "", esc(r.record?.title || ""), r.survey ? "★" + r.survey.rating : "", usageOverdue(r) ? `<span class="o-warn">활용 기한 지남</span>` : ""].filter(Boolean).join(" · "), actions: bActs(r) })).join("")}</div>`
        : `<p class="o-muted">기록이 없습니다.</p>`;
      return;
    }
    document.getElementById("tb").innerHTML = `<table class="o-table"><thead><tr><th>예약</th><th>학번</th><th>이름</th><th>자격증</th><th>파일</th><th>장비</th><th>출력물</th><th>상태</th><th>만족도</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${r.date ? dateLabel(r.date) : "-"} ${esc(r.time || "")}</td><td>${esc(r.studentNo)}</td><td>${nameLink(r)}</td><td>${esc(r.cert)}${certTag(r)}</td><td>${r.files}</td>
      <td>${fileList(r.record).map((x, i) => `<span class="o-fl ${isFileErr(r.record, i) ? "err" : "fs-" + fileState(r.record, i)}">${esc(x)}</span>`).join("")}</td><td>${esc(r.record?.title || "")}</td><td>${badge(r.status)}${waitTag(r)}${usageOverdue(r) ? ` <small class="o-warn">활용 기한 지남</small>` : ""}</td><td>${r.survey ? "★" + r.survey.rating : ""}</td>
      <td class="o-actions">${r.usagePhotoCount ? `<button type="button" class="o-btn small" data-usage="${esc(r.id)}">활용 사진</button>` : ""}${FORM_STATUS.includes(r.status) ? `<a href="#/staff/record/${esc(r.id)}">기록</a>` : ""}${PHOTO_ADD_STATUS.includes(r.status) ? `<a href="#/staff/photos/${esc(r.id)}">사진 추가</a>` : ""}</td></tr>`).join("") || `<tr><td colspan="10" class="o-muted">기록이 없습니다.</td></tr>`}</tbody></table>`;
  };
  document.getElementById("q").oninput = (e) => { q = boardState.q = e.target.value.trim(); draw(); };
  $app().onclick = (e) => { const u = e.target.closest("[data-usage]"); if (u) return previewUsage(u.dataset.usage); const b = e.target.closest("[data-s]"); if (b) { st = boardState.st = b.dataset.s; draw(); } };
  watchAll((x) => { all = x; draw(); });
  watchCerts(() => { if (all.length) draw(); });
}

// ---------- 관리 (관리자) ----------
export function adminPage() {
  if (!isAdmin()) { location.hash = "#/staff"; return; }
  let all = [];
  shell(`<div class="o-head"><h1>관리</h1></div>
    <section class="o-card"><h2>내려받기</h2><div class="o-row">
      <label>시작<input type="date" id="d1"></label><label>종료<input type="date" id="d2"></label>
      <button class="o-btn primary" id="xl">이용기록 엑셀(.xlsx)</button><button class="o-btn" id="hw">보고서 한글(.hwpx)</button><button class="o-btn" id="dx">보고서 Word(.docx)</button></div>
      <p class="o-muted">학생 개인정보가 포함됩니다. 메일 첨부·USB 이동을 피하고 사용 후 삭제하세요.</p></section>
    <section class="o-card"><h2>실적 통계</h2><div id="st"></div></section>
    <section class="o-card"><h2>운영 설정</h2><div class="o-row"><label>시간당 예약 인원 (명) <input type="number" id="cap" min="1" max="23" style="width:80px"></label><button class="o-btn" id="capSave">저장</button>
      <button type="button" class="o-btn ghost" id="recount" title="앞으로의 예약을 1건=1명으로 다시 셉니다">시간별 예약 인원 다시 계산</button></div>
      <label class="o-check"><input type="checkbox" id="shared" ${isSharedDevice() ? "checked" : ""}>이 기기를 공용 PC로 사용</label></section>
    <section class="o-card"><h2>노쇼 관리</h2><div id="nsAdmin"><p class="o-muted">불러오는 중…</p></div></section>
    <section class="o-card o-form"><h2>운영 값 · 목록 · 안내 문구 <small class="o-muted">저장하면 학생·운영자 화면에 바로 적용 (새로고침 시)</small></h2>
      <div class="o-sgrid">
        <label>1회 예약 최대 파일 수 (1~${MAX_FILES_LIMIT})<input type="number" id="sMax" min="1" max="${MAX_FILES_LIMIT}"></label>
        <label>1인 하루 기본 파일 수 (넘으면 '출력 대기'로 접수)<input type="number" id="sDay" min="1" max="25"></label>
        <label>1인 하루 최대 파일 수 (출력 대기 포함)<input type="number" id="sHard" min="1" max="25"></label>
        <label>학기별 노쇼 몇 회부터 예약 불가<input type="number" id="sNsLim" min="1" max="20"></label>
        <label>이번 학기 시작일 <small class="o-muted">비우면 3/1·9/1 자동</small><input type="date" id="sSem"></label>
        <label>예약 취소 가능 시간 (예약 시각 후 몇 분까지)<input type="number" id="sCancel" min="0" max="180"></label>
        <label>노쇼 자동 처리 기준 (예약 시각 후 몇 분)<input type="number" id="sNs" min="5" max="180"></label>
        <label>활용 사진 등록 기한 (수령 후 며칠, 넘기면 다음 예약 전 등록 필요)<input type="number" id="sUse" min="1" max="60"></label>
        <label>운영시간 문구<input id="sHours" maxlength="40" placeholder="평일 09:00 – 18:00"></label>
        <label>장소<input id="sLoc" maxlength="60"></label>
        <label>문의처<input id="sCon" maxlength="60"></label>
        <label>카카오톡 채널 채팅 주소 <small class="o-muted">비우면 버튼 숨김</small><input id="sKakao" maxlength="200" placeholder="https://pf.kakao.com/..."></label>
      </div>
      <label>재료 · 색상 목록 <small class="o-muted">한 줄에 하나 · 이용기록 입력 시 선택지 (직접 입력도 가능)</small><textarea id="sMat" rows="4"></textarea></label>
      <label>사용 목적 목록 <small class="o-muted">한 줄에 하나</small><textarea id="sPur" rows="4"></textarea></label>
      <div class="o-row"><button type="button" class="o-btn ghost" id="sReset">기본값으로</button><button type="button" class="o-btn primary" id="sSave">운영 값 저장</button></div></section>
    <section class="o-card o-form"><h2>당일 안내 공지 <small class="o-muted">학생 예약 화면 하단 '당일' 칸에 표시 · 줄바꿈 그대로 표시</small></h2>
      <textarea id="notice" rows="4" maxlength="500"></textarea>
      <div class="o-row"><button type="button" class="o-btn ghost" id="noticeReset">기본 문구로</button><button type="button" class="o-btn primary" id="noticeSave">공지 저장</button></div></section>
    <section class="o-card"><h2>예약 가능 일정</h2>
      <div class="o-row"><label>오늘부터 <input type="number" id="ahead" min="1" max="60" style="width:80px"> 일 이내 예약 가능</label></div>
      <div class="o-row" id="wk"><span class="o-muted">휴무 요일</span>${["일", "월", "화", "수", "목", "금", "토"].map((d, i) => `<label class="o-check"><input type="checkbox" value="${i}">${d}</label>`).join("")}</div>
      <div class="o-row"><span class="o-muted">휴무일(공휴일·행사·점검)</span><input type="date" id="cdIn"><button type="button" class="o-btn small" id="cdAdd">추가</button></div>
      <div class="o-row" id="cdList"></div>
      <h2 style="margin-top:14px">운영 시간대 <small class="o-muted">30분 단위 · 누르면 추가/해제 (초록 = 예약 가능)</small></h2>
      <div class="o-row" id="slotAll"></div>
      <h2 style="margin-top:14px">예약 시간 제한 <small class="o-muted">특정 요일·날짜에 열지 않을 시간</small></h2>
      <div class="o-row"><select id="tgKind"><option value="wd">매주 요일</option><option value="date">특정 날짜</option></select>
        <select id="tgWd">${["일", "월", "화", "수", "목", "금", "토"].map((d, i) => `<option value="${i}">${d}요일</option>`).join("")}</select>
        <input type="date" id="tgDate" hidden></div>
      <div class="o-row" id="tgSlots"></div>
      <div id="tgList" class="o-muted" style="margin-bottom:10px"></div>
      <div class="o-row"><button type="button" class="o-btn primary" id="schSave">일정 저장</button><span class="o-muted">저장하면 학생 예약 화면에 바로 반영됩니다. 이미 받은 예약은 바뀌지 않습니다.</span></div></section>
    <section class="o-card"><h2>운영자 관리</h2><div id="sl"></div>
      <form id="sf" class="o-row"><input name="email" type="email" required placeholder="구글 이메일"><input name="name" required placeholder="이름"><select name="role"><option value="manager">매니저(근로학생)</option><option value="admin">관리자</option></select><button class="o-btn primary">추가</button></form></section>
    <section class="o-card"><h2>학생 비밀번호 초기화</h2><form id="pf" class="o-row"><input name="sn" required placeholder="학번"><button class="o-btn">초기화</button></form></section>`);
  const q = (id) => document.getElementById(id);
  const range = () => all.filter((r) => (!q("d1").value || r.date >= q("d1").value) && (!q("d2").value || r.date <= q("d2").value));
  let closed = [], byWd = {}, byDate = {}, stCache = {}, slots = [...C.SLOTS];
  const ALL30 = Array.from({ length: 28 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`); // 08:00~21:30
  const drawSlots = () => { q("slotAll").innerHTML = ALL30.map((t) => `<button type="button" class="o-chip ${slots.includes(t) ? "on o-open" : ""}" data-open="${t}">${t}</button>`).join(""); };
  const WD = ["일", "월", "화", "수", "목", "금", "토"];
  const tgMap = () => q("tgKind").value === "wd" ? [byWd, q("tgWd").value] : [byDate, q("tgDate").value];
  const drawTg = () => {
    q("tgWd").hidden = q("tgKind").value !== "wd"; q("tgDate").hidden = q("tgKind").value === "wd";
    const [m, k] = tgMap(), off = (k && m[k]) || [];
    q("tgSlots").innerHTML = k ? slots.map((t) => `<button type="button" class="o-chip ${off.includes(t) ? "on" : ""}" data-slot="${t}">${t}${off.includes(t) ? " 제한" : ""}</button>`).join("") : `<span class="o-muted">날짜를 고르세요</span>`;
    const lines = [...Object.entries(byWd).filter(([, v]) => v.length).map(([k2, v]) => `매주 ${WD[k2]}요일: ${v.join(", ")}`),
      ...Object.entries(byDate).filter(([d, v]) => v.length && d >= today()).sort().map(([d, v]) => `${dateLabel(d)}: ${v.join(", ")}`)];
    q("tgList").innerHTML = lines.length ? "현재 제한 — " + lines.map(esc).join(" · ") : "제한된 시간 없음";
  };
  const drawClosed = () => { q("cdList").innerHTML = closed.length ? closed.map((d) => `<button type="button" class="o-chip" data-cd="${d}">${dateLabel(d)} ×</button>`).join("") : `<span class="o-muted">지정된 휴무일 없음</span>`; };
  fb.getDoc(settingsRef).then((s) => {
    const st = s.exists() ? s.data() : {}; stCache = st; q("notice").value = noticeOf(st); applySite(st); fillSite();
    q("cap").value = st.capacity || C.DEFAULT_CAPACITY_PER_HOUR;
    q("ahead").value = st.daysAhead || C.BOOKING_DAYS_AHEAD;
    const wk = st.closedWeekdays || C.CLOSED_WEEKDAYS;
    q("wk").querySelectorAll("input").forEach((c) => { c.checked = wk.includes(Number(c.value)); });
    closed = (st.closedDates || C.CLOSED_DATES).filter((d) => d >= today()).sort(); drawClosed();
    slots = st.slots && st.slots.length ? st.slots : [...C.SLOTS]; drawSlots();
    byWd = st.closedSlotsByWeekday || {}; byDate = Object.fromEntries(Object.entries(st.closedSlotsByDate || {}).filter(([d]) => d >= today())); drawTg();
  });
  q("slotAll").onclick = (e) => { const b = e.target.closest("[data-open]"); if (!b) return; const t = b.dataset.open; slots = slots.includes(t) ? slots.filter((x) => x !== t) : [...slots, t].sort(); drawSlots(); drawTg(); };
  q("tgKind").onchange = drawTg; q("tgWd").onchange = drawTg; q("tgDate").onchange = drawTg;
  q("tgSlots").onclick = (e) => {
    const b = e.target.closest("[data-slot]"); if (!b) return;
    const [m, k] = tgMap(), t = b.dataset.slot, cur = m[k] || [];
    m[k] = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t].sort();
    if (!m[k].length) delete m[k];
    drawTg();
  };
  q("cdAdd").onclick = () => { const v = q("cdIn").value; if (!v) return toast("날짜를 고르세요."); if (!closed.includes(v)) closed = [...closed, v].sort(); q("cdIn").value = ""; drawClosed(); };
  q("cdList").onclick = (e) => { const b = e.target.closest("[data-cd]"); if (b) { closed = closed.filter((d) => d !== b.dataset.cd); drawClosed(); } };
  const cap = () => Math.min(23, Math.max(1, Math.round(Number(q("cap").value)) || C.DEFAULT_CAPACITY_PER_HOUR));
  q("schSave").onclick = async () => {
    const ahead = Math.round(Number(q("ahead").value));
    if (!(ahead >= 1 && ahead <= 60)) return toast("예약 가능 기간은 1~60일로 입력하세요.");
    if (!slots.length) return toast("운영 시간대를 1개 이상 선택하세요.");
    const closedWeekdays = [...q("wk").querySelectorAll("input:checked")].map((c) => Number(c.value));
    try { await fb.setDoc(settingsRef, { ...stCache, capacity: cap(), daysAhead: ahead, closedWeekdays, closedDates: closed, closedSlotsByWeekday: byWd, closedSlotsByDate: byDate, slots }); toast("예약 일정을 저장했습니다."); }
    catch { toast("저장하지 못했습니다."); }
  };
  const fillSite = (x = site) => {
    q("sMax").value = x.maxFiles; q("sDay").value = x.dayFiles; q("sHard").value = x.dayHard; q("sNsLim").value = x.noShowLimit; q("sSem").value = x.semesterStart || ""; q("sNs").value = x.noShowMinutes; q("sCancel").value = x.cancelMinutes; q("sUse").value = x.usageDays; q("sHours").value = x.hours; q("sLoc").value = x.location; q("sCon").value = x.contact;
    q("sKakao").value = x.kakaoUrl || ""; q("sMat").value = x.materials.join("\n"); q("sPur").value = x.purposes.join("\n");
  };
  q("sReset").onclick = () => { fillSite({ maxFiles: C.MAX_FILES_PER_BOOKING, dayFiles: C.DAY_FILES, dayHard: C.DAY_HARD, noShowLimit: C.NOSHOW_LIMIT, semesterStart: "", noShowMinutes: C.NO_SHOW_MINUTES, cancelMinutes: C.CANCEL_MINUTES, usageDays: C.USAGE_DAYS, hours: C.HOURS_TEXT, location: C.LOCATION, contact: C.CONTACT, kakaoUrl: C.KAKAO_CHANNEL_URL, materials: C.MATERIALS, purposes: C.PURPOSES }); toast("기본값을 채웠습니다. 저장해야 적용됩니다."); };
  q("sSave").onclick = async () => {
    const maxFiles = Math.round(Number(q("sMax").value)), noShowMinutes = Math.round(Number(q("sNs").value));
    if (!(maxFiles >= 1 && maxFiles <= MAX_FILES_LIMIT)) return toast(`1회 예약 최대 파일 수는 1~${MAX_FILES_LIMIT}개입니다.`);
    const dayFiles = Math.round(Number(q("sDay").value)), dayHard = Math.round(Number(q("sHard").value)), noShowLimit = Math.round(Number(q("sNsLim").value)), semesterStart = q("sSem").value;
    if (!(dayFiles >= 1 && dayFiles <= 25 && dayHard >= dayFiles && dayHard <= 25)) return toast("하루 기본 파일 수는 1~25개, 하루 최대는 기본 이상 25개 이하로 입력하세요.");
    if (!(noShowLimit >= 1 && noShowLimit <= 20)) return toast("노쇼 예약 불가 기준은 1~20회로 입력하세요.");
    if (!(noShowMinutes >= 5 && noShowMinutes <= 180)) return toast("노쇼 기준은 5~180분으로 입력하세요.");
    const cancelMinutes = Math.round(Number(q("sCancel").value));
    if (!(cancelMinutes >= 0 && cancelMinutes <= noShowMinutes)) return toast("취소 가능 시간은 0분 이상, 노쇼 기준 이하로 입력하세요.");
    const lines = (id) => [...new Set(q(id).value.split("\n").map((x) => x.trim()).filter(Boolean))].slice(0, 30);
    const materials = lines("sMat"), purposes = lines("sPur"), kakaoUrl = q("sKakao").value.trim();
    if (!materials.length || !purposes.length) return toast("재료와 사용 목적은 1개 이상 입력하세요.");
    if (kakaoUrl && !/^https:\/\//.test(kakaoUrl)) return toast("카카오톡 주소는 https:// 로 시작해야 합니다.");
    const usageDays = Math.round(Number(q("sUse").value));
    if (!(usageDays >= 1 && usageDays <= 60)) return toast("활용 사진 등록 기한은 1~60일로 입력하세요.");
    const v = { maxFiles, dayFiles, dayHard, noShowLimit, semesterStart, noShowMinutes, cancelMinutes, usageDays, materials, purposes, hours: q("sHours").value.trim() || C.HOURS_TEXT, location: q("sLoc").value.trim() || C.LOCATION, contact: q("sCon").value.trim() || C.CONTACT, kakaoUrl };
    try { await fb.setDoc(settingsRef, { ...stCache, capacity: stCache.capacity || C.DEFAULT_CAPACITY_PER_HOUR, ...v }); Object.assign(stCache, v); applySite(stCache); fillSite(); toast("운영 값을 저장했습니다."); }
    catch { toast("저장하지 못했습니다."); }
  };
  q("noticeReset").onclick = () => { q("notice").value = DEFAULT_NOTICE; };
  q("noticeSave").onclick = async () => {
    const notice = q("notice").value.trim(); if (!notice) return toast("공지 내용을 입력하세요.");
    try { await fb.setDoc(settingsRef, { ...stCache, capacity: stCache.capacity || C.DEFAULT_CAPACITY_PER_HOUR, notice }); stCache.notice = notice; toast("공지를 저장했습니다."); }
    catch { toast("저장하지 못했습니다."); }
  };
  q("capSave").onclick = async () => { try { await fb.setDoc(settingsRef, { capacity: cap() }, { merge: true }); toast("저장했습니다."); } catch { toast("저장하지 못했습니다."); } };
  // 예전(파일 수 기준) 집계를 '예약 1건 = 1명'으로 다시 계산: 오늘 이후 시간대
  q("recount").onclick = async () => {
    if (!confirm("오늘 이후 시간대의 예약 인원을 다시 계산할까요? (취소·노쇼 제외, 예약 1건 = 1명)")) return;
    try {
      const td = today(), cnt = {};
      all.filter((r) => r.slotId && r.date >= td && !["canceled", "noshow"].includes(r.status)).forEach((r) => { cnt[r.slotId] = (cnt[r.slotId] || 0) + 1; });
      const ex = await fb.getDocs(col.counts);
      ex.docs.filter((d) => d.id.slice(0, 10) >= td).forEach((d) => { if (!(d.id in cnt)) cnt[d.id] = 0; });
      const ids = Object.keys(cnt);
      for (let i = 0; i < ids.length; i += 400) { const b = fb.writeBatch(db); ids.slice(i, i + 400).forEach((id) => b.set(fb.doc(col.counts, id), { count: cnt[id], lastReq: "recount" })); await b.commit(); }
      toast(`시간대 ${ids.length}곳의 예약 인원을 다시 계산했습니다.`);
    } catch (e) { console.error(e); toast("다시 계산하지 못했습니다."); }
  };
  q("shared").onchange = (e) => { lsSet("print-shared-device", e.target.checked); toast(e.target.checked ? "공용 PC로 설정했습니다." : "해제했습니다."); };
  q("xl").onclick = async () => (await import("./export.js")).exportXlsx(range());
  q("hw").onclick = async () => (await import("./export.js")).exportReport(range(), "hwpx", loadPhotos);
  q("dx").onclick = async () => (await import("./export.js")).exportReport(range(), "docx", loadPhotos);
  q("sf").onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await fb.setDoc(fb.doc(col.staff, String(f.get("email")).trim().toLowerCase()), { name: String(f.get("name")).trim(), role: String(f.get("role")), addedBy: me.email, addedAt: Date.now() }); e.target.reset(); toast("추가했습니다."); }
    catch { toast("추가하지 못했습니다."); }
  };
  q("pf").onsubmit = async (e) => {
    e.preventDefault(); const sn = String(new FormData(e.target).get("sn")).trim();
    if (!confirm(`${sn} 학생의 비밀번호를 초기화할까요? 다음 예약 때 새로 정합니다.`)) return;
    try { await fb.deleteDoc(fb.doc(col.students, sn)); toast("초기화했습니다."); } catch { toast("초기화하지 못했습니다."); }
  };
  unsubs.push(fb.onSnapshot(col.staff, (s) => {
    q("sl").innerHTML = `<table class="o-table"><tbody>${s.docs.map((d) => `<tr><td>${d.data().role === "admin" ? "관리자" : "매니저"}</td><td>${esc(d.data().name)}</td><td>${esc(d.id)}</td>
      <td>${d.id === me.email ? "(나)" : `<button class="o-btn small" data-del="${esc(d.id)}">삭제</button>`}</td></tr>`).join("")}</tbody></table>`;
    q("sl").querySelectorAll("[data-del]").forEach((b) => { b.onclick = () => confirm("삭제할까요?") && fb.deleteDoc(fb.doc(col.staff, b.dataset.del)); });
  }));
  watchAll((x) => {
    all = x;
    q("nsAdmin").innerHTML = noShowSummary(x).html;
    const v = x.filter((r) => !["canceled"].includes(r.status)), fin = x.filter((r) => (STATUS[r.status]?.step ?? -1) >= 2 && r.status !== "printing");
    const sv = x.filter((r) => r.survey), avg = sv.length ? (sv.reduce((a, r) => a + r.survey.rating, 0) / sv.length).toFixed(1) : "-";
    const people = new Set(v.map((r) => r.studentNo)).size, cert = new Set(v.filter((r) => r.cert === "소지").map((r) => r.studentNo)).size;
    q("st").innerHTML = `<div class="o-kpis">${[["누적 예약", v.length], ["이용 학생", people], ["출력 파일", fin.reduce((a, r) => a + okFiles(r), 0)],
      ["노쇼", x.filter((r) => r.status === "noshow").length], ["자격증 소지", people ? Math.round(cert / people * 100) + "%" : "-"], ["평균 만족도", avg]]
      .map(([l, n]) => `<div class="o-kpi"><b>${n}</b><span>${l}</span></div>`).join("")}</div>`;
  });
}
export { CERTS, fmtTime };
