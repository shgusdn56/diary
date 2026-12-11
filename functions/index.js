// 하나찌 서버 작업 (Firebase Cloud Functions)
//  1) 수정 알림: 누가 일지를 고치면(activity 기록이 생기면) 알림을 켠 다른 사람 휴대폰으로 바로 푸시
//  2) 오늘 일정 알림: 각자 정한 시각에 그날 일지(일정)를 푸시
//  3) PDF 백업 메일: 일지 주인이 정한 주기·시각에 누적 PDF를 메일로
//  4) 공휴일 채우기: 매일, 올해·내년 공휴일을 각 일지의 meta/holidays와 맞춰요(자동으로 넣은 날짜만 고치고 지워요)
//  5) 시험판 올리기(release): GitHub 작업을 시작시켜 test/ 를 원래 주소로 복사
//  테스트·지금 보내기는 jobs 컬렉션에 문서를 하나 만들면 실행돼요(보안 규칙이 누가 만들 수 있는지 막아요).
const { setGlobalOptions } = require('firebase-functions/v2');
const { onDocumentCreated, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onRequest } = require('firebase-functions/v2/https');
const logger = require('firebase-functions/logger');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const { syncHol } = require('./holidays-base');
const { buildHtml, renderPdf, seoulNow, prevMonth, stripTags } = require('./pdf');
const gcalMod = require('./gcal');

initializeApp();
const db = getFirestore();
setGlobalOptions({ region: process.env.FN_REGION || 'asia-northeast3', maxInstances: 2 });
const gcal = gcalMod(db, logger);

const SITE = 'https://shgusdn56.github.io/diary/';
// 전체 알림 안내 문구(한 번씩만 보내요)
const BROADCASTS = {
  'noti1': { title: '[하나찌] 휴대폰 알림 설정을 확인해 주세요', body: '앱으로 설치했다면 휴대폰 설정 → 애플리케이션 → 하나찌 → 알림이 \'허용\'인지 확인해 주세요. 처음엔 차단돼 있기도 해서 일지 알림이 안 올 수 있어요.' }
};
const GUIDE_VER = 'v18'; // functions/assets/guide.pdf 를 바꿀 때 함께 올려요(안내 메일 첨부 파일 이름)
const WDK = '일월화수목금토';
const lnk = (sid) => `${SITE}?s=${encodeURIComponent(sid)}`;

// ── 푸시: private/{uid}/devices 에 저장된 기기 모두에게 (없어진 기기는 지워요)
async function pushTo(uid, { title, body, url, tag }) {
  const ds = await db.collection(`private/${uid}/devices`).get();
  const toks = ds.docs.map((d) => [d.ref, d.data().token]).filter(([, t]) => typeof t === 'string' && t);
  if (!toks.length) return { sent: 0, devices: 0 };
  const r = await getMessaging().sendEachForMulticast({
    tokens: toks.map((x) => x[1]),
    data: { title: String(title || '하나찌'), body: String(body || '').slice(0, 900), url: url || SITE, tag: tag || '' },
    webpush: { headers: { Urgency: 'high', TTL: '86400' } }
  });
  let sent = 0; const errs = [];
  await Promise.all(r.responses.map(async (x, i) => {
    if (x.success) { sent++; return; }
    const c = x.error && x.error.code; errs.push(`${c} ${(x.error && x.error.message || '').slice(0, 120)}`);
    logger.warn('push fail', uid, c);
    if (c === 'messaging/registration-token-not-registered' || c === 'messaging/invalid-registration-token' || c === 'messaging/invalid-argument') await toks[i][0].delete().catch(() => {});
  }));
  return { sent, devices: toks.length, errs };
}

const journalName = async (sid) => { try { const s = await db.doc(`spaces/${sid}/meta/journal`).get(); const n = s.exists && s.data().name; return typeof n === 'string' && n.trim() ? n.trim() : '생활일지'; } catch (e) { return '생활일지'; } };
async function holidaysOf(sid) { try { const s = await db.doc(`spaces/${sid}/meta/holidays`).get(); const m = s.exists && s.data().map; return m && typeof m === 'object' ? m : {}; } catch (e) { return {}; } }
// 아직 이 일지의 구성원인지 (빠진 사람에게는 보내지 않아요)
async function isMember(sid, uid, space) {
  try { const p = await db.doc(`spaces/${sid}/profiles/${uid}`).get(); const em = p.exists && p.data().email; return !!em && (space.members || []).includes(em); } catch (e) { return false; }
}
const md = (iso) => `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일`;
const actLine = (a) => `${a.byName || '공유자'} · ${a.msg || ((a.dates || []).map(md).join(', ') + ' 수정')}`;

// ── 1) 수정 알림
// 수정 알림: 날짜 칸을 고친 사람이 그 칸을 빠져나가면(fin이 새로 찍히면) 바로 — 앱을 닫을 때까지 기다리지 않아요
//  지난번 알린 내용(dayNoti)과 비교해 더한 줄·지운 줄·근무·메모 변경을 짧게 보내고, 같은 날짜는 알림 하나로 바꿔 보여요
const clean = (t) => stripTags(String(t || '')).replace(/[\u2062\u2063]/g, '');
// 일지의 구분선 줄(────)은 일정이 아니라서 알림·바뀐 내용에서 빼요
const isDiv = (l) => /^\s*[─━]{3,}\s*$/.test(String(l || ''));
function dayDiff(o, n) {
  const out = [];
  const ol = clean(o.log).split('\n').map((x) => x.trim()).filter((x) => x && !isDiv(x)), nl = clean(n.log).split('\n').map((x) => x.trim()).filter((x) => x && !isDiv(x));
  const os = new Set(ol), ns = new Set(nl);
  for (const x of nl) if (!os.has(x)) out.push('+ ' + x);
  for (const x of ol) if (!ns.has(x)) out.push('- ' + x);
  if ((o.work || '') !== (n.work || '')) out.push(`근무: ${o.work || '없음'} → ${n.work || '없음'}`);
  if ((o.molly || '') !== (n.molly || '')) out.push(`메모: ${o.molly || '없음'} → ${n.molly || '없음'}`);
  return out;
}
// 수정 알림: 날짜 칸을 다 고치고 빠져나가면, 알림 켠 다른 구성원에게 바뀐 점을 보내요
exports.dayAlert = onDocumentWritten('spaces/{sid}/days/{date}', async (ev) => {
  const { sid, date } = ev.params;
  const before = ev.data.before.exists ? ev.data.before.data() : {}, after = ev.data.after.exists ? ev.data.after.data() : null;
  if (!after || !after.updatedBy || !((after.fin || 0) > (before.fin || 0))) return; // 칸을 빠져나간 순간만
  const nref = db.doc(`spaces/${sid}/dayNoti/${date}`), last = await nref.get();
  const base = last.exists ? last.data() : (Array.isArray(after.hist) && after.hist.length ? after.hist[after.hist.length - 1] : before);
  const diff = dayDiff(base || {}, after);
  await nref.set({ log: after.log || '', work: after.work || '', molly: after.molly || '', at: Date.now() });
  if (!diff.length) return;
  const sp = await db.doc(`spaces/${sid}`).get(); if (!sp.exists) return;
  let who = '공유자'; try { const p = await db.doc(`spaces/${sid}/profiles/${after.updatedBy}`).get(); if (p.exists && p.data().name) who = p.data().name; } catch (e) {}
  const jn = await journalName(sid), ns = await db.collection(`spaces/${sid}/notify`).where('on', '==', true).get();
  const body = `${who} · ${md(date)}\n` + diff.slice(0, 6).join('\n') + (diff.length > 6 ? `\n외 ${diff.length - 6}곳` : '');
  for (const n of ns.docs) {
    if (n.id === after.updatedBy) continue;
    if (!(await isMember(sid, n.id, sp.data()))) continue;
    try { await pushTo(n.id, { title: `[${jn}] 수정 알림`, body: body.slice(0, 600), url: `${lnk(sid)}&j=life&d=${date}`, tag: `day-${sid}-${date}` }); } catch (e) { logger.error('dayAlert', e); }
  }
});

