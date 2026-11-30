// 생활일지 버디: Claude 앱(커스텀 커넥터)이 일지를 말로 보고·더하고·고치고·지우게 해 주는 원격 MCP 서버
//
//  주소(Claude 설정 → 커넥터 추가에 넣는 곳): https://<diarymcp 함수의 run.app 주소>/mcp
//  로그인(OAuth 2.1 + PKCE, 자동 등록 DCR): Claude가 /authorize 로 보내면 → 일지 사이트의 connect.html 에서 Google 로그인
//   → connect.html 이 Google 로그인 증명을 이 서버(?op=complete)로 보내고 → 서버가 허락 코드를 만들어 Claude로 돌려보내요.
//  누가 쓸 수 있나: config/creator 의 사람(제작자) + config/mcp.emails 에 적힌 사람. (나중에 넓힐 때는 이 목록만 늘리면 돼요)
//  일지 데이터 구조는 웹앱과 똑같이 써요. 고칠 때는 앱처럼 수정 기록(hist)·고친 사람(updatedBy)·끝낸 표시(fin)를 남겨서
//  같이 쓰는 사람에게 기존 수정 알림(dayAlert)이 그대로 가요.
//  서버 전용 컬렉션(보안 규칙상 웹앱은 못 읽어요): mcpClients, mcpReqs, mcpCodes, mcpTokens
const crypto = require('crypto');
const express = require('express');
const { OAuth2Client } = require('google-auth-library');
const { getAuth } = require('firebase-admin/auth');
const { FieldPath } = require('firebase-admin/firestore');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { z } = require('zod');

const SITE = 'https://shgusdn56.github.io/diary/';
const SITE_ORIGIN = 'https://shgusdn56.github.io';
const GOOGLE_CLIENT_ID = '500724626014-2767hjbbl5fgd88skef9rdubqi4sr2l2.apps.googleusercontent.com'; // 웹앱 로그인과 같은 Google 클라이언트
const CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/callback$/; // Claude Code(내 컴퓨터)에서 연결할 때
const ACCESS_TTL = 60 * 60e3, REFRESH_TTL = 60 * 864e5, CODE_TTL = 5 * 60e3, REQ_TTL = 15 * 60e3;
const WD = '일월화수목금토';

const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const s256 = (v) => crypto.createHash('sha256').update(String(v)).digest('base64url');

// ── 일지 글 다루기: 웹앱이 글자 뒤에 숨겨 붙이는 서식 표시(굵게·색·쪽지·링크)와 줄 맞춤 표시는 사람이 읽을 땐 빼요
const TAG_RE = /\uDB40[\uDC20-\uDC7F]/g;
const plain = (v) => String(v || '').replace(TAG_RE, '').replace(/[⁢⁣]/g, '');
const BULLET_RE = /^(\s*(?:\d+\.\s|[•☐☑]\s|-\s?))/;
const seoulToday = () => { const d = new Date(Date.now() + 9 * 3600e3); return d.toISOString().slice(0, 10); };
const wdOf = (iso) => WD[new Date(iso + 'T00:00:00Z').getUTCDay()];
const isoOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00Z'));

