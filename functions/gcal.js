// 달력 연동: 일지(근무·메모·일정 줄)를 각자의 Google 캘린더에 넣고, 일지가 바뀌면 맞춰요.
//  - 연결: 화면에서 Google 허락을 받아 온 '코드'를 서버가 바꿔 '갱신 토큰'을 caltok/{uid}에 보관해요(아무도 읽을 수 없는 곳).
//  - 설정: calcfg/{uid} (본인만 읽고 씀) — 어느 일지를, 어떤 줄을 어느 캘린더에 넣을지.
//  - 넣은 일정에는 보이지 않는 표시(extendedProperties.private: diary·dj 일지·dd 날짜·dk 항목)를 달아 다음에 찾아 고치고 지워요.
//    예전 Claude 예약 작업이 만든 일정(설명 첫 줄이 '[생활일지] 날짜')도 생활일지 것으로 보고 이어받아요(겹쳐 만들지 않게).
//  - 일지가 바뀌면 calq/{uid}에 날짜를 모아 두고, 1분마다 한꺼번에 맞춰요(글을 쓰는 동안 여러 번 저장돼도 한 번만).
const { OAuth2Client } = require('google-auth-library');
const { FieldValue } = require('firebase-admin/firestore');
const { stripTags } = require('./pdf');

const CLIENT_ID = '500724626014-2767hjbbl5fgd88skef9rdubqi4sr2l2.apps.googleusercontent.com'; // 로그인에 쓰는 것과 같은 Google 연결
const API = 'https://www.googleapis.com/calendar/v3/';
const TZ = 'Asia/Seoul';