// 사진 알림: 사진은 날짜 기록(days)과 따로(photos) 저장돼서 위 수정 알림에 안 잡혔어요.
//  한 번에 여러 장 올리면 15초 모아서 'N장' 알림 하나로 보내요(같은 사람·같은 날짜는 90초에 한 번)
exports.photoAlert = onDocumentCreated('spaces/{sid}/photos/{pid}', async (ev) => {
  const { sid } = ev.params, p = ev.data && ev.data.data();
  if (!p || !p.by || !/^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) return;
  const gate = db.doc(`spaces/${sid}/photoNoti/${p.date}_${p.by}`), t0 = Date.now();
  const go = await db.runTransaction(async (tx) => { const g = await tx.get(gate); if (g.exists && t0 - (g.data().at || 0) < 90e3) return false; tx.set(gate, { at: t0 }); return true; });
  if (!go) return;
  await new Promise((ok) => setTimeout(ok, 15000));
  const q = await db.collection(`spaces/${sid}/photos`).where('date', '==', p.date).get();
  const n = q.docs.filter((d) => { const x = d.data(); return x.by === p.by && (x.createdAt || 0) >= (p.createdAt || t0) - 1000; }).length || 1;
  const sp = await db.doc(`spaces/${sid}`).get(); if (!sp.exists) return;
  let who = '공유자'; try { const pr = await db.doc(`spaces/${sid}/profiles/${p.by}`).get(); if (pr.exists && pr.data().name) who = pr.data().name; } catch (e) {}
  const jn = await journalName(sid), ns = await db.collection(`spaces/${sid}/notify`).where('on', '==', true).get();
  for (const d of ns.docs) {
    if (d.id === p.by || !(await isMember(sid, d.id, sp.data()))) continue;
    try { await pushTo(d.id, { title: `[${jn}] 사진 알림`, body: `${who} · ${md(p.date)}\n사진 ${n}장을 올렸어요`, url: `${lnk(sid)}&j=life&d=${p.date}`, tag: `photo-${sid}-${p.date}` }); } catch (e) { logger.error('photoAlert', e); }
  }
});

// ── 2) 오늘 일정
function morningMsg(log, iso, hol, jn) {
  const [y, m, d] = iso.split('-').map(Number), wd = WDK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const title = `${m}/${d}(${wd}) 오늘 일정${hol ? ' · ' + hol : ''}${jn !== '생활일지' ? ' · ' + jn : ''}`;
  const lines = stripTags(String(log || '')).replace(/[⁢⁣]/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() && !isDiv(l));
  const MAX = 8;
  const body = !lines.length ? '오늘 일정 없음' : lines.slice(0, MAX).join('\n') + (lines.length > MAX ? `\n외 ${lines.length - MAX}줄` : '');
  return { title, body };
}
// 오늘 일정 알림: 일지마다 켜고 시각을 정해요(생활일지 = notify의 mOn·mAt, 다른 일지 = mJ {일지 id: 'HH:MM'}).
//  같은 시각에 켜진 일지들은 알림 하나로 묶어 보내요. due: 보낼 일지 id 목록(없으면 켜진 일지 전부 — 테스트)
async function sendMorning(sid, uid, test, due) {
  const n = seoulNow(), lifeName = await journalName(sid);
  if (!due) { const nd = await db.doc(`spaces/${sid}/notify/${uid}`).get(), x = nd.exists ? nd.data() : {}; due = [...(x.mOn === true ? ['life'] : []), ...Object.keys(x.mJ && typeof x.mJ === 'object' ? x.mJ : {})]; if (!due.length) due = ['life']; }
  const [sh, pv] = await Promise.all([db.doc(`spaces/${sid}/meta/journals`).get().catch(() => null), db.doc(`private/${uid}/s_${sid}/journals`).get().catch(() => null)]);
  const list = (d) => (d && d.exists && Array.isArray(d.data().list) ? d.data().list.filter((j) => j && j.id) : []);
  const info = { life: { name: lifeName, path: `spaces/${sid}/days` } };
  for (const j of list(sh)) info[j.id] = { name: j.name || '일지', path: `spaces/${sid}/jshared/${j.id}/days` };
  for (const j of list(pv)) if (!info[j.id]) info[j.id] = { name: j.name || '일지', path: `private/${uid}/s_${sid}/j_${j.id}/days` };
  const ids = ['life', ...due.filter((id) => id !== 'life')].filter((id) => due.includes(id) && info[id]);
  if (!ids.length) return { sent: 0, devices: 0, errs: ['보낼 일지가 없어요'] };
  const logs = await Promise.all(ids.map((id) => db.doc(`${info[id].path}/${n.iso}`).get().then((d) => (d.exists ? d.data().log || '' : '')).catch(() => '')));
  const hol = (await holidaysOf(sid))[n.iso] || '';
  let msg;
  if (ids.length === 1) msg = morningMsg(logs[0], n.iso, hol, info[ids[0]].name);
  else { // 여러 일지: [일지 이름] 아래에 그 일지 일정 (일지마다 최대 5줄)
    const [y, m, d] = n.iso.split('-').map(Number), wd = WDK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    const parts = ids.map((id, k) => { const L = stripTags(String(logs[k] || '')).replace(/[⁢⁣]/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() && !isDiv(l));
      return `[${info[id].name}]\n` + (L.length ? L.slice(0, 5).join('\n') + (L.length > 5 ? `\n외 ${L.length - 5}줄` : '') : '일정 없음'); });
    msg = { title: `${m}/${d}(${wd}) 오늘 일정${hol ? ' · ' + hol : ''}`, body: parts.join('\n') };
  }
  if (test) msg.title = '[테스트] ' + msg.title;
  const url = ids.length === 1 && ids[0] !== 'life' ? `${lnk(sid)}&j=${encodeURIComponent(ids[0])}` : lnk(sid);
  return pushTo(uid, { ...msg, body: String(msg.body).slice(0, 900), url, tag: `morning-${sid}` });
}

