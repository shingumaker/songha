// 학생 화면 (포스터 톤): 홈, 방문 예약, 내 현황판(본인 기록만), 다른 기기 조회, 수령·활용 사진·만족도, Q&A
import * as C from "./config.js";
import {
  db, fb, col, settingsRef, me, STATUS, STUDENT_STEPS, CERTS, esc, dateLabel, fmtTime, bookableDates, slotsFor, slotPast, surveyQs, SCALE,
  newId, pinKey, toast, lsGet, lsSet, isSharedDevice, uploadPhotos, loadPhotos, logout,
  QNA_CATS, STL_MAX_BYTES, STL_CHUNK, maskName, stlInfo, fitsBuild, bufToB64, qnaPrivRef, qnaStlOf, noticeOf, site, canCancel, usageOverdue, usageDueAt,
  CERT_STATE, certFileRef, readCertFile, submitCert, certErrMsg, semesterNoShows, semesterStart, fileList, isFileErr, okFiles, fileState
} from "./common.js";

const $app = () => document.getElementById("app");
let unsubs = [];
export function clear() { unsubs.forEach((u) => u()); unsubs = []; }

// 이 기기에서 쓴 학번 (공용 PC에서는 저장 안 함)
const ssGet = () => { try { return sessionStorage.getItem("print-sn") || ""; } catch { return ""; } };
const mySn = () => ssGet() || (isSharedDevice() ? "" : lsGet("print-my-sn", ""));
const rememberSn = (sn) => {
  try { sessionStorage.setItem("print-sn", sn); } catch { /* 무시 */ }
  if (!isSharedDevice()) lsSet("print-my-sn", sn);
};

const LOGO = `<img class="logo" src="logo.png" alt="신구대학교">`;

function shell(inner, back = true) {
  $app().innerHTML = `<div class="stu">
    <header class="s-top">
      ${back ? `<a class="s-back" href="#/">‹ 처음으로</a>` : `<span class="s-brand">${LOGO}${esc(C.CENTER_NAME)}</span>`}
      ${isSharedDevice() ? `<button class="s-btn small" id="endBtn">이용 종료</button>` : ""}
    </header>
    ${isSharedDevice() ? `<div class="s-note">공용 PC입니다. 다 쓰면 <b>이용 종료</b>를 눌러 주세요.</div>` : ""}
    <main>${inner}</main>
    <footer class="s-foot"><span><b>장소</b> ${esc(site.location)}</span><span><b>문의</b> ${esc(site.contact)}</span>${!back && !isSharedDevice() ? `<a class="s-staff" href="#/staff">운영자</a>` : ""}</footer>
  </div>`;
  const e = document.getElementById("endBtn");
  if (e) e.onclick = () => logout("이용을 종료했습니다.");
}
const sec = (t) => `<div class="s-sec"><h2>${t}</h2><span></span></div>`;

// ---------- 홈 ----------
export function home() {
  shell(`
    <div class="bubble">신구대학교 · <b>메이커스페이스</b></div>
    <div class="hero">
      <div><span class="hero-sub">${esc(C.SPACE_NAME)}</span><span class="pop y"><span class="n3">3</span>D프린터</span><span class="pop g">출력 예약하기</span></div>
    </div>
    <dl class="facts">
      <div><dt>운영시간</dt><dd><b>${esc(site.hours)}</b></dd></div>
      <div><dt>보유장비</dt><dd>메이커봇 <b>${C.PRINTERS.length}</b>대</dd></div>
      <div><dt>예약가능</dt><dd>오늘부터 <b id="ahead">${C.BOOKING_DAYS_AHEAD}</b>일 이내</dd></div>
    </dl>
    <div class="s-white">
      <a class="s-btn primary big" href="#/new">＋ 출력 예약하기</a>
      <div class="s-grid2">
        <a class="s-tile" href="#/my"><b>내 현황판</b><span>내 예약·이용 기록만</span></a>
        <a class="s-tile" href="#/find"><b>다른 기기에서 조회</b><span>학번 + 비밀번호</span></a>
      </div>
      <a class="s-tile s-wide" href="#/qna"><b>Q&amp;A 묻고 답하기</b><span>출력물 · 출력 가능여부(STL 확인) · 기타</span></a>
      ${sec("이용 절차")}
      <ol class="s-flow">${STUDENT_STEPS.map((t, i) => `<li><i>${i + 1}</i>${t}</li>`).join("")}</ol>
      <div class="s-must"><span>필수</span><p>방문 후 <b>만족도 조사</b>, 수령 후 <b>활용 사진</b>(${site.usageDays}일 안)을<br>꼭 등록해 주세요.</p></div>
      ${site.kakaoUrl ? `<a class="s-btn kakao big" href="${esc(site.kakaoUrl)}" target="_blank" rel="noopener">카카오톡 채널로 문의하기</a>` : ""}
    </div>`, false);
  fb.getDoc(settingsRef).then((s) => { const n = s.exists() && s.data().daysAhead; const el = document.getElementById("ahead"); if (n && el) el.textContent = n; }).catch(() => {});
}

// ---------- 방문 예약 ----------
const draft = { date: null, time: null, files: 1, cert: "" };
const usageWarnHtml = (r) => `<div class="s-card s-late"><b>활용 사진을 먼저 등록해 주세요</b>
  <p>${dateLabel(r.date)} 출력물을 받은 뒤 ${site.usageDays}일 안에 활용 사진이 등록되지 않았습니다. 활용 사진을 올리면 바로 다시 예약할 수 있습니다.</p>
  <a class="s-btn primary" href="#/my/${esc(r.id)}">활용 사진 등록하러 가기</a></div>`;