module.exports = (db, logger) => {
  const clean = (t) => stripTags(String(t || '')).replace(/[⁢⁣]/g, '');
  const addDay = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const todaySeoul = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

  async function oauth() {
    const s = await db.doc('secret/gcal').get(); const sec = s.exists && s.data().secret;
    if (!sec) throw new Error('서버의 Google 연결 설정(클라이언트 보안 비밀번호)이 아직 없어요. 노현우님이 달력 연동 창 맨 아래에서 넣어야 해요.');
    return new OAuth2Client(CLIENT_ID, sec, 'postmessage');
  }
  const cfgRef = (uid) => db.doc(`calcfg/${uid}`);
  const setCfg = (uid, o) => cfgRef(uid).set(o, { merge: true });

  // Google에 연결: 화면이 받아 온 코드 → 갱신 토큰 보관
  async function connect(uid, code) {
    const c = await oauth();
    let tokens;
    try { ({ tokens } = await c.getToken(code)); } catch (e) { throw new Error('Google 허락을 확인하지 못했어요. 다시 연결해 주세요. (' + ((e.response && e.response.data && e.response.data.error) || e.message) + ')'); }
    let email = '';
    if (tokens.id_token) { try { email = (await c.verifyIdToken({ idToken: tokens.id_token, audience: CLIENT_ID })).getPayload().email || ''; } catch (e) {} }
    const old = await db.doc(`caltok/${uid}`).get();
    const rt = tokens.refresh_token || (old.exists && old.data().rt);
    if (!rt) throw new Error('Google이 오래 쓰는 허락을 주지 않았어요. 연결 끊기 후 다시 연결해 주세요.');
    const sc = String(tokens.scope || '');
    if (!/calendar\.events/.test(sc)) throw new Error("캘린더 일정 권한에 체크하지 않았어요. 다시 연결할 때 '캘린더 일정 보기 및 수정'을 체크해 주세요.");
    await db.doc(`caltok/${uid}`).set({ rt, email, at: Date.now() });
    const cals = await calendars(await access(uid));
    await setCfg(uid, { conn: { email, at: Date.now(), bad: false }, cals });
    return { email, n: cals.length };
  }
  async function access(uid) {
    const t = await db.doc(`caltok/${uid}`).get(); if (!t.exists || !t.data().rt) throw new Error('Google 캘린더가 연결되어 있지 않아요');
    const c = await oauth(); c.setCredentials({ refresh_token: t.data().rt });
    try { const r = await c.getAccessToken(); if (!r || !r.token) throw new Error('no token'); return r.token; }
    catch (e) {
      const why = (e.response && e.response.data && e.response.data.error) || e.message;
      if (/invalid_grant|unauthorized/.test(why)) { await setCfg(uid, { conn: { email: t.data().email || '', at: t.data().at || 0, bad: true } }); throw new Error('Google 연결이 풀렸어요(허락이 취소됐거나 만료). 달력 연동 창에서 다시 연결해 주세요.'); }
      throw new Error('Google 연결 오류: ' + why);
    }
  }
  async function disconnect(uid) {
    const t = await db.doc(`caltok/${uid}`).get();
    if (t.exists && t.data().rt) { try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t.data().rt), { method: 'POST' }); } catch (e) {} }
    await db.doc(`caltok/${uid}`).delete().catch(() => {});
    await setCfg(uid, { on: false, conn: FieldValue.delete(), cals: FieldValue.delete() });
  }

  async function api(tok, method, path, body) {
    for (let i = 0; ; i++) {
      const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      if (r.status === 204) return null;
      if (method === 'DELETE' && (r.status === 404 || r.status === 410)) return null; // 이미 지워진 일정
      const x = await r.json().catch(() => ({}));
      if (r.ok) return x;
      const msg = (x.error && x.error.message) || ('HTTP ' + r.status);
      if ((r.status === 429 || r.status >= 500 || /rate ?limit/i.test(msg)) && i < 4) { await new Promise((ok) => setTimeout(ok, 800 * 2 ** i)); continue; }
      if (/has not been used|is disabled|accessNotConfigured/i.test(msg)) throw new Error('Google 캘린더 API가 꺼져 있어요(Google Cloud 콘솔에서 켜야 해요)');
      throw new Error('Google 캘린더: ' + msg);
    }
  }
  async function calendars(tok) {
    const x = await api(tok, 'GET', 'users/me/calendarList?minAccessRole=writer&maxResults=250');
    return (x.items || []).map((c) => ({ id: c.id, n: c.summaryOverride || c.summary || c.id, p: !!c.primary, c: c.backgroundColor || '' }))
      .sort((a, b) => (b.p - a.p));
  }

  // ── 일지 하루 → 넣을 일정들
  const listOf = (s) => String(s || '').split(/[,，、\n]/).map((x) => x.trim()).filter(Boolean);
  const renOf = (s) => { const m = {}; for (const p of listOf(s)) { const k = p.split(/[=→:]/); if (k.length >= 2 && k[0].trim()) m[k[0].trim()] = k.slice(1).join('').trim(); } return m; };
  const pad = (n) => String(n).padStart(2, '0');
  function timeOf(t, dur) {
    const hm = (h, m) => (h >= 0 && h <= 24 && m >= 0 && m < 60 ? h * 60 + m : null);
    const pm = (s, i, h) => (h < 12 && /오후|저녁|밤/.test(s.slice(Math.max(0, i - 4), i)) ? h + 12 : h);
    let m = t.match(/(\d{1,2})\s*[:：]\s*(\d{2})\s*[-~–]\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (m) { const a = hm(pm(t, m.index, +m[1]), +m[2]), b = hm(+m[3], +m[4]); if (a != null && b != null) return [a, b > a ? b : a + dur]; }
    m = t.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (m) { const a = hm(pm(t, m.index, +m[1]), +m[2]); if (a != null) return [a, a + dur]; }
    m = t.match(/(\d{1,2})\s*시(?!간|작|험|청|계|장|민|내|외|절|각|점|키|켜)(?:\s*(\d{1,2})\s*분|\s*(반))?/);
    if (m) { let h = pm(t, m.index, +m[1]); if (h >= 1 && h <= 6 && !/오전|새벽|아침/.test(t.slice(Math.max(0, m.index - 4), m.index))) h += 12; const a = hm(h, m[2] ? +m[2] : m[3] ? 30 : 0); if (a != null) return [a, a + dur]; } // '3시'처럼 1~6시는 오후로(오전·새벽·아침이 앞에 있으면 그대로)
    return null;
  }
  function wantOf(day, cfg, jn, date) {
    const out = [], head = `[${jn}] ${date}`;
    const W = cfg.work || {}, M = cfg.memo || {};
    const wv = String(day.work || '').trim();
    if (wv && W.cal && !listOf(W.skip).includes(wv)) out.push({ k: 'w', cal: W.cal, summary: renOf(W.ren)[wv] || wv, desc: head });
    const mv = String(day.molly || '').trim();
    if (mv && M.cal) out.push({ k: 'm', cal: M.cal, summary: mv, desc: head });
    const items = [];
    for (const raw of clean(day.log).split('\n')) {
      const l = raw.replace(/\s+$/, ''); if (!l.trim() || /^\s*[─━]{3,}\s*$/.test(l)) continue; // 구분선 줄은 일정이 아니에요
      if (/^\s*[-–—]/.test(l)) { if (items.length) items[items.length - 1].subs.push(l.trim()); continue; }
      const title = l.trim().replace(/^(•|☐|☑|\d+\.)\s*/, '').trim(); if (!title) continue;
      items.push({ title, subs: [] });
    }
    const rules = Array.isArray(cfg.rules) ? cfg.rules : [], dur = Math.max(10, Math.min(600, +cfg.dur || 60)), seen = {};
    const um = /^(\d{1,2}):(\d{2})$/.exec(String(cfg.uat || '')), uat = um && +um[1] < 24 && +um[2] < 60 ? +um[1] * 60 + +um[2] : null;
    for (const it of items) {
      if (cfg.cancel !== false && (/[-–—]\s*취소\s*$/.test(it.title) || it.subs.some((s) => /^[-–—]\s*취소\s*$/.test(s)))) continue;
      const low = it.title.toLowerCase(); let cal;
      if (listOf(cfg.exc).some((k) => low.includes(k.toLowerCase()))) continue; // 넣지 않을 낱말
      for (const r of rules) if (r && listOf(r.kw).some((k) => low.includes(k.toLowerCase()))) { cal = r.cal || ''; break; }
      let tm = timeOf(it.title, dur);
      if (cal === undefined) cal = tm ? cfg.timed : cfg.untimed;
      if (!tm && uat != null) tm = [uat, uat + dur]; // 시각이 없는 줄은 정한 시각에 넣기(설정한 경우, 캘린더 고르기는 그대로)
      if (!cal) continue;
      let k = 'l:' + it.title.replace(/\s*[-–]\s*(완료|취소)\s*$/, '').replace(/\s+/g, ' ');
      seen[k] = (seen[k] || 0) + 1; if (seen[k] > 1) k += '#' + seen[k];
      const w = { k, cal, summary: it.title, desc: head + (it.subs.length ? '\n' + it.subs.join('\n') : '') };
      if (tm) { w.t = tm; }
      out.push(w);
    }
    return out;
  }
  const evBody = (w, date, dj, uid) => {
    const b = { summary: w.summary, description: w.desc, extendedProperties: { private: { diary: '1', dj, dd: date, dk: w.k, du: uid } } };
    if (w.t) {
      const at = (mins) => { const d = addDay(date, Math.floor(mins / 1440)), m = mins % 1440; return { dateTime: `${d}T${pad(Math.floor(m / 60))}:${pad(m % 60)}:00+09:00`, timeZone: TZ }; };
      b.start = at(w.t[0]); b.end = at(w.t[1]);
    } else { b.start = { date }; b.end = { date: addDay(date, 1) }; }
    return b;
  };
  const sameWhen = (e, b) => {
    if (b.start.date) return e.start && e.start.date === b.start.date && e.end && e.end.date === b.end.date;
    return e.start && e.start.dateTime && Date.parse(e.start.dateTime) === Date.parse(b.start.dateTime) && Date.parse(e.end.dateTime) === Date.parse(b.end.dateTime);
  };

  // 일지 정보: 이름과 날짜 칸 경로
  async function journalInfo(uid, sid, jid) {
    if (jid === 'life') { let n = '생활일지'; try { const s = await db.doc(`spaces/${sid}/meta/journal`).get(); if (s.exists && s.data().name) n = String(s.data().name).trim() || n; } catch (e) {} return { name: n, path: `spaces/${sid}/days` }; }
    const L = async (p) => { try { const s = await db.doc(p).get(); return s.exists && Array.isArray(s.data().list) ? s.data().list : []; } catch (e) { return []; } };
    const sh = (await L(`spaces/${sid}/meta/journals`)).find((j) => j && j.id === jid);
    if (sh) return { name: sh.name || '일지', path: `spaces/${sid}/jshared/${jid}/days` };
    const pv = (await L(`private/${uid}/s_${sid}/journals`)).find((j) => j && j.id === jid);
    if (pv) return { name: pv.name || '일지', path: `private/${uid}/s_${sid}/j_${jid}/days` };
    return null;
  }
  async function stillMember(uid, sid) {
    try { const [sp, pr] = await Promise.all([db.doc(`spaces/${sid}`).get(), db.doc(`spaces/${sid}/profiles/${uid}`).get()]); return sp.exists && pr.exists && (sp.data().members || []).includes(pr.data().email); } catch (e) { return false; }
  }

  // ── 맞추기: items = ['sid|jid|YYYY-MM-DD', …]
  async function sync(uid, items, opt = {}) {
    const cs = await cfgRef(uid).get(), cfg = cs.exists ? cs.data() : {};
    if (cfg.on !== true && !opt.force) return { skipped: '달력 연동이 꺼져 있어요' };
    const keys = new Set(Array.isArray(cfg.js) ? cfg.js : []);
    const by = new Map(); // 일지 → 날짜들
    for (const it of items) { const [sid, jid, date] = String(it).split('|'); if (!sid || !jid || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) continue; const k = sid + '|' + jid; if (!by.has(k)) by.set(k, new Set()); by.get(k).add(date); }
    if (!by.size) return { add: 0, upd: 0, del: 0 };
    const tok = await access(uid), cals = await calendars(tok);
    const ok = new Set(cals.map((c) => c.id)); ok.add('primary');
    const prim = (cals.find((c) => c.p) || {}).id;
    const calId = (id) => (id === 'primary' ? prim || 'primary' : id);
    let dmin = null, dmax = null; for (const ds of by.values()) for (const d of ds) { if (!dmin || d < dmin) dmin = d; if (!dmax || d > dmax) dmax = d; }
    const tMin = encodeURIComponent(`${dmin}T00:00:00+09:00`), tMax = encodeURIComponent(`${addDay(dmax, 1)}T00:00:00+09:00`);
    // 이 기간에 있는 우리 일정(표시 달린 것 + 예전 '[생활일지] 날짜' 일정)을 모든 캘린더에서 모아요
    const have = [];
    for (const c of cals) {
      const seen = new Set();
      for (const q of ['privateExtendedProperty=diary%3D1', 'q=' + encodeURIComponent('생활일지')]) {
        let pt = '';
        do {
          const x = await api(tok, 'GET', `calendars/${encodeURIComponent(c.id)}/events?singleEvents=true&maxResults=2500&timeMin=${tMin}&timeMax=${tMax}&${q}` + (pt ? '&pageToken=' + encodeURIComponent(pt) : ''));
          for (const e of x.items || []) {
            if (seen.has(e.id) || e.status === 'cancelled') continue; seen.add(e.id);
            const p = (e.extendedProperties && e.extendedProperties.private) || {};
            if (p.diary === '1') { if (p.du && p.du !== uid) continue; have.push({ cal: c.id, e, dj: p.dj, dd: p.dd, dk: p.dk }); continue; }
            const m = String(e.description || '').match(/^\[생활일지\] (\d{4}-\d{2}-\d{2})/);
            if (m) have.push({ cal: c.id, e, dj: null, dd: m[1], dk: null, legacy: true });
          }
          pt = x.nextPageToken || '';
        } while (pt);
      }
    }
    const lifeKey = [...by.keys()].find((k) => k.endsWith('|life'));
    let add = 0, upd = 0, del = 0, mv = 0; const errs = [];
    for (const [k, ds] of by) {
      const [sid, jid] = k.split('|');
      const on = keys.has(k) && (await stillMember(uid, sid));
      const info = on ? await journalInfo(uid, sid, jid) : null;
      for (const date of [...ds].sort()) {
        try {
          const H = have.filter((h) => !h.used && h.dd === date && (h.dj === k || (h.legacy && k === lifeKey)));
          let W = [];
          if (info) { const s = await db.doc(`${info.path}/${date}`).get(); W = wantOf(s.exists ? s.data() : {}, cfg, info.name, date).filter((w) => ok.has(w.cal) || w.cal === 'primary'); }
          for (const w of W) {
            const b = evBody(w, date, k, uid), cid = calId(w.cal);
            const h = H.find((x) => !x.used && x.dk === w.k) || H.find((x) => !x.used && x.legacy && x.e.summary === w.summary) || H.find((x) => !x.used && x.legacy && x.cal === cid && w.k.length > 2 && String(x.e.summary || '').replace(/\s*[-–]\s*(완료|취소)\s*$/, '') === w.k.slice(2));
            if (!h) { await api(tok, 'POST', `calendars/${encodeURIComponent(cid)}/events`, b); add++; continue; }
            h.used = true; let id = h.e.id;
            if (h.cal !== cid) { const r = await api(tok, 'POST', `calendars/${encodeURIComponent(h.cal)}/events/${encodeURIComponent(id)}/move?destination=${encodeURIComponent(cid)}`); id = (r && r.id) || id; mv++; }
            const p = (h.e.extendedProperties && h.e.extendedProperties.private) || {};
            if (h.e.summary !== b.summary || (h.e.description || '') !== b.description || !sameWhen(h.e, b) || p.dk !== w.k || p.dj !== k) {
              // 하루 종일 ↔ 시각 일정으로 바뀔 때는 반대쪽 값을 비워야 Google이 받아 줘요
              const nul = b.start.date ? { dateTime: null, timeZone: null } : { date: null };
              await api(tok, 'PATCH', `calendars/${encodeURIComponent(cid)}/events/${encodeURIComponent(id)}`, { ...b, start: { ...b.start, ...nul }, end: { ...b.end, ...nul } }); upd++;
            }
          }
          for (const h of H) if (!h.used) { h.used = true; await api(tok, 'DELETE', `calendars/${encodeURIComponent(h.cal)}/events/${encodeURIComponent(h.e.id)}`); del++; }
        } catch (e) { errs.push(`${date} ${e.message}`); logger.warn('cal sync', uid, k, date, e.message); if (/API가 꺼져|연결이 풀렸/.test(e.message)) throw e; }
      }
    }
    const r = { add, upd, del, mv, errs: errs.slice(0, 3) };
    await setCfg(uid, { last: { at: Date.now(), add, upd: upd + mv, del, err: errs[0] || '' }, cals });
    return r;
  }
  // 앞으로 며칠을 전부 맞추기(설정을 바꿨을 때·매일 새벽)
  async function syncAll(uid, back = 7, ahead = 90) {
    const cs = await cfgRef(uid).get(), cfg = cs.exists ? cs.data() : {};
    const t = todaySeoul(), items = [];
    // 지금 연동하는 일지 + 전에 연동했다가 뺀 일지(그 일지가 넣었던 일정을 지우려고)
    const ks = new Set([...(Array.isArray(cfg.js) ? cfg.js : []), ...(Array.isArray(cfg.jsAll) ? cfg.jsAll : [])]);
    for (const k of ks) for (let i = -back; i <= ahead; i++) items.push(`${k}|${addDay(t, i)}`);
    if (!items.length) return { add: 0, upd: 0, del: 0, mv: 0, errs: [], none: true };
    return sync(uid, items);
  }
  // 넣은 일정 모두 지우기(이 사람이 넣은 것만)
  async function clearAll(uid) {
    const tok = await access(uid), cals = await calendars(tok), t = todaySeoul();
    const tMin = encodeURIComponent(`${addDay(t, -400)}T00:00:00+09:00`), tMax = encodeURIComponent(`${addDay(t, 800)}T00:00:00+09:00`);
    let n = 0;
    for (const c of cals) {
      let pt = '';
      do {
        const x = await api(tok, 'GET', `calendars/${encodeURIComponent(c.id)}/events?singleEvents=true&maxResults=2500&timeMin=${tMin}&timeMax=${tMax}&privateExtendedProperty=${encodeURIComponent('du=' + uid)}` + (pt ? '&pageToken=' + encodeURIComponent(pt) : ''));
        for (const e of x.items || []) { await api(tok, 'DELETE', `calendars/${encodeURIComponent(c.id)}/events/${encodeURIComponent(e.id)}`); n++; }
        pt = x.nextPageToken || '';
      } while (pt);
    }
    return n;
  }

  // ── 일지가 바뀌면: 이 일지를 연동하는 사람들의 대기열에 날짜를 넣어요
  async function onDay(sid, jid, date, before, after, owner) {
    const f = (x) => (x ? [x.work || '', x.log || '', x.molly || ''].join('\u0000') : '');
    if (f(before) === f(after)) return; // 근무·일지·메모가 그대로면(알림 표시·기록만 바뀜) 할 일 없음
    const key = `${sid}|${jid}`;
    const q = await db.collection('calcfg').where('js', 'array-contains', key).get();
    for (const d of q.docs) {
      if (d.data().on !== true || (owner && d.id !== owner)) continue;
      await db.doc(`calq/${d.id}`).set({ d: FieldValue.arrayUnion(`${key}|${date}`), at: Date.now() }, { merge: true });
    }
  }
  // 1분마다: 모아 둔 날짜를 맞춰요
  async function drain() {
    const q = await db.collection('calq').limit(30).get();
    for (const d of q.docs) {
      let items = [];
      await db.runTransaction(async (tx) => { const s = await tx.get(d.ref); if (!s.exists) return; items = s.data().d || []; tx.delete(d.ref); });
      if (!items.length) continue;
      try { await sync(d.id, items); } catch (e) { logger.warn('cal drain', d.id, e.message); await setCfg(d.id, { last: { at: Date.now(), add: 0, upd: 0, del: 0, err: e.message.slice(0, 200) } }).catch(() => {}); }
    }
  }
  async function daily() {
    const q = await db.collection('calcfg').where('on', '==', true).get();
    for (const d of q.docs) { try { await syncAll(d.id, 1, 60); } catch (e) { logger.warn('cal daily', d.id, e.message); } }
  }
  return { connect, disconnect, calendars: async (uid) => { const c = await calendars(await access(uid)); await setCfg(uid, { cals: c }); return c; }, sync, syncAll, clearAll, onDay, drain, daily, wantOf, timeOf };
};