// ── 3) PDF 백업 메일
async function mailer() {
  const s = await db.doc('secret/mail').get();
  const x = s.exists ? s.data() : null;
  if (!x || !x.user || !x.pass) throw new Error('메일 보내는 계정이 아직 설정되지 않았어요');
  const nodemailer = require('nodemailer');
  return { from: x.user, t: nodemailer.createTransport({ service: 'gmail', auth: { user: x.user, pass: String(x.pass).replace(/\s+/g, '') } }) };
}
async function sendPdf(sid, opts = {}) {
  const sp = await db.doc(`spaces/${sid}`).get(); if (!sp.exists) throw new Error('일지가 없어요');
  const S = sp.data(), cfg = S.pdf || {};
  const mails = (opts.mails || cfg.mails || []).filter((m) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)).slice(0, 10);
  if (!mails.length) throw new Error('받는 사람이 없어요');
  const n = seoulNow(), f = cfg.f || 'm';
  const last = f === 'm' ? prevMonth(n) : n.ym;
  const [days, photos, hol, settings, jn] = await Promise.all([
    db.collection(`spaces/${sid}/days`).get().then((q) => Object.fromEntries(q.docs.map((d) => [d.id, d.data()]))),
    db.collection(`spaces/${sid}/photos`).get().then((q) => q.docs.map((d) => d.data())),
    holidaysOf(sid),
    db.doc(`spaces/${sid}/meta/settings`).get().then((s) => (s.exists ? s.data() : {})).catch(() => ({})),
    journalName(sid)
  ]);
  const { HOL } = require('./holidays-base');
  const r = buildHtml({ days, photos, hol: { ...HOL, ...hol }, labels: settings.labels, opt: { title: jn, defLabel: typeof S.memoLabel === 'string' && S.memoLabel ? S.memoLabel : '메모', last } });
  if (!r) return { skipped: '보낼 기록이 없어요' };
  const pdf = await renderPdf(r.html);
  const { from, t } = await mailer();
  const [ly, lm] = r.last.split('-').map(Number);
  const freq = f === 'd' ? '매일' : f === 'w' ? '매주' : '매월';
  const subject = `${opts.test ? '[테스트] ' : ''}[${jn}] ${r.first.replace('-', '.')}~${r.last.replace('-', '.')} 누적 PDF (${f === 'm' ? `${ly}년 ${lm}월분까지` : `${n.m}월 ${n.d}일까지`})`;
  const text = `${opts.test ? '지금 한 번 보내 본 테스트 메일이에요.\n' : `${freq} 자동으로 보내는 ${jn} 누적 PDF예요.\n`}기간: ${r.span}\n기록한 날: ${r.ndays}일\n\n${lnk(sid)}`;
  const safe = jn.replace(/[\\/:*?"<>|]/g, '_');
  await t.sendMail({ from: `"${jn.replace(/"/g, '')}" <${from}>`, to: mails.join(', '), subject, text, attachments: [{ filename: `${safe}_${r.last.replace('-', '')}.pdf`, content: pdf, contentType: 'application/pdf' }] });
  return { sent: mails.length, span: r.span, days: r.ndays, kb: Math.round(pdf.length / 1024) };
}
function pdfDue(cfg, n) {
  const f = cfg.f || 'm';
  if (f === 'd') return true;
  if (f === 'w') return n.dow === (+cfg.dow || 0);
  const lastDay = new Date(Date.UTC(n.y, n.m, 0)).getUTCDate();
  const want = cfg.dom === 'L' ? lastDay : Math.min(lastDay, Math.max(1, +cfg.dom || 1));
  return n.d === want;
}

// ── 4) 공휴일: Google 공개 '대한민국 휴일' 달력에서 공휴일만 골라요
async function fetchHolidays() {
  const url = 'https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics';
  const res = await fetch(url); if (!res.ok) throw new Error('공휴일 달력을 받지 못했어요: ' + res.status);
  const txt = (await res.text()).replace(/\r?\n[ \t]/g, '');
  const n = seoulNow(), years = [String(n.y), String(n.y + 1)], out = {};
  for (const ev of txt.split('BEGIN:VEVENT').slice(1)) {
    const g = (k) => { const m = ev.match(new RegExp('^' + k + '(?:;[^:\\n]*)?:(.*)$', 'm')); return m ? m[1].trim().replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1') : ''; };
    const ds = g('DTSTART'), name = g('SUMMARY'), desc = g('DESCRIPTION');
    if (!/^\d{8}/.test(ds) || !name) continue;
    if (!/^공휴일/.test(desc) && !/Public holiday/i.test(desc)) continue; // '기념일'(어버이날 등)은 빼요
    const iso = `${ds.slice(0, 4)}-${ds.slice(4, 6)}-${ds.slice(6, 8)}`;
    if (years.includes(iso.slice(0, 4))) out[iso] = name;
  }
  return out;
}
async function fillHolidays() {
  const got = await fetchHolidays();
  if (Object.keys(got).length < 10) throw new Error('공휴일이 너무 적게 받아졌어요(' + Object.keys(got).length + '개) — 그대로 두었어요');
  const n = seoulNow(), years = [String(n.y), String(n.y + 1)];
  const sps = await db.collection('spaces').get(); const tot = { add: 0, upd: 0, del: 0 };
  for (const s of sps.docs) {
    const ref = db.doc(`spaces/${s.id}/meta/holidays`), cur = await ref.get(), x = cur.exists ? cur.data() : {};
    const map0 = x.map && typeof x.map === 'object' ? x.map : {}, auto0 = x.auto && typeof x.auto === 'object' ? x.auto : {};
    const r = syncHol(map0, auto0, got, years);
    if (!r.ch.add && !r.ch.upd && !r.ch.del && JSON.stringify(r.auto) === JSON.stringify(auto0)) continue;
    for (const k of Object.keys(tot)) tot[k] += r.ch[k];
    await ref.set({ map: r.map, auto: r.auto, updatedAt: Date.now(), source: 'google-calendar' });
  }
  return { found: Object.keys(got).length, ...tot, spaces: sps.size };
}

// ── 1분마다: 오늘 일정 알림과 PDF 메일 시각 확인 (무거운 PDF는 jobs로 넘겨 따로 실행)
// 링크로 올린 파일(일지 공간 files/{번호} + 조각 p/{k}): 올린 지 24시간이 지나면 지워요. 보호(keep)한 파일은 그대로 — 앱의 FILE_TTL과 같은 시간
const FILE_TTL = 24 * 3600e3;
async function sweepFiles() {
  const q = await db.collectionGroup('files').get(), now = Date.now(); let n = 0;
  for (const d of q.docs) {
    const x = d.data() || {}; if (x.keep === true || !(+x.at > 0) || now - x.at < FILE_TTL) continue;
    try { await db.recursiveDelete(d.ref); n++; } catch (e) { logger.warn('sweepFiles', d.ref.path, e.message); }
  }
  if (n) logger.info('sweepFiles', { deleted: n, total: q.size });
}
exports.tick = onSchedule({ schedule: '* * * * *', timeZone: 'Asia/Seoul', memory: '256MiB', retryCount: 0 }, async () => {
  const n = seoulNow(), hhmm = `${n.hh}:${n.mi}`;
  if (+n.mi === 7) await sweepFiles().catch((e) => logger.warn('sweepFiles', e.message)); // 한 시간에 한 번
  // 생활일지 시각(mAt) + 일지별 시각(mAts) 둘 다 찾아서, 이 시각에 켜진 일지를 알림 하나로 (mSentK[시각] = 오늘이면 이미 보냄)
  const [m1, m2] = await Promise.all([db.collectionGroup('notify').where('mAt', '==', hhmm).get(), db.collectionGroup('notify').where('mAts', 'array-contains', hhmm).get().catch((e) => { logger.warn('mAts query', e.message); return { docs: [] }; })]);
  const seen = new Set(), ms = { docs: [...m1.docs, ...m2.docs].filter((d) => !seen.has(d.ref.path) && seen.add(d.ref.path)) };
  for (const d of ms.docs) {
    const x = d.data(), sid = d.ref.parent.parent && d.ref.parent.parent.id;
    const mJ = x.mJ && typeof x.mJ === 'object' ? x.mJ : {}, due = [...(x.mOn === true && x.mAt === hhmm ? ['life'] : []), ...Object.keys(mJ).filter((k) => mJ[k] === hhmm)];
    const sentK = x.mSentK && typeof x.mSentK === 'object' ? x.mSentK : {};
    if (!due.length || !sid || sentK[hhmm] === n.iso || (!x.mJ && x.mSent === n.iso)) continue;
    try {
      const sp = await db.doc(`spaces/${sid}`).get(); if (!sp.exists || !(await isMember(sid, d.id, sp.data()))) continue;
      await d.ref.update({ mSent: n.iso, mSentK: { ...sentK, [hhmm]: n.iso } });
      const r = await sendMorning(sid, d.id, false, due);
      await d.ref.update({ mLast: { at: Date.now(), sent: r.sent || 0, devices: r.devices || 0, errs: (r.errs || []).slice(0, 2) } }); // 알림 창에 '마지막 아침 알림' 결과로 보여요
    } catch (e) { logger.error('morning', sid, d.id, e); try { await d.ref.update({ mLast: { at: Date.now(), sent: 0, devices: 0, errs: [String(e.message || e).slice(0, 120)] } }); } catch (e2) {} }
  }
  const ps = await db.collection('spaces').where('pdfAt', '==', hhmm).get();
  for (const s of ps.docs) {
    const cfg = s.data().pdf || {};
    if (cfg.on !== true || s.data().pdfSent === n.iso || !pdfDue(cfg, n)) continue;
    await s.ref.update({ pdfSent: n.iso });
    await db.collection('jobs').add({ kind: 'pdf', sid: s.id, by: 'schedule', at: Date.now() });
  }
});

// 매일 새벽 4시 10분에 공휴일 달력과 맞춰요
// ── 문제 보고: 화면이 막히거나 오류가 나면 reports에 남고, 제작자(보내는 Gmail 계정)에게 메일로 알려요(같은 사람은 1시간에 한 번)
exports.reportMail = onDocumentCreated('reports/{rid}', async (ev) => {
  const r = ev.data && ev.data.data(); if (!r || !r.by) return;
  const rate = db.doc(`reportRate/${r.by}`), last = await rate.get();
  if (last.exists && Date.now() - (last.data().at || 0) < (r.kind === 'appcrash' ? 60e3 : 3600e3)) return; // 앱 꺼짐은 고치는 동안 자주 봐야 해서 1분
  await rate.set({ at: Date.now() });
  // 제작자 기기로 휴대폰 알림(제작자가 일지를 열 때 config/creator에 자기 id를 남겨 둬요)
  try { const c = await db.doc('config/creator').get(); const cu = c.exists && c.data().uid; if (cu) await pushTo(cu, { title: `[오류 보고] ${r.kind === 'error' ? '화면 오류' : r.kind === 'prelogin' ? '로그인 전 막힘' : r.kind === 'appcrash' ? '안드로이드 앱 꺼짐' : '불러오기 막힘'}`, body: `${r.email || r.by} · ${(r.lines || [])[0] || ''}`.slice(0, 200), url: SITE + '?reports=1', tag: 'report' }); } catch (e) { logger.error('reportPush', e); }
  try {
    const { from, t } = await mailer();
    const jn = r.sid ? await journalName(r.sid) : '생활일지';
    const when = new Date(r.at || Date.now()).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
    await t.sendMail({ from: `"하나찌 오류 보고" <${from}>`, to: from, subject: `[하나찌 오류 보고] ${r.email || r.by} · ${r.kind === 'error' ? '화면 오류' : r.kind === 'prelogin' ? '로그인 전 막힘' : r.kind === 'appcrash' ? '안드로이드 앱 꺼짐' : '불러오기 막힘'} · ${when}`,
      text: `일지: ${jn} (${r.sid || '-'})\n사람: ${r.email || '-'} (${r.by})\n시각: ${when}\n주소: ${r.url || '-'}\n브라우저: ${r.ua || '-'}\n\n${(r.lines || []).join('\n')}\n\n— 이 메일을 Claude에게 \"오류 보고 왔어\"라고 알려 주면 확인해요. (보고 번호 ${ev.params.rid})` });
  } catch (e) { logger.error('reportMail', e); }
});

// ── 로그인 전 막힘 보고 → 보통 오류 보고로 옮겨요(목록·휴대폰 알림·메일이 그대로 따라와요, 1시간에 한 번)
exports.preReport = onDocumentCreated('prereports/{rid}', async (ev) => {
  const r = ev.data && ev.data.data(); if (!r) return;
  if (r.url === 'android-app') { // 하나찌 안드로이드 앱이 꺼질 때 보낸 오류
    await db.collection('reports').add({ kind: 'appcrash', by: '(안드로이드 앱)', email: '(앱 · 누군지 모름)', sid: '', at: Number(r.at) || Date.now(), url: 'android-app', ua: String(r.ua || ''),
      lines: ['안드로이드 앱이 꺼짐', String(r.msg || ''), '오류: ' + (r.errs || '없음')] });
    return;
  }
  await db.collection('reports').add({ kind: 'prelogin', by: '(로그인 전)', email: '(로그인 전 · 누군지 모름)', sid: '', at: Number(r.at) || Date.now(), url: String(r.url || ''), ua: String(r.ua || ''),
    lines: ['로그인 화면이 안 뜨고 멈춤', '화면 글: ' + (r.msg || ''), '멈춘 단계: ' + (r.step || ''), 'Google 로그인 단추 프로그램: ' + (r.gsi ? '받음' : '못 받음'), '오류: ' + (r.errs || '없음')] });
});

// ── 연결이 막혔을 때 실수로 생긴 빈 일지 정리: 주인이 먼저 만든 다른 일지가 있고, 혼자만 들어 있고, 비밀번호·날짜 기록이 하나도 없는 일지만 지워요
async function cleanEmptySpaces() {
  const all = await db.collection('spaces').get(), out = [];
  const byOwner = {}; all.docs.forEach((d) => { const o = d.data().owner; if (o) (byOwner[o] = byOwner[o] || []).push(d); });
  for (const d of all.docs) {
    const x = d.data(); if (!x.created || !x.owner || (x.members || []).length > 1) continue;
    if (Date.now() - x.created < 30 * 60e3) continue; // 막 만든 건 건드리지 않아요
    const others = (byOwner[x.owner] || []).filter((o) => o.id !== d.id && (o.data().created || 0) < x.created);
    if (!others.length) continue;
    const [auth, days] = await Promise.all([d.ref.collection('meta').doc('auth').get(), d.ref.collection('days').limit(1).get()]);
    if (auth.exists || !days.empty) continue;
    await db.recursiveDelete(d.ref); out.push(d.id);
  }
  logger.info('empty spaces removed', out); return out;
}

// ── 사람 흔적 모두 지우기(제작자만): 그 사람이 주인인 일지(내용 전부), 나만 보는 일지·개인 설정, 다른 일지의 공유 명단·이름·알림 설정·접속 기록,
//  사용 현황, 달력 연동, 새 일지 허락 명단, 오류 보고, 로그인 계정까지. dry면 지우지 않고 개수만 세요(일지 내용은 읽지 않고 개수만)
async function purgeUser(uid, dry) {
  const { getAuth } = require('firebase-admin/auth');
  let email = '', name = '';
  try { const u = await getAuth().getUser(uid); email = (u.email || '').toLowerCase(); name = u.displayName || ''; } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
  const us = await db.doc(`usage/${uid}`).get(); if (us.exists) { email = email || String(us.get('email') || '').toLowerCase(); name = us.get('name') || name; }
  const cnt = async (q) => { try { return (await q.count().get()).data().count; } catch (e) { return 0; } };
  const R = { name, email, own: [], mem: [], days: 0, vlog: 0, misc: [] };
  const owned = await db.collection('spaces').where('owner', '==', uid).get();
  for (const d of owned.docs) { const others = (d.get('members') || []).filter((m) => m !== email).length; const n = await cnt(d.ref.collection('days')); R.days += n; R.own.push({ id: d.id, others, days: n }); }
  const memQ = email ? await db.collection('spaces').where('members', 'array-contains', email).get() : { docs: [] };
  const mem = memQ.docs.filter((d) => d.get('owner') !== uid);
  for (const d of mem) { const n = await cnt(db.collection(`vlog/${d.id}/v`).where('by', '==', uid)); R.vlog += n; R.mem.push({ id: d.id, vlog: n }); }
  const al = await db.doc('config/allow').get(), inAllow = !!(email && al.exists && (al.get('emails') || []).includes(email));
  if (inAllow) R.misc.push('새 일지 허락 명단');
  for (const [p, l] of [[`usage/${uid}`, '사용 현황'], [`calcfg/${uid}`, '달력 연동 설정'], [`caltok/${uid}`, '달력 연동 허락']]) if ((await db.doc(p).get()).exists) R.misc.push(l);
  const priv = await db.doc(`private/${uid}`).listCollections(); if (priv.length) R.misc.push('나만 보는 일지·개인 설정');
  const jobsQ = await db.collection('jobs').where('by', '==', uid).select().get(), repQ = await db.collection('reports').where('by', '==', uid).select().get().catch(() => ({ docs: [] }));
  if (repQ.docs.length) R.misc.push(`오류 보고 ${repQ.docs.length}개`);
  let acct = false; try { await getAuth().getUser(uid); acct = true; R.misc.push('로그인 계정'); } catch (e) {}
  if (dry) return R;
  if (R.misc.includes('달력 연동 허락')) { try { await gcal.clearAll(uid); } catch (e) { logger.warn('purge cal', e.message); } try { await gcal.disconnect(uid); } catch (e) {} } // 그 사람 캘린더에 넣은 일정도 빼고 Google 허락도 끊어요
  for (const o of owned.docs) await db.recursiveDelete(o.ref);
  for (const o of owned.docs) await db.recursiveDelete(db.doc(`vlog/${o.id}`)).catch(() => {});
  for (const d of mem) {
    await d.ref.update(new (require('firebase-admin/firestore').FieldPath)('roles', email), FieldValue.delete(), 'members', FieldValue.arrayRemove(email));
    await Promise.all([d.ref.collection('profiles').doc(uid).delete(), d.ref.collection('notify').doc(uid).delete()]);
    const v = await db.collection(`vlog/${d.id}/v`).where('by', '==', uid).select().get(); const w = db.bulkWriter(); v.docs.forEach((x) => w.delete(x.ref)); await w.close();
  }
  if (inAllow) { const names = { ...(al.get('names') || {}) }; delete names[email]; await al.ref.update({ emails: FieldValue.arrayRemove(email), names }); }
  await db.recursiveDelete(db.doc(`private/${uid}`));
  for (const p of [`usage/${uid}`, `calcfg/${uid}`, `caltok/${uid}`, `calq/${uid}`, `purge/${uid}`]) await db.doc(p).delete();
  await db.recursiveDelete(db.doc(`adminReadsP/${uid}`)).catch(() => {});
  { const w = db.bulkWriter(); [...jobsQ.docs, ...repQ.docs].forEach((x) => w.delete(x.ref)); await w.close(); }
  if (acct) await getAuth().deleteUser(uid);
  return R;
}

// 보류했다가 지우기: purge/{uid}에 지울 날을 적고, 새 일지 허락 명단에서는 바로 빼요. 그 사람이 일지를 열면 안내 창이 떠요
async function purgeLater(uid, days, by) {
  const { getAuth } = require('firebase-admin/auth');
  let email = '', name = ''; try { const u = await getAuth().getUser(uid); email = (u.email || '').toLowerCase(); name = u.displayName || ''; } catch (e) {}
  const us = await db.doc(`usage/${uid}`).get(); if (us.exists) { email = email || String(us.get('email') || '').toLowerCase(); name = us.get('name') || name; }
  const al = await db.doc('config/allow').get(), inAllow = !!(email && al.exists && (al.get('emails') || []).includes(email));
  const allowName = inAllow ? ((al.get('names') || {})[email] || '') : '';
  const due = Date.now() + days * 864e5;
  await db.doc(`purge/${uid}`).set({ due, days, email, name, by, at: Date.now(), allow: inAllow, allowName });
  if (inAllow) { const names = { ...(al.get('names') || {}) }; delete names[email]; await al.ref.update({ emails: FieldValue.arrayRemove(email), names }); }
  return { due, email, name };
}
async function purgeCancel(uid) {
  const d = await db.doc(`purge/${uid}`).get(); if (!d.exists) return false;
  const x = d.data(); if (x.allow && x.email) await db.doc('config/allow').set({ emails: FieldValue.arrayUnion(x.email), ...(x.allowName ? { names: { [x.email]: x.allowName } } : {}) }, { merge: true });
  await d.ref.delete(); return true;
}
async function purgeDue() {
  const q = await db.collection('purge').where('due', '<=', Date.now()).get(), out = [];
  for (const d of q.docs) { try { await purgeUser(d.id, false); out.push(d.id); } catch (e) { logger.error('purgeDue', d.id, e); } }
  return out;
}
// 일지 용량 세기(제작자만): 일지 공간과 개인 자료를 훑어 문서 크기만 더해요(내용은 밖으로 내보내지 않고 숫자만)
const LEAF = new Set(['days', 'photos', 'activity', 'v', 'devices', 'hist']);
async function treeBytes(ref, acc) {
  const add = (c, d) => { const b = Buffer.byteLength(JSON.stringify(d.data() || {})) + d.ref.path.length + 32; acc[c.id === 'days' ? 'days' : c.id === 'photos' ? 'photos' : 'etc'] += b; acc.n++; };
  for (const c of await ref.listCollections()) {
    if (LEAF.has(c.id)) { // 많이 쌓이는 칸: 200개씩 넘겨 가며 크기만 더해요
      let last = null;
      for (;;) { let q = c.orderBy('__name__').limit(200); if (last) q = q.startAfter(last); const s = await q.get(); if (s.empty) break; last = s.docs[s.docs.length - 1]; s.docs.forEach((d) => add(c, d)); if (s.size < 200) break; }
    } else { // 그 밖(jshared·data 등): 빈 문서 아래에 일지가 들어 있기도 해서 문서 목록으로 내려가요
      const refs = await c.listDocuments();
      for (let i = 0; i < refs.length; i += 100) { const ds = await db.getAll(...refs.slice(i, i + 100)); ds.forEach((d) => { if (d.exists) add(c, d); }); }
      for (const r of refs) await treeBytes(r, acc);
    }
  }
  return acc;
}
async function journalSizes() {
  const sp = await db.collection('spaces').get(), people = new Map(), names = new Map();
  const us = await db.collection('usage').select('name', 'email').get(); us.docs.forEach((d) => names.set(d.id, d.get('name') || d.get('email') || ''));
  const P = (uid) => { if (!people.has(uid)) people.set(uid, { uid, name: names.get(uid) || '이름 모름', sp: 0, days: 0, photos: 0, etc: 0, priv: 0, n: 0 }); return people.get(uid); };
  for (const d of sp.docs) { const o = P(d.get('owner') || '?'); o.sp++; const acc = await treeBytes(d.ref, { days: 0, photos: 0, etc: 0, n: 0 }); acc.etc += Buffer.byteLength(JSON.stringify(d.data())); o.days += acc.days; o.photos += acc.photos; o.etc += acc.etc; o.n += acc.n; }
  for (const r of await db.collection('private').listDocuments()) { const acc = await treeBytes(r, { days: 0, photos: 0, etc: 0, n: 0 }); const t = acc.days + acc.photos + acc.etc; if (!t) continue; const o = P(r.id); o.priv += t; o.days += acc.days; o.photos += acc.photos; o.etc += acc.etc - 0; o.n += acc.n; }
  const q = await db.doc('config/quota').get(), per = q.exists ? q.get('per') || 0 : 0;
  const list = [...people.values()].map((o) => ({ ...o, t: o.days + o.photos + o.etc })).sort((a, b) => b.t - a.t);
  return { per, list, at: Date.now() };
}

// ── 저장 공간 몫: 무료 1GB에서 10%는 공용(접속 기록·알림 기기 등)으로 남기고, 나머지를 일지 주인(소유자) 수로 똑같이 나눠요 → config/quota
const FREE_BYTES = 1073741824, SHARED_PART = 0.1;
async function recountQuota() {
  const sp = await db.collection('spaces').select('owner').get();
  const owners = new Set(sp.docs.map((d) => d.data().owner).filter(Boolean)), n = Math.max(1, sp.size);
  const per = Math.floor(FREE_BYTES * (1 - SHARED_PART) / n);
  await db.doc('config/quota').set({ n, owners: owners.size, per, at: Date.now() });
  return { n, per };
}
exports.quotaOnCreate = onDocumentCreated('spaces/{sid}', async () => { try { logger.info('quota', await recountQuota()); } catch (e) { logger.error('quota', e); } });

// ── 매일 새벽 정리: 계속 쌓이는 기록은 7일이 지나면 지워요(업데이트 내역·일지 내용·사진 보호는 그대로)
//  · 접속 기록(vlog) · 수정 알림 기록(activity) · 날짜별 수정 기록(hist) · 서버 작업 부탁(jobs)
const KEEP_MS = 7 * 864e5;
async function delQuery(q, keep) { let n = 0; for (let k = 0; k < 20; k++) { const s = await q.limit(400).get(); const docs = s.docs.filter(keep || (() => true)); if (!docs.length) break; const b = db.batch(); docs.forEach((d) => b.delete(d.ref)); await b.commit(); n += docs.length; if (s.size < 400) break; } return n; }
async function cleanupOld() {
  const lim = Date.now() - KEEP_MS, out = {};
  out.vlog = await delQuery(db.collectionGroup('v').where('at', '<', lim), (d) => d.ref.parent.parent && d.ref.parent.parent.parent.id === 'vlog');
  out.activity = await delQuery(db.collectionGroup('activity').where('at', '<', lim), (d) => d.ref.path.startsWith('spaces/'));
  out.jobs = await delQuery(db.collection('jobs').where('at', '<', lim));
  // 날짜별 수정 기록: 마지막으로 고친 지 7일이 지난 날짜는 수정 기록이 다 7일 넘은 거라 통째로 비워요(처음 한 번은 전부, 그 뒤엔 최근 열흘 사이만)
  const fl = db.doc('config/cleanup'), first = !((await fl.get()).exists);
  let q = db.collectionGroup('days').where('updatedAt', '<', lim); if (!first) q = q.where('updatedAt', '>=', lim - 3 * 864e5);
  let hist = 0, last = null;
  for (let k = 0; k < 50; k++) { let qq = q.orderBy('updatedAt').limit(300); if (last) qq = qq.startAfter(last); const s = await qq.get(); if (s.empty) break; last = s.docs[s.docs.length - 1];
    const b = db.batch(); let m = 0; s.docs.forEach((d) => { const h = d.get('hist'); if (Array.isArray(h) && h.length) { b.update(d.ref, { hist: FieldValue.delete() }); m++; } }); if (m) await b.commit(); hist += m; if (s.size < 300) break; }
  out.hist = hist; await fl.set({ at: Date.now(), last: out }, { merge: true });
  return out;
}

exports.holidaysDaily = onSchedule({ schedule: '10 4 * * *', timeZone: 'Asia/Seoul', retryCount: 1 }, async () => {
  try { logger.info('cleanup', await cleanupOld()); } catch (e) { logger.error('cleanup', e); }
  try { await cleanEmptySpaces(); } catch (e) { logger.error('clean', e); }
  try { logger.info('purgeDue', await purgeDue()); } catch (e) { logger.error('purgeDue', e); }
  try { await recountQuota(); } catch (e) { logger.error('quota', e); }
  const r = await fillHolidays(); logger.info('holidays', r);
});

// ── jobs: 테스트 알림, PDF 보내기(예약·테스트), 공휴일 지금 채우기
// 사람별 일지 개수: 일지 공간마다 생활일지 1 + 함께 쓰는 일지(meta/journals) + 그 사람 나만 보는 일지(private/{uid}/s_{sid}/journals)
async function journalStats(me) {
  const L = (d) => (d && d.exists && Array.isArray(d.data().list) ? d.data().list.filter((x) => x && x.id) : []);
  const sp = await db.collection('spaces').select('members').get(), people = new Map();
  for (const s of sp.docs) {
    const mem = new Set(s.get('members') || []);
    const [jl, pr] = await Promise.all([db.doc(`spaces/${s.id}/meta/journals`).get().catch(() => null), db.collection(`spaces/${s.id}/profiles`).get()]);
    const shl = L(jl), sh = shl.length;
    for (const p of pr.docs) {
      if (!mem.has(p.get('email'))) continue;
      const pv = L(await db.doc(`private/${p.id}/s_${s.id}/journals`).get().catch(() => null));
      const o = people.get(p.id) || { name: p.get('name') || '이름 없음', sp: 0, sh: 0, pv: 0, mk: 0 };
      o.sp++; o.sh += sh; o.pv += pv.length; o.mk += pv.length + shl.filter((x) => x.by === p.id).length; people.set(p.id, o);
    }
  }
  people.delete(me);
  const many = [...people.values()].map((o) => ({ ...o, t: o.sp + o.sh + o.pv })).filter((o) => o.t >= 2).sort((a, b) => b.t - a.t);
  const ln = (o) => `${o.name} ${o.t}개 (생활일지 ${o.sp}` + (o.sh ? ` · 함께 쓰는 일지 ${o.sh}` : '') + (o.pv ? ` · 나만 보는 일지 ${o.pv}` : '') + ')' + (o.mk ? ` — 직접 만든 일지 ${o.mk}` : '');
  const mk = [...people.values()].filter((o) => o.mk).length;
  return { msg: `나를 뺀 ${people.size}명 중 일지를 2개 이상 쓰는 사람: ${many.length}명 · 새 일지를 직접 만든 사람: ${mk}명` + (many.length ? '\n' + many.map(ln).join('\n') : ''),
    res: { n: people.size, mk, many: many.map(({ name, t, sh, pv, mk: m }) => ({ name, t, sh, pv, mk: m })) } };
}
exports.runJob = onDocumentCreated({ document: 'jobs/{jid}', memory: '2GiB', timeoutSeconds: 540, cpu: 1 }, async (ev) => {
  const j = ev.data && ev.data.data(); if (!j) return;
  const ref = ev.data.ref;
  const done = (o) => ref.set({ status: 'done', doneAt: Date.now(), ...o }, { merge: true });
  try {
    if (j.kind === 'test-edit') {
      const q = await db.collection(`spaces/${j.sid}/activity`).orderBy('at', 'desc').limit(1).get();
      const last = q.empty ? '아직 수정 기록 없음' : actLine(q.docs[0].data());
      const r = await pushTo(j.by, { title: `[${await journalName(j.sid)} 테스트] 수정 알림 연결 정상`, body: '마지막 수정: ' + last, url: lnk(j.sid), tag: 'test' });
      await done({ result: r, msg: r.devices ? `알림을 보냈어요(기기 ${r.sent}/${r.devices}대).` + (r.errs && r.errs.length ? ' 실패 이유: ' + r.errs.join(' / ') : '') : '알림 받을 기기가 없어요. 먼저 \'이 기기에서 알림 받기\'를 눌러 주세요.' });
    } else if (j.kind === 'test-morning') {
      const r = await sendMorning(j.sid, j.by, true);
      await done({ result: r, msg: r.devices ? `알림을 보냈어요(기기 ${r.sent}/${r.devices}대).` + (r.errs && r.errs.length ? ' 실패 이유: ' + r.errs.join(' / ') : '') : '알림 받을 기기가 없어요. 먼저 \'이 기기에서 알림 받기\'를 눌러 주세요.' });
    } else if (j.kind === 'pdf') {
      const r = await sendPdf(j.sid, { test: !!j.test });
      await done({ result: r, msg: r.skipped || `${r.sent}명에게 보냈어요 · ${r.span} · 기록한 날 ${r.days}일 · ${r.kb}KB` });
      if (!j.test) await db.doc(`spaces/${j.sid}`).set({ pdfLast: { at: Date.now(), ok: true, msg: r.skipped || `${r.span} · ${r.days}일` } }, { merge: true });
    } else if (j.kind === 'invite') {
      // 초대 메일: 일지 주인이 공유에 넣은 메일로 들어오는 주소와 방법을 보내요(PDF 메일과 같은 Gmail 계정)
      const sp = await db.doc(`spaces/${j.sid}`).get(); const S = sp.exists ? sp.data() : null;
      if (!S || S.owner !== j.by) throw new Error('일지 주인만 초대 메일을 보낼 수 있어요');
      const to = String(j.to || '').toLowerCase();
      if (!(S.members || []).includes(to)) throw new Error('공유 명단에 없는 메일이에요');
      const pr = await db.doc(`spaces/${j.sid}/profiles/${j.by}`).get(); const who = (pr.exists && pr.data().name) || '일지 주인';
      const jn = await journalName(j.sid), role = (S.roles || {})[to] === 'view' ? '보기만' : '함께 쓰기';
      const google = /@(gmail\.com|googlemail\.com)$/.test(to) ? '' : `\n※ 로그인은 Google 계정으로 해요. ${to} 주소로 만든 Google 계정이 없으면 들어올 수 없어요. 그럴 땐 쓰시는 Gmail 주소를 ${who}님께 알려 주세요.\n`;
      const fs = require('fs'), path = require('path'), pdf = path.join(__dirname, 'assets', 'guide.pdf');
      const { from, t } = await mailer();
      await t.sendMail({ from: `"${jn.replace(/"/g, '')}" <${from}>`, to, subject: `[${jn}] ${who}님이 일지에 초대했어요`,
        text: `${who}님이 '${jn}'을 같이 쓰자고 초대했어요(${role}).\n\n1. 아래 주소를 삼성 인터넷·Chrome(아이폰은 Safari) 같은 브라우저에서 열어요\n${lnk(j.sid)}\n※ 네이버·카카오톡 앱 안에서 바로 누르면 로그인이 안 될 수 있어요. 주소를 길게 눌러 복사한 뒤 브라우저에 붙여 넣어 열어 주세요.\n\n2. 'Google 계정으로 로그인'을 눌러 이 메일(${to})의 Google 계정으로 로그인하면 바로 열려요.\n${google}\n휴대폰 알림을 받으려면 일지 메뉴 → 휴대폰 알림 → '이 기기에서 알림 받기'를 켜 주세요.\n(아이폰은 Safari에서 공유 → '홈 화면에 추가'를 한 뒤 그 아이콘으로 열어야 알림이 와요)\n\n자세한 사용법은 붙여 드린 '생활일지 사용설명서'(PDF)를 봐 주세요.`,
        attachments: fs.existsSync(pdf) ? [{ filename: `생활일지-사용설명서-${GUIDE_VER}.pdf`, path: pdf, contentType: 'application/pdf' }] : [] });
      await done({ msg: `${to}로 초대 메일(사용설명서 첨부)을 보냈어요.` });
    } else if (j.kind === 'allow-invite') {
      // 새 일지 허락 안내 메일: 제작자가 '새 일지 허락'에 넣은 메일로 주소·여는 법·처음 순서를 보내고 사용설명서 PDF를 붙여요
      const cr = await db.doc('config/creator').get(); if (!cr.exists || cr.data().uid !== j.by) throw new Error('제작자만 보낼 수 있어요');
      const to = String(j.to || '').toLowerCase();
      const al = await db.doc('config/allow').get(); if (!(al.exists && (al.data().emails || []).includes(to))) throw new Error('새 일지 허락 명단에 없는 메일이에요');
      const nm = String(((al.data().names || {})[to]) || '').trim(); const hi = nm ? `${nm}님, 안녕하세요!\n\n` : '';
      let who = '하나찌 제작자'; try { const u = await db.doc(`usage/${j.by}`).get(); if (u.exists && u.data().name) who = u.data().name + '님'; } catch (e) {}
      const google = /@(gmail\.com|googlemail\.com)$/.test(to) ? '' : `\n※ 로그인은 Google 계정으로 해요. ${to} 주소로 만든 Google 계정이 없으면 들어올 수 없어요. 그럴 땐 쓰시는 Gmail 주소를 알려 주세요.\n`;
      const fs = require('fs'), path = require('path'), pdf = path.join(__dirname, 'assets', 'guide.pdf');
      const { from, t } = await mailer();
      await t.sendMail({ from: `"하나찌" <${from}>`, to, subject: `[하나찌] ${who}이 나만의 일지를 열어 드렸어요`,
        text: hi + `${who}이 ${to} 계정으로 하나찌에서 나만의 일지를 쓸 수 있게 열어 드렸어요.\n내 일지는 나와 내가 초대한 사람만 볼 수 있어요.\n\n` +
          `1. 아래 주소를 삼성 인터넷·Chrome(아이폰은 Safari) 같은 브라우저에서 열어요\n${SITE}\n` +
          `※ 네이버·카카오톡 앱 안에서 바로 누르면 Google 로그인이 안 될 수 있어요. 주소를 길게 눌러 복사해서 브라우저에 붙여 넣어 주세요.\n\n` +
          `2. 'Google 계정으로 로그인'을 눌러 ${to} 계정으로 로그인해요(처음엔 30초쯤 걸릴 수 있어요)\n` +
          `3. 내 일지를 열 때 쓸 비밀번호를 정해요 — 잊어버리면 찾을 수 없으니 꼭 기억해 두세요\n` +
          `4. 처음 뜨는 환영 안내를 따라 휴대폰 알림을 켜고 앱으로 설치해요\n${google}\n` +
          `자세한 사용법은 붙여 드린 '생활일지 사용설명서'(PDF)를 봐 주세요.`,
        attachments: fs.existsSync(pdf) ? [{ filename: `생활일지-사용설명서-${GUIDE_VER}.pdf`, path: pdf, contentType: 'application/pdf' }] : [] });
      await done({ msg: `${to}로 안내 메일(사용설명서 첨부)을 보냈어요.` });
    } else if (j.kind === 'broadcast') {
      // 전체 알림(1회): 제작자만. 알림을 받는 모든 기기에 같은 안내를 보내요(같은 안내는 한 번만)
      const cr = await db.doc('config/creator').get(); if (!cr.exists || cr.data().uid !== j.by) throw new Error('제작자만 보낼 수 있어요');
      const M = BROADCASTS[j.to]; if (!M) throw new Error('없는 안내예요');
      const mark = db.doc(`config/bc_${j.to}`); if ((await mark.get()).exists) { await done({ msg: '이미 보낸 안내예요' }); return; }
      await mark.set({ at: Date.now(), by: j.by });
      const ds = await db.collectionGroup('devices').get(); const uids = [...new Set(ds.docs.map((d) => d.ref.parent.parent && d.ref.parent.parent.id).filter(Boolean))];
      let sent = 0, dev = 0; for (const u of uids) { try { const r = await pushTo(u, { title: M.title, body: M.body, url: SITE, tag: 'bc-' + j.to }); sent += r.sent; dev += r.devices; } catch (e) { logger.warn('bc', u, e.message); } }
      await done({ msg: `${uids.length}명(기기 ${dev}대 중 ${sent}대)에게 보냈어요` });
    } else if (j.kind === 'release') {
      // 시험판(test/)을 원래 주소에 올리기: GitHub의 '시험판 올리기' 작업을 시작시켜요(열쇠는 secret/github, 제작자만 저장)
      const g = await db.doc('secret/github').get(), tok = g.exists && g.data().token;
      if (!tok) throw new Error('올리기 연결(GitHub 열쇠)이 아직 없어요. 업데이트 내역 창에서 먼저 저장해 주세요.');
      const r = await fetch('https://api.github.com/repos/shgusdn56/diary/dispatches', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'User-Agent': 'diary-release', 'X-GitHub-Api-Version': '2022-11-28' }, body: JSON.stringify({ event_type: 'release-test', client_payload: { at: j.at } }) });
      if (r.status !== 204) throw new Error('GitHub이 받아 주지 않았어요(' + r.status + '): ' + (await r.text()).replace(/\s+/g, ' ').slice(0, 160));
      await done({ msg: '올리기를 시작했어요. 2~3분 뒤 원래 주소에 반영돼요.' });
    } else if (j.kind === 'holidays') {
      let gone = []; try { gone = await cleanEmptySpaces(); } catch (e) { logger.error('clean', e); }
      try { await recountQuota(); } catch (e) { logger.error('quota', e); }
      const r = await fillHolidays();
      await done({ result: r, msg: `공휴일 ${r.found}개를 확인했어요 · 새로 넣음 ${r.add} · 이름 고침 ${r.upd} · 빠져서 지움 ${r.del}` + (gone.length ? ` · 실수로 생긴 빈 일지 ${gone.length}개 정리` : '') });
    } else if (j.kind === 'jstats') {
      // 일지 개수 통계(제작자만): 사람마다 일지가 몇 개인지 개수만 세요. 일지 내용·일지 이름은 읽지 않아요(서버 계정이라 '관리자 열람' 알림도 안 가요)
      const cr = await db.doc('config/creator').get(); if (!cr.exists || cr.data().uid !== j.by) throw new Error('제작자만 볼 수 있어요');
      const r = await journalStats(j.by); await done({ msg: r.msg, result: r.res });
    } else if (j.kind === 'purge-user') {
      // 사람 흔적 모두 지우기(제작자만): dry면 무엇이 몇 개인지만 알려 줘요
      const cr = await db.doc('config/creator').get(); if (!cr.exists || cr.data().uid !== j.by) throw new Error('제작자만 할 수 있어요');
      let uid = String(j.uid || '');
      if (!uid && j.email) { // 새 일지 허락 명단에서: 메일로 계정을 찾아요. 로그인한 적이 없으면 명단에서만 빼요
        const em = String(j.email).toLowerCase();
        try { uid = (await require('firebase-admin/auth').getAuth().getUserByEmail(em)).uid; } catch (e) {
          if (j.dry) { await done({ result: { name: '', email: em, own: [], mem: [], days: 0, vlog: 0, misc: [], noAcct: true }, msg: '세어 봤어요' }); return; }
          const al = await db.doc('config/allow').get(); if (al.exists) { const names = { ...(al.get('names') || {}) }; delete names[em]; await al.ref.update({ emails: FieldValue.arrayRemove(em), names }); }
          await done({ msg: '로그인한 적이 없어서 명단에서만 뺐어요(남은 흔적 없음)' }); return; }
      }
      if (!uid || uid === j.by) throw new Error('나 자신은 지울 수 없어요');
      if (!j.dry && +j.days > 0) { const r = await purgeLater(uid, Math.min(365, Math.round(+j.days)), j.by); await done({ result: r, msg: `${Math.round(+j.days)}일 뒤에 지우도록 해 두었어요` }); return; }
      const r = await purgeUser(uid, !!j.dry);
      await done({ result: r, msg: j.dry ? '세어 봤어요' : `${r.name || r.email || '그 사람'}의 흔적을 모두 지웠어요` });
    } else if (j.kind === 'purge-cancel') {
      const cr = await db.doc('config/creator').get(); if (!cr.exists || cr.data().uid !== j.by) throw new Error('제작자만 할 수 있어요');
      await done({ msg: (await purgeCancel(String(j.uid || ''))) ? '지우기를 취소했어요(새 일지 허락 명단도 되돌렸어요)' : '보류 중인 지우기가 없어요' });
    } else if (j.kind === 'jsizes') {
      const cr = await db.doc('config/creator').get(); if (!cr.exists || cr.data().uid !== j.by) throw new Error('제작자만 볼 수 있어요');
      const r = await journalSizes(); await done({ result: r, msg: '세어 봤어요' });
    } else if (j.kind === 'cal-connect') {
      // 달력 연동: 화면이 받아 온 Google 허락 코드를 바꿔 보관하고, 코드는 바로 지워요
      const r = await gcal.connect(j.by, String(j.code || ''));
      await ref.update({ code: FieldValue.delete() }).catch(() => {});
      await done({ msg: `${r.email || 'Google 계정'}에 연결했어요 · 넣을 수 있는 캘린더 ${r.n}개` });
    } else if (j.kind === 'cal-cals') {
      const c = await gcal.calendars(j.by); await done({ msg: `캘린더 ${c.length}개를 불러왔어요` });
    } else if (j.kind === 'cal-sync') {
      const r = await gcal.syncAll(j.by, 7, 90);
      await done({ msg: r.skipped || (r.none ? '연동할 일지를 골라 주세요' : `맞췄어요 · 새로 ${r.add} · 고침 ${r.upd + r.mv} · 지움 ${r.del}` + (r.errs.length ? ` · 못한 것: ${r.errs[0]}` : '')) });
    } else if (j.kind === 'cal-clear') {
      const n = await gcal.clearAll(j.by); await done({ msg: `달력에 넣은 일정 ${n}개를 지웠어요` });
    } else if (j.kind === 'cal-off') {
      await gcal.disconnect(j.by); await done({ msg: 'Google 캘린더 연결을 끊었어요. 이미 넣은 일정은 그대로 있어요.' });
    } else await done({ status: 'error', msg: '알 수 없는 작업' });
  } catch (e) {
    logger.error('job', j.kind, e);
    await ref.set({ status: 'error', doneAt: Date.now(), msg: String((e && e.message) || e).slice(0, 300) }, { merge: true });
    if (j.kind === 'pdf' && !j.test && j.sid) await db.doc(`spaces/${j.sid}`).set({ pdfLast: { at: Date.now(), ok: false, msg: String((e && e.message) || e).slice(0, 200) } }, { merge: true }).catch(() => {});
  }
});