export function booking() {
  let sched = {}, dates = bookableDates(), month = null;
  if (!draft.date || !dates.includes(draft.date)) draft.date = dates[0];
  draft.time = null;
  let counts = {}, cap = C.DEFAULT_CAPACITY_PER_HOUR;
  // 달력: 예약 가능한 날만 누를 수 있음
  const drawCal = () => {
    const box = document.getElementById("dates"); if (!box) return;
    if (!dates.length) { box.innerHTML = `<p class="hint">지금은 예약 가능한 날짜가 없습니다. 센터에 문의해 주세요.</p>`; return; }
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
    if (!months.includes(month)) month = (draft.date || dates[0]).slice(0, 7);
    const [y, m] = month.split("-").map(Number), first = new Date(y, m - 1, 1).getDay(), last = new Date(y, m, 0).getDate();
    const mi = months.indexOf(month), pad = (n) => String(n).padStart(2, "0");
    const cells = Array.from({ length: first }, () => "<span></span>").concat(Array.from({ length: last }, (_, i) => {
      const ds = `${month}-${pad(i + 1)}`, ok = dates.includes(ds);
      return `<button type="button" class="cday ${ds === draft.date ? "on" : ""}" ${ok ? `data-date="${ds}"` : "disabled"}>${i + 1}</button>`;
    }));
    box.innerHTML = `<div class="cal-head"><button type="button" data-mv="-1" ${mi > 0 ? "" : "disabled"} aria-label="이전 달">‹</button><b>${y}년 ${m}월</b><button type="button" data-mv="1" ${mi < months.length - 1 ? "" : "disabled"} aria-label="다음 달">›</button></div>
      <div class="cal-grid">${["일", "월", "화", "수", "목", "금", "토"].map((w) => `<em>${w}</em>`).join("")}${cells.join("")}</div>`;
  };
  shell(`
    <h1 class="s-h1 g">출력 예약 신청</h1>
    <p class="s-lead">방문할 날짜·시간과 파일 수를 예약하세요. <b>출력 요청서는 당일 센터에서</b> 작성합니다.</p>
    <div id="usageWarn"></div>
    <form class="s-card" id="bf">
      <h2 class="num"><i>1</i>신청자 정보</h2>
      <label>학번 *<input name="sn" required inputmode="numeric" maxlength="20" value="${esc(mySn())}" autocomplete="off"></label>
      <label>이름 *<input name="name" required maxlength="20" autocomplete="off"></label>
      <fieldset><legend>3D프린터운용기능사 자격증 *</legend><div class="s-pills" id="certs">
        ${CERTS.map((c) => `<button type="button" class="pill ${draft.cert === c ? "on" : ""}" data-cert="${c}">${c}</button>`).join("")}</div></fieldset>
      <div class="s-certup" id="certBox" ${draft.cert === "소지" ? "" : "hidden"}>
        <b>자격증 취득확인서 제출 *</b>
        <span>Q-Net 등에서 발급한 <b>취득확인서</b>(또는 자격증) 사진·PDF를 올려 주세요. 운영자가 확인하면 다음 예약부터는 다시 올리지 않아도 됩니다.</span>
        <label class="s-shot"><input type="file" id="certFile" accept="image/*,application/pdf" hidden>📄 확인서 사진·PDF 선택</label>
        <small class="hint" id="certName">이미 제출해 확인을 받았다면 비워 두어도 됩니다.</small>
      </div>

      <h2 class="num"><i>2</i>방문 날짜 · 시간</h2>
      <div class="s-cal" id="dates"></div>
      <p class="s-pick" id="pick"></p>
      <div class="s-files"><span><b>출력할 파일 수</b><small>1회 최대 ${site.maxFiles}개 · 하루 ${site.dayFiles}개를 넘으면 <b>출력 대기</b>로 접수 (최대 ${site.dayHard}개)</small></span>
        <span class="stepper"><button type="button" id="fdec" aria-label="줄이기">−</button><b id="fval">${draft.files}</b><button type="button" id="finc" aria-label="늘리기">+</button></span></div>
      <div class="s-times" id="times"></div>
      <p class="hint">한 시간에 <b id="capN">${cap}명</b>까지 예약할 수 있습니다.<br>취소는 예약 시각 <b>${site.cancelMinutes}분 후</b>까지 가능하며, <b>${site.noShowMinutes}분</b>이 지나도록 방문하지 않으면 노쇼로 처리됩니다.</p>

      <h2 class="num"><i>3</i>조회 비밀번호</h2>
      <label>숫자 4자리 * <small>처음 예약 시 등록, 이후 같은 비밀번호 사용</small>
        <input name="pin" required type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" autocomplete="new-password"></label>
      <div class="s-consent"><b>개인정보 수집·이용 동의 (필수)</b>
        <span>학번·이름·자격증 여부·이용 기록을 예약 관리와 운영 실적 집계에 사용하며 ${C.RETENTION_MONTHS}개월 후 파기합니다. 본인과 운영자만 열람합니다. 동의하지 않으면 이용이 제한됩니다.</span>
        <label class="check"><input type="checkbox" name="agree" required><span>동의합니다.</span></label></div>
      <div class="s-sum" id="sum">시간을 선택하세요</div>
      <button class="s-btn primary big" id="sb">예약 신청</button>
    </form>
    <div class="s-must"><span>당일</span><p class="s-notice" id="dayNotice">${esc(noticeOf())}</p></div>`);
  // 수령 후 기한 안에 활용 사진을 올리지 않은 기록이 있으면 미리 안내 (예약 시에도 다시 확인)
  if (mySn()) fb.getDocs(fb.query(col.req, fb.where("studentNo", "==", mySn()))).then((q) => {
    const rows = q.docs.map((d) => d.data()), late = rows.find(usageOverdue), el = document.getElementById("usageWarn"), ns = semesterNoShows(rows).length;
    if (el && ns >= site.noShowLimit) el.innerHTML = `<div class="s-card s-late"><b>이번 학기 노쇼 ${ns}회 · 예약 불가</b><p>${semesterStart()} 이후 노쇼가 ${site.noShowLimit}회 이상이라 이번 학기에는 예약할 수 없습니다. 실제로 방문했는데 노쇼로 처리됐다면 센터에 문의해 주세요.</p></div>`;
    else if (late && el) el.innerHTML = usageWarnHtml(late);
    else if (el && ns > 0) el.innerHTML = `<p class="hint err">이번 학기 노쇼 ${ns}회 · ${site.noShowLimit}회가 되면 이번 학기 예약이 막힙니다.</p>`;
  }).catch(() => {});
  fb.getDoc(settingsRef).then((s) => { const el = document.getElementById("dayNotice"); if (el) el.textContent = noticeOf(s.exists() ? s.data() : {}); }).catch(() => {});

  const drawTimes = () => {
    document.getElementById("fval").textContent = draft.files;
    const pk = document.getElementById("pick"); if (pk) pk.textContent = draft.date ? `${dateLabel(draft.date)} 예약 가능 시간` : "";
    const sl = draft.date ? slotsFor(draft.date, sched) : [];
    if (!sl.length) { document.getElementById("times").innerHTML = `<p class="hint">이 날은 예약 가능한 시간이 없습니다.</p>`; document.getElementById("sum").textContent = "날짜를 선택하세요"; return; }
    if (draft.time && !sl.includes(draft.time)) draft.time = null;
    document.getElementById("times").innerHTML = sl.map((t) => {
      const n = counts[`${draft.date}_${t}`] || 0, left = cap - n, dis = left < 1 || slotPast(draft.date, t);
      if (dis && draft.time === t) draft.time = null;
      return `<button type="button" class="tchip ${draft.time === t ? "on" : ""}" data-time="${t}" ${dis ? "disabled" : ""}>
        <b>${t}</b><small>${slotPast(draft.date, t) ? "지남" : left <= 0 ? "마감" : `${left}명 가능`}</small></button>`;
    }).join("");
    document.getElementById("sum").textContent = draft.time ? `${dateLabel(draft.date)} ${draft.time} · 파일 ${draft.files}개` : "시간을 선택하세요";
  };
  const watch = () => {
    clear();
    (sched.slots && sched.slots.length ? sched.slots : C.SLOTS).forEach((t) => {
      const id = `${draft.date}_${t}`;
      unsubs.push(fb.onSnapshot(fb.doc(col.counts, id), (d) => { counts[id] = d.exists() ? d.data().count || 0 : 0; drawTimes(); }, () => {}));
    });
  };
  fb.getDoc(settingsRef).then((s) => {
    const st = s.exists() ? s.data() : {};
    if (st.capacity) cap = st.capacity;
    const cn = document.getElementById("capN"); if (cn) cn.textContent = `${cap}명`;
    sched = st; dates = bookableDates(st);
    if (!dates.includes(draft.date)) { draft.date = dates[0]; draft.time = null; watch(); }
    drawCal(); drawTimes();
  }).catch(() => {});
  const q = (id) => document.getElementById(id);
  q("certs").onclick = (e) => { const b = e.target.closest("[data-cert]"); if (!b) return; draft.cert = b.dataset.cert; q("certs").querySelectorAll(".pill").forEach((p) => p.classList.toggle("on", p === b)); q("certBox").hidden = draft.cert !== "소지"; };
  q("certFile").onchange = (e) => { const f = e.target.files[0]; q("certName").textContent = f ? `선택한 파일: ${f.name}` : "이미 제출해 확인을 받았다면 비워 두어도 됩니다."; };
  drawCal();
  q("dates").onclick = (e) => {
    const mv = e.target.closest("[data-mv]");
    if (mv) { const ms = [...new Set(dates.map((d) => d.slice(0, 7)))]; month = ms[ms.indexOf(month) + Number(mv.dataset.mv)] || month; return drawCal(); }
    const b = e.target.closest("[data-date]"); if (!b) return;
    draft.date = b.dataset.date; draft.time = null; drawCal(); watch(); drawTimes();
  };
  q("times").onclick = (e) => { const b = e.target.closest("[data-time]"); if (!b || b.disabled) return; draft.time = b.dataset.time; drawTimes(); };
  q("fdec").onclick = () => { draft.files = Math.max(1, draft.files - 1); drawTimes(); };
  q("finc").onclick = () => { draft.files = Math.min(site.maxFiles, draft.files + 1); drawTimes(); };
  q("bf").onsubmit = submitBooking;
  watch(); drawTimes();
}

