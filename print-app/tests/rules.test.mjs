import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, getDoc, getDocs, setDoc, updateDoc, writeBatch, collection, query, where, addDoc } from 'firebase/firestore';
const env = await initializeTestEnvironment({ projectId: 'demo-v2', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8181 } });
await env.withSecurityRulesDisabled(async (c) => {
  const d = c.firestore();
  await setDoc(doc(d, 'printStaff/mgr@x.com'), { role: 'manager', name: '근로' });
  await setDoc(doc(d, 'printStaff/admin@x.com'), { role: 'admin', name: '담당' });
  await setDoc(doc(d, 'printSettings/main'), { capacity: 3 }); // 시간당 3명 (예약 1건 = 1명)
});
const A = env.authenticatedContext('A').firestore(), B = env.authenticatedContext('B').firestore(), E = env.authenticatedContext('E').firestore();
const M = env.authenticatedContext('m', { email: 'mgr@x.com', email_verified: true }).firestore();
let n = 0; const t = async (nm, p) => { try { await p; n++; } catch (e) { console.log('FAIL', nm, e.message.slice(0, 120)); process.exitCode = 1; } };
const slot = '2027-03-02_13:00';
const book = (db, uid, id, sn, files, key, first, countPrev) => {
  const b = writeBatch(db);
  b.set(doc(db, 'printRequests', id), { id, ownerUid: uid, status: 'booked', studentNo: sn, name: 'n', cert: '소지', date: '2027-03-02', time: '13:00', slotId: slot, files, history: [] });
  b.set(doc(db, 'printCounts', slot), { count: (countPrev || 0) + 1, lastReq: id });
  b.set(doc(db, 'printDayCounts', `${sn}_2027-03-02`), { count: files, lastReq: id }); // 1인 하루 합계
  if (first) { b.set(doc(db, 'printStudents', sn), { keyHash: key, reqId: id, createdAt: 1 }); b.set(doc(db, 'printGrants', `${uid}_${sn}`), { uid, studentNo: sn, key, createdAt: 1 }); }
  return b.commit();
};
await t('A first booking 3 files', ok(book(A, 'A', 'R1', '2025', 3, 'K1', true, 0)));
await t('count must go up by 1 person', no(book(B, 'B', 'R2', '2024', 2, 'K2', true, 5)));
await t('B 5 files = 2nd person', ok(book(B, 'B', 'R2', '2024', 5, 'K2', true, 1)));
await t('4th person rejected (capacity 3)', no(book(E, 'E', 'R3', '2023', 1, 'K3', true, 3)));
await t('E cannot hijack 2025 (wrong key)', no(setDoc(doc(E, 'printGrants', 'E_2025'), { uid: 'E', studentNo: '2025', key: 'bad', createdAt: 1 })));
await t('E cannot read R1', no(getDoc(doc(E, 'printRequests', 'R1'))));
await t('A reads R1', ok(getDoc(doc(A, 'printRequests', 'R1'))));
await t('A new device with right key', ok(setDoc(doc(E, 'printGrants', 'E_2025'), { uid: 'E', studentNo: '2025', key: 'K1', createdAt: 1 })));
await t('granted device reads R1', ok(getDoc(doc(E, 'printRequests', 'R1'))));
await t('granted device lists own studentNo', ok(getDocs(query(collection(E, 'printRequests'), where('studentNo', '==', '2025')))));
await t('B cannot read R1', no(getDoc(doc(B, 'printRequests', 'R1'))));
await t('student cannot jump to done', no(updateDoc(doc(A, 'printRequests', 'R1'), { status: 'done' })));
const cancel = writeBatch(B); cancel.update(doc(B, 'printRequests', 'R2'), { status: 'canceled', updatedAt: 2 }); cancel.update(doc(B, 'printCounts', slot), { count: 1, lastReq: 'R2' });
await t('B cancel frees 1 person', ok(cancel.commit()));
// 1인 하루: 기본 5개까지 일반, 넘으면 출력 대기(overDay)로만, 최대 10개
const slot2 = '2027-03-02_14:00';
const dayMore = (id, files, prevDay, prevSlot, overDay) => { const b = writeBatch(A);
  b.set(doc(A, 'printRequests', id), { id, ownerUid: 'A', status: 'booked', studentNo: '2025', name: 'n', cert: '소지', date: '2027-03-02', time: '14:00', slotId: slot2, files, history: [], ...(overDay ? { overDay: true } : {}) });
  b.set(doc(A, 'printCounts', slot2), { count: prevSlot + 1, lastReq: id });
  b.set(doc(A, 'printDayCounts', '2025_2027-03-02'), { count: prevDay + files, lastReq: id }); return b.commit(); };