module.exports = function diaryMcp(db) {
  const google = new OAuth2Client(GOOGLE_CLIENT_ID);

  // ── 누가 쓸 수 있나 (지금: 제작자 + config/mcp.emails)
  async function allowed(uid, email) {
    const [c, m] = await Promise.all([db.doc('config/creator').get(), db.doc('config/mcp').get()]);
    if (c.exists && c.data().uid === uid) return true;
    const list = m.exists && Array.isArray(m.data().emails) ? m.data().emails : [];
    return list.map((x) => String(x).toLowerCase()).includes(String(email || '').toLowerCase());
  }

  // ── 이 사람의 일지 공간: 자기가 주인인 곳을 먼저, 없으면 구성원으로 들어간 첫 곳 (나중에 여러 사람으로 넓혀도 각자 자기 것만)
  async function spaceOf(user) {
    const q = await db.collection('spaces').where('members', 'array-contains', user.email).get();
    if (q.empty) return null;
    const own = q.docs.find((d) => d.data().owner === user.uid) || q.docs[0];
    const x = own.data();
    return { sid: own.id, role: (x.roles || {})[user.email] || '', data: x };
  }
  // 일지 목록: 생활일지(맨 위) + 함께 쓰는 일지 + 나만 보는 일지 — 웹앱의 일지 목록과 같아요
  async function journalsOf(user, sp) {
    const [life, sh, pv] = await Promise.all([
      db.doc(`spaces/${sp.sid}/meta/journal`).get(),
      db.doc(`spaces/${sp.sid}/meta/journals`).get(),
      db.doc(`private/${user.uid}/s_${sp.sid}/journals`).get(),
    ]);
    const list = [{ id: 'life', name: (life.exists && life.data().name) || '생활일지', scope: '함께', path: `spaces/${sp.sid}/days` }];
    for (const j of (sh.exists && Array.isArray(sh.data().list) ? sh.data().list : [])) if (j && j.id) list.push({ id: j.id, name: j.name || '일지', scope: '함께', path: `spaces/${sp.sid}/jshared/${j.id}/days` });
    for (const j of (pv.exists && Array.isArray(pv.data().list) ? pv.data().list : [])) if (j && j.id) list.push({ id: j.id, name: j.name || '일지', scope: '나만', path: `private/${user.uid}/s_${sp.sid}/j_${j.id}/days` });
    return list;
  }
  const pickJournal = (list, want) => {
    if (!want) return list[0];
    const w = String(want).trim();
    return list.find((j) => j.id === w) || list.find((j) => j.name === w) || list.find((j) => j.name.includes(w) || w.includes(j.name)) || null;
  };

  // ── 하루 글을 사람이 읽는 모양으로: 줄 번호([1] …)를 붙여 고치기·지우기에 쓸 수 있게
  function dayText(iso, x, withNo) {
    const lines = plain(x.log).split('\n').filter((l, i, a) => l.trim() || i < a.length - 1);
    const head = `${iso} (${wdOf(iso)})${x.work ? ` · 근무 ${x.work}` : ''}`;
    const body = lines.length && lines.some((l) => l.trim()) ? lines.map((l, i) => (withNo ? `  [${i + 1}] ` : '  ') + l).join('\n') : '  (일지 없음)';
    const memo = [x.molly && `메모: ${x.molly}`, ...(Array.isArray(x.mx) ? x.mx.filter((m) => m && String(m.v || '').trim()).map((m) => `${m.l || '메모'}: ${m.v}`) : [])].filter(Boolean);
    return [head, body, ...memo.map((m) => '  ' + m)].join('\n');
  }
  async function readRange(path, from, to) {
    const q = await db.collection(path).orderBy(FieldPath.documentId()).startAt(from).endAt(to).get();
    return q.docs.filter((d) => isoOk(d.id)).map((d) => [d.id, d.data()]);
  }

  // ── 고치기: 앱의 저장과 같은 모양(수정 기록 hist, 고친 사람 updatedBy, 다 쓴 표시 fin → 같이 쓰는 사람에게 수정 알림)
  async function editLog(user, j, iso, change) {
    const ref = db.doc(`${j.path}/${iso}`);
    return db.runTransaction(async (tx) => {
      const s = await tx.get(ref), cur = s.exists ? s.data() : {};
      const lines = String(cur.log || '').split('\n');
      const r = change(lines.length === 1 && !lines[0] ? [] : lines);
      if (r.error) return r;
      const now = Date.now(), data = { ...cur, log: r.lines.join('\n').replace(/\s+$/, ''), updatedAt: now, updatedBy: user.uid, fin: now };
      if (cur.work || cur.log || cur.molly) { // 고치기 전 내용 보관(같은 사람이 10분 안에 또 고치면 한 번만) — 앱과 같은 규칙
        const hist = Array.isArray(cur.hist) ? cur.hist.slice(-15) : [], last = hist[hist.length - 1];
        if (!last || now - (last.t || 0) > 10 * 60e3 || (cur.updatedBy || '') !== user.uid) hist.push({ work: cur.work || '', log: cur.log || '', molly: cur.molly || '', notes: cur.notes || {}, at: cur.updatedAt || 0, by: cur.updatedBy || '', t: now });
        data.hist = hist.slice(-15);
      }
      tx.set(ref, data);
      return { ok: true, text: dayText(iso, data, true) };
    });
  }
  const asBullet = (t) => (BULLET_RE.test(t) ? t : '• ' + t.trim());

  // ── MCP 도구들 (요청마다 새로 만들어요: 로그인한 사람(user)에 묶여 있어요)
  function buildServer(user) {
    const server = new McpServer({ name: '생활일지 버디', version: '1.0.0' }, {
      instructions: '노현우님의 생활일지(근무·일정·메모가 날짜별로 적힌 일지)를 보고 고치는 도구예요. 날짜는 한국 시각 기준 YYYY-MM-DD 로 넘겨요. '
        + '일정 한 줄은 보통 "• 내용" 모양이에요. 고치기·지우기 전에는 diary_get_days 로 그날 줄 번호([1], [2]…)를 먼저 확인해요. '
        + '일지를 따로 말하지 않으면 맨 위 일지(생활일지)를 써요. 고치거나 지우기 전에 무엇을 바꿀지 사용자에게 한 번 확인받아요.',
    });
    const ctx = async () => { const sp = await spaceOf(user); if (!sp) throw new Error('이 계정으로 들어갈 수 있는 일지가 없어요'); return { sp, list: await journalsOf(user, sp) }; };
    const out = (t) => ({ content: [{ type: 'text', text: t }] });
    const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });
    const jArg = z.string().optional().describe('일지 이름이나 id (비우면 생활일지)');

    server.registerTool('diary_list_journals', {
      title: '일지 목록', description: '쓸 수 있는 일지 목록과 오늘 날짜(한국 시각)를 보여 줘요.', inputSchema: {}, annotations: { readOnlyHint: true },
    }, async () => { const { list } = await ctx(); const t = seoulToday(); return out(`오늘: ${t} (${wdOf(t)})\n` + list.map((j) => `- ${j.name} (id: ${j.id}, ${j.scope})`).join('\n')); });

    server.registerTool('diary_get_days', {
      title: '날짜·기간 일지 보기',
      description: '하루 또는 기간(최대 93일)의 일지를 보여 줘요: 근무, 일정(줄 번호 포함), 메모. 오늘·이번 주·지난달 요약이나 브리핑에도 써요.',
      inputSchema: { from: z.string().optional().describe('시작 날짜 YYYY-MM-DD (비우면 오늘)'), to: z.string().optional().describe('끝 날짜 YYYY-MM-DD (비우면 시작 날짜와 같아요)'), journal: jArg },
      annotations: { readOnlyHint: true },
    }, async ({ from, to, journal }) => {
      const { list } = await ctx(), j = pickJournal(list, journal); if (!j) return fail(`'${journal}' 일지를 찾지 못했어요. 일지 목록: ${list.map((x) => x.name).join(', ')}`);
      const a = from || seoulToday(), b = to || a;
      if (!isoOk(a) || !isoOk(b) || a > b) return fail('날짜는 YYYY-MM-DD 모양으로, 시작이 끝보다 앞이어야 해요');
      if ((new Date(b) - new Date(a)) / 864e5 > 93) return fail('한 번에 93일까지만 볼 수 있어요. 기간을 나눠 주세요');
      const days = await readRange(j.path, a, b), have = new Map(days);
      const shown = []; for (let d = new Date(a + 'T00:00:00Z'); d <= new Date(b + 'T00:00:00Z'); d = new Date(d.getTime() + 864e5)) { const iso = d.toISOString().slice(0, 10); const x = have.get(iso); if (x && (plain(x.log).trim() || x.work || x.molly)) shown.push(dayText(iso, x, true)); else if (a === b) shown.push(`${iso} (${wdOf(iso)})\n  (일지 없음)`); }
      return out(`[${j.name}] ${a}${a === b ? '' : ' ~ ' + b}\n\n` + (shown.join('\n\n') || '이 기간에 적힌 일지가 없어요.'));
    });

    server.registerTool('diary_search', {
      title: '지난 기록 찾기',
      description: '일지 글·메모에서 낱말을 찾아요(예: "태국", "병원"). 여러 낱말은 띄어 쓰면 모두 들어간 줄을 찾아요. 기간을 주면 그 안에서만 찾아요.',
      inputSchema: { query: z.string().min(1).describe('찾을 낱말'), from: z.string().optional(), to: z.string().optional(), journal: z.string().optional().describe('일지 이름이나 id (비우면 모든 일지)') },
      annotations: { readOnlyHint: true },
    }, async ({ query, from, to, journal }) => {
      const { list } = await ctx(); let js = list;
      if (journal) { const j = pickJournal(list, journal); if (!j) return fail(`'${journal}' 일지를 찾지 못했어요`); js = [j]; }
      const words = String(query).toLowerCase().split(/\s+/).filter(Boolean), hits = [];
      for (const j of js) {
        const q = await db.collection(j.path).get();
        for (const d of q.docs) {
          if (!isoOk(d.id) || (from && d.id < from) || (to && d.id > to)) continue;
          const x = d.data(), lines = plain(x.log).split('\n');
          const memo = [x.molly, ...(Array.isArray(x.mx) ? x.mx.map((m) => m && m.v) : [])].filter(Boolean).map((v) => `메모: ${v}`);
          [...lines.map((l, i) => [`[${i + 1}] ${l}`, l]), ...memo.map((m) => [m, m])].forEach(([show, raw]) => { if (words.every((w) => raw.toLowerCase().includes(w))) hits.push({ d: d.id, t: `${d.id} (${wdOf(d.id)}) [${j.name}] ${show.trim()}` }); });
        }
      }
      hits.sort((p, q) => (p.d < q.d ? 1 : -1));
      return out(hits.length ? `'${query}' 찾은 곳 ${hits.length}개${hits.length > 60 ? ' (최근 60개만)' : ''}:\n` + hits.slice(0, 60).map((h) => h.t).join('\n') : `'${query}'가 들어간 기록을 찾지 못했어요.`);
    });

    const writeGuard = (sp, j) => (j.scope === '함께' && !['owner', 'edit'].includes(sp.role) ? '이 일지는 보기만 할 수 있어요(편집 권한이 없어요)' : '');
    server.registerTool('diary_add_entry', {
      title: '일정 더하기', description: '그날 일지 끝에 한 줄을 더해요. 글머리가 없으면 "• "를 붙여요. 여러 줄이면 줄마다 더해요.',
      inputSchema: { date: z.string().describe('YYYY-MM-DD'), text: z.string().min(1).describe('더할 내용 (예: "병원 진료(10:00)")'), journal: jArg },
      annotations: { destructiveHint: false },
    }, async ({ date, text, journal }) => {
      if (!isoOk(date)) return fail('날짜는 YYYY-MM-DD 모양으로 넘겨 주세요');
      const { sp, list } = await ctx(), j = pickJournal(list, journal); if (!j) return fail(`'${journal}' 일지를 찾지 못했어요`);
      const g = writeGuard(sp, j); if (g) return fail(g);
      const add = String(text).split('\n').map((t) => t.trim()).filter(Boolean).map(asBullet);
      const r = await editLog(user, j, date, (lines) => ({ lines: [...lines.filter((l, i) => l.trim() || i < lines.length - 1), ...add] }));
      return r.error ? fail(r.error) : out(`[${j.name}]에 더했어요.\n${r.text}`);
    });

    server.registerTool('diary_update_entry', {
      title: '일정 고치기', description: '그날 일지의 한 줄을 새 내용으로 바꿔요. 줄 번호는 diary_get_days 결과의 [번호]예요. 새 내용에 글머리가 없으면 원래 줄의 글머리를 그대로 써요.',
      inputSchema: { date: z.string(), line: z.number().int().min(1).describe('바꿀 줄 번호'), text: z.string().min(1).describe('새 내용'), journal: jArg },
      annotations: { destructiveHint: true },
    }, async ({ date, line, text, journal }) => {
      if (!isoOk(date)) return fail('날짜는 YYYY-MM-DD 모양으로 넘겨 주세요');
      const { sp, list } = await ctx(), j = pickJournal(list, journal); if (!j) return fail(`'${journal}' 일지를 찾지 못했어요`);
      const g = writeGuard(sp, j); if (g) return fail(g);
      const r = await editLog(user, j, date, (lines) => {
        if (line > lines.length) return { error: `그날 일지는 ${lines.length}줄이에요. 줄 번호를 다시 확인해 주세요` };
        const old = plain(lines[line - 1]), pre = (old.match(BULLET_RE) || [''])[0], t = String(text).trim();
        const next = lines.slice(); next[line - 1] = BULLET_RE.test(t) ? t : (pre || '• ') + t.replace(/^\s+/, '');
        return { lines: next };
      });
      return r.error ? fail(r.error) : out(`[${j.name}] ${date} ${line}번째 줄을 고쳤어요.\n${r.text}`);
    });

    server.registerTool('diary_delete_entry', {
      title: '일정 지우기', description: '그날 일지의 한 줄을 지워요. 줄 번호는 diary_get_days 결과의 [번호]예요. (앱의 수정 기록에 지우기 전 내용이 남아요)',
      inputSchema: { date: z.string(), line: z.number().int().min(1).describe('지울 줄 번호'), journal: jArg },
      annotations: { destructiveHint: true },
    }, async ({ date, line, journal }) => {
      if (!isoOk(date)) return fail('날짜는 YYYY-MM-DD 모양으로 넘겨 주세요');
      const { sp, list } = await ctx(), j = pickJournal(list, journal); if (!j) return fail(`'${journal}' 일지를 찾지 못했어요`);
      const g = writeGuard(sp, j); if (g) return fail(g);
      let gone = '';
      const r = await editLog(user, j, date, (lines) => {
        if (line > lines.length) return { error: `그날 일지는 ${lines.length}줄이에요. 줄 번호를 다시 확인해 주세요` };
        gone = plain(lines[line - 1]); return { lines: lines.filter((_, i) => i !== line - 1) };
      });
      return r.error ? fail(r.error) : out(`[${j.name}] ${date}에서 "${gone.trim()}" 줄을 지웠어요.\n${r.text}`);
    });
    return server;
  }

  // ── HTTP: OAuth(발견 문서·등록·허락·토큰) + MCP
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }), express.urlencoded({ extended: false })); // Cloud Functions가 이미 읽어 둔 본문이면 그대로 둬요
  const base = (req) => `https://${req.get('x-forwarded-host') || req.get('host')}`;
  const cors = (res) => { res.set('Access-Control-Allow-Origin', SITE_ORIGIN); res.set('Access-Control-Allow-Headers', 'Content-Type'); res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.set('Vary', 'Origin'); };
  const oerr = (res, code, error, desc) => res.status(code).json({ error, error_description: desc });

  // connect.html(일지 사이트)이 부르는 곳: 요청 정보 보기(op=req) · 로그인 마치기(op=complete) · 거절(op=deny)
  app.use(async (req, res, next) => {
    const op = req.query.op; if (!op) return next();
    cors(res); if (req.method === 'OPTIONS') return res.status(204).end();
    try {
      const id = String(req.query.req || (req.body && req.body.req) || ''), ref = db.doc(`mcpReqs/${sha(id)}`), s = id ? await ref.get() : null;
      const r = s && s.exists ? s.data() : null;
      if (!r || r.exp < Date.now()) return res.status(400).json({ error: '연결 요청이 없거나 시간이 지났어요. Claude에서 연결을 다시 눌러 주세요' });
      const back = (params) => { const u = new URL(r.redirect_uri); Object.entries(params).forEach(([k, v]) => v != null && u.searchParams.set(k, v)); if (r.state != null) u.searchParams.set('state', r.state); return u.href; };
      if (op === 'req') return res.json({ client: r.client_name || 'Claude', ok: true });
      if (op === 'deny') { await ref.delete(); return res.json({ redirect: back({ error: 'access_denied' }) }); }
      if (op === 'complete' && req.method === 'POST') {
        const tk = await google.verifyIdToken({ idToken: String(req.body.credential || ''), audience: GOOGLE_CLIENT_ID }).catch(() => null);
        const p = tk && tk.getPayload(); if (!p || !p.email || !p.email_verified) return res.status(401).json({ error: 'Google 로그인을 확인하지 못했어요' });
        const fu = await getAuth().getUserByEmail(p.email).catch(() => null);
        if (!fu) return res.status(403).json({ error: '먼저 생활일지에 이 계정으로 한 번 로그인해 주세요' });
        if (!(await allowed(fu.uid, p.email))) return res.status(403).json({ error: '이 계정은 아직 생활일지 버디를 쓸 수 없어요(제작자 전용)' });
        const code = rand(); await db.doc(`mcpCodes/${sha(code)}`).set({ client_id: r.client_id, redirect_uri: r.redirect_uri, challenge: r.challenge, uid: fu.uid, email: p.email, resource: r.resource || '', exp: Date.now() + CODE_TTL });
        await ref.delete();
        return res.json({ redirect: back({ code }) });
      }
      return res.status(400).json({ error: '알 수 없는 요청이에요' });
    } catch (e) { console.error('mcp op', e); return res.status(500).json({ error: '서버 오류: ' + (e.message || e) }); }
  });

  // 발견 문서 (RFC 9728 보호 자원 · RFC 8414 허락 서버)
  const prm = (req, res) => res.json({ resource: base(req) + '/mcp', authorization_servers: [base(req)], scopes_supported: ['diary'], bearer_methods_supported: ['header'], resource_name: '생활일지 버디' });
  app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], prm);
  const asm = (req, res) => { const b = base(req); res.json({ issuer: b, authorization_endpoint: b + '/authorize', token_endpoint: b + '/token', registration_endpoint: b + '/register', response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['diary'] }); };
  app.get(['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration'], asm);

  // 자동 등록(DCR, RFC 7591): Claude 앱·Claude Code의 돌아올 주소만 받아요
  app.post('/register', async (req, res) => {
    const b = req.body || {}, uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || !uris.every((u) => CALLBACKS.includes(u) || LOOPBACK.test(u))) return oerr(res, 400, 'invalid_redirect_uri', '허용되지 않은 돌아올 주소예요');
    const client_id = rand(18), doc = { client_id, client_name: String(b.client_name || 'Claude').slice(0, 80), redirect_uris: uris, at: Date.now() };
    await db.doc(`mcpClients/${client_id}`).set(doc);
    res.status(201).json({ ...doc, client_id_issued_at: Math.floor(doc.at / 1000), token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
  });

  // 허락 받기: 요청을 잠깐 저장하고 일지 사이트의 연결 페이지(Google 로그인)로 보내요
  app.get('/authorize', async (req, res) => {
    const q = req.query, c = q.client_id ? await db.doc(`mcpClients/${String(q.client_id)}`).get() : null;
    if (!c || !c.exists) return res.status(400).send('등록되지 않은 연결이에요. Claude에서 커넥터를 다시 추가해 주세요.');
    const cl = c.data(), ru = String(q.redirect_uri || '');
    const okRu = cl.redirect_uris.includes(ru) || (LOOPBACK.test(ru) && cl.redirect_uris.some((u) => LOOPBACK.test(u)));
    if (!okRu) return res.status(400).send('돌아올 주소가 맞지 않아요.');
    const back = (e) => { const u = new URL(ru); u.searchParams.set('error', e); if (q.state) u.searchParams.set('state', String(q.state)); return res.redirect(u.href); };
    if (q.response_type !== 'code') return back('unsupported_response_type');
    if (!q.code_challenge || q.code_challenge_method !== 'S256') return back('invalid_request');
    const id = rand();
    await db.doc(`mcpReqs/${sha(id)}`).set({ client_id: cl.client_id, client_name: cl.client_name, redirect_uri: ru, state: q.state != null ? String(q.state) : null, challenge: String(q.code_challenge), resource: String(q.resource || ''), exp: Date.now() + REQ_TTL });
    const api = 'https://asia-northeast3-life-diary-1c3b8.cloudfunctions.net/diaryMcp';
    res.redirect(`${SITE}connect.html?req=${encodeURIComponent(id)}&api=${encodeURIComponent(api)}`);
  });

  // 토큰: 허락 코드 → 접근 토큰(1시간) + 갱신 토큰(60일, 쓸 때마다 새로 바꿔요)
  async function issue(res, g) {
    const access = rand(), refresh = rand(), now = Date.now();
    await Promise.all([
      db.doc(`mcpTokens/${sha(access)}`).set({ kind: 'access', uid: g.uid, email: g.email, client_id: g.client_id, exp: now + ACCESS_TTL }),
      db.doc(`mcpTokens/${sha(refresh)}`).set({ kind: 'refresh', uid: g.uid, email: g.email, client_id: g.client_id, exp: now + REFRESH_TTL }),
    ]);
    res.set('Cache-Control', 'no-store').json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: 'diary' });
  }
  app.post('/token', async (req, res) => {
    const b = req.body || {};
    if (b.grant_type === 'authorization_code') {
      const ref = db.doc(`mcpCodes/${sha(b.code || '')}`), s = await ref.get(); const c = s.exists ? s.data() : null;
      if (c) await ref.delete(); // 한 번만 쓸 수 있어요
      if (!c || c.exp < Date.now() || c.client_id !== b.client_id || c.redirect_uri !== b.redirect_uri) return oerr(res, 400, 'invalid_grant', '허락 코드가 맞지 않거나 시간이 지났어요');
      if (!b.code_verifier || s256(b.code_verifier) !== c.challenge) return oerr(res, 400, 'invalid_grant', 'PKCE 확인 실패');
      return issue(res, c);
    }
    if (b.grant_type === 'refresh_token') {
      const ref = db.doc(`mcpTokens/${sha(b.refresh_token || '')}`), s = await ref.get(); const t = s.exists ? s.data() : null;
      if (!t || t.kind !== 'refresh' || t.exp < Date.now() || (b.client_id && t.client_id !== b.client_id)) return oerr(res, 400, 'invalid_grant', '다시 연결해 주세요');
      await ref.delete(); // 갱신 토큰 바꾸기(rotate)
      if (!(await allowed(t.uid, t.email))) return oerr(res, 400, 'invalid_grant', '이 계정은 더 이상 쓸 수 없어요');
      return issue(res, t);
    }
    return oerr(res, 400, 'unsupported_grant_type', '');
  });

  // MCP 본체: 접근 토큰 확인 → 요청마다 상태 없이(stateless) 처리
  app.all('/mcp', async (req, res) => {
    const m = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || ''), s = m ? await db.doc(`mcpTokens/${sha(m[1])}`).get() : null, t = s && s.exists ? s.data() : null;
    if (!t || t.kind !== 'access' || t.exp < Date.now()) {
      res.set('WWW-Authenticate', `Bearer resource_metadata="${base(req)}/.well-known/oauth-protected-resource", scope="diary"`);
      return res.status(401).json({ error: 'invalid_token' });
    }
    if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').json({ error: 'method_not_allowed' });
    try {
      const server = buildServer({ uid: t.uid, email: t.email });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) { console.error('mcp', e); if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: '서버 오류' }, id: null }); }
  });
  return app;
};