async function submitBooking(e) {
  e.preventDefault();
  const f = new FormData(e.target), v = (k) => String(f.get(k) || "").trim();
  if (!draft.cert) return toast("자격증 소지 여부를 선택해 주세요.");
  if (!draft.time) return toast("방문 시간을 선택해 주세요.");
  if (!/^\d{4}$/.test(v("pin"))) return toast("비밀번호는 숫자 4자리입니다.");
  const sn = v("sn"), btn = document.getElementById("sb");
  // 자격증 소지: 취득확인서 파일 (이미 제출·확인된 학번이면 생략 가능)
  let certFile = null;
  const picked = draft.cert === "소지" ? document.getElementById("certFile")?.files[0] : null;
  if (picked) { try { certFile = await readCertFile(picked); } catch (err) { return toast(certErrMsg(err)); } }
  btn.disabled = true; btn.textContent = "신청 중…";
  try {
    const key = await pinKey(sn, v("pin"));
    // 이미 등록된 학번이면 비밀번호 확인(열람권 생성), 처음이면 같은 저장에서 등록
    // 이 기기에 이미 열람권이 있으면 다시 만들지 않음 (열람권은 수정 불가라 두 번째 예약이 실패하던 문제)
    let first = false;
    const gRef = fb.doc(col.grants, `${me.uid}_${sn}`), g = await fb.getDoc(gRef).catch(() => null);
    if (g && g.exists()) { if (g.data().key !== key) throw new Error("PIN"); }
    else {
      try { await fb.setDoc(gRef, { uid: me.uid, studentNo: sn, key, createdAt: Date.now() }); }
      catch { first = true; }
    }
    if (draft.cert === "소지" && !certFile) {
      const c = first ? null : await fb.getDoc(fb.doc(col.certs, sn)).catch(() => null);
      if (!c || !c.exists() || c.data().status === "rejected") throw new Error("CERT");
    }
    // 1인 1일 파일 수: 같은 날 이미 예약한 파일 수(취소·노쇼 제외)와 합산
    let dayUsed = 0;
    if (!first) {
      const mine = await fb.getDocs(fb.query(col.req, fb.where("studentNo", "==", sn)));
      // 이번 학기 노쇼가 기준 횟수 이상이면 예약 불가
      const ns = semesterNoShows(mine.docs.map((d) => d.data())).length;
      if (ns >= site.noShowLimit) throw Object.assign(new Error("NOSHOW"), { ns });
      // 수령 후 기한(기본 7일) 안에 활용 사진을 올리지 않았으면 먼저 등록해야 예약 가능
      const late = mine.docs.map((d) => d.data()).find(usageOverdue);
      if (late) throw Object.assign(new Error("USAGE"), { late });
      dayUsed = mine.docs.map((d) => d.data()).filter((r) => r.date === draft.date && !["canceled", "noshow"].includes(r.status)).reduce((a, r) => a + okFiles(r), 0);
    }
    const dRef = fb.doc(col.days, `${sn}_${draft.date}`);
    if (!first) { const dc = await fb.getDoc(dRef).catch(() => null); if (dc && dc.exists()) dayUsed = Math.max(dayUsed, dc.data().count || 0); }
    if (dayUsed + draft.files > site.dayHard) { const left = Math.max(0, site.dayHard - dayUsed); throw Object.assign(new Error("DAYMAX"), { left, dayUsed }); }
    // 하루 기본 파일 수를 넘으면 '출력 대기'로 접수 (상황에 따라 출력)
    if (dayUsed + draft.files > site.dayFiles && !confirm(`하루 ${site.dayFiles}개를 넘어 '출력 대기'로 접수됩니다.\n센터 상황에 따라 출력이 늦어지거나 어려울 수 있습니다. 예약할까요?`)) throw new Error("ABORT");
    const id = newId(), now = Date.now(), slotId = `${draft.date}_${draft.time}`;
    await fb.runTransaction(db, async (tx) => {
      const cRef = fb.doc(col.counts, slotId), cSnap = await tx.get(cRef);
      const sSnap = await tx.get(settingsRef);
      const cap = (sSnap.exists() && sSnap.data().capacity) || C.DEFAULT_CAPACITY_PER_HOUR;
      const cur = cSnap.exists() ? cSnap.data().count || 0 : 0;
      if (cur + 1 > cap) throw new Error("FULL");
      const dSnap = first ? null : await tx.get(dRef), dCur = dSnap && dSnap.exists() ? dSnap.data().count || 0 : 0;
      if (dCur + draft.files > site.dayHard) throw Object.assign(new Error("DAYMAX"), { left: Math.max(0, site.dayHard - dCur), dayUsed: dCur });
      const overDay = dCur + draft.files > site.dayFiles;
      tx.set(fb.doc(col.req, id), {
        id, ownerUid: me.uid, status: "booked", studentNo: sn, name: v("name"), cert: draft.cert,
        date: draft.date, time: draft.time, slotId, files: draft.files, createdAt: now, updatedAt: now,
        history: [{ status: "booked", at: now, by: "student" }], consentAt: now, ...(overDay ? { overDay: true } : {})
      });
      tx.set(cRef, { count: cur + 1, lastReq: id });
      tx.set(dRef, { count: dCur + draft.files, lastReq: id });
      if (first) {
        tx.set(fb.doc(col.students, sn), { keyHash: key, reqId: id, createdAt: now });
        tx.set(fb.doc(col.grants, `${me.uid}_${sn}`), { uid: me.uid, studentNo: sn, key, createdAt: now });
      }
    });
    rememberSn(sn);
    if (certFile) {
      try {
        const c = await fb.getDoc(fb.doc(col.certs, sn)).catch(() => null);
        if (!(c && c.exists() && c.data().status === "approved")) await submitCert(sn, v("name"), certFile);
      }
      catch (err) { console.error(err); toast("예약은 완료됐지만 확인서를 올리지 못했습니다. 내 현황판에서 다시 올려 주세요."); location.hash = "#/my"; return; }
    }
    toast("예약이 완료되었습니다.");
    location.hash = "#/my";
  } catch (err) {
    console.error(err);
    btn.disabled = false; btn.textContent = "예약 신청";
    if (err.message === "ABORT") return;
    if (err.message === "NOSHOW") return toast(`이번 학기 노쇼가 ${err.ns}회라 예약할 수 없습니다. (${site.noShowLimit}회 이상 예약 불가) 센터에 문의해 주세요.`);
    if (err.message === "DAYMAX") return toast(err.left ? `${dateLabel(draft.date)}에 이미 ${err.dayUsed}개를 예약했습니다. 출력 대기를 포함해 하루 최대 ${site.dayHard}개라 ${err.left}개까지만 더 예약할 수 있습니다.` : `${dateLabel(draft.date)}에는 출력 대기를 포함한 하루 최대 ${site.dayHard}개를 모두 예약했습니다.`);
    if (err.message === "CERT") {
      document.getElementById("certBox")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return toast("자격증 소지자는 취득확인서를 올려야 예약할 수 있습니다.");
    }
    if (err.message === "USAGE") {
      rememberSn(sn);
      const el = document.getElementById("usageWarn"); if (el) { el.innerHTML = usageWarnHtml(err.late); el.scrollIntoView({ behavior: "smooth", block: "start" }); }
      return toast(`활용 사진을 먼저 등록해야 예약할 수 있습니다.`);
    }
    if (err.message === "PIN") return toast("비밀번호가 맞지 않습니다. 처음 예약할 때 정한 비밀번호를 입력해 주세요.");
    toast(err.message === "FULL" ? "방금 자리가 찼습니다. 다른 시간을 선택해 주세요." : "예약하지 못했습니다. 이미 등록된 학번이라면 처음 정한 비밀번호를 입력해 주세요.");
  }
}