await t('day total 5 allowed', ok(dayMore('R5', 2, 3, 0)));
await t('day total 6 without overDay rejected', no(dayMore('R6', 1, 5, 1)));
await t('day total 6 as overDay allowed', ok(dayMore('R6', 1, 5, 1, true)));
await t('day total 11 rejected (max 10)', no(dayMore('R7', 5, 6, 2, true)));
await t('fake low day count rejected', no(dayMore('R8', 1, 0, 2, true)));
// 자격증 취득확인서
const certB = (db, status) => { const b = writeBatch(db); b.set(doc(db, 'printCerts/2025/file/main'), { kind: 'image', data: 'data:x', uploadedAt: 1 }); b.set(doc(db, 'printCerts/2025'), { status, kind: 'image', name: 'n', uploadedAt: 1 }); return b.commit(); };
await t('student submits cert', ok(certB(A, 'pending')));
await t('student cannot self-approve', no(certB(A, 'approved')));
await t('other student cannot read cert', no(getDoc(doc(B, 'printCerts/2025/file/main'))));
await t('manager approves cert', ok(updateDoc(doc(M, 'printCerts/2025'), { status: 'approved', reviewedBy: 'm' })));
await t('student cannot overwrite approved cert', no(certB(A, 'pending')));
// 취소 마감(예약 시각 + 10분) 지난 예약은 취소 불가
await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'printRequests', 'OLD'), { id: 'OLD', ownerUid: 'A', status: 'booked', studentNo: '2025', date: '2026-01-05', time: '13:00', slotId: '2026-01-05_13:00', files: 1, history: [] }); });
await t('early survey before slot rejected', no(updateDoc(doc(A, 'printRequests', 'R1'), { survey: { rating: 5 }, updatedAt: 2 })));
await t('survey after slot time (status kept)', ok(updateDoc(doc(A, 'printRequests', 'OLD'), { survey: { rating: 4 }, updatedAt: 2 })));
await t('survey only once', no(updateDoc(doc(A, 'printRequests', 'OLD'), { survey: { rating: 1 }, updatedAt: 3 })));
await t('survey cannot change status', no(updateDoc(doc(A, 'printRequests', 'OLD'), { status: 'done', updatedAt: 4 })));
await t('late cancel rejected', no(updateDoc(doc(A, 'printRequests', 'OLD'), { status: 'canceled', updatedAt: 3 })));
await t('manager lists all', ok(getDocs(collection(M, 'printRequests'))));
await t('manager records done', ok(updateDoc(doc(M, 'printRequests', 'R1'), { status: 'done', record: { title: 'x' } })));
await t('manager sets printer busy', ok(setDoc(doc(M, 'printPrinters', 'p3'), { status: 'busy', reqId: 'R1' })));
await t('student cannot read printers', no(getDoc(doc(A, 'printPrinters', 'p3'))));
await t('student receive', ok(updateDoc(doc(A, 'printRequests', 'R1'), { status: 'received', receivedAt: 3 })));
await t('student usage photo', ok(addDoc(collection(A, 'printRequests/R1/photos'), { kind: 'usage', data: 'x' })));
await t('student used', ok(updateDoc(doc(A, 'printRequests', 'R1'), { status: 'used', usageNote: 'ok', usagePhotoCount: 1 })));
await t('survey bad rating', no(updateDoc(doc(A, 'printRequests', 'R1'), { status: 'surveyed', survey: { rating: 9 } })));
await t('survey ok', ok(updateDoc(doc(A, 'printRequests', 'R1'), { status: 'surveyed', survey: { rating: 5, again: '네' } })));
await t('students hash unreadable', no(getDoc(doc(A, 'printStudents', '2025'))));
await t('manager cannot change capacity', no(setDoc(doc(M, 'printSettings/main'), { capacity: 12 })));
console.log('passed', n); await env.cleanup();