// ── 관리자 열람 알림: 누군가(제작자 포함) Firebase 관리 화면·관리자 도구로 일지 자료를 읽으면
//  Google 감사 로그(Data Access) → 로그 싱크 → Pub/Sub 'admin-reads' → 여기로 와요.
//  읽은 일지의 구성원에게 휴대폰 알림, 주인에게 메일을 보내요(기록은 서버 adminReads에만 남겨요).
//  (일지 앱으로 평소 읽고 쓰는 건 Firebase 로그인 요청이라 이 로그에 걸리지 않게 싱크에서 걸러요. 서버 기능(서비스 계정)도 빼요)
const { onMessagePublished } = require('firebase-functions/v2/pubsub');
const REL_KO = { spaces: '일지', private: '나만 보는 일지·개인 설정' };
function adminPaths(entry) {
  const s = JSON.stringify((entry && entry.protoPayload) || {});
  const out = new Map(); // key 'spaces/SID' | 'private/UID' → 읽은 문서 경로 몇 개
  const re = /documents\/(spaces|private)\/([A-Za-z0-9_-]{6,})((?:\/[^"\\\s]{1,200})?)/g; let m;
  while ((m = re.exec(s))) { const k = m[1] + '/' + m[2]; if (!out.has(k)) out.set(k, new Set()); if (out.get(k).size < 8) out.get(k).add((m[3] || '').replace(/^\//, '') || '(일지 자료)'); }
  return out;
}
const pathKo = (p) => { if (p === '(일지 자료)') return '일지 자료'; const a = p.split('/'); if (a[0] === 'days' && a[1]) return md(a[1]) + ' 기록'; if (a[0] === 'days') return '날짜별 기록'; if (a[0] === 'photos') return '사진'; if (a[0] === 'meta') return '설정'; if (a[0] === 'activity') return '수정 기록'; if (/^s_/.test(a[0])) return '나만 보는 일지'; if (a[0] === 'devices') return '알림 기기'; return p.split('/')[0]; };
async function adminReadAlert(entry) {
  const pp = (entry && entry.protoPayload) || {}, who = (pp.authenticationInfo && pp.authenticationInfo.principalEmail) || '';
  if (!who || /gserviceaccount\.com$/.test(who)) return { skipped: 'no-user' };
  const method = String(pp.methodName || '').split('.').pop(), at = Date.parse(entry.timestamp || '') || Date.now();
  const paths = adminPaths(entry); if (!paths.size) return { skipped: 'no-diary-path' };
  const done = [];
  for (const [k, set] of paths) {
    const [kind, id] = k.split('/'), what = [...set].map(pathKo).filter((x, i, a) => a.indexOf(x) === i).slice(0, 4).join(', ');
    const logCol = kind === 'spaces' ? `adminReads/${id}/r` : `adminReadsP/${id}/r`;
    await db.collection(logCol).add({ at, who, method, what, paths: [...set] });
    // 같은 일지는 10분에 한 번만 알려요(관리 화면은 한 번 열 때 여러 번 읽어요)
    const gate = db.doc(kind === 'spaces' ? `adminReads/${id}` : `adminReadsP/${id}`);
    const g = await gate.get(); const last = g.exists ? +g.data().notifiedAt || 0 : 0;
    if (Date.now() - last < 10 * 60e3) { done.push(k + ':logged'); continue; }
    await gate.set({ notifiedAt: Date.now() }, { merge: true });
    const title = '[하나찌] 관리자가 일지 자료를 열었어요';
    const body = `${who} 계정이 서버 관리 화면에서 ${REL_KO[kind]}(${what})를 열었어요.`;
    let uids = [], ownerMail = '';
    if (kind === 'spaces') {
      const sp = await db.doc(`spaces/${id}`).get(); if (!sp.exists) { done.push(k + ':gone'); continue; }
      const S = sp.data(); ownerMail = S.ownerEmail || Object.entries(S.roles || {}).find(([, r]) => r === 'owner')?.[0] || '';
      const pr = await db.collection(`spaces/${id}/profiles`).get();
      uids = pr.docs.filter((d) => (S.members || []).includes(d.data().email)).map((d) => d.id);
    } else {
      uids = [id];
      const u = await db.doc(`usage/${id}`).get(); ownerMail = u.exists ? u.data().email || '' : '';
    }
    for (const u of uids) { try { await pushTo(u, { title, body, url: kind === 'spaces' ? lnk(id) : SITE, tag: 'adminread-' + id }); } catch (e) { logger.warn('adminread push', u, e.message); } }
    if (ownerMail) { try { const { from, t } = await mailer(); await t.sendMail({ from: `"하나찌 알림" <${from}>`, to: ownerMail, subject: title, text: body + `\n\n시각: ${new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}\n방식: ${method}\n\n일지를 쓰는 사람의 내용 보호를 위해 자동으로 보내는 메일이에요.` }); } catch (e) { logger.warn('adminread mail', e.message); } }
    done.push(k + ':notified');
  }
  return { done };
}
exports.adminReads = onMessagePublished({ topic: 'admin-reads', retry: false }, async (ev) => {
  let entry = null; try { entry = ev.data.message.json; } catch (e) {}
  if (!entry) { try { entry = JSON.parse(Buffer.from(ev.data.message.data, 'base64').toString()); } catch (e) { logger.warn('adminReads bad message'); return; } }
  const r = await adminReadAlert(entry); logger.info('adminReads', r);
});
global.__adminReadAlert = adminReadAlert; // 시험용(배포 대상 아님)

// ── 생활일지 버디: Claude 앱 커스텀 커넥터(원격 MCP 서버) — 말로 일지 보기·찾기·더하기·고치기·지우기 (자세한 건 mcp.js)
exports.diaryMcp = onRequest({ invoker: 'public', memory: '256MiB', timeoutSeconds: 60, concurrency: 20 }, require('./mcp')(db));

// ── 달력 연동(gcal.js): 일지가 바뀌면 연동하는 사람의 대기열에, 1분마다 한꺼번에 맞추고, 매일 새벽 앞으로 두 달을 다시 맞춰요
const calBA = (ev) => [ev.data.before.exists ? ev.data.before.data() : null, ev.data.after.exists ? ev.data.after.data() : null];
exports.calDayLife = onDocumentWritten('spaces/{sid}/days/{date}', (ev) => gcal.onDay(ev.params.sid, 'life', ev.params.date, ...calBA(ev)));
exports.calDayShared = onDocumentWritten('spaces/{sid}/jshared/{jid}/days/{date}', (ev) => gcal.onDay(ev.params.sid, ev.params.jid, ev.params.date, ...calBA(ev)));
exports.calDayPrivate = onDocumentWritten('private/{uid}/{ss}/{jj}/days/{date}', (ev) => {
  const { uid, ss, jj, date } = ev.params; if (!/^s_/.test(ss) || !/^j_/.test(jj)) return null;
  return gcal.onDay(ss.slice(2), jj.slice(2), date, ...calBA(ev), uid);
});
exports.calTick = onSchedule({ schedule: '* * * * *', timeZone: 'Asia/Seoul', memory: '256MiB', timeoutSeconds: 300, retryCount: 0 }, () => gcal.drain());
exports.calDaily = onSchedule({ schedule: '40 4 * * *', timeZone: 'Asia/Seoul', memory: '256MiB', timeoutSeconds: 540, retryCount: 0 }, () => gcal.daily());