// ---------- 다른 기기 조회 ----------
export function find() {
  shell(`<h1 class="s-h1 y">내 기록 조회</h1>
    <form class="s-card" id="ff"><label>학번<input name="sn" required inputmode="numeric" autocomplete="off"></label>
    <label>비밀번호 4자리<input name="pin" required type="password" inputmode="numeric" maxlength="4" autocomplete="off"></label>
    <button class="s-btn primary big">조회</button>
    <p class="hint">비밀번호를 잊었다면 센터 근로학생에게 초기화를 요청하세요.</p></form>`);
  document.getElementById("ff").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), sn = String(f.get("sn")).trim();
    try {
      const key = await pinKey(sn, String(f.get("pin")).trim());
      await fb.setDoc(fb.doc(col.grants, `${me.uid}_${sn}`), { uid: me.uid, studentNo: sn, key, createdAt: Date.now() }).catch(async (err) => {
        const ok = await fb.getDocs(fb.query(col.req, fb.where("studentNo", "==", sn))).then(() => true).catch(() => false);
        if (!ok) throw err;
      });
      rememberSn(sn);
      location.hash = "#/my";
    } catch { toast("학번 또는 비밀번호가 맞지 않습니다."); }
  };
}

// ---------- 내 현황판 ----------
const FILTER_MIN = 4; // 기록이 이 개수 이상이면 날짜 선택 표시
let myDate = ""; // "" = 전체
const STATUS_ALERT = {
  printing: "출력을 시작했습니다.", done: "출력이 완료되었습니다. 센터에서 수령해 주세요.", noshow: "노쇼로 처리되었습니다.", canceled: "예약이 취소되었습니다."
};
// 짧은 알림음 (외부 파일 없이)
function beep() {
  try {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    const c = new A(), o = c.createOscillator(), g = c.createGain();
    o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.0001, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.3, c.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.6);
    o.start(); o.stop(c.currentTime + 0.65); setTimeout(() => c.close(), 1000);
  } catch { /* 무시 */ }
}
function notifyStatus(r) {
  const msg = `${dateLabel(r.date)} ${r.time} 예약 · ${STATUS_ALERT[r.status]}`;
  toast(msg); beep();
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* 무시 */ }
  const el = document.getElementById("stAlert");
  if (el) { const d = document.createElement("div"); d.className = `s-card s-alert st-${r.status}`; d.innerHTML = `<b>${esc(STATUS[r.status]?.label || r.status)}</b><p>${esc(msg)}</p>`; el.prepend(d); }
  if (document.hidden) { const t = document.title; document.title = `🔔 ${STATUS[r.status]?.label || ""} · ${t}`; const back = () => { if (!document.hidden) { document.title = t; document.removeEventListener("visibilitychange", back); } }; document.addEventListener("visibilitychange", back); }
  try { if ("Notification" in window && Notification.permission === "granted") new Notification("3D프린터 출력 알림", { body: msg, tag: r.id + r.status, icon: "logo.png" }); } catch { /* 모바일 일부 브라우저는 페이지 알림 불가 */ }
}
export function my(sel) {
  const sn = mySn();
  if (!sn) { location.hash = "#/find"; return; }
  shell(`<h1 class="s-h1 g">내 현황판</h1><p class="s-lead">학번 ${esc(sn)}의 예약·이용 기록입니다.</p><div id="svTop"></div><div id="certSt"></div><div id="filter"></div><div id="list"><p class="hint">불러오는 중…</p></div><div id="detail"></div>`);
  let rows = [], cert = undefined;
  // 자격증 취득확인서 상태 (소지로 예약했거나 제출한 적이 있을 때만)
  const drawCert = () => {
    const el = document.getElementById("certSt"); if (!el || cert === undefined) return;
    const need = rows.some((r) => r.cert === "소지" && !["canceled"].includes(r.status));
    if (!cert && !need) { el.innerHTML = ""; return; }
    const st = cert?.status, up = !cert || st === "rejected";
    el.innerHTML = `<div class="s-card s-certst ${st || "none"}"><div><b>자격증 취득확인서</b> <span class="badge">${st ? CERT_STATE[st] : "미제출"}</span></div>
      ${st === "rejected" ? `<p class="err">반려되었습니다${cert.note ? `: ${esc(cert.note)}` : ""}. 다시 올려 주세요.</p>` : ""}
      ${st === "pending" ? `<p class="hint">운영자가 확인 중입니다. 방문 때 실물 확인을 요청할 수 있습니다.</p>` : ""}
      ${up ? `<label class="s-shot"><input type="file" id="certRe" accept="image/*,application/pdf" hidden>📄 취득확인서 사진·PDF 올리기</label>` : ""}</div>`;
    const inp = document.getElementById("certRe");
    if (inp) inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try { await submitCert(sn, rows[0]?.name || "", await readCertFile(f)); toast("확인서를 올렸습니다."); }
      catch (err) { console.error(err); toast(certErrMsg(err)); }
    };
  };
  unsubs.push(fb.onSnapshot(fb.doc(col.certs, sn), (d) => { cert = d.exists() ? d.data() : null; drawCert(); }, () => { cert = null; drawCert(); }));
  // 만족도 조사: 예약 시각이 지나면(방문 후) 바로 참여. 현황판 맨 위에 가장 최근 1건
  let svId = null;
  const drawSurvey = () => {
    const el = document.getElementById("svTop"); if (!el) return;
    const r = rows.filter(canSurvey).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))[0];
    if ((r?.id || null) === svId) return; // 작성 중인 내용 유지
    svId = r?.id || null;
    el.innerHTML = r ? surveyForm(r, `${dateLabel(r.date)} ${esc(r.time)} 방문은 어떠셨나요? 1분이면 끝나요.`) : "";
    if (r) bindSurvey(r);
  };
  const render = () => {
    drawCert(); drawSurvey();
    const list = document.getElementById("list"), filter = document.getElementById("filter");
    if (!list) return;
    const dates = [...new Set(rows.map((r) => r.date))].sort().reverse();
    if (myDate && !dates.includes(myDate)) myDate = "";
    filter.innerHTML = rows.length >= FILTER_MIN ? `<label class="s-filter"><span>날짜</span>
      <select id="myDate"><option value="">전체 (${rows.length}건)</option>${dates.map((d) => `<option value="${esc(d)}" ${d === myDate ? "selected" : ""}>${dateLabel(d)} (${rows.filter((r) => r.date === d).length}건)</option>`).join("")}</select></label>` : "";
    const sd = document.getElementById("myDate");
    if (sd) sd.onchange = () => { myDate = sd.value; if (sel) { sel = null; history.replaceState(null, "", "#/my"); } render(); };
    const shown = myDate ? rows.filter((r) => r.date === myDate) : rows;
    list.innerHTML = shown.length ? shown.map((r) => `<a class="s-rec ${r.id === sel ? "on" : ""}" href="#/my/${esc(r.id)}">
      <span class="badge b-${r.status}">${STATUS[r.status]?.label || r.status}</span>
      <b>${dateLabel(r.date)} ${esc(r.time)} · 파일 ${r.files}개</b><small>${esc(r.record?.title || "요청서는 당일 현장에서 작성")}</small></a>`).join("")
      : `<p class="hint">예약 기록이 없습니다. <a href="#/new">예약하기</a></p>`;
    const r = rows.find((x) => x.id === sel) || shown.find((x) => !["surveyed", "canceled", "noshow"].includes(x.status)) || shown[0];
    if (r) detail(r); else document.getElementById("detail").innerHTML = "";
  };
  // 상태 알림: 현황판을 열어 둔 동안 출력 시작·완료 등 상태가 바뀌면 알림(배너·소리·진동·브라우저 알림)
  let prevSt = null;
  const alertBox = document.createElement("div"); alertBox.id = "stAlert";
  document.getElementById("certSt").before(alertBox);
  const drawAlertBtn = () => {
    const can = "Notification" in window, on = can && Notification.permission === "granted";
    alertBox.innerHTML = `<div class="s-notify"><span>🔔 이 화면을 열어 두면 <b>출력 시작·완료</b> 때 알려 드립니다.</span>${can && !on && Notification.permission !== "denied" ? `<button type="button" class="s-btn small" id="nOn">휴대폰 알림도 받기</button>` : on ? `<small>알림 켜짐</small>` : ""}</div>`;
    const b = document.getElementById("nOn"); if (b) b.onclick = async () => { try { await Notification.requestPermission(); } catch { /* 무시 */ } drawAlertBtn(); };
  };
  drawAlertBtn();
  unsubs.push(fb.onSnapshot(fb.query(col.req, fb.where("studentNo", "==", sn)), (s) => {
    rows = s.docs.map((d) => d.data()).sort((a, b) => b.createdAt - a.createdAt);
    if (prevSt) rows.forEach((r) => { const was = prevSt[r.id]; if (was && was !== r.status && STATUS_ALERT[r.status]) notifyStatus(r); });
    prevSt = Object.fromEntries(rows.map((r) => [r.id, r.status]));
    render();
  }, () => { document.getElementById("list").innerHTML = `<p class="err">기록을 볼 수 없습니다. <a href="#/find">학번과 비밀번호로 다시 조회</a>해 주세요.</p>`; }));
}

async function detail(r) {
  const el = document.getElementById("detail");
  const photos = (r.record || r.usagePhotoCount) ? await loadPhotos(r.id).catch(() => []) : [];
  const step = STATUS[r.status]?.step ?? -1;
  const at = {}; (r.history || []).forEach((h) => { at[STATUS[h.status]?.step] = h.at; });
  const tl = step < 0 ? `<div class="s-stop">${STATUS[r.status]?.label || esc(r.status)}</div>` : `<ol class="s-tl">${STUDENT_STEPS.map((t, i) => {
    const done = i < step || (i === step && ["done", "received", "used", "surveyed"].includes(r.status) && i !== 3 && i !== 4 && i !== 5) || r.status === "surveyed" || (i === 5 && !!r.survey);
    const cls = r.status === "surveyed" || i < step ? "past" : i === step ? "now" : "";
    return `<li class="${done ? "past" : cls}"><i>${i + 1}</i><b>${t}</b><small>${at[i] ? fmtTime(at[i]) : ""}</small></li>`;
  }).join("")}</ol>`;
  const done = photos.filter((p) => p.kind === "done"), usage = photos.filter((p) => p.kind === "usage");
  let act = "";
  if (r.status === "booked") act = canCancel(r)
    ? `<button class="s-btn danger" data-a="cancel">예약 취소</button><p class="hint">예약 시각 ${site.cancelMinutes}분 후까지 취소할 수 있습니다.</p>`
    : `<p class="hint">취소 가능 시간(예약 시각 ${site.cancelMinutes}분 후)이 지났습니다. 예약 시각 ${site.noShowMinutes}분이 지나도록 방문하지 않으면 <b>노쇼</b>로 처리됩니다.</p>`;
  if (r.status === "done") act = `<button class="s-btn yellow big" data-a="receive">출력물 받았어요 (수령 확인)</button>`;
  if (r.status === "received") act = `<form class="s-card dash" id="uf"><h2>5단계 · 활용 사진 등록</h2>
    <p class="hint ${usageOverdue(r) ? "err" : ""}">${r.receivedAt ? `등록 기한: <b>${fmtTime(usageDueAt(r))}</b> (수령 후 ${site.usageDays}일)${usageOverdue(r) ? " · 기한이 지나 <b>다음 예약 전에 꼭 등록</b>해야 합니다." : " · 기한이 지나면 다음 예약 전에 먼저 등록해야 합니다."}` : ""}</p>
    <p class="warn"><b>출력물만</b> 나오게 찍어 주세요. 얼굴, 학생증, 다른 사람이 찍히지 않게 해 주세요.</p>
    <div class="s-shots">
      <label class="s-shot"><input type="file" id="ucam" accept="image/*" capture="environment" hidden>📷 카메라로 촬영</label>
      <label class="s-shot"><input type="file" id="ualb" accept="image/*" multiple hidden>🖼 앨범에서 선택</label>
    </div>
    <div class="s-thumbs" id="uthumbs"></div>
    <label>어떻게 활용했나요? *<textarea name="note" rows="3" required maxlength="500"></textarea></label>
    <label class="check"><input type="checkbox" required><span>사진에 개인정보가 없음을 확인했습니다.</span></label>
    <button class="s-btn primary big">등록</button></form>`;
  if (r.status === "used") act = r.survey ? `<p class="s-thanks">모든 과정이 완료되었습니다. 감사합니다!</p>` : `<p class="hint">현황판 <b>맨 위 만족도 조사</b>에 참여하면 모든 과정이 끝납니다.</p>`;
  if (r.survey && r.status !== "surveyed") act += `<p class="hint">✓ 만족도 조사 참여 완료 (★${r.survey.rating})</p>`;
  if (r.status === "surveyed") act = `<p class="s-thanks">모든 과정이 완료되었습니다. 감사합니다!</p>`;
  el.innerHTML = `<section class="s-card"><div class="s-dhead"><span class="badge b-${r.status}">${STATUS[r.status]?.label}</span><small>${esc(r.id)}</small></div>
    <h2 class="s-title">${esc(r.record?.title || "출력 예약")}</h2><p class="s-lead">${dateLabel(r.date)} ${esc(r.time)} · 파일 ${r.files}개${r.overDay ? ` <span class="badge b-wait">출력 대기</span>` : ""}</p>
    ${r.overDay && ["booked", "onsite"].includes(r.status) ? `<p class="hint">하루 ${site.dayFiles}개를 넘어 <b>출력 대기</b>로 접수된 예약입니다. 센터 상황에 따라 출력이 늦어지거나 어려울 수 있습니다.</p>` : ""}
    ${r.record?.printers?.length ? `<ul class="s-files-list">${fileList(r.record).map((t, i) => `<li class="${isFileErr(r.record, i) ? "err" : "fs-" + fileState(r.record, i)}">${esc(t)}</li>`).join("")}</ul>` : ""}
    ${tl}</section>
    ${done.length ? `${sec("출력 완료 사진")}<div class="s-photos">${done.map((p) => `<img src="${p.data}" alt="">`).join("")}</div>` : ""}
    ${usage.length ? `${sec("활용 사진")}<div class="s-photos">${usage.map((p) => `<img src="${p.data}" alt="">`).join("")}</div>` : ""}
    <div class="s-act">${act}</div>
    ${site.kakaoUrl ? `<a class="s-btn kakao big" id="askBtn" href="${esc(site.kakaoUrl)}" target="_blank" rel="noopener">이 예약으로 카카오톡 문의하기</a>
    <p class="hint">누르면 학번·이름·파일명·예약일시가 복사됩니다. 채팅창에 <b>붙여넣기</b> 후 질문을 적어 주세요.</p>` : ""}`;
  const ask = document.getElementById("askBtn");
  if (ask) ask.onclick = () => copyText(askText(r));
  bindDetail(r);
}

// 카카오톡 문의용 예약 정보 (채널 채팅은 메시지 미리 채우기를 지원하지 않아 복사 후 붙여넣기)
function askText(r) {
  return ["[3D프린터 문의]", `학번: ${r.studentNo}`, `이름: ${r.name}`,
    `파일명: ${r.record?.title || "현장 작성 전"}`, `예약일시: ${dateLabel(r.date)} ${r.time} · 파일 ${r.files}개`,
    `예약번호: ${r.id}`, "문의 내용: "].join("\n");
}
function copyText(text) {
  let ok = false;
  try {
    const t = document.createElement("textarea");
    t.value = text; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
    ok = document.execCommand("copy"); t.remove();
  } catch { /* 무시 */ }
  if (!ok && navigator.clipboard) navigator.clipboard.writeText(text).then(() => { ok = true; }).catch(() => {});
  toast(ok || navigator.clipboard ? "예약 정보가 복사됐어요. 채팅창에 붙여넣기 해 주세요." : "복사하지 못했습니다. 예약 정보를 직접 적어 주세요.");
}

function hist(status) { return fb.arrayUnion({ status, at: Date.now(), by: "student" }); }
function bindDetail(r) {
  const ref = fb.doc(col.req, r.id);
  document.querySelectorAll("[data-a]").forEach((b) => {
    b.onclick = async () => {
      try {
        if (b.dataset.a === "receive") await fb.writeBatch(db).update(ref, { status: "received", receivedAt: Date.now(), updatedAt: Date.now(), history: hist("received") }).commit();
        if (b.dataset.a === "cancel") {
          if (!canCancel(r)) return toast(`예약 시각 ${site.cancelMinutes}분이 지나 취소할 수 없습니다.`);
          if (!confirm("예약을 취소할까요?")) return;
          await fb.runTransaction(db, async (tx) => {
            const cRef = fb.doc(col.counts, r.slotId), c = await tx.get(cRef);
            const dRef = fb.doc(col.days, `${r.studentNo}_${r.date}`), dc = await tx.get(dRef);
            tx.update(ref, { status: "canceled", updatedAt: Date.now(), history: hist("canceled") });
            tx.set(cRef, { count: Math.max(0, (c.data()?.count || 0) - 1), lastReq: r.id });
            // 하루 합계가 있으면 함께 줄임 (이 기능 이전 예약은 합계 문서가 없을 수 있음)
            if (dc.exists() && (dc.data().count || 0) >= r.files) tx.set(dRef, { count: dc.data().count - r.files, lastReq: r.id });
          });
        }
      } catch (e) { console.error(e); toast("처리하지 못했습니다."); }
    };
  });
  const uf = document.getElementById("uf");
  let shots = [];
  const drawShots = () => {
    const el = document.getElementById("uthumbs"); if (!el) return;
    el.querySelectorAll("img").forEach((i) => URL.revokeObjectURL(i.src));
    el.innerHTML = shots.map((f, i) => `<div class="s-thumb"><img src="${URL.createObjectURL(f)}" alt="사진 ${i + 1}"><button type="button" data-rm="${i}" aria-label="사진 ${i + 1} 빼기">×</button></div>`).join("")
      + `<span class="hint">${shots.length}/${C.MAX_PHOTOS}장</span>`;
  };
  const addShots = (input) => {
    const a = [...input.files].filter((f) => f.type.startsWith("image/")); input.value = "";
    if (shots.length + a.length > C.MAX_PHOTOS) toast(`사진은 ${C.MAX_PHOTOS}장까지입니다.`);
    shots = [...shots, ...a].slice(0, C.MAX_PHOTOS); drawShots();
  };
  if (uf) {
    document.getElementById("ucam").onchange = (e) => addShots(e.target);
    document.getElementById("ualb").onchange = (e) => addShots(e.target);
    document.getElementById("uthumbs").onclick = (e) => { const b = e.target.closest("[data-rm]"); if (b) { shots.splice(Number(b.dataset.rm), 1); drawShots(); } };
    drawShots();
  }
  if (uf) uf.onsubmit = async (e) => {
    e.preventDefault();
    if (!shots.length) return toast("활용 사진을 1장 이상 올려 주세요.");
    const files = shots.slice(0, C.MAX_PHOTOS), btn = uf.querySelector("button:last-child");
    btn.disabled = true; btn.textContent = "업로드 중…";
    try {
      await uploadPhotos(r.id, "usage", files);
      const t = Date.now(), fin = !!r.survey; // 만족도 조사를 먼저 했으면 바로 완료
      await fb.writeBatch(db).update(fb.doc(col.req, r.id), { status: fin ? "surveyed" : "used", usedAt: t, updatedAt: t, usageNote: uf.note.value.trim(), usagePhotoCount: files.length,
        history: fin ? fb.arrayUnion({ status: "used", at: t, by: "student" }, { status: "surveyed", at: t + 1, by: "student" }) : hist("used") }).commit();
    } catch (err) { console.error(err); btn.disabled = false; btn.textContent = "등록"; toast("업로드하지 못했습니다."); }
  };
}

const canSurvey = (r) => !r.survey && !["canceled", "noshow"].includes(r.status) && slotPast(r.date, r.time);
function surveyForm(r, lead) {
  return `<form class="s-card dash o s-svtop" id="sf"><h2>⭐ 만족도 조사</h2><p class="hint">${lead}</p>
    <fieldset><legend>전체 만족도</legend><div class="stars" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${n}점">★</button>`).join("")}</div></fieldset>
    <div id="sq"><p class="hint">문항 불러오는 중…</p></div>
    <button class="s-btn primary big">제출</button></form>`;
}
function bindSurvey(r) {
  const sf = document.getElementById("sf");
  if (!sf) return;
  {
    let rating = 0, qs = surveyQs();
    const nm = (q) => "q_" + esc(q.id), lab = (q) => `${esc(q.label)}${q.required ? " *" : ""}`;
    const drawQs = () => { document.getElementById("sq").innerHTML = qs.map((q) => {
      if (q.type === "choice" || q.type === "multi") { const t = q.type === "multi" ? "checkbox" : "radio";
        return `<fieldset data-q="${esc(q.id)}" data-req="${q.required && t === "checkbox" ? 1 : ""}"><legend>${lab(q)}${t === "checkbox" ? ' <small class="hint">여러 개 선택 가능</small>' : ""}</legend><div class="s-pills">${(q.options || []).map((x) => `<label class="pill"><input type="${t}" name="${nm(q)}" value="${esc(x)}" ${q.required && t === "radio" ? "required" : ""}>${esc(x)}</label>`).join("")}</div></fieldset>`; }
      if (q.type === "scale") return `<fieldset><legend>${lab(q)}</legend><div class="s-pills s-scale">${SCALE.map((k) => `<label class="pill"><input type="radio" name="${nm(q)}" value="${k}" ${q.required ? "required" : ""}>${k}</label>`).join("")}</div>
        <p class="s-scale-ends"><span>1 ${esc(q.options?.[0] || "매우 불만족")}</span><span>5 ${esc(q.options?.[1] || "매우 만족")}</span></p></fieldset>`;
      return `<label>${lab(q)}<textarea name="${nm(q)}" rows="2" maxlength="500" ${q.required ? "required" : ""}></textarea></label>`;
    }).join(""); };
    drawQs();
    fb.getDoc(settingsRef).then((s) => { qs = surveyQs(s.exists() ? s.data() : {}); drawQs(); }).catch(() => {});
    sf.querySelector("#stars").onclick = (e) => {
      const b = e.target.closest("[data-star]"); if (!b) return;
      rating = Number(b.dataset.star);
      sf.querySelectorAll("[data-star]").forEach((s) => s.classList.toggle("on", Number(s.dataset.star) <= rating));
    };
    sf.onsubmit = async (e) => {
      e.preventDefault();
      if (!rating) return toast("별점을 선택해 주세요.");
      const f = new FormData(sf);
      const miss = qs.find((q) => q.type === "multi" && q.required && !f.getAll("q_" + q.id).length);
      if (miss) return toast(`'${miss.label}'에서 하나 이상 골라 주세요.`);
      try {
        const fin = r.status === "used"; // 활용 사진까지 냈으면 완료 처리, 아니면 응답만 저장
        await fb.writeBatch(db).update(fb.doc(col.req, r.id), { ...(fin ? { status: "surveyed", history: hist("surveyed") } : {}), updatedAt: Date.now(),
          survey: (() => { const answers = {}; qs.forEach((q) => { answers[q.id] = q.type === "multi" ? f.getAll("q_" + q.id).map(String).join(", ") : String(f.get("q_" + q.id) || "").trim(); });
            return { rating, answers, labels: Object.fromEntries(qs.map((q) => [q.id, q.label])), again: answers.again || "", comment: answers.comment || "", at: Date.now() }; })() }).commit();
        toast("감사합니다!");
      } catch { toast("제출하지 못했습니다."); }
    };
  }}

// ---------- Q&A (실명제: 학번·이름 필수, 공개 글에는 가린 이름만 표시) ----------
export function qna(sel) {
  shell(`<h1 class="s-h1 g">Q&amp;A</h1><p class="s-lead">공개 질문과 내가 쓴 질문이 보입니다. 비공개 질문은 이 기기에서 쓴 본인과 운영자만 볼 수 있습니다.</p>
    <a class="s-btn primary big" href="#/qna/new">＋ 질문하기</a><div id="qcat" class="s-qcat"></div><div id="ql"><p class="hint">불러오는 중…</p></div>`);
  let pub = [], mine = [], cat = "";
  const render = () => {
    const el = document.getElementById("ql"); if (!el) return;
    const m = new Map(); [...pub, ...mine].forEach((x) => m.set(x.id, x));
    const all = [...m.values()].sort((a, b) => b.createdAt - a.createdAt), list = all.filter((x) => !cat || x.category === cat);
    document.getElementById("qcat").innerHTML = ["", ...QNA_CATS].map((c) => `<button type="button" class="s-btn small ${cat === c ? "yellow" : ""}" data-qc="${esc(c)}">${c || "전체"} ${c ? all.filter((x) => x.category === c).length : all.length}</button>`).join("");
    el.innerHTML = list.length ? list.map((x) => {
      const on = x.id === sel, a = x.answer, my = x.ownerUid === me.uid;
      return `<a class="s-rec ${on ? "on" : ""}" href="#/qna/${on ? "" : esc(x.id)}">
        <span class="s-qtags"><span class="badge">${esc(x.category)}</span>${x.isPublic ? "" : `<span class="badge lock">🔒 비공개</span>`}<span class="badge ${a ? "b-surveyed" : "b-booked"}">${a ? "답변 완료" : "답변 대기"}</span></span>
        <b>${esc(x.title)}</b><small>${esc(x.nameMasked)}${my ? " (나)" : ""} · ${fmtTime(x.createdAt)}</small></a>
        ${on ? `<section class="s-card s-qdetail">${x.body ? `<p class="s-qbody">${esc(x.body)}</p>` : ""}
          ${x.stl ? `<p class="hint">📦 ${esc(x.stl.name)} · ${x.stl.dims.join(" × ")} mm</p>` : ""}
          ${a ? `<div class="s-qans"><b>운영자 답변</b>${x.category === "출력 가능여부" ? `<p class="s-verdict ${a.verdict === "가능" ? "ok" : "no"}">${a.verdict === "가능" ? "✅ 출력 가능" : "⛔ 출력 불가능"}</p>` : ""}${a.text ? `<p class="s-qbody">${esc(a.text)}</p>` : ""}<small>${fmtTime(a.at)}</small></div>`
            : `<p class="hint">운영자가 확인 후 답변합니다.</p>`}</section>` : ""}`;
    }).join("") : `<p class="hint">아직 질문이 없습니다.</p>`;
  };
  $app().onclick = (e) => { const b = e.target.closest("[data-qc]"); if (b) { cat = b.dataset.qc; render(); } };
  const fail = () => { const el = document.getElementById("ql"); if (el && !pub.length && !mine.length) el.innerHTML = `<p class="err">Q&amp;A를 불러오지 못했습니다.</p>`; };
  unsubs.push(fb.onSnapshot(fb.query(col.qna, fb.where("isPublic", "==", true)), (q) => { pub = q.docs.map((d) => d.data()); render(); }, fail));
  if (me.uid) unsubs.push(fb.onSnapshot(fb.query(col.qna, fb.where("ownerUid", "==", me.uid)), (q) => { mine = q.docs.map((d) => d.data()); render(); }, () => {}));
}

export function qnaNew() {
  shell(`<h1 class="s-h1 g">질문하기</h1><p class="s-lead">실명제로 운영합니다. 학번·이름은 운영자만 보고, 공개 목록에는 <b>홍*동</b>처럼 가려서 표시됩니다.</p>
    <form class="s-card" id="qf">
      <label>학번 *<input name="sn" required inputmode="numeric" maxlength="20" value="${esc(mySn())}" autocomplete="off"></label>
      <label>이름(실명) *<input name="name" required maxlength="20" autocomplete="off"></label>
      <fieldset><legend>질문 구분 *</legend><div class="s-pills">${QNA_CATS.map((c, i) => `<label class="pill"><input type="radio" name="cat" value="${esc(c)}" required ${i === 0 ? "checked" : ""}>${esc(c)}</label>`).join("")}</div></fieldset>
      <div id="stlBox" hidden class="s-stlbox"><label>STL 파일 * <small>최대 4MB · 운영자가 출력 가능/불가능을 알려 드립니다</small>
        <input type="file" name="stl" accept=".stl,model/stl,application/sla,application/vnd.ms-pki.stl"></label><p class="hint" id="stlInfo"></p></div>
      <label>제목 *<input name="title" required maxlength="100"></label>
      <label>내용<textarea name="body" rows="4" maxlength="2000" placeholder="궁금한 점을 적어 주세요"></textarea></label>
      <fieldset><legend>공개 여부 *</legend><div class="s-pills s-two"><label class="pill"><input type="radio" name="pub" value="1" checked>공개</label><label class="pill"><input type="radio" name="pub" value="0">🔒 비공개</label></div>
        <small>비공개 질문은 이 기기에서 쓴 본인과 운영자만 볼 수 있습니다.</small></fieldset>
      <label class="check"><input type="checkbox" required><span>학번·이름 수집(질문 답변용, 12개월 후 파기)에 동의합니다.</span></label>
      <button class="s-btn primary big" id="qsb">질문 등록</button></form>`);
  const f = document.getElementById("qf"), box = document.getElementById("stlBox"), info = document.getElementById("stlInfo");
  let stl = null;
  const syncCat = () => { box.hidden = f.cat.value !== "출력 가능여부"; };
  f.onchange = async (e) => {
    if (e.target.name === "cat") syncCat();
    if (e.target.name !== "stl") return;
    stl = null; info.textContent = "";
    const file = e.target.files[0]; if (!file) return;
    if (!/\.stl$/i.test(file.name)) { info.textContent = "STL 파일(.stl)만 올릴 수 있습니다."; e.target.value = ""; return; }
    if (file.size > STL_MAX_BYTES) { info.textContent = "4MB 이하 파일만 올릴 수 있습니다. 파일이 크면 카카오톡 채널로 문의해 주세요."; e.target.value = ""; return; }
    const buf = await file.arrayBuffer(), m = stlInfo(buf);
    if (!m) { info.textContent = "STL 파일을 읽지 못했습니다. 파일을 확인해 주세요."; e.target.value = ""; return; }
    stl = { name: file.name.slice(0, 100), size: file.size, dims: m.dims, tris: m.tris, buf };
    info.innerHTML = `크기 <b>${m.dims.join(" × ")} mm</b> · 삼각형 ${m.tris.toLocaleString()}개${fitsBuild(m.dims) ? "" : ` · <span class="err">출력 가능한 크기보다 큽니다</span>`}`;
  };
  syncCat();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = (k) => String(f[k].value || "").trim(), cat = f.cat.value, btn = document.getElementById("qsb");
    if (cat === "출력 가능여부" && !stl) return toast("출력 가능여부를 확인할 STL 파일을 올려 주세요.");
    if (!me.uid) return toast("잠시 후 다시 시도해 주세요.");
    btn.disabled = true; btn.textContent = stl && cat === "출력 가능여부" ? "파일 올리는 중…" : "등록 중…";
    const id = newId(), withStl = cat === "출력 가능여부" && stl;
    try {
      const b64 = withStl ? bufToB64(stl.buf) : "", parts = [];
      for (let i = 0; i < b64.length; i += STL_CHUNK) parts.push(b64.slice(i, i + STL_CHUNK));
      const b = fb.writeBatch(db);
      b.set(fb.doc(col.qna, id), { id, ownerUid: me.uid, nameMasked: maskName(v("name")), category: cat, title: v("title"), body: v("body"), isPublic: f.pub.value === "1",
        stl: withStl ? { name: stl.name, size: stl.size, dims: stl.dims, tris: stl.tris, parts: parts.length } : null, createdAt: Date.now() });
      b.set(qnaPrivRef(id), { studentNo: v("sn"), name: v("name") });
      await b.commit();
      for (let i = 0; i < parts.length; i++) await fb.setDoc(fb.doc(qnaStlOf(id), String(i)), { i, data: parts[i] });
      rememberSn(v("sn"));
      toast("질문을 등록했습니다.");
      location.hash = `#/qna/${id}`;
    } catch (err) { console.error(err); btn.disabled = false; btn.textContent = "질문 등록"; toast("등록하지 못했습니다."); }
  };
}
