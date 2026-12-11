// 웹앱에서만 쓰는 화면: 공유(초대), 내 이름, 로그아웃 — Claude 아티팩트 전용 메뉴는 숨겨요
import {
  doc, getDoc, onSnapshot, updateDoc, setDoc, addDoc, deleteDoc, collection, arrayUnion, arrayRemove, deleteField, FieldPath, query, orderBy, limit, getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const W = window.__web, { fs, U, SID } = W;
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ROLE = { owner: '주인', edit: '함께 쓰기', view: '보기만' };
let space = W.SPACE;
// 메뉴 순서·이름: 제작자가 정한 것을 모든 일지가 같이 써요(config/menu — 로그인한 누구나 읽고, 제작자만 써요)
window.__menuGlobal = { sub: (cb) => onSnapshot(doc(fs, 'config/menu'), (sn) => cb(sn.exists() ? sn.data() : null), () => cb(undefined)), set: (x) => setDoc(doc(fs, 'config/menu'), x) };
try { if (window.__menuGlobalReady) window.__menuGlobalReady(); } catch (e) {}
const isOwner = () => space.owner === U.uid && W.as !== 'sharer'; // 제작자의 '공유자 화면 미리보기' 중엔 주인이 아닌 것처럼

// ── 아티팩트에서만 되던 메뉴(서식 업데이트 메일, 기능 확인)는 감춰요 — 휴대폰 알림·PDF 백업 메일은 웹앱용으로 바꿔 끼워요(아래)
const st = document.createElement('style');
st.textContent = `#mCheck { display: none !important; }
.wrow { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--line, #e3e7ee); }
.wrow:last-child { border-bottom: 0; }
.wrow .wm { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
.wrow select, .wadd select { font: inherit; font-size: 13px; height: 34px; padding: 0 8px; border-radius: 10px; border: 1px solid var(--k9fb2d4, #c9d3e6); background: transparent; color: inherit; }
.wrow .wx { flex: none; font: inherit; font-size: 13px; height: 34px; padding: 0 12px; border-radius: 17px; border: 1px solid var(--k9fb2d4, #c9d3e6); background: transparent; color: inherit; cursor: pointer; }
.wadd { display: flex; gap: 6px; margin-top: 10px; }
.wadd input { flex: 1 1 auto; min-width: 0; }
.wtag { font-size: 12px; opacity: .75; flex: none; }
.mrowbtn[hidden], #menu [hidden] { display: none !important; } /* 숨긴 메뉴 단추(주인 전용 등)는 단추 모양 설정보다 앞서 숨겨요 */
.modal .sheet:has(> .wclose) { position: relative; }
.modal .sheet > .wclose { position: absolute; top: 12px; right: 12px; width: 34px; height: 34px; border-radius: 50%; border: 0; background: transparent; color: var(--mute, #6b7385); font-size: 18px; line-height: 34px; padding: 0; cursor: pointer; }
.modal .sheet > .wclose:active { background: var(--line, #e3e7ee); }
.modal .sheet:has(> .wclose) > h2 { padding-right: 36px; }
.wst { font-size: 13px; line-height: 1.5; margin-top: 8px; padding: 6px 10px; border-radius: 10px; background: var(--blue-l, #e8f0fe); color: var(--blue-d, #174ea6); }
.wst:empty { display: none; } .wst.bad { background: #fde3e3; color: #b3261e; }`;
document.head.appendChild(st);

// ── 새 창(모달) 두 개: 공유, 내 이름
document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wShareModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>공유</h2>
  <p class="note" id="wShareNote"></p>
  <div id="wMembers"></div>
  <div class="wsh-in" id="wAdd"><input id="wEmail" type="email" inputmode="email" placeholder="초대할 Google 메일" autocomplete="off">
    <select id="wRole" aria-label="권한"><option value="edit">함께 쓰기</option><option value="view">보기만</option></select><button type="button" class="wsh-add" id="wShareGo">초대</button></div>
  <div class="actions"><button class="ghost" id="wShareNo">닫기</button></div><div class="msg" id="wShareMsg"></div></div></div>
<div class="modal" id="wNameModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>내 이름</h2>
  <p class="note">일지에서 '마지막 저장', 수정 기록 등에 보이는 이름이에요.</p>
  <div class="field"><label for="wName">이름</label><input class="tin" id="wName" maxlength="20" autocomplete="off"></div>
  <div class="actions"><button class="ghost" id="wNameNo">닫기</button><button class="go" id="wNameGo">저장</button></div><div class="msg" id="wNameMsg"></div></div></div>`);
const open = (id) => $(id).classList.add('on'), close = (id) => $(id).classList.remove('on');
const closeMenu = () => { const m = $('menu'); if (m) m.classList.remove('on'); document.body.classList.remove('menuon'); const b = $('menuBtn'); if (b) b.setAttribute('aria-expanded', 'false'); };

// ── 공유: 초대한 메일만 일지를 볼 수 있어요(보안 규칙이 서버에서 막아요)
function drawMembers() {
  const roles = space.roles || {}, own = isOwner();
  $('wShareNote').textContent = own ? '초대한 Google 메일만 이 일지를 열 수 있어요. 초대하면 그 메일로 들어오는 주소와 방법이 담긴 초대 메일이 가요(Google 계정으로 로그인해요).' : '이 일지를 함께 보는 사람이에요. 초대와 권한은 일지 주인만 바꿀 수 있어요.';
  $('wAdd').hidden = !own;
  const list = (space.members || []).slice().sort((a, b) => (roles[a] === 'owner' ? -1 : roles[b] === 'owner' ? 1 : a.localeCompare(b)));
  $('wMembers').innerHTML = list.map((m) => {
    const r = roles[m] || 'view', me = m === U.email, nm = shNames[m] || '';
    const ctl = r === 'owner' || !own ? `<span class="wsh-tag${r === 'owner' ? ' own' : ''}">${ROLE[r] || r}</span>` :
      `<span class="c"><select data-m="${esc(m)}" aria-label="권한"><option value="edit"${r === 'edit' ? ' selected' : ''}>함께 쓰기</option><option value="view"${r === 'view' ? ' selected' : ''}>보기만</option></select><button data-mail="${esc(m)}" type="button" title="초대 메일 다시 보내기">✉ 메일</button><button data-x="${esc(m)}" type="button">빼기</button></span>`;
    return `<div class="wsh-row${r === 'owner' || !own ? '' : ' ctl'}"><span class="m">${nm ? `<b>${esc(nm)}${me ? ' <i>나</i>' : ''}</b>${esc(m)}` : `<b class="e">${esc(m)}${me ? ' <i>나</i>' : ''}</b>`}</span>${ctl}</div>`;
  }).join('');
}
// 공유 창의 이름: 각자 일지에서 정한 이름(프로필)을 메일 옆에 보여 줘요(아직 들어오지 않은 분은 메일만)
let shNames = {};
async function loadShNames() {
  try { const q = await getDocs(collection(fs, `spaces/${SID}/profiles`)); const o = {}; q.docs.forEach((d) => { const x = d.data(); if (x.email && x.name) o[String(x.email).toLowerCase()] = x.name; }); shNames = o; if ($('wShareModal').classList.contains('on')) drawMembers(); } catch (e) {}
}
{ const st = document.createElement('style'); st.textContent = `
#wShareModal .wsh-row { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 6px; padding: 10px 2px; border-bottom: 1px solid var(--line, #e3e7ee); }
#wShareModal .wsh-row.ctl .m { flex-basis: 100%; }
#wShareModal .wsh-row .c { display: flex; gap: 6px; }
#wShareModal .wsh-row .m { flex: 1 1 0; min-width: 0; word-break: break-all; font-size: 13px; color: var(--mute, #6b7385); line-height: 1.4; }
#wShareModal .wsh-row .m b { display: block; font-size: 15px; color: var(--ink, #1f2329); }
#wShareModal .wsh-row .m b.e { font-size: 14.5px; font-weight: 600; }
#wShareModal .wsh-row .m i { font-style: normal; font-size: 11px; font-weight: 700; color: var(--blue, #1f5bc4); background: var(--blue-l, #e8f0fe); border-radius: 8px; padding: 1px 6px; margin-left: 4px; vertical-align: 1px; }
#wShareModal .wsh-row button, #wShareModal .wsh-row select { border: 1px solid var(--line, #d9e1ee); background: var(--kf3f6fb, #f3f6fb); color: var(--ink, #1f2329); border-radius: 999px; padding: 5px 12px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; height: 32px; }
#wShareModal .wsh-row select { padding: 0 8px; background: var(--kffffff, #fff); }
#wShareModal .wsh-row button[data-mail] { color: var(--blue, #1f5bc4); background: var(--blue-l, #e8f0fe); border-color: transparent; }
#wShareModal .wsh-row button[data-x] { color: #d93025; background: transparent; }
#wShareModal .wsh-tag { font-size: 12.5px; font-weight: 700; color: var(--mute, #6b7385); background: var(--kf3f6fb, #f3f6fb); border-radius: 999px; padding: 4px 11px; }
#wShareModal .wsh-tag.own { color: var(--blue, #1f5bc4); background: var(--blue-l, #e8f0fe); }
#wShareModal .wsh-in { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 12px; }
#wShareModal .wsh-in[hidden] { display: none; }
#wShareModal .wsh-in input { flex: 1 1 100%; min-width: 0; height: 42px; border: 1px solid var(--line, #d9e1ee); border-radius: 12px; padding: 0 14px; font: inherit; font-size: 15px; background: var(--kffffff, #fff); color: inherit; }
#wShareModal .wsh-in input:focus { outline: none; border-color: var(--blue, #1f5bc4); box-shadow: 0 0 0 3px var(--blue-l, #e8f0fe); }
#wShareModal .wsh-in select { flex: 1 1 auto; height: 42px; border: 1px solid var(--line, #d9e1ee); border-radius: 12px; padding: 0 8px; font: inherit; font-size: 14px; background: var(--kffffff, #fff); color: inherit; }
#wShareModal .wsh-add { height: 42px; padding: 0 18px; border: 0; border-radius: 12px; background: var(--blue, #1f5bc4); color: #fff; font: inherit; font-weight: 700; font-size: 15px; cursor: pointer; }
#wShareModal .wsh-row button:active, #wShareModal .wsh-add:active { filter: brightness(.94); }`; document.head.appendChild(st); }
// 알림·PDF 창에서는 결과 글을 누른 단추 바로 옆(그 칸 안)에 보여 줘요 — 맨 아래까지 내려 보지 않아도 되게
let lastBtn = null;
const say = (id, t, bad) => {
  const m = $(id); m.textContent = t || ''; m.classList.toggle('err', !!bad);
  const md = m.closest('#wNotiModal, #wPdfModal'); if (!md) return;
  m.hidden = true;
  md.querySelectorAll('.wst').forEach((x) => { x.textContent = ''; });
  const b = lastBtn && md.contains(lastBtn) ? lastBtn : null; if (!b || !t) return;
  const box = b.closest('.aubox'); if (!box) { m.hidden = false; return; }
  let w = box.querySelector('.wst'); if (!w) { w = document.createElement('div'); w.className = 'wst'; box.appendChild(w); }
  w.textContent = t; w.classList.toggle('bad', !!bad);
};
document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('#wNotiModal button, #wPdfModal button'); if (b) lastBtn = b; }, true);
const ref = () => doc(fs, 'spaces', SID);
onSnapshot(ref(), (s) => { if (s.exists()) { space = { id: s.id, ...s.data() }; W.SPACE = space; ftKick(); if ($('wShareModal').classList.contains('on')) drawMembers(); } }, () => {});
$('wMembers').addEventListener('change', async (e) => {
  const m = e.target.dataset.m; if (!m) return;
  try { await updateDoc(ref(), new FieldPath('roles', m), e.target.value); say('wShareMsg', '바꿨어요. 다음에 열 때부터 적용돼요.'); } catch (er) { say('wShareMsg', '바꾸지 못했어요: ' + (er.code || er.message), true); }
});
$('wMembers').addEventListener('click', async (e) => {
  const bt = e.target.closest && e.target.closest('button'); if (!bt) return;
  const mm = bt.dataset.mail; if (mm) { say('wShareMsg', '초대 메일을 다시 보내는 중…'); job('invite', { sid: SID, to: mm }, 'wShareMsg'); return; }
  const m = bt.dataset.x; if (!m) return;
  try { await updateDoc(ref(), 'members', arrayRemove(m), new FieldPath('roles', m), deleteField()); say('wShareMsg', `${m} 님을 뺐어요.`); } catch (er) { say('wShareMsg', '빼지 못했어요: ' + (er.code || er.message), true); }
});
$('wShareGo').addEventListener('click', async () => {
  const m = $('wEmail').value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) { say('wShareMsg', 'Google 메일 주소를 정확히 적어 주세요.', true); return; }
  if ((space.members || []).includes(m)) { say('wShareMsg', '이미 초대한 메일이에요.', true); return; }
  try { await updateDoc(ref(), 'members', arrayUnion(m), new FieldPath('roles', m), $('wRole').value); $('wEmail').value = ''; say('wShareMsg', `${m} 님을 초대했어요. 초대 메일을 보내는 중…`); setTimeout(() => job('invite', { sid: SID, to: m }, 'wShareMsg'), 600); } // 명단이 서버에 들어간 뒤 메일
  catch (er) { say('wShareMsg', '초대하지 못했어요: ' + (er.code || er.message), true); }
});
$('wShareNo').addEventListener('click', () => close('wShareModal'));
// 원래 '공유' 단추(Claude 공유·서식 파일)는 새 공유 창으로 바꿔 끼워요
const sh = $('mShare'); if (sh) { const n = sh.cloneNode(true); sh.replaceWith(n); n.addEventListener('click', () => { closeMenu(); say('wShareMsg', ''); drawMembers(); open('wShareModal'); loadShNames(); }); }

// ── 내 이름
$('wNameNo').addEventListener('click', () => close('wNameModal'));
$('wNameGo').addEventListener('click', async () => {
  const n = $('wName').value.trim(); if (!n) { say('wNameMsg', '이름을 적어 주세요.', true); return; }
  try { await setDoc(doc(fs, `spaces/${SID}/profiles/${U.uid}`), { name: n, email: U.email, set: true }, { merge: true }); W.profCache[U.uid] = { name: n, email: U.email }; say('wNameMsg', '저장했어요.'); setTimeout(() => close('wNameModal'), 600); }
  catch (er) { say('wNameMsg', '저장하지 못했어요: ' + (er.code || er.message), true); }
});

// ── 메뉴 맨 아래: 내 이름, 로그아웃
const menu = $('menu'), anchor = $('mCatAdd');
if (menu && anchor) {
  anchor.insertAdjacentHTML('beforebegin', `<div id="wAcct" style="margin-top:8px;border-top:1px solid var(--line,#e3e7ee);padding-top:6px">
    <button class="mrowbtn" id="wNameBtn" type="button"><span>내 이름</span><span class="mval" id="wNameVal"></span><span class="chev">›</span></button>
    <button class="mrowbtn" id="wOutBtn" type="button"><span>로그아웃</span><span class="mval">${esc(U.email)}</span><span class="chev">›</span></button></div>`);
  // 이 아래 메뉴들도 일지의 '메뉴 순서·이름 편집'을 따르게 메뉴 목록 안으로 옮겨요(나중에 붙는 항목도 그때마다)
  { const acct = $('wAcct'); let tm = 0;
    const adopt = () => { const bs = [...acct.querySelectorAll(':scope > .mrowbtn')]; if (bs.length && window.__menuAdopt && !window.__menuAdopt(bs)) { tm = setTimeout(adopt, 1500); return; } acct.hidden = !acct.querySelector('.mrowbtn'); };
    new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(adopt, 0); }).observe(acct, { childList: true }); setTimeout(adopt, 0); }
  const showName = () => { const p = W.profCache[U.uid]; $('wNameVal').textContent = (p && p.name) || U.displayName || ''; };
  showName();
  // 내 이름은 일지에 정해 둔 이름(프로필)을 먼저 써요 — 아직 안 불러왔으면 Google 계정 이름이 잠깐 보이던 문제
  getDoc(doc(fs, `spaces/${SID}/profiles/${U.uid}`)).then((x) => { if (x.exists() && x.data().name) { W.profCache[U.uid] = { ...(W.profCache[U.uid] || {}), ...x.data() }; showName(); } }).catch(() => {});
  $('wNameBtn').addEventListener('click', () => { closeMenu(); const p = W.profCache[U.uid]; $('wName').value = (p && p.name) || U.displayName || ''; say('wNameMsg', ''); open('wNameModal'); setTimeout(showName, 1500); });
  $('wOutBtn').addEventListener('click', () => { closeMenu(); window.__logout(); });
}

// ── 휴대폰 알림(4단계): 이 기기에서 알림 받기, 수정 알림, 오늘 일정 알림 — 서버(Cloud Functions)가 보내요
const CREATOR = !!W.creator;
const crTag = () => '<em class="otag">노현우님 전용</em>';
const st2 = document.createElement('style');
st2.textContent = `.wapn { margin-top: 8px; font-size: 12.5px; color: var(--mute, #6b7385); line-height: 1.6; } .wapn summary { cursor: pointer; font-weight: 700; color: var(--blue, #1f5bc4); list-style: none; } .wapn summary::-webkit-details-marker { display: none; } .wapn summary::before { content: '▸ '; } .wapn[open] summary::before { content: '▾ '; } .wapn p { margin: 6px 0 0; } .wapn b { color: var(--ink, #1f2329); }
#wNotiModal .aubox .aur, #wPdfModal .aubox .aur { margin-top: 6px; }
#wNotiModal .aur input[type=time], #wPdfModal .aur input[type=time], #wPdfModal .aur select { font: inherit; font-size: 14px; height: 34px; padding: 0 8px; border-radius: 10px; border: 1px solid var(--k9fb2d4, #c9d3e6); background: transparent; color: inherit; }
#wNotiModal .aur .autest, #wPdfModal .aur .autest { margin-left: 0; }
#wMornList .wmj { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid var(--line, #e3e7ee); }
#wMornList .wmj:first-child { border-top: 0; }
#wMornList .wmj .n { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: 14px; }
#wMornList .wmj input[type=time] { font: inherit; font-size: 14px; height: 32px; padding: 0 6px; border-radius: 10px; border: 1px solid var(--k9fb2d4, #c9d3e6); background: transparent; color: inherit; }
#wMornList .wmj input[type=time]:disabled { opacity: .4; }
#wPdfModal .aur input.tin { flex: 1 1 100%; }
#wPdfModal select[hidden] { display: none; }
.wstat { font-size: 12.5px; margin: 4px 0 2px; color: var(--mute, #6b7385); line-height: 1.5; }
.wstat.ok { color: var(--blue, #1f5bc4); font-weight: 600; } .wstat.bad { color: #d93025; }
.wro { font-size: 13.5px; line-height: 1.7; } .wro b { font-weight: 600; }`;
document.head.appendChild(st2);
const sw = (id, label) => `<button class="mrowbtn ausw" id="${id}" type="button" role="switch" aria-label="${label}"><span class="sw"></span></button>`;
const setSw = (id, on) => { const b = $(id); b.classList.toggle('on', !!on); b.setAttribute('aria-checked', String(!!on)); };
document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wNotiModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>휴대폰 알림</h2>
  <p class="note">알림은 이 일지를 연 휴대폰·컴퓨터로 와요. 알림을 받을 기기마다 한 번씩 '이 기기에서 알림 받기'를 켜 주세요.</p>
  <div class="aubox"><div class="auh"><b>이 기기에서 알림 받기</b>${sw('wDevSw', '이 기기에서 알림 받기')}</div>
    <p class="wstat" id="wDevNote"></p>
    <p class="wstat" id="wDevList"></p>
    <div class="aur"><button type="button" class="autest" id="wDevLocal" title="서버를 거치지 않고 이 휴대폰에 바로 알림을 띄워 봐요">이 기기에 바로 띄워 보기</button></div>
    <details class="wapn"><summary>알림이 안 오면 · 휴대폰 설정 확인</summary>
      <p><b>갤럭시는 Chrome으로 설치한 앱을 써 주세요.</b> 삼성 인터넷으로 설치한 앱은 알림이 휴대폰에 안 뜨는 경우가 있었어요(서버는 '보냈어요'로 나와도). 삼성 인터넷은 평소처럼 기본 브라우저로 두고, 하나찌만 Chrome으로 설치하면 돼요.<br>
        ① 삼성 인터넷으로 설치한 하나찌가 있으면 아이콘을 길게 눌러 <b>제거</b>(일지 내용은 그대로예요) → ② <b>Chrome</b>에서 일지 주소를 열고 오른쪽 위 <b>⋮ → '설치 및 바로가기 만들기' → '설치'</b> → ③ 새 앱에서 '이 기기에서 알림 받기'를 켜고 허용 → '이 기기에 바로 띄워 보기'로 확인.</p>
      <p><b>알림이 '차단됨'이면:</b> 설정 → 애플리케이션 → <b>하나찌</b>(또는 Chrome) → 알림 → <b>허용</b>(홈 화면의 하나찌 아이콘을 길게 눌러 ⓘ 앱 정보 → 알림으로도 갈 수 있어요).</p>
      <p><b>아이폰:</b> 설정 → 알림 → <b>하나찌</b> → 알림 허용.</p></details></div>
  <div class="aubox"><div class="auh"><b>수정 알림</b>${sw('wEditSw', '수정 알림')}</div>
    <p>다른 사람이 일지를 고치면 바로 알려 줘요(고친 사람이 칸을 빠져나갈 때). 내가 고친 건 알리지 않아요.</p>
    <div class="aur"><button type="button" class="autest" id="wEditTest">테스트</button></div></div>
  <div class="aubox"><div class="auh"><b>오늘 일정 알림</b></div>
    <p>정한 시각에 그날 일지에 적힌 일정을 알려 줘요(근무·아래 칸은 빼요). 일지마다 켜고 시각을 정해요 — <b>같은 시각</b>인 일지는 알림 하나로 같이 와요.</p>
    <div id="wMornList"></div>
    <div class="aur"><button type="button" class="go" id="wMornSave">저장</button><button type="button" class="autest" id="wMornTest">테스트</button></div>
    <p class="wstat" id="wMornLast"></p></div>
  <div class="aubox" id="wHolBox" hidden><div class="auh"><b>공휴일 채우기 ${crTag()}</b></div>
    <p>매일 새벽 공휴일 달력(Google '대한민국의 휴일')을 확인해서 올해·내년 공휴일을 모든 일지에 맞춰요. 새로 생긴 임시공휴일은 더하고, 바뀐 이름은 고치고, 빠진 날은 지워요(직접 넣은 날짜는 그대로). 지금 바로 한 번 맞출 수도 있어요.</p>
    <div class="aur"><button type="button" class="autest" id="wHolGo">지금 맞추기</button></div></div>
  <div class="actions"><button class="ghost" id="wNotiNo">닫기</button></div><div class="msg" id="wNotiMsg"></div></div></div>
<div class="modal" id="wPdfModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>PDF 백업 메일</h2>
  <p class="note">이 일지 전체(사진 포함)를 PDF로 만들어 메일로 보내요. 매월은 지난달까지, 매주·매일은 오늘까지 넣어요.</p>
  <div class="aubox" id="wPdfEdit"><div class="auh"><b>사용하기</b>${sw('wPdfSw', 'PDF 백업 메일 사용하기')}</div>
    <div class="aur"><input class="tin" id="wPdfMails" type="text" inputmode="email" placeholder="받는 메일 (여러 명은 쉼표로)" autocomplete="off"></div>
    <div class="aur"><select id="wPdfF" aria-label="주기"><option value="m">매월</option><option value="w">매주</option><option value="d">매일</option></select>
      <select id="wPdfDom" aria-label="날짜">${Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}일</option>`).join('')}<option value="L">말일</option></select>
      <select id="wPdfDow" aria-label="요일">${[...'일월화수목금토'].map((d, i) => `<option value="${i}">${d}요일</option>`).join('')}</select>
      <input type="time" id="wPdfAt" value="09:00" aria-label="보내는 시각"></div>
    <p class="wstat" id="wPdfLast"></p>
    <div class="aur"><button type="button" class="go" id="wPdfSave">저장</button><button type="button" class="autest" id="wPdfTest" title="지금 바로 한 번 보내 봐요">테스트</button></div></div>
  <div class="aubox" id="wPdfView" hidden><div class="wro" id="wPdfRo"></div></div>
  <div class="aubox" id="wMailBox" hidden><div class="auh"><b>메일 보내는 계정 ${crTag()}</b></div>
    <p>모든 일지의 PDF 메일은 이 Gmail로 보내요. Google 계정 → 보안 → 2단계 인증 → 맨 아래 '앱 비밀번호'에서 만든 16자리를 넣어 주세요. 저장한 비밀번호는 서버만 읽을 수 있어요(화면에서 다시 볼 수 없어요).</p>
    <div class="aur"><input class="tin" id="wMailUser" type="email" placeholder="보내는 Gmail 주소" autocomplete="off"></div>
    <div class="aur"><input class="tin" id="wMailPass" type="password" placeholder="앱 비밀번호 16자리" autocomplete="new-password"></div>
    <p class="wstat" id="wMailInfo"></p>
    <div class="aur"><button type="button" class="go" id="wMailSave">저장</button></div></div>
  <div class="actions"><button class="ghost" id="wPdfNo">닫기</button></div><div class="msg" id="wPdfMsg"></div></div></div>`);
$('wNotiNo').addEventListener('click', () => close('wNotiModal'));
$('wPdfNo').addEventListener('click', () => close('wPdfModal'));
// 원래 메뉴 단추(Claude 예약 작업용)를 새 창으로 바꿔 끼워요 — 같은 id라 메뉴 표시(소유자 표시 등)는 그대로
const swapBtn = (id, fn) => { const o = $(id); if (!o) return; const n = o.cloneNode(true); o.replaceWith(n); n.hidden = false; n.addEventListener('click', () => { closeMenu(); fn(); }); };

// 서버 작업 부탁: jobs에 문서를 만들고, 끝나면 결과 글을 보여 줘요
async function job(kind, extra, msgId) {
  const b0 = lastBtn, sayJ = (id, t, bad) => { const pv = lastBtn; lastBtn = b0; say(id, t, bad); lastBtn = pv; }; // 결과는 처음 누른 단추 옆에
  sayJ(msgId, '서버에 부탁하는 중…');
  try {
    const r = await addDoc(collection(fs, 'jobs'), { kind, by: U.uid, at: Date.now(), ...extra });
    sayJ(msgId, kind === 'pdf' ? 'PDF를 만들어 보내는 중… (1분쯤 걸려요)' : '보내는 중…');
    let un = () => {};
    const t = setTimeout(() => { un(); sayJ(msgId, '서버가 아직 대답하지 않아요. 서버 기능이 아직 켜지지 않았을 수 있어요.', true); }, 180000);
    un = onSnapshot(r, (s) => { const x = s.data(); if (!x || !x.status) return; clearTimeout(t); un(); sayJ(msgId, (x.status === 'done' ? '' : '실패: ') + (x.msg || ''), x.status !== 'done');
      // 이 기기 번호가 무효라고 나오면(사이트 파일을 지웠거나 브라우저가 번호를 바꿈) 바로 새 번호로 다시 등록해요
      if (/^test-/.test(kind) && /not-registered|NotRegistered/.test(x.msg || '') && devId() && 'Notification' in window && Notification.permission === 'granted') {
        registerDevice(false, true).then(() => sayJ(msgId, (x.msg || '') + ' → 이 기기를 새 번호로 다시 등록했어요. 테스트를 한 번 더 눌러 주세요.'), () => {});
      } }, () => {});
  } catch (er) { sayJ(msgId, '부탁하지 못했어요: ' + (er.code || er.message), true); }
}

// 이 기기 알림: 브라우저 푸시 등록 → private/{나}/devices/{기기}
const DKEY = 'diary.push.' + U.uid;
const devId = () => { try { return localStorage.getItem(DKEY) || ''; } catch (e) { return ''; } };
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let msgMod = null;
async function messaging() {
  if (!msgMod) msgMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js');
  if (!(await msgMod.isSupported())) return null;
  return msgMod.getMessaging(W.auth.app);
}
// 알림 등록은 시험판에서도 늘 원래 주소의 sw(/diary/)로 해요 — 시험판 sw로 따로 등록하면 둘이 번갈아 서로의 등록을 끊어 알림이 안 와요
async function pushReg() {
  const root = new URL(window.__WEBJS ? '../' : './', location.href);
  let reg = await navigator.serviceWorker.getRegistration(root.href);
  if (!reg || new URL(reg.scope).pathname !== root.pathname) reg = await navigator.serviceWorker.register(new URL('sw.js', root).href, { scope: root.pathname });
  for (let i = 0; i < 50 && !reg.active; i++) await new Promise((ok) => setTimeout(ok, 100));
  return reg;
}
async function hashOf(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join(''); }
// 오래 멈추는 단계는 시간이 지나면 어느 단계에서 멈췄는지 알려 줘요(전에는 '켜는 중…'에서 말없이 멈췄어요)
const within = (p, ms, code) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(code)), ms))]);
async function registerDevice(ask, fresh, step = () => {}) {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) throw new Error(isIOS && !standalone ? 'IOS' : 'NOSUP');
  if (ask && Notification.permission !== 'granted') {
    step('휴대폰이 알림 허용을 묻고 있으면 \'허용\'을 눌러 주세요(화면 아래쪽에 작게 뜰 수 있어요)…');
    const p = await within(Notification.requestPermission(), 60000, 'ASKWAIT'); if (p !== 'granted') throw new Error(p === 'denied' ? 'DENIED' : 'NOPERM');
  }
  if (Notification.permission !== 'granted') throw new Error('NOPERM');
  step('알림 연결을 준비하는 중…');
  const m = await within(messaging(), 20000, 'TOKWAIT'); if (!m) throw new Error(isIOS && !standalone ? 'IOS' : 'NOSUP');
  const reg = await within(pushReg(), 20000, 'SWWAIT');
  step('알림 등록 번호를 받는 중…');
  let token = await within(msgMod.getToken(m, { serviceWorkerRegistration: reg }), 30000, 'TOKWAIT');
  // 새 번호 받기: 브라우저가 이미 무효가 된 옛 번호를 그대로 내놓는 경우가 있어서, 켤 때·서버가 지운 뒤에는 옛 번호를 버리고 새로 받아요
  if (fresh) {
    try { await within(msgMod.deleteToken(m), 15000, 'TOKWAIT'); } catch (e) { console.warn('[push] deleteToken', e && (e.code || e.message)); }
    try { const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) {}
    token = await within(msgMod.getToken(m, { serviceWorkerRegistration: reg }), 30000, 'TOKWAIT');
  }
  if (!token) throw new Error('NOTOKEN');
  const id = await hashOf(token), old = devId();
  await setDoc(doc(fs, `private/${U.uid}/devices/${id}`), { token, at: Date.now(), ua: navigator.userAgent.slice(0, 160) });
  if (old && old !== id) deleteDoc(doc(fs, `private/${U.uid}/devices/${old}`)).catch(() => {});
  try { localStorage.setItem(DKEY, id); } catch (e) {}
}
const devErr = (e) => ({
  IOS: 'iPhone·iPad는 Safari에서 공유 버튼 → \'홈 화면에 추가\'를 한 뒤, 홈 화면의 하나찌 아이콘으로 열어야 알림을 받을 수 있어요(iOS 16.4 이상).',
  NOSUP: '이 브라우저는 알림을 지원하지 않아요. 휴대폰은 Chrome(안드로이드)이나 홈 화면에 추가한 앱으로 열어 주세요.',
  DENIED: '알림이 차단돼 있어요. 휴대폰 설정 → 애플리케이션 → 하나찌(또는 Chrome) → 알림을 \'허용\'으로 바꾸고, 브라우저의 사이트 알림도 허용으로 바꿔 주세요.',
  NOPERM: '알림 허용을 눌러야 받을 수 있어요.',
  NOTOKEN: '알림 등록 번호를 받지 못했어요. 잠시 뒤 다시 해 주세요.',
  ASKWAIT: '알림 허용 질문에 대답이 없어요. 브라우저가 묻지 않고 막고 있을 수 있어요. 주소창 왼쪽 자물쇠(또는 브라우저 설정 → 사이트 권한 → 알림)에서 이 사이트를 \'허용\'으로 바꾼 뒤 다시 켜 주세요.',
  SWWAIT: '빠르게 열기 기능이 준비되지 않았어요. 새로고침한 뒤 다시 켜 주세요.',
  TOKWAIT: '브라우저의 알림 서비스가 대답하지 않아요. 이 브라우저의 알림 기능이 막혀 있을 수 있어요. 브라우저를 완전히 닫았다 열거나, Chrome으로 열어 다시 켜 주세요.'
}[e && e.message] || ('알림을 켜지 못했어요: ' + ((e && (e.code || e.message)) || e)));
// 이 계정으로 알림을 받는 기기 목록(어느 기기·언제 등록했는지) — 알림이 안 올 때 옛 기기 번호인지 볼 수 있게
async function drawDevList() {
  const el = $('wDevList'); if (!el) return;
  try { const q = await getDocs(collection(fs, `private/${U.uid}/devices`)); const me = devId();
    el.textContent = q.size ? '알림 받는 기기: ' + q.docs.map((d) => { const x = d.data(), t = new Date(x.at || 0); return `${d.id === me ? '이 기기' : '다른 기기'}(${(x.ua && /Android/.test(x.ua) ? '안드로이드' : x.ua && /iPhone|iPad/.test(x.ua) ? '아이폰' : 'PC')} · ${t.getMonth() + 1}/${t.getDate()} 등록)`; }).join(', ') : '알림 받는 기기가 아직 없어요.';
  } catch (e) { el.textContent = ''; }
}
function drawDev() {
  const on = !!devId() && 'Notification' in window && Notification.permission === 'granted';
  setSw('wDevSw', on);
  const n = $('wDevNote');
  n.className = 'wstat' + (on ? ' ok' : '');
  n.textContent = on ? '이 기기에서 알림을 받고 있어요.' : (isIOS && !standalone) ? devErr({ message: 'IOS' }) : ('Notification' in window && Notification.permission === 'denied') ? devErr({ message: 'DENIED' }) : '켜면 이 기기로 아래 알림이 와요.';
}
$('wDevSw').addEventListener('click', async () => {
  const id = devId();
  if (id && $('wDevSw').classList.contains('on')) {
    // 서버 대답을 기다리지 않고 바로 꺼요(연결이 느리면 누른 게 반응 없는 것처럼 보였어요). 지우기는 뒤에서 계속돼요.
    try { localStorage.removeItem(DKEY); } catch (e) {}
    deleteDoc(doc(fs, `private/${U.uid}/devices/${id}`)).catch(() => {});
    drawDev(); setTimeout(drawDevList, 800); say('wNotiMsg', '이 기기 알림을 껐어요.'); return;
  }
  say('wNotiMsg', '알림을 켜는 중…');
  try { await registerDevice(true, true, (t) => say('wNotiMsg', t)); drawDev(); drawDevList(); say('wNotiMsg', '이 기기에서 알림을 받아요. 아래 \'테스트\'로 확인해 보세요. 테스트 알림이 안 뜨면 위 \'알림이 안 오면\'을 눌러 휴대폰 설정을 확인해 주세요.'); }
  catch (e) { console.warn('[push]', e); drawDev(); const n = $('wDevNote'); n.className = 'wstat bad'; n.textContent = devErr(e); say('wNotiMsg', ''); }
});
// 서버를 거치지 않고 이 기기에서 바로 알림 띄우기 — 이게 보이면 휴대폰 화면 설정은 정상, 안 보이면 휴대폰·브라우저 알림 설정 문제예요
$('wDevLocal').addEventListener('click', async () => {
  try {
    if (!('Notification' in window)) throw new Error('이 브라우저는 알림을 지원하지 않아요');
    if (Notification.permission !== 'granted') { const p = await Notification.requestPermission(); if (p !== 'granted') throw new Error('알림 허용이 꺼져 있어요(브라우저·휴대폰 설정에서 허용해 주세요)'); }
    const reg = await pushReg();
    await reg.showNotification('[하나찌] 이 기기 알림 확인', { body: '이 알림이 보이면 휴대폰 화면 쪽 설정은 정상이에요.', icon: new URL((window.__WEBJS ? '../' : './') + 'icon-192.png?v=face1', location.href).href, tag: 'local-test' });
    // 브라우저가 알림을 실제로 만들어 두었는지 확인: 있으면 휴대폰이 숨긴 것, 없으면 브라우저가 버린 것
    await new Promise((ok) => setTimeout(ok, 700));
    let n = -1; try { n = (await reg.getNotifications({ tag: 'local-test' })).length; } catch (e) {}
    const how = standalone ? '설치한 앱' : '브라우저 탭';
    say('wNotiMsg', n > 0 ? `이 기기에 바로 알림을 띄웠어요(${how} · 브라우저 확인: 알림 있음). 위쪽 알림창에 안 보이면 휴대폰이 숨긴 거예요.`
      : n === 0 ? `브라우저가 알림을 만들지 않았어요(${how} · 브라우저 확인: 알림 없음). 브라우저 안에서 막힌 거예요. 설치한 하나찌 앱을 지우고 브라우저 탭에서 다시 눌러 보세요.`
      : `이 기기에 바로 알림을 띄웠어요(${how}). 위쪽 알림창에 보이면 정상이에요.`);
  } catch (e) { say('wNotiMsg', '띄우지 못했어요: ' + (e.message || e), true); }
});
// 열 때마다 조용히 등록 번호를 새로 맞춰요(바뀌면 저장)
setTimeout(async () => {
  if (!(devId() && 'Notification' in window && Notification.permission === 'granted')) return;
  let gone = false; try { gone = !(await getDoc(doc(fs, `private/${U.uid}/devices/${devId()}`))).exists(); } catch (e) {}
  registerDevice(false, gone).catch(() => {}); // 서버가 무효 번호를 지웠으면 새 번호로
}, 4000);

// 수정 알림·오늘 일정 알림 설정: spaces/{id}/notify/{나}
let nset = {};
const nref = () => doc(fs, `spaces/${SID}/notify/${U.uid}`);
onSnapshot(nref(), (s) => { nset = s.exists() ? s.data() : {}; drawN(); }, () => {});
// 오늘 일정 알림은 일지마다: 생활일지는 mOn·mAt(예전 그대로), 다른 일지는 mJ {일지 id: 'HH:MM'}(켠 일지만). mAts = 켜진 시각들(서버가 그 시각에 찾아요)
let mJs = { life: '', sh: [], pv: [] };
const okT = (t) => /^\d\d:\d\d$/.test(t || '');
onSnapshot(doc(fs, `spaces/${SID}/meta/journal`), (s) => { mJs.life = (s.exists() && s.data().name) || ''; drawN(); }, () => {});
onSnapshot(doc(fs, `spaces/${SID}/meta/journals`), (s) => { mJs.sh = s.exists() && Array.isArray(s.data().list) ? s.data().list.filter(j => j && j.id) : []; drawN(); }, () => {});
onSnapshot(doc(fs, `private/${U.uid}/s_${SID}/journals`), (s) => { mJs.pv = s.exists() && Array.isArray(s.data().list) ? s.data().list.filter(j => j && j.id) : []; drawN(); }, () => {});
const mornRows = () => [{ id: 'life', name: mJs.life || '생활일지' }, ...mJs.sh.map(j => ({ id: j.id, name: j.name || '일지' })), ...mJs.pv.map(j => ({ id: j.id, name: (j.name || '일지') + ' (나만)' }))];
function drawMorn() {
  const box = $('wMornList'); if (!box || box.contains(document.activeElement)) return; // 고르는 중엔 다시 그리지 않아요
  const mJ = nset.mJ && typeof nset.mJ === 'object' ? nset.mJ : {}, defAt = okT(nset.mAt) ? nset.mAt : okT(nset.mAtSet) ? nset.mAtSet : '07:20';
  box.innerHTML = mornRows().map(j => { const on = j.id === 'life' ? nset.mOn === true : okT(mJ[j.id]), at = j.id === 'life' ? defAt : (okT(mJ[j.id]) ? mJ[j.id] : defAt);
    return `<div class="wmj" data-j="${esc(j.id)}"><span class="n">${esc(j.name)}</span><input type="time" value="${at}" aria-label="${esc(j.name)} 알림 시각"${on ? '' : ' disabled'}><button class="mrowbtn ausw${on ? ' on' : ''}" type="button" role="switch" aria-checked="${on}" aria-label="${esc(j.name)} 오늘 일정 알림"><span class="sw"></span></button></div>`; }).join('');
}
function drawN() {
  setSw('wEditSw', nset.on === true); drawMorn();
  // 서버가 남긴 마지막 아침 알림 결과
  const L = nset.mLast, el = $('wMornLast');
  if (el) { if (!L || !L.at) { el.textContent = ''; } else { const d = new Date(L.at), t = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    el.className = 'wstat' + (L.sent ? ' ok' : ' bad');
    el.textContent = `마지막 아침 알림: ${t} · ` + (L.sent ? `기기 ${L.devices}대 중 ${L.sent}대에 보냈어요. 휴대폰에 안 떴다면 휴대폰 설정에서 하나찌 알림이 허용인지 확인해 주세요.` : L.devices ? `보내지 못했어요(${(L.errs || []).join(' / ')}). '이 기기에서 알림 받기'를 껐다 켜 주세요.` : (L.errs && L.errs.length ? `보내지 못했어요(${L.errs[0]})` : `알림을 받을 기기가 없어요. 맨 위 '이 기기에서 알림 받기'를 켜 주세요.`)); } }
}
const myName = () => { const p = W.profCache[U.uid]; return (p && p.name) || U.displayName || ''; };
async function saveN(x, ok) { try { await setDoc(nref(), { ...x, name: myName(), updatedAt: Date.now() }, { merge: true }); say('wNotiMsg', ok); } catch (er) { say('wNotiMsg', '저장하지 못했어요: ' + (er.code || er.message), true); } }
const needDev = () => (devId() ? '' : ' 이 기기로 받으려면 맨 위 \'이 기기에서 알림 받기\'도 켜 주세요.');
$('wEditSw').addEventListener('click', () => { const on = !(nset.on === true); saveN({ on }, on ? '수정 알림을 켰어요.' + needDev() : '수정 알림을 껐어요.'); });
$('wMornList').addEventListener('click', (e) => { const b = e.target.closest('.ausw'); if (!b) return; const on = !b.classList.contains('on'); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.parentElement.querySelector('input').disabled = !on; });
const mornSave = () => {
  const mJ = {}, ats = new Set(); let mOn = false, mAt = '', life = '07:20';
  $('wMornList').querySelectorAll('.wmj').forEach(r => { const id = r.dataset.j, on = r.querySelector('.ausw').classList.contains('on'), t = okT(r.querySelector('input').value) ? r.querySelector('input').value : '07:20';
    if (id === 'life') { mOn = on; life = t; if (on) { mAt = t; ats.add(t); } } else if (on) { mJ[id] = t; ats.add(t); } });
  const names = mornRows().filter(j => j.id === 'life' ? mOn : mJ[j.id]).map(j => `${j.name.replace(' (나만)', '')} ${j.id === 'life' ? mAt : mJ[j.id]}`);
  saveN({ mOn, mAt, mAtSet: life, mJ, mAts: [...ats], mSent: '', mSentK: {} }, names.length ? `저장했어요: ${names.join(' · ')}에 오늘 일정을 알려 줘요(같은 시각은 알림 하나로).` + needDev() : '오늘 일정 알림을 모두 껐어요.');
};
$('wMornSave').addEventListener('click', mornSave);

$('wEditTest').addEventListener('click', () => job('test-edit', { sid: SID }, 'wNotiMsg'));
$('wMornTest').addEventListener('click', () => job('test-morning', { sid: SID }, 'wNotiMsg'));
$('wHolGo').addEventListener('click', () => job('holidays', {}, 'wNotiMsg'));
swapBtn('mNotiBtn', () => { say('wNotiMsg', ''); drawDev(); drawDevList(); drawN(); $('wHolBox').hidden = !CREATOR; open('wNotiModal'); });

// ── PDF 백업 메일: 설정은 일지 주인만, 함께 쓰는 사람은 보기만 (설정은 spaces/{id}.pdf)
const FREQ = (c) => (c.f === 'd' ? '매일' : c.f === 'w' ? `매주 ${'일월화수목금토'[+c.dow || 0]}요일` : `매월 ${c.dom === 'L' ? '말일' : (c.dom || 1) + '일'}`);
const MAIL1 = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function lastTxt() { const l = space.pdfLast; if (!l || !l.at) return ''; const d = new Date(l.at); return `마지막 발송: ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} · ${l.ok ? '보냄' : '실패'}${l.msg ? ' (' + l.msg + ')' : ''}`; }
function pdfVis() { const f = $('wPdfF').value; $('wPdfDom').hidden = f !== 'm'; $('wPdfDow').hidden = f !== 'w'; }
function drawPdfForm() {
  const c = space.pdf || {};
  setSw('wPdfSw', c.on === true);
  $('wPdfMails').value = (c.mails || []).join(', ');
  $('wPdfF').value = c.f || 'm'; $('wPdfDom').value = String(c.dom || 1); $('wPdfDow').value = String(c.dow || 0); $('wPdfAt').value = c.at || '09:00';
  pdfVis(); const l = $('wPdfLast'); l.textContent = lastTxt(); l.className = 'wstat' + (space.pdfLast && !space.pdfLast.ok ? ' bad' : '');
}
$('wPdfF').addEventListener('change', pdfVis);
$('wPdfSw').addEventListener('click', () => setSw('wPdfSw', !$('wPdfSw').classList.contains('on')));
function readPdf() {
  const mails = [...new Set($('wPdfMails').value.split(/[,;\s]+/).map((m) => m.trim().toLowerCase()).filter(Boolean))];
  const bad = mails.filter((m) => !MAIL1.test(m));
  if (bad.length) throw new Error(`메일 주소를 확인해 주세요: ${bad.join(', ')}`);
  const on = $('wPdfSw').classList.contains('on');
  if (on && !mails.length) throw new Error('받는 메일을 적어 주세요.');
  const at = /^\d\d:\d\d$/.test($('wPdfAt').value) ? $('wPdfAt').value : '09:00';
  return { on, mails: mails.slice(0, 10), f: $('wPdfF').value, dom: $('wPdfDom').value === 'L' ? 'L' : +$('wPdfDom').value, dow: +$('wPdfDow').value, at };
}
async function savePdf() { const c = readPdf(); await updateDoc(ref(), 'pdf', c, 'pdfAt', c.on ? c.at : ''); return c; }
const errTxt = (er) => (er.code ? '저장하지 못했어요: ' + er.code : er.message);
$('wPdfSave').addEventListener('click', async () => {
  try { const c = await savePdf(); say('wPdfMsg', c.on ? `저장했어요: ${FREQ(c)} ${c.at}에 ${c.mails.length}명에게 보내요.` : '저장했어요(꺼 둠).'); }
  catch (er) { say('wPdfMsg', errTxt(er), true); }
});
$('wPdfTest').addEventListener('click', async () => {
  try { const c = await savePdf(); if (!c.mails.length) throw new Error('받는 메일을 적어 주세요.'); } catch (er) { say('wPdfMsg', errTxt(er), true); return; }
  job('pdf', { sid: SID, test: true }, 'wPdfMsg');
});
function drawPdfView() {
  const c = space.pdf || {};
  $('wPdfRo').innerHTML = c.on ? `<div><b>받는 사람</b> · ${esc((c.mails || []).join(', '))}</div><div><b>보내는 때</b> · ${FREQ(c)} ${esc(c.at || '09:00')}</div><div class="wstat">${esc(lastTxt())}</div><div class="wstat">설정은 이 일지의 주인만 바꿀 수 있어요.</div>` : '<div>지금은 꺼져 있어요. 설정은 이 일지의 주인만 바꿀 수 있어요.</div>';
}
// 메일 보내는 계정(제작자): 비밀번호는 secret/mail(아무도 못 읽음), 주소·저장 시각은 config/mailinfo
async function drawMail() {
  try {
    const s = await getDoc(doc(fs, 'config', 'mailinfo')), x = s.exists() ? s.data() : null;
    $('wMailInfo').className = 'wstat' + (x ? ' ok' : ' bad');
    $('wMailInfo').textContent = x ? `설정됨: ${x.user} (${new Date(x.at).toLocaleDateString('ko-KR')})` : '아직 설정되지 않았어요. 설정해야 PDF 메일이 나가요.';
    if (x && !$('wMailUser').value) $('wMailUser').value = x.user;
  } catch (e) {}
}
$('wMailSave').addEventListener('click', async () => {
  const user = $('wMailUser').value.trim().toLowerCase(), pass = $('wMailPass').value.replace(/\s+/g, '');
  if (!MAIL1.test(user)) { say('wPdfMsg', 'Gmail 주소를 적어 주세요.', true); return; }
  if (!/^[a-z]{16}$/i.test(pass)) { say('wPdfMsg', '앱 비밀번호 16자리(영문)를 적어 주세요.', true); return; }
  try { await setDoc(doc(fs, 'secret', 'mail'), { user, pass, at: Date.now() }); await setDoc(doc(fs, 'config', 'mailinfo'), { user, at: Date.now() }); $('wMailPass').value = ''; say('wPdfMsg', '보내는 계정을 저장했어요. \'테스트\'로 확인해 보세요.'); drawMail(); }
  catch (er) { say('wPdfMsg', '저장하지 못했어요: ' + (er.code || er.message), true); }
});
swapBtn('mPdf', () => {
  say('wPdfMsg', '');
  const own = isOwner();
  $('wPdfEdit').hidden = !own; $('wPdfView').hidden = own; $('wMailBox').hidden = !CREATOR;
  if (own) drawPdfForm(); else drawPdfView();
  if (CREATOR) drawMail();
  open('wPdfModal');
});

// 창 오른쪽 위 ✕: 그 창 닫기
document.addEventListener('click', (e) => { const x = e.target.closest && e.target.closest('.sheet > .wclose'); if (!x) return; const md = x.closest('.modal'); if (!md) return;
  // 일지 원래 창: 그 창의 '닫기'·'취소' 단추를 대신 눌러 줘요(닫을 때 하는 정리가 그대로 되게)
  if (x.dataset.auto) { const c = [...md.querySelectorAll('.sheet button')].reverse().find((b) => b !== x && !b.hidden && b.offsetParent !== null && /^(닫기|취소|나중에)$/.test(b.textContent.trim())); if (c) { c.click(); return; } }
  md.classList.remove('on'); });
// 일지 원래 창들에도 오른쪽 위 ✕ 닫기 단추를 붙여요(이미 닫기 단추가 위에 있는 창은 빼고)
const addX = () => document.querySelectorAll('.modal:not(.viewer) > .sheet').forEach((sh) => {
  if (sh.querySelector(':scope > .wclose, .gx') || sh.closest('#confirmModal, #alertModal')) return;
  const b = document.createElement('button'); b.className = 'wclose'; b.type = 'button'; b.dataset.auto = '1'; b.setAttribute('aria-label', '닫기'); b.textContent = '✕'; sh.prepend(b);
});
addX(); setTimeout(addX, 3000);

// ── 업데이트 내역: 메뉴 '업데이트 내역'에서 언제 무엇이 바뀌었는지 보고, 새 버전이면 들어올 때 한 번 '새로 바뀐 점'을 띄워요
const APP_SRC = [...document.scripts].map((s) => s.textContent).find((t) => /const RELEASES = \[\{"d"/.test(t)) || '';
let REL = []; try { REL = JSON.parse((APP_SRC.match(/const RELEASES = (\[\{"d"[^\n]*\]);/) || [])[1] || '[]'); } catch (e) {}
const BUILD_NOW = +((APP_SRC.match(/const BUILD = (\d+);/) || [])[1] || 0);
const IS_TEST = !!window.__WEBJS;
const st3 = document.createElement('style');
st3.textContent = `#mUpd.crrow::after, #mUpd.ownrow::after { display: none !important; } #mUpdDot { display: none !important; }
#wUpdList { max-height: 60vh; overflow: auto; margin: 4px 0 8px; }
.wrel { padding: 10px 0; border-bottom: 1px solid var(--line, #e3e7ee); } .wrel:last-child { border-bottom: 0; }
.wrelh { font-size: 13px; color: var(--mute, #6b7385); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; } .wrelh b { color: var(--ink, #1f2329); font-size: 14px; }
.wrel ul { margin: 6px 0 0; padding-left: 18px; } .wrel li { font-size: 13.5px; line-height: 1.55; margin: 2px 0; }
.wnew { font-style: normal; font-size: 11px; font-weight: 700; color: #fff; background: var(--blue, #1f5bc4); border-radius: 8px; padding: 0 6px; }
.wrel li.wnl { font-weight: 600; } .wrel li.wnl::marker { color: var(--blue, #1f5bc4); }
.wrel.on { background: var(--blue-l, #e8f0fe); border-radius: 10px; padding: 10px; border-bottom: 0; margin-bottom: 6px; }
.wrel > summary { list-style: none; cursor: pointer; -webkit-tap-highlight-color: transparent; } .wrel > summary::-webkit-details-marker { display: none; }
.wcnt { margin-left: auto; font-size: 12px; } .wchev { width: 8px; height: 8px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); margin: 0 4px 3px 6px; transition: transform .15s; }
.wrel[open] .wchev { transform: rotate(-135deg); margin-bottom: -3px; }
.wtools { display: flex; justify-content: flex-end; gap: 6px; margin-top: -4px; } .wtools button { font: inherit; font-size: 12.5px; border: 0; background: none; color: var(--blue, #1f5bc4); padding: 4px 6px; cursor: pointer; }
/* 업데이트 내역 창: 제목·닫기는 늘 보이고, 가운데 기록 목록만 스크롤돼요(PC 창보다 길어 위아래가 잘리던 문제) */
#wUpdModal .sheet { display: flex; flex-direction: column; max-height: calc(100dvh - 32px); overflow: hidden; position: relative; } #wUpdModal .sheet > * { flex: none; }
#wUpdModal #wUpdList { flex: 1 1 auto; min-height: 120px; overflow-y: auto; overscroll-behavior: contain; margin: 0 -6px; padding: 0 6px; }
body:has(.modal.on) #testBadge, body.menuon #testBadge, body:has(#wDiag) #testBadge { display: none !important; }`;
document.head.appendChild(st3);
document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wUpdModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2 id="wUpdTitle">업데이트 내역</h2>
  <p class="note" id="wUpdNote"></p>
  <div class="wtools"><button type="button" id="wUpdAll">모두 펼치기</button><button type="button" id="wUpdNone">모두 접기</button></div>
  <div id="wUpdList"></div>
  <div class="aubox"><div class="auh"><b>새 버전이 나오면 바뀐 점 창 띄우기</b>${sw('wUpdAutoSw', '새 버전이 나오면 바뀐 점 창 띄우기')}</div><p class="wstat" id="wUpdAutoNote"></p></div>
  <div class="aubox" id="wGhBox" hidden><div class="auh"><b>업데이트 연결 ${crTag()}</b></div>
    <p>시험판의 '원래 일지에 업데이트' 단추가 쓰는 GitHub 열쇠예요. GitHub → Settings → Developer settings → Fine-grained tokens에서 diary 저장소 하나만, Contents 'Read and write' 권한으로 만든 열쇠를 넣어 주세요. 저장한 열쇠는 서버만 읽을 수 있어요.</p>
    <div class="aur"><input class="tin" id="wGhTok" type="password" placeholder="github_pat_로 시작하는 열쇠" autocomplete="off"></div>
    <p class="wstat" id="wGhInfo"></p>
    <div class="aur"><button type="button" class="go" id="wGhSave">저장</button></div></div>
  <div class="actions"><button class="ghost" id="wUpdNo">닫기</button></div><div class="msg" id="wUpdMsg"></div></div></div>`);
$('wUpdNo').addEventListener('click', () => close('wUpdModal'));
// 바뀐 점 창 자동으로 띄우기: 사람마다 켜고 끌 수 있어요(private/{나}/web/prefs.updPopup, 기본은 켜짐)
const prefRef = doc(fs, `private/${U.uid}/web/prefs`);
let updPopup = true;
const drawUpdAuto = () => { setSw('wUpdAutoSw', updPopup); $('wUpdAutoNote').textContent = updPopup ? '켜짐: 일지를 열 때 새 버전이 있으면 바뀐 점을 한 번 보여 줘요.' : '꺼짐: 바뀐 점은 메뉴 → 업데이트 내역에서 직접 볼 수 있어요.'; };
const prefLoad = getDoc(prefRef).then((x) => { if (x.exists() && x.data().updPopup === false) updPopup = false; drawUpdAuto(); }).catch(() => drawUpdAuto());
$('wUpdAutoSw').addEventListener('click', () => { updPopup = !updPopup; drawUpdAuto(); setDoc(prefRef, { updPopup, at: Date.now() }, { merge: true }).catch(() => {}); });
$('wUpdAll').addEventListener('click', () => $('wUpdList').querySelectorAll('details').forEach((d) => { d.open = true; }));
$('wUpdNone').addEventListener('click', () => $('wUpdList').querySelectorAll('details').forEach((d) => { d.open = false; }));
function drawUpd(sinceB) {
  // 같은 날 고친 것은 한 칸으로 모아요: 그날의 버전 범위(v337~v343)와 바뀐 점(최근 것부터)
  const days = [];
  for (const r of REL.slice().reverse()) {
    const d = r.d || '', last = days[days.length - 1];
    if (last && last.d === d) last.items.push(r); else days.push({ d, items: [r] });
  }
  $('wUpdNote').textContent = `지금 버전 v${BUILD_NOW}` + (sinceB ? ' · 지난번에 보신 뒤로 바뀐 점이에요(파란 칸).' : ' · 날짜별로 모아 최근 것부터 보여 줘요.');
  $('wUpdList').innerHTML = days.map((g, i) => {
    const bs = g.items.map((r) => +r.b || 0).filter(Boolean), hi = Math.max(0, ...bs), lo = bs.length ? Math.min(...bs) : 0;
    const ver = hi ? (lo && lo !== hi ? `v${lo}~v${hi}` : `v${hi}`) : '초기 판';
    const isNew = !!sinceB && hi > sinceB;
    const openIt = sinceB ? isNew : i === 0; // 새로 바뀐 날(없으면 맨 위 하루)만 펼쳐 두고 나머지는 접어요
    const [, m, dd] = g.d.split('-').map(Number);
    const notes = g.items.flatMap((r) => (r.notes || []).map((n) => ({ n, nw: !!sinceB && (+r.b || 0) > sinceB })));
    return `<details class="wrel${isNew ? ' on' : ''}"${openIt ? ' open' : ''}><summary class="wrelh"><b>${m ? `${m}월 ${dd}일` : '초기'}</b><span>${esc(ver)}</span>${isNew ? '<em class="wnew">새로</em>' : ''}<span class="wcnt">${notes.length}가지</span><i class="wchev" aria-hidden="true"></i></summary><ul>${notes.map((x) => `<li${x.nw ? ' class="wnl"' : ''}>${esc(String(x.n).replace(/\*\*/g, ''))}</li>`).join('')}</ul></details>`;
  }).join('') || '<p class="note">아직 기록이 없어요.</p>';
}
async function drawGh() {
  try { const s = await getDoc(doc(fs, 'config', 'ghinfo')), x = s.exists() ? s.data() : null; $('wGhInfo').className = 'wstat' + (x ? ' ok' : ' bad'); $('wGhInfo').textContent = x ? `연결됨 (${new Date(x.at).toLocaleDateString('ko-KR')} 저장 · …${x.tail || ''})` : '아직 연결되지 않았어요.'; } catch (e) {}
}
$('wGhSave').addEventListener('click', async () => {
  const t = $('wGhTok').value.trim();
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(t)) { say('wUpdMsg', 'github_pat_로 시작하는 열쇠를 붙여 넣어 주세요.', true); return; }
  try { await setDoc(doc(fs, 'secret', 'github'), { token: t, at: Date.now() }); await setDoc(doc(fs, 'config', 'ghinfo'), { at: Date.now(), tail: t.slice(-4) }); $('wGhTok').value = ''; say('wUpdMsg', '업데이트 연결을 저장했어요.'); drawGh(); }
  catch (er) { say('wUpdMsg', '저장하지 못했어요: ' + (er.code || er.message), true); }
});
function openUpd(sinceB) {
  say('wUpdMsg', ''); $('wUpdTitle').textContent = sinceB ? '새로 바뀐 점' : '업데이트 내역'; drawUpd(sinceB);
  $('wGhBox').hidden = !(CREATOR && IS_TEST); if (CREATOR && IS_TEST) drawGh();
  open('wUpdModal'); $('wUpdList').scrollTop = 0;
}
swapBtn('mUpd', () => openUpd(0));
(() => { const m = $('mUpd'); if (m) { const sp = m.querySelector('span'); if (sp) sp.textContent = '업데이트 내역'; } })();
// 들어올 때: 지난번에 본 버전보다 새로우면 한 번 띄워요 (처음 쓰는 분은 띄우지 않고 기억만)
(async () => {
  if (!BUILD_NOW) return;
  const r = doc(fs, `private/${U.uid}/web/${IS_TEST ? 'seenTest' : 'seen'}`);
  try {
    const s = await getDoc(r), seen = s.exists() ? +s.data().b || 0 : 0;
    welcome(s.exists());
    await prefLoad;
    if (updPopup && s.exists() && BUILD_NOW > seen && REL.some((x) => (+x.b || 0) > seen)) setTimeout(() => { if (!document.querySelector('.modal.on')) openUpd(seen); }, 1500);
    if (!s.exists() || BUILD_NOW > seen) await setDoc(r, { b: BUILD_NOW, at: Date.now() });
  } catch (e) {}
})();

// ── 처음 들어온 분 환영 안내(한 번만): 알림 켜기·홈 화면에 추가·기능 설명서. 원래 쓰던 분은 띄우지 않고 기억만 해요
async function welcome(oldUser) {
  const wref = doc(fs, `private/${U.uid}/web/welcome`), force = /[?&]welcome/.test(location.search);
  try {
    if (!force) {
      if ((await getDoc(wref)).exists()) return;
      if (oldUser) { setDoc(wref, { at: Date.now(), auto: true }).catch(() => {}); return; }
    }
  } catch (e) { return; }
  const andr = /Android/.test(navigator.userAgent);
  document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wWelModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>하나찌에 오신 걸 환영해요</h2>
  <p class="note">처음 한 번만 보여요. 나중에 메뉴에서 언제든 바꿀 수 있어요.</p>
  <div class="aubox"><div class="auh"><b>1. 휴대폰 알림 켜기</b></div>
    <p class="note" style="margin:4px 0 8px">함께 쓰는 사람이 일지를 고치면 알려 주고, 매일 아침 7:20에 오늘 일정을 알려 줘요.</p>
    ${isIOS && !standalone ? `<p class="wstat bad">아이폰은 Safari 아래쪽 공유 버튼 → '홈 화면에 추가'를 한 뒤, 홈 화면의 하나찌 아이콘으로 열어야 알림을 켤 수 있어요(iOS 16.4 이상).</p>` : `<div class="aur"><button type="button" class="go" id="wWelNoti">지금 켜기</button></div>`}
    <p class="wstat" id="wWelMsg"></p></div>
  ${isIOS || standalone ? '' : `<div class="aubox"><div class="auh"><b>2. 앱으로 설치하기</b></div><p class="note" style="margin:4px 0 8px">설치하면 앱 목록과 홈 화면에 '하나찌' 아이콘이 생겨서 주소창 없이 앱처럼 바로 열려요. 측면 버튼·루틴 같은 '앱 열기'에서도 '하나찌'로 고를 수 있어요.</p>
    <p class="note" id="wWelInstHow" style="margin:4px 0 0">${andr ? '<b>Chrome</b>으로 일지 주소를 열고 오른쪽 위 ⋮ → \'설치 및 바로가기 만들기\' → \'설치\'<br>삼성 인터넷으로 설치한 앱은 알림이 안 뜨는 경우가 있어서 Chrome을 권해요. 휴대폰 기본 브라우저는 삼성 인터넷 그대로 두면 되고, 하나찌 앱만 Chrome으로 열려요.' : '브라우저 메뉴에서 \'앱 설치\' 또는 \'홈 화면에 추가\'를 눌러 주세요.'}</p></div>`}
  <div class="aubox"><div class="auh"><b>${isIOS || standalone ? '2' : '3'}. 더 알아보기</b></div><p class="note" style="margin:4px 0 0">메뉴(⋯) → '기능 설명서'에 쓰는 법이 모두 있어요. 같이 쓸 사람은 메뉴 → '공유'에서 초대해요.</p></div>
  <div class="actions"><button class="ghost" id="wWelLater">나중에</button><button class="go" id="wWelOk">시작하기</button></div></div></div>`);
  const done = (keep) => { close('wWelModal'); if (keep) setDoc(wref, { at: Date.now() }).catch(() => {}); };
  $('wWelLater').addEventListener('click', () => done(false));
  $('wWelModal').querySelector('.wclose').addEventListener('click', () => done(false));
  $('wWelOk').addEventListener('click', () => done(true));
  if ($('wWelNoti')) $('wWelNoti').addEventListener('click', async () => {
    const m = $('wWelMsg'), b = $('wWelNoti'); b.disabled = true; m.className = 'wstat'; m.textContent = '알림을 켜는 중… (허용을 물으면 \'허용\'을 눌러 주세요)';
    try {
      await registerDevice(true, true); drawDev();
      await setDoc(nref(), { on: true, mOn: true, mAt: '07:20', mAtSet: '07:20', mAts: ['07:20'], name: myName(), updatedAt: Date.now() }, { merge: true });
      m.className = 'wstat ok'; m.textContent = '켰어요. 메뉴 → 휴대폰 알림 → \'이 기기에 바로 띄워 보기\'로 알림이 뜨는지 확인해 주세요(안 뜨면 Chrome으로 앱을 설치해 주세요). 시각은 메뉴 → 휴대폰 알림에서 바꿀 수 있어요.'; b.textContent = '켜짐';
    } catch (e) { b.disabled = false; m.className = 'wstat bad'; m.textContent = devErr(e); }
  });
  // 비밀번호 화면이 끝나고 다른 창이 없을 때 띄워요
  const t0 = Date.now();
  const tick = () => { if (Date.now() - t0 > 10 * 60e3) return; if (document.body.classList.contains('locked') || document.querySelector('.modal.on')) { setTimeout(tick, 1000); return; } open('wWelModal'); };
  setTimeout(tick, 1500);
}

// ── 시험판 → 원래 주소 올리기 (제작자, 시험판에서만): 서버가 GitHub 작업을 시작시켜요
if (IS_TEST && CREATOR) window.__testRelease = async (badge) => {
  if (!confirm('지금 시험판을 원래 일지에 업데이트할까요? 일지를 쓰는 모든 분에게 적용돼요.')) return;
  const set = (t, c) => { badge.textContent = t; if (c) (badge.closest('#testBadge') || badge).style.background = c; }; // 색은 바깥 알약 전체에(글씨 뒤만 칠해지지 않게)
  set('업데이트하는 중… 서버에 부탁하는 중');
  try {
    const r = await addDoc(collection(fs, 'jobs'), { kind: 'release', by: U.uid, at: Date.now() });
    const un = onSnapshot(r, (s) => { const x = s.data(); if (!x || !x.status) return; un(); if (x.status === 'done') { if (window.__relWait && window.__tbBuild) window.__relWait(window.__tbBuild, Date.now()); else set('업데이트 시작됨 · 2~3분 뒤 새로고침하면 초록색으로 바뀌어요', '#1f5bc4'); } else set('업데이트하지 못했어요: ' + (x.msg || ''), '#d93025'); }, () => {});
  } catch (er) { set('올리지 못했어요: ' + (er.code || er.message), '#d93025'); }
};

// ── 오류 보고(노현우님 전용): 다른 분 화면이 막히거나 오류가 나면 자동으로 남는 보고를 일지 안에서 봐요
if (CREATOR) {
  setDoc(doc(fs, 'config', 'creator'), { uid: U.uid, at: Date.now() }, { merge: true }).catch(() => {}); // 서버가 보고 알림을 보낼 곳
  const st4 = document.createElement('style');
  st4.textContent = `.wrep { padding: 10px 0; border-bottom: 1px solid var(--line, #e3e7ee); } .wrep:last-child { border-bottom: 0; }
.wreph { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 13px; color: var(--mute, #6b7385); } .wreph b { color: var(--ink, #1f2329); font-size: 13.5px; }
.wrep.new { background: var(--blue-l, #e8f0fe); border-radius: 10px; padding: 10px; border-bottom: 0; margin-bottom: 6px; }
.wrep pre { margin: 6px 0 0; font: 12px/1.5 system-ui, sans-serif; white-space: pre-wrap; word-break: break-all; color: var(--ink, #1f2329); max-height: 40vh; overflow: auto; }
.wrepk { font-style: normal; font-size: 11px; font-weight: 700; border-radius: 8px; padding: 0 6px; color: #fff; background: #d93025; } .wrepk.e { background: #e8710a; }
#wRepBtn .wrepn { margin-left: auto; margin-right: 6px; min-width: 18px; height: 18px; border-radius: 9px; background: #d93025; color: #fff; font-size: 11px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; padding: 0 5px; } #wRepBtn .wrepn:empty { display: none; }`;
  document.head.appendChild(st4);
  document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wRepModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>오류 보고 ${crTag()}</h2>
  <p class="note">함께 쓰는 분 화면이 막히거나 오류가 나면 자동으로 여기 남아요(같은 분은 1시간에 한 번 알림). 내용을 Claude에게 "오류 보고 왔어"라고 알려 주면 확인해요.</p>
  <div id="wRepList" style="max-height:60vh;overflow:auto"></div>
  <div class="actions"><button class="ghost" id="wRepNo">닫기</button></div><div class="msg" id="wRepMsg"></div></div></div>`);
  $('wRepNo').addEventListener('click', () => close('wRepModal'));
  const acct = $('wAcct');
  if (acct) acct.insertAdjacentHTML('afterbegin', `<button class="mrowbtn" id="wRepBtn" type="button"><span>오류 보고</span><span class="wrepn" id="wRepN"></span><span class="chev">›</span></button>`);
  const seenRef = doc(fs, `private/${U.uid}/web/reportsSeen`);
  let reps = [], seenAt = 0;
  getDoc(seenRef).then((s) => { seenAt = s.exists() ? +s.data().at || 0 : 0; drawRepN(); }).catch(() => {});
  const fmt = (t) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const drawRepN = () => { const n = reps.filter((r) => (r.at || 0) > seenAt).length; if ($('wRepN')) $('wRepN').textContent = n ? String(n) : ''; };
  const drawList = () => {
    $('wRepList').innerHTML = reps.length ? reps.map((r) => `<div class="wrep${(r.at || 0) > seenAt ? ' new' : ''}"><div class="wreph"><em class="wrepk${r.kind === 'error' ? ' e' : ''}">${r.kind === 'error' ? '화면 오류' : r.kind === 'prelogin' ? '로그인 전 막힘' : '불러오기 막힘'}</em><b>${esc(r.email || r.by || '')}</b><span>${esc(fmt(r.at || 0))}</span></div><pre>${esc((r.lines || []).join('\n'))}\n${esc(r.ua || '')}</pre></div>`).join('') : '<p class="note">아직 보고가 없어요.</p>';
  };
  // 최근 30건 (보고는 제작자만 읽을 수 있어요)
  onSnapshot(query(collection(fs, 'reports'), orderBy('at', 'desc'), limit(30)), (s) => { reps = s.docs.map((d) => d.data()); drawRepN(); if ($('wRepModal').classList.contains('on')) drawList(); }, () => {});
  const openRep = () => { closeMenu(); drawList(); open('wRepModal'); seenAt = Date.now(); setDoc(seenRef, { at: seenAt }).catch(() => {}); setTimeout(drawRepN, 300); };
  if ($('wRepBtn')) $('wRepBtn').addEventListener('click', openRep);
  if (/[?&]reports=1/.test(location.search)) setTimeout(openRep, 1500); // 오류 보고 알림을 눌러 들어오면 바로 열어요
}

// ── 새 일지 허락(제작자 전용): 여기 넣은 Google 메일은 웹 일지에 로그인하면 자기 일지를 새로 만들 수 있어요(config/allow)
if (CREATOR) {
  document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wAlwModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>새 일지 허락 ${crTag()}</h2>
  <p class="note">서식을 받아 쓰던 분처럼 <b>자기 일지를 새로 만들 분</b>의 Google 메일을 넣어 주세요. 넣으면 그분께 주소·여는 법·사용설명서(PDF)가 담긴 안내 메일이 자동으로 가요('메일'로 다시 보낼 수 있어요). 그분이 로그인하면 빈 일지가 새로 생기고, 처음에 자기 비밀번호를 정해요. 이 일지와는 따로예요(같이 쓰는 분은 여기 말고 '공유'에서 초대해요).</p>
  <div class="wal-in"><input id="wAlwName" class="nm" type="text" placeholder="이름" autocomplete="off" maxlength="20"><input id="wAlwIn" type="email" inputmode="email" placeholder="Google 메일 주소" autocomplete="off"><button type="button" class="wal-add" id="wAlwAdd">넣기</button></div>
  <div id="wAlwList" style="margin-top:10px"></div>
  <div class="actions"><button class="ghost" id="wAlwNo">닫기</button></div><div class="msg" id="wAlwMsg"></div></div></div>`);
  { const st = document.createElement('style'); st.textContent = `
#wAlwModal .wal-in { display: flex; gap: 8px; align-items: center; }
#wAlwModal .wal-in input.nm { flex: 0 0 26%; }
#wAlwModal .wal-in input { flex: 1; min-width: 0; height: 42px; border: 1px solid var(--line, #d9e1ee); border-radius: 12px; padding: 0 14px; font: inherit; font-size: 15px; background: var(--kffffff, #fff); color: inherit; }
#wAlwModal .wal-in input:focus { outline: none; border-color: var(--blue, #1f5bc4); box-shadow: 0 0 0 3px var(--blue-l, #e8f0fe); }
#wAlwModal .wal-add { height: 42px; padding: 0 18px; border: 0; border-radius: 12px; background: var(--blue, #1f5bc4); color: #fff; font: inherit; font-weight: 700; font-size: 15px; cursor: pointer; }
#wAlwModal .wal-row { display: flex; align-items: center; gap: 6px; padding: 9px 2px; border-bottom: 1px solid var(--line, #e3e7ee); }
#wAlwModal .wal-row .m { flex: 1; min-width: 0; word-break: break-all; font-size: 13px; color: var(--mute, #6b7385); line-height: 1.4; }
#wAlwModal .wal-row .m b { display: block; font-size: 15px; color: var(--ink, #1f2329); cursor: pointer; }
#wAlwModal .wal-row .m b.empty { color: var(--mute, #9aa3b2); font-weight: 500; }
#wAlwModal .wal-row button { border: 1px solid var(--line, #d9e1ee); background: var(--kf3f6fb, #f3f6fb); color: var(--ink, #1f2329); border-radius: 999px; padding: 5px 13px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
#wAlwModal .wal-row button[data-mail] { color: var(--blue, #1f5bc4); background: var(--blue-l, #e8f0fe); border-color: transparent; }
#wAlwModal .wal-row button[data-del] { color: #d93025; background: transparent; }
#wAlwModal .wal-row button:active { filter: brightness(.94); }`; document.head.appendChild(st); }
  $('wAlwNo').addEventListener('click', () => close('wAlwModal'));
  const acct = $('wAcct');
  if (acct) acct.insertAdjacentHTML('afterbegin', `<button class="mrowbtn" id="wAlwBtn" type="button"><span>새 일지 허락</span><span class="mval" id="wAlwN"></span><span class="chev">›</span></button>`);
  const aref = doc(fs, 'config', 'allow');
  let emails = [], names = {};
  const draw = () => {
    $('wAlwN').textContent = emails.length ? emails.length + '명' : '';
    $('wAlwList').innerHTML = emails.length ? emails.map((m) => `<div class="wal-row"><span class="m"><b data-nm="${esc(m)}" class="${names[m] ? '' : 'empty'}" title="눌러서 이름 바꾸기">${esc(names[m] || '이름 넣기 ✎')}</b>${esc(m)}</span><button type="button" data-mail="${esc(m)}">✉ 메일</button><button type="button" data-del="${esc(m)}">빼기</button></div>`).join('') : '<p class="note">아직 없어요.</p>';
    // 보류 중인 지우기(명단에서는 이미 빠졌어요): 언제 지워지는지 — 취소는 사용 현황에서
    $('wAlwList').insertAdjacentHTML('beforeend', [...pendA.values()].map((x) => { const d = new Date(x.due); return `<div class="wal-row"><span class="m"><b>${esc(x.allowName || x.name || x.email)}</b>${esc(x.email)} · <span style="color:#e8710a;font-weight:700">${d.getMonth() + 1}월 ${d.getDate()}일에 지워져요</span> (취소는 사용 현황에서)</span></div>`; }).join(''));
  };
  let pendA = new Map(); onSnapshot(collection(fs, 'purge'), (q) => { pendA = new Map(q.docs.map((d) => [d.id, d.data()])); draw(); }, () => {});
  onSnapshot(aref, (s) => { emails = (s.exists() && Array.isArray(s.data().emails)) ? s.data().emails : []; names = (s.exists() && s.data().names) || {}; draw(); }, () => {});
  $('wAlwBtn').addEventListener('click', () => { closeMenu(); say('wAlwMsg', ''); draw(); open('wAlwModal'); });
  $('wAlwAdd').addEventListener('click', async () => {
    const m = $('wAlwIn').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m)) { say('wAlwMsg', '메일 주소를 확인해 주세요.', true); return; }
    if (emails.includes(m)) { say('wAlwMsg', '이미 들어 있어요.'); return; }
    const nm = $('wAlwName').value.trim().slice(0, 20);
    try { await setDoc(aref, { emails: arrayUnion(m), ...(nm ? { names: { [m]: nm } } : {}) }, { merge: true }); $('wAlwIn').value = ''; $('wAlwName').value = ''; say('wAlwMsg', '넣었어요. 안내 메일(사용설명서 첨부)을 보내는 중…'); job('allow-invite', { to: m }, 'wAlwMsg'); }
    catch (er) { say('wAlwMsg', '저장하지 못했어요: ' + (er.code || er.message), true); }
  });
  $('wAlwList').addEventListener('click', async (e) => {
    const nb = e.target.closest('[data-nm]'); if (nb) { const m = nb.dataset.nm, v = prompt(`${m}의 이름`, names[m] || ''); if (v == null) return; const n = v.trim().slice(0, 20);
      try { await updateDoc(aref, new FieldPath('names', m), n || deleteField()); say('wAlwMsg', n ? '이름을 저장했어요.' : '이름을 지웠어요.'); } catch (er) { say('wAlwMsg', '저장하지 못했어요: ' + (er.code || er.message), true); } return; }
    const mb = e.target.closest('[data-mail]'); if (mb) { say('wAlwMsg', '안내 메일을 다시 보내는 중…'); job('allow-invite', { to: mb.dataset.mail }, 'wAlwMsg'); return; }
    const b = e.target.closest('[data-del]'); if (!b) return;
    if (W.purgeAsk) { W.purgeAsk({ email: b.dataset.del, name: names[b.dataset.del] || '', allowList: true, done: (msg) => say('wAlwMsg', msg) }); return; }
    try { await updateDoc(aref, 'emails', arrayRemove(b.dataset.del), new FieldPath('names', b.dataset.del), deleteField()); say('wAlwMsg', '뺐어요. 이미 만든 일지는 그대로 남아요.'); }
    catch (er) { say('wAlwMsg', '빼지 못했어요: ' + (er.code || er.message), true); }
  });
}

// ── 시험판 ↔ 원래 일지 오가기 (제작자 전용): 위쪽 단추로 한 번에 건너가요(보던 일지 그대로)
if (CREATOR) {
  // 메뉴 줄 단추는 없앴어요(위쪽 단추 줄의 주황·초록 단추로 오가요)
  const go = () => {
    const u = new URL(location.href), base = u.pathname.replace(/test\/?(index\.html)?$/, '');
    u.pathname = IS_TEST ? base : base.replace(/index\.html$/, '').replace(/\/?$/, '/') + 'test/';
    u.searchParams.delete('welcome'); location.replace(u.href); // 바꿔치기: 뒤로가기를 눌러도 방금 있던 판(시험판↔원래)으로 되돌아가지 않게
  };
  // 위쪽 단추 줄(달력 ↔ 메뉴 사이)에도 같은 단추: 원래 일지에선 주황(시험판으로), 시험판에선 초록(원래로)
  const mb = $('menuBtn'), wrap = mb && mb.closest('.menuwrap');
  if (wrap) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ib wswib' + (IS_TEST ? ' back' : ''); b.id = 'wSwIb';
    b.title = (IS_TEST ? '원래 일지로 가기' : '시험판으로 가기') + ' (노현우님 전용)'; b.setAttribute('aria-label', b.title);
    b.innerHTML = IS_TEST
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M7.5 15h9"/></svg>';
    b.addEventListener('click', go); wrap.before(b);
    const st = document.createElement('style');
    st.textContent = '.ib.wswib { color: #e8710a !important; border-color: #f5c08a !important; background: #fff4e8 !important; } .ib.wswib.back { color: #188038 !important; border-color: #9fd4ae !important; background: #e9f6ec !important; } html.dark .ib.wswib { background: #3a2a18 !important; } html.dark .ib.wswib.back { background: #16301e !important; }';
    document.head.appendChild(st);
  }
}

// ── 권한별 화면 점검 (제작자 전용): 공유자·서식 받은 소유자에게 메뉴·화면이 어떻게 보이는지 이 탭에서만 바꿔 봐요
//  화면만 바뀌고 권한은 그대로예요(미리보기 중에 고친 내용도 진짜 일지에 저장돼요). 위쪽 띠의 '끝내기'로 돌아와요
const AS_NAME = { sharer: '공유자(같이 쓰는 사람)', owner: '서식 받은 소유자(자기 일지 주인)' };
const setAs = (v) => { try { if (v) sessionStorage.setItem('diary.as', v); else sessionStorage.removeItem('diary.as'); } catch (e) {} location.reload(); };
if (CREATOR) {
  const acct = $('wAcct');
  if (acct) acct.insertAdjacentHTML('afterbegin', `<button class="mrowbtn" id="wAsBtn" type="button"><span>권한별 화면 점검</span>${crTag()}<span class="chev">›</span></button>`);
  document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="wAsModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>권한별 화면 점검</h2>
    <p class="note">내 일지를 공유자·서식 소유자 권한일 때의 모양으로 바꿔서, 메뉴·단추·안내가 권한마다 맞게 보이는지 점검해요(다른 사람의 일지는 열리지 않아요). 이 탭에서만 바뀌고, 위쪽 띠의 <b>끝내기</b>를 누르면 돌아와요.</p>
    <div class="aubox"><div class="auh"><b>${AS_NAME.sharer}</b></div><p class="note" style="margin:4px 0 8px">내 일지에 초대받아 같이 쓰는 사람이에요. 주인 전용·제작자 전용 메뉴가 빠져요.</p><div class="aur"><button type="button" class="go" data-as="sharer">이 화면으로 보기</button></div></div>
    <div class="aubox"><div class="auh"><b>${AS_NAME.owner}</b></div><p class="note" style="margin:4px 0 8px">'새 일지 허락'으로 자기 일지를 따로 받은 사람이에요. 자기 일지의 주인이지만 제작자 전용 메뉴는 없어요.</p><div class="aur"><button type="button" class="go" data-as="owner">이 화면으로 보기</button></div></div>
    <p class="note" style="color:#d93025">미리보기 중에도 권한은 그대로라, 글을 고치면 진짜 일지에 저장돼요.</p></div></div>`);
  $('wAsModal').querySelector('.wclose').addEventListener('click', () => close('wAsModal'));
  $('wAsModal').querySelectorAll('[data-as]').forEach((b) => b.addEventListener('click', () => setAs(b.dataset.as)));
  $('wAsBtn').addEventListener('click', () => { closeMenu(); open('wAsModal'); });
}
if (W.as && AS_NAME[W.as]) {
  document.body.insertAdjacentHTML('beforeend', `<div id="wAsBar" style="position:fixed;left:50%;transform:translateX(-50%);top:calc(4px + env(safe-area-inset-top));z-index:2147483002;background:#6b3fd6;color:#fff;font:700 12px/1.4 system-ui,sans-serif;padding:5px 6px 5px 12px;border-radius:999px;box-shadow:0 3px 10px rgba(0,0,0,.25);display:flex;align-items:center;gap:8px;white-space:nowrap">점검 중: ${AS_NAME[W.as]} 권한 모양<button type="button" id="wAsEnd" style="border:0;border-radius:999px;background:#fff;color:#6b3fd6;font:700 12px system-ui,sans-serif;padding:3px 10px">끝내기</button></div>`);
  $('wAsEnd').addEventListener('click', () => setAs(''));
}

// ── 기능 설명서 창 맨 위: 사용설명서 PDF 받기 (사이트의 guide.pdf — 설명서를 고칠 때 GUIDE_V도 같이 올려요)
{
  const GUIDE_V = 'v18', nav = $('gdNav');
  if (nav) {
    const url = new URL((window.__WEBJS ? '../' : './') + 'guide.pdf?v=' + GUIDE_V, location.href).href;
    const fname = `생활일지-사용설명서-${GUIDE_V}.pdf`;
    nav.insertAdjacentHTML('beforebegin', `<div class="wgpdfs"><a class="wgpdf" href="${url}" download="${fname}" target="_blank" rel="noopener">📄 PDF 받기 <span>${GUIDE_V}</span></a><button type="button" class="wgpdf" id="wGdShare">📤 카톡 등으로 보내기</button></div>`);
    // 보내기: 휴대폰·PC의 '공유' 창을 띄워 PDF 파일을 바로 보내요(카톡·문자·메일 등). 파일 공유가 안 되는 브라우저는 링크를 보내거나 복사해요
    $('wGdShare').addEventListener('click', async () => {
      const b = $('wGdShare'), t0 = b.textContent; b.disabled = true; b.textContent = '준비하는 중…';
      try {
        const f = new File([await (await fetch(url)).blob()], fname, { type: 'application/pdf' });
        if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: '생활일지 사용설명서', text: '생활일지 사용설명서예요.' });
        else if (navigator.share) await navigator.share({ title: '생활일지 사용설명서', text: '생활일지 사용설명서예요.', url });
        else { await navigator.clipboard.writeText(url); alert('이 브라우저는 바로 보내기가 안 돼서 PDF 주소를 복사했어요. 카톡 대화창에 붙여 넣어 보내세요.'); }
      } catch (e) { if (!(e && e.name === 'AbortError')) { try { await navigator.clipboard.writeText(url); alert('바로 보내기가 안 돼서 PDF 주소를 복사했어요. 카톡 대화창에 붙여 넣어 보내세요.'); } catch (e2) {} } }
      b.disabled = false; b.textContent = t0;
    });
    const st = document.createElement('style');
    st.textContent = `.wgpdfs { display: flex; gap: 8px; margin: 2px 0 8px; } .wgpdfs .wgpdf { flex: 1; margin: 0; border: 0; font-family: inherit; cursor: pointer; justify-content: center; }
.wgpdf { display: flex; align-items: center; gap: 6px; margin: 2px 0 8px; padding: 9px 14px; border-radius: 12px; background: var(--blue-l, #e8f0fe); color: var(--blue, #1f5bc4); font-weight: 700; font-size: 14px; text-decoration: none; }
.wgpdf span { margin-left: 2px; font-size: 12px; font-weight: 600; opacity: .7; } .wgpdf:active { filter: brightness(.95); }`;
    document.head.appendChild(st);
  }
}

// ── 위쪽 머리 영역(제목·달 탭)을 잡고 아래로 끌면 새로고침 (손가락으로만, 쓰던 글은 먼저 저장)
{
  const top = document.querySelector('.top');
  if (top) {
    const ind = document.createElement('div'); ind.id = 'wPull'; ind.innerHTML = '<span class="ic">↻</span><span class="tx">당겨서 새로고침</span>';
    document.body.appendChild(ind);
    const st = document.createElement('style');
    st.textContent = `#wPull { position: fixed; left: 50%; top: 0; z-index: 2147483002; transform: translate(-50%, -60px); display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 999px; background: var(--kffffff, #fff); color: var(--blue, #1f5bc4); font: 700 13px system-ui, sans-serif; box-shadow: 0 4px 14px rgba(20,30,50,.18); pointer-events: none; opacity: 0; }
#wPull .ic { display: inline-block; font-size: 17px; line-height: 1; } #wPull.ready { background: var(--blue, #1f5bc4); color: #fff; } #wPull.go .ic { animation: wpullspin .8s linear infinite; }
@keyframes wpullspin { to { transform: rotate(360deg); } }`;
    document.head.appendChild(st);
    const TH = 80; let p0 = null, dy = 0, pulling = false;
    const show = (d) => { const k = Math.min(1, d / TH); ind.style.opacity = String(k); ind.style.transform = `translate(-50%, ${Math.min(d, TH * 1.3) - 40}px)`; ind.querySelector('.ic').style.transform = `rotate(${d * 3}deg)`; ind.classList.toggle('ready', d >= TH); ind.querySelector('.tx').textContent = d >= TH ? '놓으면 새로고침' : '당겨서 새로고침'; };
    const reset = () => { ind.style.transition = 'transform .2s, opacity .2s'; ind.style.opacity = '0'; ind.style.transform = 'translate(-50%, -60px)'; ind.classList.remove('ready'); setTimeout(() => { ind.style.transition = ''; }, 220); };
    top.addEventListener('touchstart', (e) => { if (e.touches.length !== 1 || document.querySelector('.modal.on, .menu.on')) { p0 = null; return; } const t = e.touches[0]; p0 = { x: t.clientX, y: t.clientY }; dy = 0; pulling = false; }, { passive: true });
    top.addEventListener('touchmove', (e) => {
      if (!p0) return; const t = e.touches[0], dx = t.clientX - p0.x; dy = t.clientY - p0.y;
      if (!pulling) { if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) { p0 = null; return; } if (dy > 12 && dy > Math.abs(dx)) pulling = true; else return; } // 옆으로 미는 건(달 탭 넘기기) 그대로
      if (e.cancelable) e.preventDefault(); show(Math.max(0, dy * 0.6));
    }, { passive: false });
    const end = () => {
      if (!p0) return; const go = pulling && dy * 0.6 >= TH; p0 = null; pulling = false;
      if (!go) { reset(); return; }
      ind.classList.add('go'); ind.querySelector('.tx').textContent = '새로고침하는 중…';
      try { const a = document.activeElement; if (a && a.blur) a.blur(); } catch (er) {} // 쓰던 글은 먼저 저장
      setTimeout(() => location.reload(), 450);
    };
    top.addEventListener('touchend', end, { passive: true }); top.addEventListener('touchcancel', () => { p0 = null; pulling = false; reset(); }, { passive: true });
  }
}

// ── 한 번만 보는 공지(알림이 막힌 분도 볼 수 있게 일지 안에서): 휴대폰 알림 설정 확인 안내
{
  const NID = 'noti1';
  // 제작자가 일지를 열면 같은 안내를 휴대폰 알림으로도 모두에게 한 번 보내요(서버가 한 번만 보내게 막아요)
  if (CREATOR) setTimeout(async () => { try { if (!(await getDoc(doc(fs, 'config', 'bc_' + NID))).exists()) await addDoc(collection(fs, 'jobs'), { kind: 'broadcast', by: U.uid, at: Date.now(), to: NID }); } catch (e) {} }, 5000);
  setTimeout(async () => {
    const nref = doc(fs, `private/${U.uid}/web/notice_${NID}`);
    try {
      if ((await getDoc(nref)).exists()) return;
      if (!(await getDoc(doc(fs, `private/${U.uid}/web/welcome`))).exists()) { setDoc(nref, { at: Date.now(), skip: 'new' }).catch(() => {}); return; } // 처음 오신 분은 환영 안내에 같은 내용이 있어요
    } catch (e) { return; }
    document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="wNotice" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>휴대폰 알림 설정을 확인해 주세요</h2>
      <p class="note" style="font-size:14px;line-height:1.7">앱으로 설치한 하나찌는 휴대폰이 알림을 <b>'차단됨'으로 시작</b>하는 경우가 있어요. 그러면 일지에서 알림을 켜도 휴대폰에 알림이 오지 않아요.</p>
      <div class="aubox" style="font-size:13.5px;line-height:1.7"><b>갤럭시</b> 설정 → 애플리케이션 → <b>하나찌</b> → 알림 → <b>허용</b><br><span style="color:var(--mute,#6b7385)">(홈 화면의 하나찌 아이콘을 길게 눌러 ⓘ 앱 정보 → 알림으로도 가요)</span><br><b>갤럭시에서 앱은 Chrome으로 설치</b>해 주세요(삼성 인터넷으로 설치한 앱은 알림이 안 뜨는 경우가 있어요)<br><b>아이폰</b> 설정 → 알림 → 하나찌 → 알림 허용</div>
      <p class="note">허용한 뒤 메뉴 → 휴대폰 알림 → '테스트'로 알림이 오는지 확인해 보세요.</p>
      <div class="actions"><button class="ghost" id="wNoticeLater">나중에 다시 보기</button><button class="go" id="wNoticeOk">확인했어요</button></div></div></div>`);
    const done = (keep) => { close('wNotice'); if (keep) setDoc(nref, { at: Date.now() }).catch(() => {}); };
    $('wNoticeOk').addEventListener('click', () => done(true)); $('wNoticeLater').addEventListener('click', () => done(false));
    $('wNotice').querySelector('.wclose').addEventListener('click', () => done(true));
    const t0 = Date.now(); const tick = () => { if (Date.now() - t0 > 10 * 60e3) return; if (document.body.classList.contains('locked') || document.querySelector('.modal.on')) { setTimeout(tick, 1500); return; } open('wNotice'); }; tick();
  }, 4000);
}

// ── 삼성 인터넷으로 설치한 앱으로 연 분께 한 번: Chrome으로 다시 설치하라고 알려요(그 앱은 알림이 휴대폰에 안 뜨는 경우가 있었어요)
if (standalone && /Android/.test(navigator.userAgent) && /SamsungBrowser/.test(navigator.userAgent)) setTimeout(async () => {
  const cref = doc(fs, `private/${U.uid}/web/chrome1`);
  try { if ((await getDoc(cref)).exists()) return; } catch (e) { return; }
  document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="wChrome" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>하나찌 앱을 Chrome으로 다시 설치해 주세요</h2>
    <p class="note" style="font-size:14px;line-height:1.7">지금 앱은 <b>삼성 인터넷으로 설치</b>됐어요. 이렇게 설치한 앱은 <b>알림이 휴대폰에 안 뜨는 경우</b>가 있어요. 삼성 인터넷은 평소처럼 기본 브라우저로 두고, 하나찌만 Chrome으로 설치하면 돼요(일지 내용은 그대로예요).</p>
    <div class="aubox" style="font-size:13.5px;line-height:1.8">① 홈 화면의 하나찌 아이콘을 길게 눌러 <b>제거</b><br>② <b>Chrome</b>에서 <b>shgusdn56.github.io/diary</b> 열기<br>③ 오른쪽 위 <b>⋮ → 설치 및 바로가기 만들기 → 설치</b><br>④ 새 앱에서 Google 로그인 → 메뉴 → 휴대폰 알림 → '이 기기에서 알림 받기' 켜기</div>
    <div class="actions"><button class="ghost" id="wChromeLater">나중에</button><button class="go" id="wChromeOk">알겠어요</button></div></div></div>`);
  const done = (keep) => { close('wChrome'); if (keep) setDoc(cref, { at: Date.now() }).catch(() => {}); };
  $('wChromeOk').addEventListener('click', () => done(true)); $('wChromeLater').addEventListener('click', () => done(false));
  $('wChrome').querySelector('.wclose').addEventListener('click', () => done(false));
  const t0 = Date.now(); const tick = () => { if (Date.now() - t0 > 10 * 60e3) return; if (document.body.classList.contains('locked') || document.querySelector('.modal.on')) { setTimeout(tick, 1500); return; } open('wChrome'); }; tick();
}, 6000);

// ── 안드로이드에서 Chrome이 아닌 브라우저(삼성 인터넷·네이버·카카오톡 안 브라우저 등)로 연 분께 한 번: Chrome으로 열어 설치하라고 알려요
//  (그런 브라우저로 설치한 앱은 알림이 안 뜨거나 아이콘이 안 바뀌어요. 아이폰은 사파리 '홈 화면에 추가'가 맞아서 여기서 빼요)
{ const ua = navigator.userAgent;
  const notChrome = /Android/.test(ua) && (!/Chrome\//.test(ua) || /SamsungBrowser|NAVER|KAKAOTALK|Whale|EdgA|OPR\/|Line\/|Instagram|FBAN|FB_IAB|DaumApps|; wv\)/.test(ua));
  if (!standalone && notChrome) setTimeout(async () => {
    const cref = doc(fs, `private/${U.uid}/web/chrome2`);
    try { if ((await getDoc(cref)).exists()) return; } catch (e) { return; }
    const home = new URL(window.__WEBJS ? '../' : './', location.href);
    const intent = `intent://${home.host}${home.pathname}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(home.href)};end`;
    document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="wChrome2" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>하나찌는 Chrome으로 설치해 주세요</h2>
      <p class="note" style="font-size:14px;line-height:1.7">지금은 Chrome이 아닌 브라우저로 열었어요. 하나찌를 <b>Chrome으로 설치</b>해야 휴대폰 알림이 잘 오고, 새 아이콘 같은 바뀐 점도 저절로 들어가요. 휴대폰 기본 브라우저는 지금 그대로 두면 돼요(일지 내용은 그대로예요).</p>
      <div class="aubox" style="font-size:13.5px;line-height:1.8">① 아래 <b>Chrome으로 열기</b>를 누르거나, Chrome에서 <b>${home.host}${home.pathname}</b> 열기<br>② 오른쪽 위 <b>⋮ → 설치 및 바로가기 만들기 → 설치</b><br>③ 홈 화면에 생긴 하나찌 아이콘으로 열고 Google 로그인</div>
      <div class="actions"><button class="ghost" id="wChrome2Later">나중에</button><a class="go" id="wChrome2Go" href="${intent}" style="text-decoration:none;display:inline-flex;align-items:center">Chrome으로 열기</a></div></div></div>`);
    const done = (keep) => { close('wChrome2'); if (keep) setDoc(cref, { at: Date.now() }).catch(() => {}); };
    $('wChrome2Go').addEventListener('click', () => done(true)); $('wChrome2Later').addEventListener('click', () => done(false));
    $('wChrome2').querySelector('.wclose').addEventListener('click', () => done(false));
    const t0 = Date.now(); const tick = () => { if (Date.now() - t0 > 10 * 60e3) return; if (document.body.classList.contains('locked') || document.querySelector('.modal.on')) { setTimeout(tick, 1500); return; } open('wChrome2'); }; tick();
  }, 6000);
}

// ── 브라우저(탭)로 쓰는 분께: 앱으로 설치해서 쓰기를 권해요 — 앱 설치가 우선이에요
//  설치하면 아이콘으로 바로 열리고, 알림이 잘 오고(아이폰은 설치해야만 알림), 주소창 없이 넓게 써요.
//  '나중에'는 하루 뒤 다시 물어요. 이 기기에서 설치를 마치면 더는 안 떠요. (처음 오신 분은 환영 창에 설치 안내가 있어서 그다음부터)
{ const ua = navigator.userAgent, andr = /Android/.test(ua);
  const otherAndr = andr && (!/Chrome\//.test(ua) || /SamsungBrowser|NAVER|KAKAOTALK|Whale|EdgA|OPR\/|Line\/|Instagram|FBAN|FB_IAB|DaumApps|; wv\)/.test(ua)); // 이분들은 'Chrome으로 열기' 안내가 따로 떠요
  const iosNotSafari = isIOS && /CriOS|FxiOS|EdgiOS|NAVER|KAKAOTALK|Whale/.test(ua);
  const pcOk = !isIOS && !andr && /Chrome\/|Edg\//.test(ua) && !/OPR\//.test(ua); // PC Chrome·Edge는 설치 가능
  let bip = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); bip = e; const g = $('wInstGo'); if (g) g.hidden = false; });
  addEventListener('appinstalled', () => { try { localStorage.setItem('diary.installed', '1'); } catch (er) {} if ($('wInst')) close('wInst'); });
  let later = 0, done = false; try { later = +localStorage.getItem('diary.instLater') || 0; done = localStorage.getItem('diary.installed') === '1'; } catch (e) {}
  if (!standalone && !IS_TEST && !otherAndr && !window.__FRESH && !done && Date.now() > later) setTimeout(async () => {
    try { if (navigator.getInstalledRelatedApps && (await navigator.getInstalledRelatedApps()).length) return; } catch (e) {} // 이 기기에 이미 설치돼 있으면(Chrome이 알려 줄 때) 안 띄워요
    const how = isIOS ? (iosNotSafari ? `① 이 일지 주소를 <b>Safari</b>로 열어요 (아이폰은 Safari로 설치해야 알림이 확실해요)<br>② 아래쪽 <b>공유 단추(□↑) → 홈 화면에 추가</b><br>③ 홈 화면의 하나찌 아이콘으로 열고 Google 로그인`
        : `① 아래쪽 <b>공유 단추(□↑)</b>를 눌러요<br>② <b>홈 화면에 추가</b> → 추가<br>③ 홈 화면의 하나찌 아이콘으로 열고 Google 로그인`)
      : andr ? `① 오른쪽 위 <b>⋮</b> → <b>설치 및 바로가기 만들기</b> → <b>설치</b><br>② 홈 화면의 하나찌 아이콘으로 열고 Google 로그인`
      : pcOk ? `<b>Chrome</b>: 주소창 오른쪽 <b>설치 아이콘</b>(모니터에 ↓) → 설치 (없으면 ⋮ → 전송, 저장 및 공유 → 페이지를 앱으로 설치)<br><b>Edge</b>: 주소창 오른쪽 <b>⊞ 아이콘</b> → 설치 (없으면 ⋯ → 앱 → 이 사이트를 앱으로 설치)`
      : `이 브라우저는 앱 설치가 안 돼요. <b>Chrome</b>이나 <b>Edge</b>로 일지 주소(shgusdn56.github.io/diary)를 열어 설치해 주세요.`;
    document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="wInst" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>하나찌를 앱으로 설치해 주세요</h2>
      <p class="note" style="font-size:14px;line-height:1.7">지금은 브라우저로 열었어요. <b>앱으로 설치</b>하면 ${isIOS || andr ? '홈 화면' : '바탕화면·작업 표시줄'} 아이콘으로 바로 열리고, 주소창 없이 넓게 쓰고, <b>휴대폰 알림이 잘 와요</b>${isIOS ? '(아이폰은 설치해야만 알림이 와요)' : ''}. 일지 내용은 그대로예요.</p>
      <div class="aubox" style="font-size:13.5px;line-height:1.8">${how}</div>
      <p class="note" style="margin-top:6px">이미 설치했다면 브라우저 말고 <b>하나찌 앱 아이콘</b>으로 열어 주세요.</p>
      <div class="actions"><button class="ghost" id="wInstLater">나중에</button><button class="go" id="wInstGo"${bip ? '' : ' hidden'}>지금 설치하기</button></div></div></div>`);
    const shut = () => { close('wInst'); try { localStorage.setItem('diary.instLater', String(Date.now() + 864e5)); } catch (e) {} }; // 하루 뒤 다시
    $('wInstLater').addEventListener('click', shut); $('wInst').querySelector('.wclose').addEventListener('click', shut);
    $('wInstGo').addEventListener('click', async () => { if (!bip) return; bip.prompt(); try { const r = await bip.userChoice; if (r && r.outcome === 'accepted') { try { localStorage.setItem('diary.installed', '1'); } catch (e) {} close('wInst'); } } catch (e) {} bip = null; $('wInstGo').hidden = true; });
    const t0 = Date.now(); const tick = () => { if (Date.now() - t0 > 10 * 60e3) return; if (document.body.classList.contains('locked') || document.querySelector('.modal.on')) { setTimeout(tick, 1500); return; } open('wInst'); }; tick();
  }, 5000);
}

// ── 다시 설치해야만 바뀌는 업데이트 알림(자동): 앱 아이콘·앱 이름·열 때 보이는 색처럼 '설치하는 순간 기기에 박히는 것'이 바뀌면,
//  스스로 새로 고쳐지지 않는 설치(아이폰 홈 화면 앱, Chrome이 아닌 브라우저로 설치한 안드로이드 앱)에 한 번 알려요.
//  · 누가 따로 표시하지 않아도: 열 때마다 설치 정보(manifest)와 아이콘 그림을 직접 읽어, 이 설치가 처음 열렸을 때 적어 둔 것과 비교해요
//  · Chrome으로 설치한 앱(안드로이드·PC)은 Chrome이 저절로 바꿔 줘서 안 띄워요 · 브라우저 탭으로 쓰는 분도 해당 없어요
//  · 다시 설치하면 그 설치는 저장 공간이 새로 시작돼서, 처음 연 그때 모습이 다시 적히고 더는 안 떠요
//  · 제작자는 메뉴 → (관리자) '재설치 안내 점검'에서 지금 설치 정보·이 기기 상태·창 미리보기를 볼 수 있어요
{ const ua = navigator.userAgent;
  const chromeApp = /Android/.test(ua) && /Chrome\//.test(ua) && !/SamsungBrowser|NAVER|KAKAOTALK|Whale|EdgA|OPR\/|; wv\)/.test(ua);
  const samsungApp = /SamsungBrowser/.test(ua); // 삼성 인터넷 앱은 위 'Chrome으로 다시 설치' 안내가 따로 떠요
  const stuck = standalone && (isIOS || (/Android/.test(ua) && !chromeApp && !samsungApp));
  const devKind = () => !standalone ? '브라우저 탭으로 열었어요 → 설치한 게 없어 안내 대상이 아니에요'
    : isIOS ? '아이폰 홈 화면 앱 → 다시 설치해야 바뀌어서 안내 대상이에요'
    : samsungApp ? "삼성 인터넷으로 설치한 앱 → 'Chrome으로 다시 설치' 안내가 따로 떠요"
    : chromeApp || !/Android/.test(ua) ? 'Chrome(·Edge)으로 설치한 앱 → 브라우저가 저절로 바꿔 줘서 안내 대상이 아니에요'
    : '다른 브라우저로 설치한 안드로이드 앱 → 안내 대상이에요';
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  const homeSnap = async () => { // 지금 서버에 있는 '설치 정보' 모습
    const ml = document.querySelector('link[rel="manifest"]'), al = document.querySelector('link[rel="apple-touch-icon"]');
    const mf = await (await fetch(ml.href, { cache: 'no-cache' })).json();
    const icons = [al && al.href, ...(mf.icons || []).filter((x) => !x.purpose || /any/.test(x.purpose)).slice(0, 1).map((x) => new URL(x.src, ml.href).href)].filter(Boolean);
    const bufs = await Promise.all(icons.map(async (u) => new Uint8Array(await (await fetch(u.split('?')[0], { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error('icon'); return r; })).arrayBuffer())));
    const all = new Uint8Array(bufs.reduce((n, b) => n + b.length, 0)); let o = 0; bufs.forEach((b) => { all.set(b, o); o += b.length; });
    return { name: mf.short_name || mf.name || '', color: `${mf.theme_color || ''}/${mf.background_color || ''}`, icon: hex(await crypto.subtle.digest('SHA-256', all)), img: icons[0] || '' };
  };
  const readOld = () => { try { return JSON.parse(localStorage.getItem('diary.home2') || 'null'); } catch (e) { return null; } };
  const diffOf = (old, snap) => old ? [old.icon !== snap.icon && '앱 아이콘 그림', old.name !== snap.name && `앱 이름('${snap.name}')`, old.color !== snap.color && '앱을 열 때 보이는 색'].filter(Boolean) : ['앱 아이콘 그림'];
  // 안내 창(실제·미리보기 같은 모양). onSkip이 없으면 미리보기라 아무것도 저장하지 않아요. '오늘 하루 묻지 않기'는 오늘 자정(한국 시각)까지만 쉬어요 — 다시 설치할 때까지 날마다 한 번씩 물어요
  const homeModal = (what, ios, onSkip) => {
    const old = $('wHomeV'); if (old) old.remove();
    const steps = ios
      ? `① 홈 화면의 하나찌 아이콘을 길게 눌러 <b>앱 삭제</b>(홈 화면에서 제거)<br>② <b>Safari</b>에서 <b>shgusdn56.github.io/diary</b> 열기<br>③ 아래쪽 <b>공유 단추 → 홈 화면에 추가</b><br>④ 새 아이콘으로 열고 Google 로그인 → 메뉴 → 휴대폰 알림에서 알림 다시 켜기`
      : `① 홈 화면의 하나찌 아이콘을 길게 눌러 <b>제거</b><br>② <b>Chrome</b>에서 <b>shgusdn56.github.io/diary</b> 열기<br>③ 오른쪽 위 <b>⋮ → 설치 및 바로가기 만들기 → 설치</b><br>④ 새 아이콘으로 열고 Google 로그인 → 메뉴 → 휴대폰 알림에서 알림 다시 켜기`;
    document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="wHomeV" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>앱을 다시 설치해 주세요</h2>
      ${onSkip ? '' : `<p class="note" style="color:#e8710a;font-weight:700">미리보기예요 (${ios ? '아이폰' : '안드로이드'}) — 눌러도 아무것도 저장되지 않아요</p>`}
      <p class="note" style="font-size:14px;line-height:1.7">하나찌가 업데이트되면서 <b>앱을 한 번 다시 설치해야 최신 상태로</b> 쓸 수 있어요. 지금 설치된 앱은 저절로 바뀌지 않는 부분이 있어서예요. 지우고 다시 설치해도 <b>일지 내용은 그대로</b>예요.</p>
      <div class="aubox" style="font-size:13.5px;line-height:1.8">${steps}</div>
      <div class="actions"><button class="ghost" id="wHomeVSkip">오늘 하루 묻지 않기</button><button class="go" id="wHomeVLater">나중에</button></div></div></div>`);
    const shut = (skip) => { close('wHomeV'); if (skip && onSkip) onSkip(); };
    $('wHomeVSkip').addEventListener('click', () => shut(true)); // 오늘 하루 쉬기 $('wHomeVLater').addEventListener('click', () => shut(false));
    $('wHomeV').querySelector('.wclose').addEventListener('click', () => shut(false));
  };
  if (stuck && window.crypto && crypto.subtle) setTimeout(async () => {
    let snap = null; try { snap = await homeSnap(); } catch (e) { return; } // 인터넷이 안 되면 다음에
    const save = () => { try { localStorage.setItem('diary.home2', JSON.stringify(snap)); } catch (e) {} };
    const old = readOld();
    if (!old) {
      let leg = null; try { leg = localStorage.getItem('diary.homev'); } catch (e) {}
      if (window.__FRESH || leg === 'face1') { save(); return; } // 이번에 새로 설치했거나, 이미 새 아이콘으로 설치한 분
    }
    if (old && old.name === snap.name && old.color === snap.color && old.icon === snap.icon) return;
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜
    let rest = ''; try { rest = localStorage.getItem('diary.homeRest') || ''; } catch (e) {}
    if (rest === today) return; // '오늘 하루 묻지 않기'를 누른 날
    homeModal(diffOf(old, snap), isIOS, () => { try { localStorage.setItem('diary.homeRest', today); } catch (e) {} });
    const t0 = Date.now(); const tick = () => { if (Date.now() - t0 > 10 * 60e3) return; if (document.body.classList.contains('locked') || document.querySelector('.modal.on:not(#wHomeV)')) { setTimeout(tick, 1500); return; } open('wHomeV'); }; tick();
  }, 7000);

  // ── 관리자(노현우님 전용) 메뉴: '재설치 안내 점검' — 지금 설치 정보, 이 기기 상태, 안내 창 미리보기
  if (CREATOR) {
    const acct = $('wAcct');
    if (acct) acct.insertAdjacentHTML('afterbegin', `<button class="mrowbtn" id="wHomeBtn" type="button"><span>재설치 안내 점검</span>${crTag()}<span class="chev">›</span></button>`);
    document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="wHomeAdm" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>재설치 안내 점검 ${crTag()}</h2>
      <p class="note">앱 아이콘 그림·앱 이름·열 때 색처럼 <b>설치할 때 기기에 박히는 것</b>이 바뀌면, 저절로 안 바뀌는 설치(아이폰 홈 화면 앱, Chrome이 아닌 브라우저로 설치한 안드로이드 앱)에 '앱을 다시 설치해 주세요' 창이 한 번 떠요. 따로 표시할 건 없어요 — 일지가 열릴 때마다 아래 '지금 설치 정보'를 그 기기가 처음 설치됐을 때 모습과 비교해 스스로 알아채요. Chrome으로 설치한 앱은 Chrome이 저절로 바꿔 줘서 안 떠요.</p>
      <div class="aubox"><div class="auh"><b>지금 설치 정보 (서버)</b></div><div id="wHomeNow" style="font-size:13.5px;line-height:1.8">불러오는 중…</div></div>
      <div class="aubox"><div class="auh"><b>이 기기</b></div><div id="wHomeDev" style="font-size:13.5px;line-height:1.8"></div></div>
      <div class="aubox"><div class="auh"><b>안내 창 미리보기</b></div><p class="note" style="margin:2px 0 8px">사용자에게 뜨는 창을 그대로 보여 줘요(눌러도 저장되지 않아요).</p>
        <div class="actions" style="justify-content:flex-start;margin:0;flex-wrap:wrap"><button type="button" class="ghost" id="wHomePvI">아이폰 창</button><button type="button" class="ghost" id="wHomePvA">안드로이드 창</button></div></div>
      <div class="actions"><button class="ghost" id="wHomeAdmNo">닫기</button></div></div></div>`);
    const fill = async () => {
      $('wHomeDev').innerHTML = '';
      let snap = null; try { snap = await homeSnap(); } catch (e) { $('wHomeNow').textContent = '설치 정보를 읽지 못했어요(인터넷 연결 확인).'; }
      if (snap) {
        const [tc, bc] = snap.color.split('/'), sw = (c) => `<span style="display:inline-block;width:14px;height:14px;border-radius:4px;border:1px solid #ccd;vertical-align:-2px;background:${c || 'transparent'}"></span> ${c || '없음'}`;
        $('wHomeNow').innerHTML = `<div style="display:flex;gap:12px;align-items:center"><img src="${snap.img}" alt="" style="width:56px;height:56px;border-radius:14px;border:1px solid #e3e7ee"><div>앱 이름: <b>${snap.name}</b><br>머리 색 ${sw(tc)} · 바탕색 ${sw(bc)}<br><span style="color:#6b7385;font-size:12px">아이콘 지문 ${snap.icon}</span></div></div>`;
      }
      const old = readOld();
      const st = !stuck ? '' : !old ? '<br>적어 둔 설치 모습이 아직 없어요(곧 적혀요).' : !snap ? '' : diffOf(old, snap).length && (old.icon !== snap.icon || old.name !== snap.name || old.color !== snap.color) ? `<br><b style="color:#d93025">이 기기 설치가 예전 모습이에요 → 안내 창이 떠요</b> (바뀐 것: ${diffOf(old, snap).join(', ')})` : '<br><b style="color:#188038">이 기기 설치가 지금 모습과 같아요 → 안내 안 떠요</b>';
      $('wHomeDev').innerHTML = devKind() + st;
    };
    if ($('wHomeBtn')) $('wHomeBtn').addEventListener('click', () => { closeMenu(); open('wHomeAdm'); fill(); });
    $('wHomeAdmNo').addEventListener('click', () => close('wHomeAdm')); $('wHomeAdm').querySelector('.wclose').addEventListener('click', () => close('wHomeAdm'));
    const pv = (ios) => { homeModal(['앱 아이콘 그림'], ios, null); open('wHomeV'); };
    $('wHomePvI').addEventListener('click', () => pv(true)); $('wHomePvA').addEventListener('click', () => pv(false));
  }
}

// ── 저장 공간 '이 일지 몫': 서버가 무료 1GB를 일지 주인 수로 나눠 config/quota에 적어 둬요(메뉴의 저장 공간 막대가 이 값을 써요)
onSnapshot(doc(fs, 'config', 'quota'), (s) => { const p = s.exists() ? +s.data().per || 0 : 0; if (p > 0) window.__QUOTA = p; }, () => {});

// ── 들어온 기록: 일지를 열 때마다(같은 기기는 10분에 한 번) 누가·언제·어떤 기기로 들어왔는지 남겨요. 주인만 봐요(7일 보관)
// 그리고 사람마다 '마지막 사용일·버전' 한 줄(usage)을 남겨요 — 제작자만 봐요(일지 내용·접속 기록은 아님)
const devOf = (ua) => {
  const os = /iPhone|iPad|iPod/.test(ua) ? '아이폰' : /Android/.test(ua) ? '안드로이드' : /Windows/.test(ua) ? '윈도우' : /Mac OS X/.test(ua) ? '맥' : '기타';
  const br = /SamsungBrowser/.test(ua) ? '삼성 인터넷' : /NAVER\(inapp|NAVER/.test(ua) ? '네이버 앱' : /KAKAOTALK/.test(ua) ? '카카오톡' : /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : '브라우저';
  const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true ? ' · 홈 화면 앱' : '';
  return `${os} · ${br}${app}`;
};
// 휴대폰 기종: 기종 코드(예: SM-S928N)를 알아내서 알기 쉬운 이름(갤럭시 S24 울트라)으로 — 모르는 코드는 코드 그대로
const GX = { S90: 'S22', S91: 'S23', S92: 'S24', S93: 'S25', S94: 'S26' }, GXV = { 1: '', 6: '+', 8: ' 울트라', 7: ' 엣지' };
function modelName(m) {
  if (!m) return ''; const c = m.toUpperCase();
  let x = c.match(/^SM-S(9[0-4])(\d)/); if (x && GX['S' + x[1]]) return `갤럭시 ${GX['S' + x[1]]}${GXV[x[2]] != null ? GXV[x[2]] : ''} (${m})`;
  x = c.match(/^SM-S7(\d)1/); if (x) return `갤럭시 S2${+x[1] + 2} FE (${m})`;
  x = c.match(/^SM-F9(\d)6/); if (x) return `갤럭시 Z 폴드${+x[1] + 1} (${m})`;
  const FL = { F731: '5', F741: '6', F761: '7 FE', F766: '7' }; x = c.match(/^SM-(F7\d\d)/); if (x && FL[x[1]]) return `갤럭시 Z 플립${FL[x[1]]} (${m})`;
  x = c.match(/^SM-([AM])(\d{2})/); if (x) return `갤럭시 ${x[1]}${x[2]} (${m})`;
  return m;
}
async function deviceModel() {
  const ua = navigator.userAgent; if (/iPhone/.test(ua)) return '아이폰'; if (/iPad/.test(ua)) return '아이패드';
  let m = (ua.match(/Android [\d.]+;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?\)/) || [])[1] || '';
  if (m === 'K' || /^wv$/.test(m)) m = '';
  try { if (!m && navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) { const h = await navigator.userAgentData.getHighEntropyValues(['model']); m = h.model || ''; } } catch (e) {}
  return modelName(m.trim()).slice(0, 60);
}
const shortHash = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
(async () => {
  // 일지에 정해 둔 내 이름을 먼저 불러와서 남겨요(아직 안 불러왔으면 Google 계정 이름이 남던 문제)
  try { const x = await getDoc(doc(fs, `spaces/${SID}/profiles/${U.uid}`)); if (x.exists() && x.data().name) W.profCache[U.uid] = { ...(W.profCache[U.uid] || {}), ...x.data() }; } catch (e) {}
  const model = await deviceModel();
  const k = 'diary.vlog.' + SID; let last = 0;
  try { last = +localStorage.getItem(k) || 0; } catch (e) {}
  if (Date.now() - last > 10 * 60e3) {
    try { localStorage.setItem(k, String(Date.now())); } catch (e) {}
    addDoc(collection(fs, `vlog/${SID}/v`), { by: U.uid, email: U.email || '', name: myName(), at: Date.now(), ua: devOf(navigator.userAgent), dev: model, b: BUILD_NOW }).catch(() => {});
  }
  // 사용 현황: 사람마다 한 줄 + 기기(기종·브라우저)마다 마지막 접속 — 제작자만 봐요
  const ua = devOf(navigator.userAgent), dk = shortHash(model + '|' + ua);
  const push = !!devId() && 'Notification' in window && Notification.permission === 'granted'; // 이 기기로 알림을 받는지
  setDoc(doc(fs, 'usage', U.uid), { email: U.email || '', name: myName(), at: Date.now(), b: BUILD_NOW, sid: SID, own: space.owner === U.uid, devs: { [dk]: { ua, model, at: Date.now(), b: BUILD_NOW, push } } }, { merge: true }).catch(() => {});
})();
// 사용 현황에 '쓰는 기능'도 한 줄(켜고 끈 것만): 수정 알림·오늘 일정 알림·달력 연동·PDF 백업 — 바뀌었을 때만 적어요(일지 내용은 아님)
W.ftCal = null; let ftT = 0;
function ftKick() {
  clearTimeout(ftT); ftT = setTimeout(() => {
    if (W.ftCal === null) return; // 달력 설정을 아직 못 읽었으면 기다려요
    const mJ = nset.mJ && typeof nset.mJ === 'object' ? nset.mJ : {}, pdf = (space.owner === U.uid && space.pdf) || {};
    const ft = { edit: nset.on === true, morn: (nset.mOn === true ? 1 : 0) + Object.keys(mJ).length, cal: W.ftCal.st, calAt: W.ftCal.at || 0, pdf: pdf.on === true };
    const k = 'diary.ft.' + U.uid, j = JSON.stringify({ ...ft, calAt: Math.floor(ft.calAt / 36e5) }); // 맞춘 때는 시간 단위로만 비교(자주 쓰지 않게)
    let was = ''; try { was = localStorage.getItem(k) || ''; } catch (e) {}
    if (was === j) return;
    setDoc(doc(fs, 'usage', U.uid), { ft: { ...ft, at: Date.now() } }, { merge: true }).then(() => { try { localStorage.setItem(k, j); } catch (e) {} }).catch(() => {});
  }, 4000);
}
onSnapshot(nref(), () => ftKick(), () => {});
// 권한이 끝나 지울 날이 정해진 사람: 일지를 열 때마다 안내 창(지우기 전에 내보낼 수 있게)
onSnapshot(doc(fs, 'purge', U.uid), (s) => {
  if (!s.exists() || $('wPurgeNote')) return; const x = s.data(), d = new Date(x.due || 0), left = Math.max(0, Math.ceil(((x.due || 0) - Date.now()) / 864e5));
  document.body.insertAdjacentHTML('beforeend', `<div class="modal on" id="wPurgeNote" role="dialog" aria-modal="true"><div class="sheet"><h2>일지 사용 권한이 끝났어요</h2>
  <p class="note" style="font-size:14px;line-height:1.7">이 계정의 하나찌 사용 권한이 끝났어요. <b>${d.getMonth() + 1}월 ${d.getDate()}일${left ? `(${left}일 뒤)` : ''}</b>에 이 계정의 일지 내용과 설정이 <b>모두 지워지고 되돌릴 수 없어요.</b></p>
  <p class="note" style="font-size:14px;line-height:1.7">남겨 둘 내용이 있으면 그 전에 메뉴 → <b>파일로 내보내기</b>로 PDF·Word 파일로 저장해 주세요. 궁금한 점은 일지를 열어 준 분께 물어봐 주세요.</p>
  <div class="actions"><button class="go" id="wPurgeOk">알겠어요</button></div></div></div>`);
  $('wPurgeOk').addEventListener('click', () => $('wPurgeNote').remove());
}, () => {});
// 알려 두기: 구성원은 '주인이 들어온 기록을 볼 수 있어요', 다른 일지 주인은 '제작자는 마지막 사용일·버전만 봐요'
(() => {
  const note = $('wShareNote'); if (!note) return;
  const add = () => {
    if (note.querySelector('.wvnote')) return;
    const s = document.createElement('span'); s.className = 'wvnote';
    s.textContent = CREATOR ? ' 누가 언제·어떤 기기로 들어왔는지와 켜 둔 기능은 메뉴 → 사용 현황에서 볼 수 있어요(노현우님만).' : ' 일지를 연 시각, 기기 종류(휴대폰 기종·브라우저), 알림·달력 연동을 켰는지는 서비스 관리를 위해 제작자만 볼 수 있어요. 일지 내용은 남지 않아요.';
    note.appendChild(s);
  };
  new MutationObserver(add).observe(note, { childList: true, characterData: true, subtree: true }); add();
})();
// 메뉴 '사용 현황'(제작자 전용): 일지별로 사람마다 마지막 접속 → 이름을 누르면 켜 둔 기능, 쓰는 기기·버전, 그 사람의 접속 내역(7일)
{
  const st5 = document.createElement('style');
  st5.textContent = `#wVlBody { max-height: 64vh; overflow: auto; margin-top: 6px; }
.wug { border: 1px solid var(--line, #e3e7ee); border-radius: 12px; margin: 10px 0; overflow: hidden; }
.wugh { display: flex; align-items: baseline; gap: 6px; padding: 10px 12px 6px; font-size: 13.5px; font-weight: 700; color: var(--blue-d, #174ea6); } .wugh small { font-weight: 600; color: var(--mute, #6b7385); font-size: 12px; }
.wup { border-top: 1px solid var(--line, #e3e7ee); } .wup > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px; padding: 10px 12px; font-size: 14px; } .wup > summary::-webkit-details-marker { display: none; }
.wup > summary b { font-weight: 600; } .wup > summary .wt { margin-left: auto; color: var(--mute, #6b7385); font-size: 12.5px; white-space: nowrap; } .wup > summary::after { content: '›'; color: var(--mute, #6b7385); transition: transform .15s; } .wup[open] > summary::after { transform: rotate(90deg); }
.wrole { font-size: 11px; font-weight: 700; border-radius: 6px; padding: 1px 6px; background: var(--blue-l, #e8f0fe); color: var(--blue, #1f5bc4); } .wrole.mem { background: #f1f3f4; color: #5f6368; }
.wdev { padding: 0 12px 8px 14px; font-size: 12.5px; color: var(--mute, #6b7385); line-height: 1.7; } .wdev b { color: var(--txt, #1f2329); font-weight: 600; } .wold, .wlr .wold { color: #e8710a; font-weight: 700; }
.wplog { margin: 0 12px 10px 14px; border-top: 1px solid var(--line, #e3e7ee); } .wplog .wlh { font-size: 12px; font-weight: 700; color: var(--mute, #6b7385); padding: 7px 0 3px; }
.wjs .wugh { align-items: center; padding-bottom: 10px; } .wjs .wugh small { flex: 1; min-width: 0; }
.wjsb { flex: none; border: 1px solid var(--blue, #1f5bc4); background: transparent; color: var(--blue, #1f5bc4); border-radius: 999px; padding: 4px 14px; font-size: 12.5px; font-weight: 700; cursor: pointer; } .wjsb:disabled { opacity: .5; }
.wjs .wlr em { font-style: normal; font-weight: 700; color: var(--blue, #1f5bc4); margin-left: 4px; } .wjs .wlr { padding: 8px 12px; } .wjs .wjsum { border-top-style: solid; background: var(--blue-l, #e8f0fe); }
.wft { padding: 0 12px 6px 14px; font-size: 12.5px; line-height: 1.7; color: var(--txt, #1f2329); } .won { color: #188038; font-weight: 700; }
.wtag { font-size: 11px; font-weight: 700; border-radius: 6px; padding: 1px 6px; background: #e6f4ea; color: #188038; } .wtag.bad { background: #fef0e1; color: #e8710a; }
.wpurge { padding: 0 12px 12px 14px; text-align: right; font-size: 12.5px; } .wpurge button { border: 1px solid #d93025; color: #d93025; background: transparent; border-radius: 999px; padding: 5px 14px; font-size: 12.5px; font-weight: 700; cursor: pointer; } .wpurge button:disabled { opacity: .55; }
.wsl > summary { list-style: none; cursor: pointer; } .wsl > summary::-webkit-details-marker { display: none; } .wsl > summary span::after { content: '›'; display: inline-block; margin-left: 6px; width: 8px; text-align: center; transition: transform .15s; } .wsl[open] > summary span::after { transform: rotate(90deg); }
.wsl:first-of-type > summary { border-top-style: solid; } .wsn { display: flex; flex-wrap: wrap; gap: 5px; padding: 2px 12px 9px; } .wsn span { font-size: 12.5px; background: var(--blue-l, #e8f0fe); color: var(--blue-d, #174ea6); border-radius: 999px; padding: 2px 9px; } .wsn i { font-style: normal; font-size: 11px; } .wsn em { font-style: normal; font-size: 12.5px; color: var(--mute, #6b7385); }
.wlr { display: flex; gap: 8px; padding: 5px 12px; font-size: 12.5px; border-top: 1px dashed var(--line, #e3e7ee); } .wlr b { font-weight: 600; flex: none; } .wlr span { margin-left: auto; color: var(--mute, #6b7385); text-align: right; }`;
  document.head.appendChild(st5);
  document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wVlModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>사용 현황</h2>
  <p class="note">일지별로 누가 마지막으로 언제 들어왔는지예요. 이름을 누르면 켜 둔 기능(알림·달력 연동·PDF 백업), 쓰는 기기·버전, 7일 동안 언제 어떻게 들어왔는지가 나와요. 켜 둔 기능은 그 사람이 마지막으로 앱을 열었을 때 기준이에요. 일지 내용은 남지 않아요.</p>
  <div class="wug wsum" id="wVlSum" hidden></div>
  <div class="wug wjs"><div class="wugh">일지 개수<small>내용은 안 봐요</small><button type="button" class="wjsb" id="wJStat">세기</button></div><div id="wJsBody"></div></div>
  <div class="wug wjs"><div class="wugh">일지 용량<small>사람마다 쓰는 저장 공간(대략) · 내용은 안 봐요</small><button type="button" class="wjsb" id="wJSize">세기</button></div><div id="wJzBody"></div></div>
  <div id="wVlBody"></div><div class="msg" id="wVlMsg"></div></div></div>`);
  // 일지 용량 세기: 서버가 일지마다 문서 크기만 더해 와요(서버 계정이라 '관리자 열람' 알림이 가지 않아요)
  $('wJSize').addEventListener('click', async () => {
    const b = $('wJSize'), box = $('wJzBody'), row = (l, r, c) => `<div class="wlr${c ? ' ' + c : ''}"><b>${l}</b><span>${r}</span></div>`;
    const mb = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'MB' : Math.max(0.1, n / 1e3).toFixed(1) + 'kB';
    b.disabled = true; box.innerHTML = row('세는 중… (1~2분 걸릴 수 있어요)', '');
    try {
      const r = await addDoc(collection(fs, 'jobs'), { kind: 'jsizes', by: U.uid, at: Date.now() });
      const un = onSnapshot(r, (sn) => { const x = sn.data(); if (!x || !x.status) return; un(); b.disabled = false; b.textContent = '다시 세기';
        const R = x.result; if (x.status !== 'done' || !R) { box.innerHTML = row('못 셌어요', esc(x.msg || '')); return; }
        const L = R.list.filter((o) => o.t > 0), tot = L.reduce((a, o) => a + o.t, 0);
        box.innerHTML = row(`모두 <em>${mb(tot)}</em>`, `무료 1GB 중 ${(tot / 1e9 * 100).toFixed(1)}% · 일지 주인 몫 ${R.per ? mb(R.per) : '모름'}`, 'wjsum')
          + L.map((o) => row(`${esc(o.name)} <em>${mb(o.t)}</em>`, [o.sp ? `주인인 일지 ${o.sp}개` : '공유자', `글 ${mb(o.days)}`, o.photos ? `사진 ${mb(o.photos)}` : '', `그 밖 ${mb(o.etc)}`, R.per && o.sp ? `몫의 ${(o.t / R.per * 100).toFixed(1)}%` : ''].filter(Boolean).join(' · '))).join(''); }, () => {});
    } catch (er) { b.disabled = false; box.innerHTML = row('못 셌어요', esc(er.code || er.message)); }
  });
  // 일지 개수 세기: 서버가 사람마다 일지 개수만 세어 와요(서버 계정이 읽어서 '관리자 열람' 알림이 가지 않아요)
  $('wJStat').addEventListener('click', async () => {
    const b = $('wJStat'), box = $('wJsBody'), row = (l, r, c) => `<div class="wlr${c ? ' ' + c : ''}"><b>${l}</b><span>${r}</span></div>`;
    b.disabled = true; box.innerHTML = row('세는 중…', '');
    try {
      const r = await addDoc(collection(fs, 'jobs'), { kind: 'jstats', by: U.uid, at: Date.now() });
      const un = onSnapshot(r, (sn) => { const x = sn.data(); if (!x || !x.status) return; un(); b.disabled = false; b.textContent = '다시 세기';
        const R = x.result; if (x.status !== 'done' || !R) { box.innerHTML = row('못 셌어요', esc(x.msg || '')); return; }
        box.innerHTML = row(`일지 2개 이상 <em>${R.many.length}명</em>`, `직접 만든 사람 ${R.mk}명 · 나 빼고 ${R.n}명 중`, 'wjsum')
          + R.many.map((o) => row(`${esc(o.name)} <em>${o.t}개</em>`, [o.sh ? `함께 ${o.sh}` : '', o.pv ? `나만 ${o.pv}` : '', o.mk ? `직접 만든 ${o.mk}` : ''].filter(Boolean).join(' · '))).join(''); }, () => {});
    } catch (er) { b.disabled = false; box.innerHTML = row('못 셌어요', esc(er.code || er.message)); }
  });
  $('wVlModal').querySelector('.wclose').addEventListener('click', () => close('wVlModal'));
  const acct = $('wAcct');
  if (acct && CREATOR) acct.insertAdjacentHTML('afterbegin', `<button class="mrowbtn" id="wVlBtn" type="button"><span>사용 현황</span>${crTag()}<span class="chev">›</span></button>`); // 사용 현황은 관리자(제작자)만
  const when = (t) => { if (!t) return ''; const d = new Date(t), m = Math.round((Date.now() - t) / 60e3); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const ver = (b) => b ? `v${esc(b)}${b < BUILD_NOW ? ' <span class="wold">옛 버전</span>' : ''}` : '버전 모름';
  const how = (ua) => esc(String(ua || '').replace(/^[^·]+· /, '')); // 'OS · 브라우저 · 홈 화면 앱' → 브라우저·방식만
  // 위: 쓰는 기기(기기마다 기종 · 브라우저/방식 · 버전)
  const devHtml = (x) => { const ds = Object.values(x.devs || {}).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 5);
    return ds.length ? ds.map((d) => `<div><b>${esc(d.model || '기종 모름')}</b> · ${how(d.ua)} · ${ver(d.b || x.b)}${d.push === true ? ' · <span class="won">알림 받음</span>' : d.push === false ? ' · 알림 안 받음' : ''}</div>`).join('')
      : `<div>기기 정보는 이 사람이 새 버전으로 열면 보여요 · ${ver(x.b)}</div>`; };
  // 켜 둔 기능(그 사람이 마지막으로 열었을 때 기준)
  const calTxt = (f) => f.cal === 'on' ? `<span class="won">켜짐</span>${f.calAt ? ` (마지막으로 맞춘 때 ${esc(when(f.calAt))})` : ''}` : f.cal === 'bad' ? '<span class="wold">연결 풀림</span>' : f.cal === 'conn' ? '연결만 함' : '안 씀';
  const onOff = (v) => v ? '<span class="won">켜짐</span>' : '꺼짐';
  const ftHtml = (x) => { const f = x.ft; if (!f) return '<div class="wft">켜 둔 기능은 이 사람이 새 버전으로 열면 보여요</div>';
    return `<div class="wft"><div>달력 연동: ${calTxt(f)}</div><div>수정 알림: ${onOff(f.edit)} · 오늘 일정 알림: ${f.morn ? `<span class="won">${f.morn}개 일지</span>` : '꺼짐'}${x.own ? ` · PDF 백업: ${onOff(f.pdf)}` : ''}</div></div>`; };
  const tags = (x) => { const f = x.ft || {}; return (f.cal === 'on' ? '<span class="wtag">달력</span>' : f.cal === 'bad' ? '<span class="wtag bad">달력 풀림</span>' : '') + (Object.values(x.devs || {}).some((d) => d.push === true) || f.edit || f.morn ? '<span class="wtag">알림</span>' : ''); };
  // 아래: 그 사람의 접속 내역(일지마다 최근 기록을 한 번만 받아 와서 사람별로 나눠요)
  const logCache = new Map();
  async function personLog(sid, uid, box) {
    if (box.dataset.done) return; box.dataset.done = '1'; box.innerHTML = '<div class="wlr"><span>불러오는 중…</span></div>';
    try {
      if (!logCache.has(sid)) logCache.set(sid, getDocs(query(collection(fs, `vlog/${sid}/v`), orderBy('at', 'desc'), limit(300))).then((q) => q.docs.map((d) => d.data())));
      const rows = (await logCache.get(sid)).filter((x) => x.by === uid);
      const main = rows[0] && rows[0].dev; // 기종은 위에 있으니, 다른 기기로 들어온 줄에만 붙여요
      box.innerHTML = '<div class="wlh">접속 내역 (7일)</div>' + (rows.map((x) => `<div class="wlr"><b>${esc(when(x.at))}</b><span>${x.dev && x.dev !== main ? esc(x.dev) + ' · ' : ''}${how(x.ua) || '브라우저'}</span></div>`).join('') || '<div class="wlr"><span>최근 7일 기록이 없어요</span></div>');
    } catch (er) { logCache.delete(sid); box.innerHTML = `<div class="wlr"><span>불러오지 못했어요: ${esc(er.code || er.message)}</span></div>`; box.dataset.done = ''; }
  }
  let pend = new Map(); const dstr = (t) => { const d = new Date(t); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
  async function openVl() {
    closeMenu(); say('wVlMsg', '불러오는 중…'); $('wVlBody').innerHTML = ''; open('wVlModal');
    try {
      const [u, pq] = await Promise.all([getDocs(query(collection(fs, 'usage'), orderBy('at', 'desc'), limit(300))), getDocs(collection(fs, 'purge')).catch(() => ({ docs: [] }))]);
      pend = new Map(pq.docs.map((d) => [d.id, d.data()]));
      const by = new Map();
      for (const d of u.docs) { const x = { id: d.id, ...d.data() }, k = x.sid || '?'; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
      if (!by.has(SID)) by.set(SID, []);
      const groups = [...by.entries()].sort((a, b) => (a[0] === SID ? -1 : b[0] === SID ? 1 : Math.max(...b[1].map((x) => x.at || 0)) - Math.max(...a[1].map((x) => x.at || 0))));
      $('wVlBody').innerHTML = groups.map(([sid, xs]) => {
        xs.sort((a, b) => (b.own ? 1 : 0) - (a.own ? 1 : 0) || (b.at || 0) - (a.at || 0));
        const ow = xs.find((x) => x.own), title = sid === SID ? '내 일지' : `${esc((ow && (ow.name || ow.email)) || '이름 모름')}님의 일지`;
        return `<div class="wug"><div class="wugh">${title}<small>· ${xs.length}명</small></div>`
          + xs.map((x) => `<details class="wup" data-sid="${esc(sid)}" data-uid="${esc(x.id)}"><summary><b>${esc(x.name || x.email || '')}</b><span class="wrole${x.own ? '' : ' mem'}">${x.own ? '주인' : '공유자'}</span>${tags(x)}${pend.has(x.id) ? '<span class="wtag bad">지울 예정</span>' : ''}<span class="wt">${esc(when(x.at))}</span></summary>${ftHtml(x)}<div class="wdev">${devHtml(x)}</div><div class="wplog"></div>${x.id === U.uid ? '' : pend.has(x.id) ? `<div class="wpurge"><span class="wold">${esc(dstr(pend.get(x.id).due))}에 지워져요(보류 중)</span> <button type="button" data-pcancel="${esc(x.id)}">지우기 취소</button></div>` : `<div class="wpurge"><button type="button" data-purge="${esc(x.id)}" data-nm="${esc(x.name || x.email || '')}">지우고 권한에서 빼기</button></div>`}</details>`).join('') + '</div>';
      }).join('');
      // 맨 위 모아 보기: 전체 몇 명 중 달력 연동·알림을 쓰는 사람
      const all = u.docs.map((d) => d.data()), n = all.length, cnt = (fn) => all.filter(fn).length;
      const sm = $('wVlSum'); sm.hidden = !n;
      const nm = (x) => esc(x.name || x.email || '이름 모름'), F = (x) => x.ft || {};
      // 줄을 누르면 해당하는 사람 이름이 펼쳐져요
      const line = (l, fn, extra) => { const xs = all.filter(fn).sort((a, b) => (b.at || 0) - (a.at || 0));
        return `<details class="wsl"><summary class="wlr"><b>${l}</b><span>${xs.length}명${extra || ''}</span></summary><div class="wsn">${xs.length ? xs.map((x) => `<span>${nm(x)}${extra && F(x).cal === 'bad' ? ' <i class="wold">풀림</i>' : ''}</span>`).join('') : '<em>없어요</em>'}</div></details>`; };
      const bad = cnt((x) => F(x).cal === 'bad');
      sm.innerHTML = `<div class="wugh"><span style="flex:none">모아 보기</span><small>전체 ${n}명 · 켜 둔 기능은 새 버전으로 연 사람만 세요(${cnt((x) => x.ft)}명) · 누르면 누군지 보여요</small></div>`
        + line('달력 연동', (x) => F(x).cal === 'on' || F(x).cal === 'bad', bad ? ` · 연결 풀림 ${bad}명` : '')
        + line('휴대폰 알림 받음', (x) => Object.values(x.devs || {}).some((d) => d.push === true))
        + line('수정 알림', (x) => F(x).edit) + line('오늘 일정 알림', (x) => F(x).morn) + line('PDF 백업(주인)', (x) => F(x).pdf)
        + line('최신 버전(v' + BUILD_NOW + ')', (x) => (x.b || 0) >= BUILD_NOW) + line('7일 안에 연 사람', (x) => Date.now() - (x.at || 0) < 7 * 864e5)
        + line('새 버전을 아직 안 연 사람', (x) => !x.ft);
      $('wVlBody').querySelectorAll('.wup').forEach((el) => el.addEventListener('toggle', () => { if (el.open) personLog(el.dataset.sid, el.dataset.uid, el.querySelector('.wplog')); }));
      say('wVlMsg', '');
    } catch (er) { say('wVlMsg', '불러오지 못했어요: ' + (er.code || er.message), true); }
  }
  if ($('wVlBtn')) $('wVlBtn').addEventListener('click', openVl);
  // 지우고 권한에서 빼기(노현우님 전용): 서버가 먼저 무엇이 몇 개인지 세어 보여 주고, '지금 바로' 또는 'N일 보류 뒤'를 골라요
  const purgeJob = (x) => new Promise(async (ok, no) => {
    try { const r = await addDoc(collection(fs, 'jobs'), { by: U.uid, at: Date.now(), ...x });
      const t = setTimeout(() => { un(); no(new Error('서버가 대답하지 않아요')); }, 300000);
      const un = onSnapshot(r, (sn) => { const y = sn.data(); if (!y || !y.status) return; clearTimeout(t); un(); y.status === 'done' ? ok(y) : no(new Error(y.msg || '못 했어요')); }, () => {});
    } catch (er) { no(er); }
  });
  document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wPgModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>지우고 권한에서 빼기 ${crTag()}</h2>
  <p class="note" id="wPgWho"></p><div class="wpgl" id="wPgList"></div>
  <div class="wpgo" id="wPgOpts">
    <label class="chk" id="wPgOnlyL"><input type="radio" name="wPg" value="only"><span><b>명단에서만 빼기</b><br><small>새 일지를 만들 수 없게만 해요. 이미 만든 일지와 계정은 그대로 남아요.</small></span></label>
    <label class="chk"><input type="radio" name="wPg" value="later" checked><span><b>보류했다가 <input type="number" id="wPgDays" min="1" max="365" value="7" inputmode="numeric">일 뒤에 지우기</b><br><small>새 일지 허락 명단에서는 바로 빠져요. 그 사람이 일지를 열면 '권한이 끝나 며칠 뒤 지워진다'는 안내 창이 떠서, 그동안 필요한 내용을 내보낼 수 있어요. 지우기 전에는 사용 현황에서 취소할 수 있어요.</small></span></label>
    <label class="chk"><input type="radio" name="wPg" value="now"><span><b>지금 바로 완전히 지우기</b><br><small>위 내용이 바로 모두 지워지고 되돌릴 수 없어요.</small></span></label>
  </div>
  <div class="actions"><button class="ghost" id="wPgNo">취소</button><button class="go wdgo" id="wPgGo">진행</button></div><div class="msg" id="wPgMsg"></div></div></div>`);
  { const st = document.createElement('style'); st.textContent = `#wPgModal .wpgl { font-size: 13px; line-height: 1.7; background: var(--kf3f6fb, #f3f6fb); border-radius: 10px; padding: 8px 12px; margin: 6px 0 10px; } #wPgModal .wpgl:empty { display: none; }
#wPgModal .wpgo label { display: flex; gap: 8px; align-items: flex-start; padding: 8px 2px; border-top: 1px solid var(--line, #e3e7ee); font-size: 14px; } #wPgModal .wpgo small { color: var(--mute, #6b7385); font-size: 12.5px; line-height: 1.5; } #wPgModal .wpgo input[type=radio] { margin-top: 3px; }
#wPgModal #wPgDays { width: 52px; height: 28px; border: 1px solid var(--line, #d9e1ee); border-radius: 8px; text-align: center; font: inherit; font-weight: 700; margin: 0 2px; }
#wPgModal .wdgo { background: #d93025 !important; }`; document.head.appendChild(st); }
  let pgCur = null;
  $('wPgNo').addEventListener('click', () => close('wPgModal')); $('wPgModal').querySelector('.wclose').addEventListener('click', () => close('wPgModal'));
  // o: { uid } 또는 { email }(새 일지 허락 명단에서), name, allowList(명단에서 연 것), done(끝난 뒤 할 일)
  W.purgeAsk = async (o) => {
    pgCur = o; const nm = o.name || o.email || '이 사람';
    $('wPgWho').textContent = `${nm}님에 대해 서버가 남은 것을 세는 중…`; $('wPgList').innerHTML = ''; say('wPgMsg', '');
    $('wPgOnlyL').style.display = o.allowList ? '' : 'none'; document.querySelector('#wPgModal input[value=' + (o.allowList ? 'only' : 'later') + ']').checked = true;
    $('wPgGo').disabled = true; open('wPgModal');
    try {
      const R = (await purgeJob({ kind: 'purge-user', ...(o.uid ? { uid: o.uid } : { email: o.email }), dry: true })).result || {};
      const lines = [...(R.own || []).map((x) => `· ${nm}님이 주인인 일지 — 날짜 기록 ${x.days}개${x.others ? ` (함께 쓰는 사람 ${x.others}명도 더는 못 봐요)` : ''}`),
        ...((R.mem || []).length ? [`· 다른 일지 ${R.mem.length}개의 공유 명단·이름·알림 설정·접속 기록 ${R.vlog}개 (그 일지 내용은 그대로)`] : []),
        ...((R.misc || []).length ? ['· ' + R.misc.join(', ')] : [])];
      $('wPgWho').textContent = `${nm}님(${R.email || o.email || '메일 모름'})` + (R.noAcct ? ' — 아직 로그인한 적이 없어서 지울 흔적이 없어요. 진행하면 명단에서만 빠져요.' : lines.length ? '에게 남아 있는 것:' : ' — 남은 흔적이 없어요.');
      $('wPgList').innerHTML = lines.map(esc).join('<br>');
      $('wPgOpts').hidden = !!R.noAcct; $('wPgOpts').style.display = R.noAcct ? 'none' : ''; $('wPgGo').disabled = false;
    } catch (er) { $('wPgWho').textContent = '세지 못했어요: ' + (er.message || er); }
  };
  $('wPgGo').addEventListener('click', async () => {
    const o = pgCur; if (!o) return; const nm = o.name || o.email || '이 사람';
    const how = $('wPgOpts').hidden ? 'now' : (document.querySelector('#wPgModal input[name=wPg]:checked') || {}).value;
    const days = Math.max(1, Math.min(365, Math.round(+$('wPgDays').value || 7)));
    if (how === 'now' && !$('wPgOpts').hidden && !confirm(`정말 지금 지울까요? ${nm}님의 일지 내용과 로그인 계정이 완전히 사라지고 되돌릴 수 없어요.`)) return;
    $('wPgGo').disabled = true; say('wPgMsg', '서버에 부탁하는 중…');
    try {
      let msg;
      if (how === 'only') { await updateDoc(doc(fs, 'config', 'allow'), 'emails', arrayRemove(o.email), new FieldPath('names', o.email), deleteField()); msg = '명단에서 뺐어요. 이미 만든 일지는 그대로 남아요.'; }
      else msg = (await purgeJob({ kind: 'purge-user', ...(o.uid ? { uid: o.uid } : { email: o.email }), ...(how === 'later' ? { days } : {}) })).msg;
      close('wPgModal'); $('wPgGo').disabled = false; if (o.done) o.done(msg); else alert(msg);
    } catch (er) { $('wPgGo').disabled = false; say('wPgMsg', '못 했어요: ' + (er.message || er), true); }
  });
  $('wVlBody').addEventListener('click', async (e) => {
    const c = e.target.closest('[data-pcancel]');
    if (c) { if (!confirm('보류 중인 지우기를 취소할까요? 새 일지 허락 명단에 있었다면 다시 넣어 둬요.')) return; c.disabled = true; try { const y = await purgeJob({ kind: 'purge-cancel', uid: c.dataset.pcancel }); await openVl(); say('wVlMsg', y.msg); } catch (er) { c.disabled = false; alert('못 했어요: ' + (er.message || er)); } return; }
    const b = e.target.closest('[data-purge]'); if (!b) return;
    W.purgeAsk({ uid: b.dataset.purge, name: b.dataset.nm, done: async (msg) => { await openVl(); say('wVlMsg', msg); } });
  });
}

// ── 새 판 자동 적용: 열어 둔 일지도 5분마다·돌아올 때마다 새 판을 확인해서, 쓰는 중이 아니면 저절로 새로고침해요
(() => {
  if (!BUILD_NOW) return;
  const busy = () => { const a = document.activeElement; return !!(a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) || !!document.querySelector('.modal.on'); };
  let newer = 0, checking = false;
  const toast = (t) => { const d = document.createElement('div'); d.textContent = t; d.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));z-index:2147483004;background:#1f5bc4;color:#fff;font:600 14px system-ui,sans-serif;padding:10px 18px;border-radius:20px;box-shadow:0 4px 14px rgba(0,0,0,.2)'; document.body.appendChild(d); };
  const offer = () => { if (document.getElementById('wNew')) return; const b = document.createElement('button'); b.id = 'wNew'; b.type = 'button'; b.textContent = '새 버전이 있어요 · 눌러서 새로고침'; b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));z-index:2147483001;border:0;border-radius:20px;padding:10px 18px;background:#1f5bc4;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.2)'; b.onclick = () => location.reload(); document.body.appendChild(b); };
  const apply = () => { if (!newer || document.hidden) return; if (busy()) { offer(); return; } toast(`새 버전(v${newer})으로 바꾸는 중…`); setTimeout(() => location.reload(), 1200); };
  async function check() {
    if (checking) return; checking = true;
    try {
      const r = await fetch('./?v=' + Date.now(), { cache: 'no-store' }); const t = await r.text();
      const b = +((t.match(/const BUILD = (\d+);/) || [])[1] || 0);
      if (b > BUILD_NOW) { newer = b; apply(); }
    } catch (e) {} finally { checking = false; }
  }
  setInterval(check, 5 * 60e3);
  check(); // 열자마자 한 번: 연결이 느려 휴대폰에 저장된 옛 화면으로 열렸으면 곧바로 새 판으로 바꿔요
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (newer) apply(); else check(); } });
  document.addEventListener('focusout', () => setTimeout(() => { if (newer && !busy() && document.getElementById('wNew')) apply(); }, 3000)); // 쓰기를 마치고 저장될 틈(3초)을 둔 뒤 바꿔요
})();

// 앱 아이콘의 숫자 뱃지: 휴대폰은 알림 창에 남아 있는 이 앱 알림 수를 아이콘에 달아요.
// 일지 화면이 종 알림(안 본 수정 알림)에 맞춰 직접 정리해요. 옛 화면일 때만 열면 모두 지워요.
(() => {
  if (!('serviceWorker' in navigator)) return;
  const clear = async () => {
    if (document.hidden) return;
    // 새 일지 화면은 '종 알림 중 안 본 수정 알림'에 맞춰 직접 뱃지를 맞춰요(app.html의 syncAppBadge)
    if (typeof window.__appBadgeSync === 'function') { window.__appBadgeSync(); return; }
    try {
      const reg = await navigator.serviceWorker.getRegistration(new URL(window.__WEBJS ? '../' : './', location.href).href);
      if (reg && reg.getNotifications) (await reg.getNotifications()).forEach((n) => n.close());
    } catch (e) {}
    try { if (navigator.clearAppBadge) await navigator.clearAppBadge(); } catch (e) {}
  };
  setTimeout(clear, 1500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(clear, 800); });
})();

// ── 달력 연동: 일지의 근무·메모·일정 줄을 내 Google 캘린더에 넣고, 일지가 바뀌면 서버(functions/gcal.js)가 1~2분 안에 맞춰요
//  설정은 calcfg/{나}(나만 읽고 씀). Google 허락은 화면에서 받아 '코드'만 서버에 넘기고, 서버가 바꾼 토큰은 아무도 읽을 수 없는 곳에 둬요
(() => {
  const GCID = '500724626014-2767hjbbl5fgd88skef9rdubqi4sr2l2.apps.googleusercontent.com'; // 로그인과 같은 Google 연결
  const SCOPE = 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly';
  const st = document.createElement('style');
  st.textContent = `#wCalModal .aubox { margin-top: 10px; }
#wCalModal .wcr { display: flex; align-items: center; gap: 8px; padding: 7px 0; border-top: 1px solid var(--line, #e3e7ee); font-size: 14px; }
#wCalModal .wcr > span { flex: 1 1 auto; min-width: 0; }
#wCalModal select { font: inherit; font-size: 13.5px; height: 34px; max-width: 58%; padding: 0 8px; border-radius: 10px; border: 1px solid var(--k9fb2d4, #c9d3e6); background: var(--kffffff, #fff); color: inherit; }
#wCalModal select.off { color: var(--mute, #6b7385); }
#wCalModal .wcsub { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12.5px; color: var(--mute, #6b7385); padding: 0 0 8px; }
#wCalModal .wcsub input.tin { flex: 1 1 120px; padding: 6px 10px; font-size: 13.5px; }
#wCalModal .wch { font-size: 12.5px; color: var(--mute, #6b7385); padding: 10px 0 4px; border-top: 1px solid var(--line, #e3e7ee); line-height: 1.5; }
#wCalModal .wcrule { display: flex; align-items: center; gap: 6px; padding: 4px 0; }
#wCalModal .wcrule input.tin { flex: 1 1 0; min-width: 0; width: auto; padding: 6px 10px; font-size: 13.5px; }
#wCalModal .wcrule select { flex: 1.15 1 0; min-width: 0; max-width: none; }
#wCalModal .wcrule button, #wCalModal .wcadd { flex: none; height: 32px; min-width: 32px; border-radius: 16px; border: 1px solid var(--k9fb2d4, #c9d3e6); background: transparent; color: var(--mute, #6b7385); font: inherit; font-size: 13px; cursor: pointer; padding: 0 8px; }
#wCalModal .wcadd { color: var(--blue, #1f5bc4); border-style: dashed; margin: 4px 0 8px; }
#wCalModal .wcj { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 14px; }
#wCalModal .wcj input { width: 18px; height: 18px; }
#wCalModal .aur { flex-wrap: wrap; gap: 6px; }
#wCalModal .wdanger { color: #d93025; }
#wCalModal #wCalSet[hidden], #wCalModal [hidden] { display: none !important; }
#wCalModal .wcsec { display: flex; gap: 6px; } #wCalModal .wcsec input { flex: 1; min-width: 0; }
#wCalModal input.wcpick { cursor: pointer; caret-color: transparent; text-overflow: ellipsis; }
#wCalModal .wcbtns { display: flex; gap: 8px; margin-top: 12px; }
#wCalModal .wcbtns button { flex: 1 1 0; height: 42px; border-radius: 10px; font: inherit; font-size: 14.5px; font-weight: 700; cursor: pointer; }
#wCalModal #wCalSave { border: 0; background: var(--blue, #1f5bc4); color: #fff; }
#wCalModal #wCalNow { border: 1px solid var(--k9fb2d4, #c9d3e6); background: transparent; color: var(--blue, #1f5bc4); }
#wCalModal .wst:empty { display: none; } #wCalModal .wst { margin-top: 8px; }
#wCalModal .wcoff { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 14px 0 4px; padding-top: 10px; border-top: 1px dashed var(--line, #e3e7ee); font-size: 12.5px; color: var(--mute, #6b7385); }
#wCalModal .wcoff button { border: 1px solid rgba(217,48,37,.35); background: transparent; border-radius: 16px; height: 30px; padding: 0 12px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
#wCalModal .wcf { display: flex; align-items: center; gap: 8px; padding: 4px 0; font-size: 14px; }
#wCalModal .wcf > span { flex: 0 0 84px; line-height: 1.3; }
#wCalModal .wcf > span small { display: block; font-size: 11.5px; color: var(--mute, #6b7385); }
#wCalModal .wcf > select, #wCalModal .wcf > input.tin, #wCalModal .wcrule input.tin, #wCalModal .wcrule select { flex: 1 1 0; min-width: 0; max-width: none; width: auto; height: 38px; box-sizing: border-box; padding: 0 10px; border-radius: 10px; border: 1px solid var(--k9fb2d4, #c9d3e6); font: inherit; font-size: 14px; background: var(--kffffff, #fff); color: inherit; margin: 0; }
#wCalModal .wcrule { display: flex; align-items: center; gap: 5px; padding: 3px 0; }
#wCalModal .wcrule button { flex: none; width: 26px; height: 26px; min-width: 26px; padding: 0; border-radius: 7px; border: 1px solid var(--k9fb2d4, #c9d3e6); background: var(--kffffff, #fff); color: var(--mute, #6b7385); font: inherit; font-size: 12px; line-height: 24px; cursor: pointer; }
#wCalModal .wcrule button[data-x]:hover { color: #d93025; }
#wCalModal .wcrule button.wcdrag { cursor: grab; font-size: 14px; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#wCalModal .wcrule.drag { position: relative; z-index: 2; background: var(--kffffff, #fff); box-shadow: 0 6px 18px rgba(0,0,0,.18); border-radius: 12px; opacity: .97; }
#wCalModal .wcrule.drag button.wcdrag { cursor: grabbing; color: var(--blue, #1f5bc4); background: rgba(31,91,196,.1); }
#wCalModal .wcadd { width: 100%; height: 38px; border-radius: 10px; border: 1px dashed var(--k9fb2d4, #c9d3e6); background: transparent; color: var(--blue, #1f5bc4); font: inherit; font-size: 14px; cursor: pointer; margin: 4px 0 2px; }
#wCalModal .wch { border-top: 0; padding: 8px 0 4px; }
#wCalModal .wch b { color: var(--ink, #1d2433); }
#wCalModal .wchd { display: flex; align-items: flex-end; gap: 5px; padding: 6px 0 2px; font-size: 13px; font-weight: 700; color: var(--ink, #1d2433); }
#wCalModal .wchd > span { flex: 1 1 0; min-width: 0; padding-left: 2px; }
#wCalModal .wchd small { font-weight: 400; font-size: 11.5px; color: var(--mute, #6b7385); }
#wCalModal .wchd > i { flex: none; width: 57px; display: flex; justify-content: flex-end; font-style: normal; }
#wCalModal .wchd .wcq { margin: 0; width: 24px; height: 24px; min-width: 24px; line-height: 22px; }
#wCalModal select.wccal { background-color: var(--ccb, transparent) !important; font-weight: 600; }
#wCalModal select.wccal.off { font-weight: 400; }
#wCalModal .wcrule button.wcdrag { color: var(--blue, #1f5bc4); border-color: rgba(31,91,196,.35); background: rgba(31,91,196,.07); }
#wCalModal .wcrule button[data-x] { color: #d93025; border-color: rgba(217,48,37,.35); background: rgba(217,48,37,.06); }
#wCalModal .wcsep { border-top: 1px solid var(--line, #e3e7ee); margin: 8px 0 4px; }
#wCalModal .wcqrow label.chk { flex: 1; display: flex; align-items: center; gap: 8px; font-size: 14px; padding: 6px 0 0; }
#wCalModal .wcqrow label.chk input { width: 18px; height: 18px; margin: 0; }
#wCalModal .wcq { width: 28px; height: 28px; min-width: 28px; line-height: 26px; }
#wCalModal .wcbtns button { height: 44px; }
#wCalModal .wcl { margin: 10px 2px 0; font-size: 12.5px; color: var(--mute, #6b7385); } #wCalModal .wcl.bad { color: #d93025; }
#wOffModal { z-index: 10060; } #wOffModal .sheet { max-width: 420px; } #wOffModal .hb { font-size: 14px; line-height: 1.65; } #wOffModal .hb p { margin: 0 0 10px; } #wOffModal label.chk { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--line, #e3e7ee); border-radius: 10px; font-size: 14px; line-height: 1.5; } #wOffModal label.chk input { width: 18px; height: 18px; margin-top: 2px; flex: none; } #wOffModal .go.wdgo { background: #d93025; }
#wCalModal .wcq { flex: none; width: 24px; height: 24px; min-width: 24px; padding: 0; border-radius: 50%; border: 1px solid var(--k9fb2d4, #c9d3e6); background: transparent; color: var(--blue, #1f5bc4); font: inherit; font-size: 13px; font-weight: 700; line-height: 22px; cursor: pointer; margin-left: auto; }
#wCalModal .wcqrow { display: flex; align-items: center; gap: 6px; }
#wHelpModal { z-index: 10060; } #wHelpModal .sheet { max-width: 440px; } #wHelpModal .hb { font-size: 14px; line-height: 1.65; } #wHelpModal .hb p { margin: 0 0 10px; } #wHelpModal .hb pre { margin: 4px 0 10px; padding: 8px 10px; border-radius: 8px; background: var(--kf4f6fa, #f4f6fa); font: inherit; font-size: 13.5px; white-space: pre-wrap; }
#wKwModal { z-index: 10060; } #wKwModal .sheet { max-width: 420px; }
#wKwModal .wkwbox { min-height: 88px; max-height: 40vh; overflow: auto; padding: 10px 12px; border: 1px solid var(--k9fb2d4, #c9d3e6); border-radius: 10px; font-size: 15px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; outline: none; background: var(--kffffff, #fff); }
#wKwModal .wkwbox:focus { border-color: var(--blue, #1f5bc4); }
#wKwModal .wkwbox:empty::before { content: attr(data-ph); color: var(--mute, #6b7385); }`;
  document.head.appendChild(st);
  document.body.insertAdjacentHTML('beforeend', `
<div class="modal" id="wCalModal" role="dialog" aria-modal="true"><div class="sheet"><button class="wclose" type="button" aria-label="닫기">✕</button><h2>달력 연동</h2>
  <p class="note">일지에 적은 근무·메모·일정을 <b>내 Google 캘린더</b>에 넣어요. 일지를 고치거나 '내일로' 옮기거나 '- 완료'를 붙이면 1~2분 안에 캘린더도 따라 바뀌어요(앱을 닫아 둬도). 같이 쓰는 분은 각자 켜야 그분 캘린더에 들어가요.</p>
  <p class="wcl" id="wCalLast" hidden></p>
  <div class="aubox"><div class="auh"><b>Google 캘린더</b></div><p class="wstat" id="wCalConnSt"></p>
    <ol class="wstat" id="wCalHelp" style="margin:2px 0 8px;padding-left:18px;line-height:1.55"><li><b>Google에서 확인하지 않은 앱</b> 화면이 나오면 <b>고급</b>(또는 고급 설정) → 맨 아래 <b>shgusdn56.github.io(으)로 이동</b>을 눌러요 — 생활일지가 아직 Google 심사를 받지 않아서 나오는 화면이에요</li><li>캘린더 권한 <b>체크 칸을 모두 체크</b>하고 계속을 눌러요</li><li>연결되면 바로 지금 설정대로 캘린더에 넣기 시작해요 — 설정을 바꾸면 <b>저장하고 맞추기</b></li></ol>
    <div class="aur"><button type="button" class="go" id="wCalLink">연결하기</button><button type="button" class="autest wdanger" id="wCalUnlink" hidden>연동 해제</button></div></div>
  <div id="wCalSet">
    <div class="aubox"><div class="auh"><b>넣을 일지</b></div><div id="wCalJs"></div></div>
    <div class="aubox"><div class="auh"><b>근무 칸</b></div>
      <div class="wchd"><span>규칙 <small>이름 바꾸기</small></span><span>캘린더</span></div>
      <div class="wcrule"><input class="tin wcpick" id="wCalRen" placeholder="예) 당=당번, 야=야간" readonly><select data-k="work"></select></div>
      <div id="wCalWorkOpt"><div class="wcf"><span>제외</span><input class="tin wcpick" id="wCalSkip" placeholder="예) 비, 휴" readonly></div></div></div>
    <div class="aubox"><div class="auh"><b>메모 칸</b></div>
      <div class="wcf"><span>캘린더</span><select data-k="memo"></select></div></div>
    <div class="aubox"><div class="auh"><b>일정 줄</b></div>
      <div class="wchd"><span>규칙 <small>낱말 키워드</small></span><span>캘린더</span><i><button type="button" class="wcq" data-h="rules" aria-label="규칙 설명">?</button></i></div>
      <div id="wCalRules"></div><button type="button" class="wcadd" id="wCalAdd">+ 규칙 더하기</button>
      <div class="wcf"><span>제외</span><input class="tin wcpick" id="wCalExc" placeholder="예) 보강, 대근" readonly></div>
      <div class="wcsep"></div>
      <div class="wcf"><span>그 밖의 줄</span><select data-k="other" aria-label="규칙에 안 맞는 줄을 넣을 캘린더"></select></div>
      <div class="wcf"><span>시각 없는 줄</span><select id="wCalUat" aria-label="시각이 없는 줄을 넣을 때"><option value="">하루 종일 일정</option><option value="05:00">오전 5시</option><option value="05:30">오전 5시 30분</option><option value="06:00">오전 6시</option><option value="06:30">오전 6시 30분</option><option value="07:00">오전 7시</option><option value="07:30">오전 7시 30분</option><option value="08:00">오전 8시</option><option value="08:30">오전 8시 30분</option><option value="09:00">오전 9시</option><option value="09:30">오전 9시 30분</option><option value="10:00">오전 10시</option><option value="10:30">오전 10시 30분</option><option value="11:00">오전 11시</option><option value="11:30">오전 11시 30분</option><option value="12:00">오후 12시</option><option value="12:30">오후 12시 30분</option><option value="13:00">오후 1시</option><option value="13:30">오후 1시 30분</option><option value="14:00">오후 2시</option><option value="14:30">오후 2시 30분</option><option value="15:00">오후 3시</option><option value="15:30">오후 3시 30분</option><option value="16:00">오후 4시</option><option value="16:30">오후 4시 30분</option><option value="17:00">오후 5시</option><option value="17:30">오후 5시 30분</option><option value="18:00">오후 6시</option><option value="18:30">오후 6시 30분</option><option value="19:00">오후 7시</option><option value="19:30">오후 7시 30분</option><option value="20:00">오후 8시</option><option value="20:30">오후 8시 30분</option><option value="21:00">오후 9시</option><option value="21:30">오후 9시 30분</option><option value="22:00">오후 10시</option><option value="22:30">오후 10시 30분</option><option value="23:00">오후 11시</option><option value="23:30">오후 11시 30분</option></select></div>
      <div class="wcf"><span>일정 길이<small>끝 시각이 없을 때</small></span><select id="wCalDur" aria-label="일정 길이"><option value="30">30분</option><option value="60">1시간</option><option value="90">1시간 30분</option><option value="120">2시간</option></select></div>
      <div class="wcqrow"><label class="chk"><input type="checkbox" id="wCalCancel"> '- 취소'가 붙은 줄은 넣지 않기</label><button type="button" class="wcq" data-h="cancel" aria-label="'- 취소' 설명">?</button></div></div>
    <div class="wcbtns"><button type="button" id="wCalSave">저장하고 맞추기</button><button type="button" id="wCalNow" title="설정은 그대로 두고 캘린더만 지금 다시 맞춰요">지금 맞추기</button></div>
    <div class="wst" id="wCalSt"></div>
  </div>
  <div class="aubox" id="wCalAdm" hidden><div class="auh"><b>Google 연결 설정 ${crTag()}</b></div>
    <p class="wstat">서버가 캘린더 허락을 바꿀 때 쓰는 '클라이언트 보안 비밀번호'예요. 로그인에 쓰는 OAuth 클라이언트(${GCID.slice(0, 12)}…)의 것을 넣어 주세요. 저장하면 서버만 읽을 수 있어요(다시 볼 수 없어요).</p>
    <div class="wcsec"><input class="tin" type="password" id="wCalSec" placeholder="GOCSPX-…" autocomplete="new-password"><button type="button" class="go" id="wCalSecGo">저장</button></div></div>
  <div class="actions"><button class="ghost" id="wCalNo">닫기</button></div></div></div>
<div class="modal" id="wOffModal" role="dialog" aria-modal="true"><div class="sheet"><h2>연동 해제</h2><div class="hb">
  <p>Google 캘린더 연결을 끊고 연동을 멈춰요. 이제부터 일지를 고쳐도 캘린더는 바뀌지 않아요.</p>
  <p><b>일지 내용은 그대로예요.</b> 다시 쓰고 싶으면 언제든 '연결하기'로 다시 연결하면 돼요(설정도 남아 있어요).</p>
  <label class="chk"><input type="checkbox" id="wOffDel"><span><b>캘린더에 넣은 일정도 지우기</b><br><small style="color:var(--mute,#6b7385)">달력 연동이 넣은 일정만 지워요(예전에 넣어 두었던 생활일지 일정도 연동이 이어받았으면 같이). 내가 캘린더에 직접 만든 일정은 그대로예요. 체크하지 않으면 넣은 일정은 캘린더에 남아요.</small></span></label>
</div><div class="actions"><button class="ghost" id="wOffNo">취소</button><button class="go wdgo" id="wOffGo">연동 해제</button></div></div></div>
<div class="modal" id="wHelpModal" role="dialog" aria-modal="true"><div class="sheet"><h2 id="wHelpH"></h2><div class="hb" id="wHelpB"></div><div class="actions"><button class="go" id="wHelpOk">알겠어요</button></div></div></div>
<div class="modal" id="wKwModal" role="dialog" aria-modal="true"><div class="sheet"><h2 id="wKwH">낱말</h2><p class="note" id="wKwN"></p>
  <div class="wkwbox" id="wKwBox" contenteditable="plaintext-only" role="textbox" aria-multiline="true" spellcheck="false"></div>
  <div class="actions"><button class="ghost" id="wKwNo">취소</button><button class="go" id="wKwGo">확인</button></div></div></div>`);
  const ref = () => doc(fs, `calcfg/${U.uid}`);
  let cfg = {}, rules = [], drawn = false;
  const calSay = (t, bad) => { const el = $('wCalSt'); el.textContent = t || ''; el.classList.toggle('bad', !!bad); if ($('wCalSet').hidden && t) { $('wCalConnSt').textContent = t; $('wCalConnSt').className = 'wstat' + (bad ? ' bad' : ' ok'); } };
  const when = (t) => { const d = new Date(t || 0); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  async function calJob(kind, extra, wait) {
    calSay(wait || '서버에 부탁하는 중…');
    try {
      const r = await addDoc(collection(fs, 'jobs'), { kind, by: U.uid, at: Date.now(), ...(extra || {}) });
      return await new Promise((ok) => {
        let un = () => {}; const t = setTimeout(() => { un(); calSay('서버가 아직 대답하지 않아요. 잠시 뒤 다시 열어 확인해 주세요.', true); ok(null); }, 180000);
        un = onSnapshot(r, (s) => { const x = s.data(); if (!x || !x.status) return; clearTimeout(t); un(); calSay((x.status === 'done' ? '' : '못 했어요: ') + (x.msg || ''), x.status !== 'done'); ok(x); }, () => {});
      });
    } catch (er) { calSay('부탁하지 못했어요: ' + (er.code || er.message), true); return null; }
  }
  const cals = () => (Array.isArray(cfg.cals) ? cfg.cals : []);
  const prim = () => (cals().find((c) => c.p) || {}).id || '';
  const optHtml = (v) => `<option value="">넣지 않기</option>` + cals().map((c) => `<option value="${esc(c.id)}"${c.id === v ? ' selected' : ''}>${esc(c.p ? '기본 캘린더' : c.n)}</option>`).join('')
    + (v && !cals().some((c) => c.id === v) ? `<option value="${esc(v)}" selected>(없어진 캘린더)</option>` : '');
  // 캘린더 칸은 그 캘린더의 Google 색으로 왼쪽 띠와 옅은 바탕을 칠해 구분해요
  const paintSel = (s) => {
    s.classList.toggle('off', !s.value); s.classList.add('wccal');
    const c = s.value ? ((cals().find((x) => x.id === s.value) || {}).c || '#1f5bc4') : '';
    s.style.setProperty('--cc', c || 'transparent'); s.style.setProperty('--ccb', c ? c + '1f' : 'transparent');
  };
  // 처음 연결했을 때 미리 채워 두는 값(캘린더 이름을 보고) — 저장 전에 얼마든지 바꿀 수 있어요
  function defaults() {
    const cs = cals(), find = (re) => (cs.find((c) => !c.p && re.test(c.n)) || {}).id || '';
    const workCal = find(/근무|소방|직장|회사/), todo = find(/^\s*(일정|할\s?일|todo|to-?do)\s*$/i);
    const memoCal = memoLbl ? (cs.find((c) => !c.p && c.n.replace(/[^\p{L}\p{N}]/gu, '').includes(memoLbl)) || {}).id || '' : ''; // 메모 칸 제목과 이름이 같은 캘린더
    const used = new Set([workCal, todo, memoCal]);
    const R = [];
    const ex = find(/운동|헬스|스포츠/); if (ex) { R.push({ kw: '운동, 헬스, 필라테스, 테니스, 수영, 요가, 러닝, 등산, 골프', cal: ex }); used.add(ex); }
    const st = find(/공부|학습|교육|수업/); if (st) { R.push({ kw: '공부, 교육, 시험, 강의, 수업', cal: st }); used.add(st); }
    // 그 밖의 캘린더는 이름이 들어간 줄이 그 캘린더로 가게(예: '배드민턴' 캘린더 ← '배드민턴'이 들어간 줄)
    const named = cs.filter((c) => !c.p && !used.has(c.id) && !/휴일|holiday|생일|birthday|가계부/i.test(c.n)).map((c) => ({ kw: c.n.replace(/[^\p{L}\p{N}\s&]/gu, '').trim(), cal: c.id })).filter((r) => r.kw.length >= 2);
    const skip = [...(workCal ? ['보강', '대근'] : []), ...(memoCal ? [memoLbl + ' 드랍', memoLbl + ' 픽업'] : [])]; // 근무·메모 칸과 겹치는 줄은 기본으로 빼요
    return { work: { cal: workCal, ren: '당=당번, 야=야간, 주=주간', skip: '비, 휴' }, memo: { cal: memoCal }, exc: skip.join(', '), rules: [...named, ...R], timed: prim(), untimed: todo || prim(), dur: 60, cancel: true };
  }
  // 이 일지의 메모 칸 제목(마지막 규칙) — 같은 이름의 캘린더를 메모 칸 기본값으로
  let memoLbl = '';
  getDoc(doc(fs, `spaces/${SID}/meta/settings`)).then((x) => { const L = x.exists() && Array.isArray(x.data().labels) ? x.data().labels : []; const l = L.length ? String(L[L.length - 1].label || '') : ''; memoLbl = l.replace(/[^\p{L}\p{N}]/gu, ''); if (memoLbl === '메모') memoLbl = ''; }).catch(() => {});
  const jrows = () => (typeof mornRows === 'function' ? mornRows() : [{ id: 'life', name: '생활일지' }]);
  function drawRules() {
    $('wCalRules').innerHTML = rules.map((r, i) => `<div class="wcrule" data-i="${i}"><input class="tin wcpick" value="${esc(r.kw || '')}" placeholder="낱말 (눌러서 쓰기)" readonly><select>${optHtml(r.cal || '')}</select><button type="button" class="wcdrag" title="끌어서 순서 바꾸기" aria-label="끌어서 순서 바꾸기">≡</button><button type="button" data-x title="빼기">✕</button></div>`).join('');
    $('wCalRules').querySelectorAll('select').forEach(paintSel);
  }
  function readRules() { rules = [...$('wCalRules').querySelectorAll('.wcrule')].map((d) => ({ kw: d.querySelector('input').value.trim(), cal: d.querySelector('select').value })); }
  function drawStatus() {
    const c = cfg.conn, ok = !!(c && !c.bad);
    $('wCalConnSt').className = 'wstat' + (ok ? ' ok' : c && c.bad ? ' bad' : '');
    $('wCalConnSt').textContent = ok ? `${c.email || 'Google 계정'}에 연결돼 있어요` : c && c.bad ? '연결이 풀렸어요. 다시 연결해 주세요.' : '연결하기를 누르면 Google 창이 떠요. 이렇게 해 주세요.';
    $('wCalHelp').hidden = !!ok; $('wCalLink').textContent = ok ? '다시 연결' : '연결하기'; $('wCalLink').className = ok ? 'autest' : 'go';
    $('wCalUnlink').hidden = !c; $('wCalSet').hidden = !ok;
    const L = cfg.last; $('wCalLast').className = 'wcl' + (L && L.err ? ' bad' : '');
    $('wCalLast').hidden = !ok; $('wCalLast').textContent = L && L.at ? `마지막으로 맞춘 때 ${when(L.at)} · 새로 ${L.add || 0} · 고침 ${L.upd || 0} · 지움 ${L.del || 0}` + (L.err ? ` · 문제: ${L.err}` : '') : '아직 맞춘 적이 없어요';
  }
  function draw() {
    drawStatus(); if (!cfg.conn || cfg.conn.bad) return;
    const D = defaults(), v = (k) => (cfg[k] !== undefined ? cfg[k] : D[k]);
    const js = new Set(Array.isArray(cfg.js) ? cfg.js : [`${SID}|life`]);
    $('wCalJs').innerHTML = jrows().map((j) => `<label class="wcj"><input type="checkbox" value="${esc(SID + '|' + j.id)}"${js.has(SID + '|' + j.id) ? ' checked' : ''}> ${esc(j.name)}</label>`).join('');
    const sel = (k, val) => { const s = $('wCalModal').querySelector(`select[data-k="${k}"]`); s.innerHTML = optHtml(val); paintSel(s); };
    const W = v('work') || {}; sel('work', W.cal || ''); $('wCalRen').value = W.ren || ''; $('wCalSkip').value = W.skip || '';
    sel('memo', (v('memo') || {}).cal || ''); sel('other', v('untimed') || v('timed') || '');
    $('wCalDur').value = String(v('dur') || 60); $('wCalUat').value = v('uat') || ''; $('wCalCancel').checked = v('cancel') !== false;
    rules = (Array.isArray(cfg.rules) ? cfg.rules : D.rules).map((r) => ({ ...r }));
    const ex = String((cfg.exc !== undefined ? cfg.exc : Array.isArray(cfg.rules) ? '' : D.exc) || '').split(/\s*,\s*/).filter(Boolean); // 예전에 '넣지 않기' 규칙으로 정한 낱말은 '넣지 않을 낱말'로 옮겨요
    for (const r of rules) if (!r.cal) for (const k of String(r.kw || '').split(/\s*,\s*/)) if (k && !ex.includes(k)) ex.push(k);
    rules = rules.filter((r) => r.cal); $('wCalExc').value = ex.join(', '); drawRules();
    $('wCalWorkOpt').hidden = !(W.cal);
    drawn = true;
  }
  function collect() {
    readRules();
    const q = (k) => $('wCalModal').querySelector(`select[data-k="${k}"]`).value;
    const mine = [...$('wCalJs').querySelectorAll('input:checked')].map((i) => i.value);
    const js = [...(Array.isArray(cfg.js) ? cfg.js : []).filter((k) => !k.startsWith(SID + '|')), ...mine];
    const all = [...new Set([...(Array.isArray(cfg.jsAll) ? cfg.jsAll : []), ...(Array.isArray(cfg.js) ? cfg.js : []), ...js])];
    return { js, jsAll: all, work: { cal: q('work'), ren: $('wCalRen').value.trim(), skip: $('wCalSkip').value.trim() }, memo: { cal: q('memo') }, exc: $('wCalExc').value.trim(), rules: rules.filter((r) => r.kw), timed: q('other'), untimed: q('other'), dur: +$('wCalDur').value || 60, uat: $('wCalUat').value, cancel: $('wCalCancel').checked, at: Date.now() };
  }
  onSnapshot(ref(), (s) => { const was = !!(cfg.conn && !cfg.conn.bad); cfg = s.exists() ? s.data() : {}; if (!$('wCalModal').classList.contains('on')) return; const now = !!(cfg.conn && !cfg.conn.bad); if (!drawn || was !== now) draw(); else drawStatus(); }, () => {});
  $('wCalModal').addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') paintSel(e.target); if (e.target.dataset && e.target.dataset.k === 'work') $('wCalWorkOpt').hidden = !e.target.value; });
  $('wCalAdd').addEventListener('click', () => { readRules(); rules.push({ kw: '', cal: prim() }); drawRules(); const ins = $('wCalRules').querySelectorAll('input'); pick(ins[ins.length - 1]); });
  $('wCalRules').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || b.classList.contains('wcdrag')) return; readRules(); const i = +b.closest('.wcrule').dataset.i; if (b.hasAttribute('data-x')) { const kw = rules[i] && rules[i].kw; if (!confirm(kw ? `'${kw}' 규칙을 지울까요?` : '이 규칙을 지울까요?')) { drawRules(); return; } rules.splice(i, 1); } else if (b.hasAttribute('data-up') && i > 0) [rules[i - 1], rules[i]] = [rules[i], rules[i - 1]]; drawRules(); });
  // ≡를 꾹 눌러(마우스는 바로) 끌어서 규칙 순서 바꾸기 — 그냥 스치면 화면이 스크롤돼요
  (() => {
    const box = $('wCalRules'); let D = null, wait = null;
    const begin = (row, y) => { D = { row, y0: y, moved: false, sheet: box.closest('.sheet') }; row.classList.add('drag'); try { navigator.vibrate && navigator.vibrate(12); } catch (e) {} };
    const move = (y) => {
      if (!D) return; const { row } = D; row.style.transform = `translateY(${y - D.y0}px)`;
      const rows = [...box.querySelectorAll('.wcrule')], k = rows.indexOf(row), r = row.getBoundingClientRect(), mid = r.top + r.height / 2;
      const swap = (other, before) => { const t0 = row.offsetTop; box.insertBefore(before ? row : other, before ? other : row); D.y0 += row.offsetTop - t0; D.moved = true; row.style.transform = `translateY(${y - D.y0}px)`; };
      const prev = rows[k - 1], next = rows[k + 1];
      if (prev && mid < prev.getBoundingClientRect().top + prev.offsetHeight / 2) swap(prev, true);
      else if (next && mid > next.getBoundingClientRect().top + next.offsetHeight / 2) swap(next, false);
      if (D.sheet) { const sr = D.sheet.getBoundingClientRect(); if (y < sr.top + 50) D.sheet.scrollTop -= 10; else if (y > sr.bottom - 50) D.sheet.scrollTop += 10; }
    };
    const end = () => { clearTimeout(wait); wait = null; if (!D) return; const { row, moved } = D; D = null; row.classList.remove('drag'); row.style.transform = ''; if (moved) { readRules(); drawRules(); } };
    // 손가락: 0.35초 꾹 누르면 집어요. 그 전에 움직이면 그냥 스크롤
    let sx = 0, sy = 0;
    box.addEventListener('touchstart', (e) => { const h = e.target.closest && e.target.closest('button.wcdrag'); if (!h || e.touches.length > 1) return; const t = e.touches[0]; sx = t.clientX; sy = t.clientY; clearTimeout(wait); const row = h.closest('.wcrule'); wait = setTimeout(() => { wait = null; begin(row, sy); }, 350); }, { passive: true });
    box.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (D) { e.preventDefault(); move(t.clientY); } else if (wait && Math.hypot(t.clientX - sx, t.clientY - sy) > 8) { clearTimeout(wait); wait = null; } }, { passive: false });
    box.addEventListener('touchend', end); box.addEventListener('touchcancel', end);
    box.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('button.wcdrag')) e.preventDefault(); });
    // 마우스: 바로 끌기
    box.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') return; const h = e.target.closest && e.target.closest('button.wcdrag'); if (!h) return; e.preventDefault(); begin(h.closest('.wcrule'), e.clientY);
      const mv = (ev) => move(ev.clientY), up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); end(); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
  })();
  // 좁은 입력 칸 대신 창에서 넉넉하게 쓰기(누르면 창이 떠요). 쉼표·줄바꿈 모두 낱말 구분으로 받아요
  const KW = {
    wCalRen: ['근무 규칙', '일지에 적힌 근무 글자를 캘린더에서 다른 이름으로 바꿔요. 예) 당=당번, 야=야간 (쉼표나 줄바꿈으로 나눠요)'],
    wCalSkip: ['근무 제외', '이 근무는 캘린더에 넣지 않아요. 예) 비, 휴 (쉼표나 줄바꿈으로 나눠요)'],
    wCalExc: ['일정 줄 제외', '이 낱말이 들어간 일정 줄은 캘린더에 넣지 않아요. 여러 개는 쉼표나 줄바꿈으로 나눠요.'],
    rule: ['낱말', '이 낱말이 들어간 일정 줄은 고른 캘린더로 가요. 여러 개는 쉼표나 줄바꿈으로 나눠요.'],
  };
  const HELP = {
    rules: ['일정 줄 규칙', `<p>왼쪽 칸의 낱말이 일정 제목에 들어 있으면, 오른쪽에서 고른 캘린더로 넣어요. 낱말은 쉼표로 여러 개 쓸 수 있어요.</p>
<pre>소방  →  소방 캘린더
운동, 헬스, 수영  →  운동 캘린더</pre>
<p><b>두 규칙에 다 맞으면 위에 있는 규칙</b>을 따라요.</p>
<pre>• 소방 운동</pre>
<p>위 예시라면 이 일정은 '소방' 규칙과 '운동' 규칙에 다 맞아요. 이때는 목록에서 <b>더 위에 있는 규칙</b>의 캘린더 하나에만 들어가요. 운동 캘린더로 보내고 싶으면 '운동' 규칙을 '소방' 위로 올려요.</p>
<p><b>순서 바꾸기</b> — 규칙 오른쪽 <b>≡</b>를 꾹 누르면 떠올라요. 그대로 위아래로 끌어 옮기고, <b>저장하고 맞추기</b>를 눌러요. (PC는 마우스로 바로 끌어요)</p>
<p>어느 규칙에도 맞지 않는 줄은 아래 <b>그 밖의 줄</b>에서 고른 캘린더로 가요. 위 <b>제외</b> 낱말이 든 줄은 규칙보다 먼저 빠져요.</p>`],
    cancel: ['\'- 취소\'가 붙은 줄은 넣지 않기', `<p>일정을 취소했을 때 그 일정 <b>바로 아래 줄</b>에 <b>- 취소</b>를 적으면, 캘린더에 넣지 않아요. 이미 들어가 있던 일정이면 캘린더에서 지워요.</p>
<pre>• 치과 3시
  - 취소</pre>
<p>제목 끝에 붙여도 같아요: <b>• 치과 3시 - 취소</b></p>
<p><b>규칙의 '넣지 않기'와 다른 점</b><br>규칙은 일정 <b>제목</b>에 든 낱말만 봐요. 그래서 규칙에 '취소'를 넣어도 위처럼 <b>아래 줄</b>에 적은 '- 취소'는 못 잡아요. 이 체크는 아래 줄까지 봐요.</p>
<p>끄면 취소한 일정도 캘린더에 그대로 남아요(제목에 '- 취소'가 붙은 채로).</p>
<p>'- 완료'는 상관없어요 — 완료한 일정은 그대로 캘린더에 남고 제목에 '- 완료'가 붙어요.</p>`],
  };
  $('wCalModal').addEventListener('click', (e) => { const q = e.target.closest && e.target.closest('.wcq'); if (!q) return; const h = HELP[q.dataset.h]; if (!h) return; $('wHelpH').textContent = h[0]; $('wHelpB').innerHTML = h[1]; $('wHelpModal').classList.add('on'); });
  $('wHelpOk').addEventListener('click', () => $('wHelpModal').classList.remove('on'));
  $('wHelpModal').addEventListener('click', (e) => { if (e.target.id === 'wHelpModal') $('wHelpModal').classList.remove('on'); });
  let kwT = null;
  function pick(inp) {
    if (!inp) return; const k = KW[inp.id] || KW.rule; kwT = inp;
    $('wKwH').textContent = k[0]; $('wKwN').textContent = k[1];
    const box = $('wKwBox'); box.dataset.ph = inp.placeholder || ''; box.textContent = inp.value.split(/\s*,\s*/).filter(Boolean).join(',\n') ;
    if (inp.value && !/,/.test(inp.value)) box.textContent = inp.value;
    $('wKwModal').classList.add('on');
    setTimeout(() => { box.focus(); const r = document.createRange(); r.selectNodeContents(box); r.collapse(false); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); }, 60);
  }
  const kwClose = () => { $('wKwModal').classList.remove('on'); kwT = null; };
  $('wKwNo').addEventListener('click', kwClose);
  $('wKwModal').addEventListener('click', (e) => { if (e.target.id === 'wKwModal') kwClose(); });
  $('wKwGo').addEventListener('click', () => {
    if (kwT) { kwT.value = $('wKwBox').innerText.split(/[,\n]+/).map((x) => x.trim()).filter(Boolean).join(', '); kwT.dispatchEvent(new Event('input', { bubbles: true })); }
    kwClose();
  });
  $('wKwBox').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); kwClose(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('wKwGo').click(); } });
  $('wCalModal').addEventListener('click', (e) => { const i = e.target.closest && e.target.closest('input.wcpick'); if (i) { e.preventDefault(); pick(i); } });
  $('wCalModal').addEventListener('keydown', (e) => { const i = e.target.closest && e.target.closest('input.wcpick'); if (i && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(i); } });
  $('wCalLink').addEventListener('click', () => {
    const go = () => {
      if (!(window.google && google.accounts && google.accounts.oauth2)) { calSay('Google 연결 도구를 불러오는 중이에요. 잠시 뒤 다시 눌러 주세요.', true); return; }
      const cc = google.accounts.oauth2.initCodeClient({ client_id: GCID, scope: SCOPE, ux_mode: 'popup', login_hint: U.email,
        callback: (r) => { if (!r || r.error || !r.code) { calSay('연결하지 못했어요' + (r && r.error ? ` (${r.error})` : ''), true); return; } calJob('cal-connect', { code: r.code }, '연결하는 중…').then(async (x) => {
          if (!x || x.status !== 'done') return;
          for (let t = 0; t < 50 && !(drawn && cfg.conn && !cfg.conn.bad); t++) await new Promise((ok) => setTimeout(ok, 100)); // 설정 화면이 그려질 때까지
          if (!drawn) return; const o = collect(); if (!o.js.length) return;
          try { await setDoc(ref(), { ...o, on: true }, { merge: true }); } catch (er) { return; }
          calJob('cal-sync', {}, '연결했어요. 지금 설정대로 캘린더에 넣는 중…(1분쯤)');
        }); },
        error_callback: (e) => calSay(e && e.type === 'popup_closed' ? '연결 창을 닫았어요. 다시 눌러 주세요.' : e && e.type === 'popup_failed_to_open' ? '연결 창이 막혔어요. 팝업을 허용해 주세요.' : '연결하지 못했어요', true) });
      cc.requestCode();
    };
    go();
  });
  $('wCalSave').addEventListener('click', async () => {
    const o = collect(); if (!o.js.length) { calSay('넣을 일지를 하나 이상 골라 주세요.', true); return; }
    try { await setDoc(ref(), { ...o, on: true }, { merge: true }); } catch (er) { calSay('저장하지 못했어요: ' + (er.code || er.message), true); return; }
    calJob('cal-sync', {}, '저장했어요. 바뀐 설정대로 캘린더를 맞추는 중…(1분쯤)');
  });
  $('wCalNow').addEventListener('click', () => calJob('cal-sync', {}, '앞 7일·뒤 90일을 맞추는 중…(1분쯤)'));
  const offOpen = () => { $('wOffDel').checked = false; $('wOffModal').classList.add('on'); };
  $('wCalUnlink').addEventListener('click', offOpen);
  $('wOffNo').addEventListener('click', () => $('wOffModal').classList.remove('on'));
  $('wOffModal').addEventListener('click', (e) => { if (e.target.id === 'wOffModal') $('wOffModal').classList.remove('on'); });
  $('wOffGo').addEventListener('click', async () => {
    const del = $('wOffDel').checked; $('wOffModal').classList.remove('on');
    try { await setDoc(ref(), { on: false }, { merge: true }); } catch (e) {}
    if (del) { const r = await calJob('cal-clear', {}, '넣은 일정을 지우는 중…'); if (!r || r.status !== 'done') return; }
    drawn = false; await calJob('cal-off', {}, '연동을 해제하는 중…');
  });
  $('wCalSecGo').addEventListener('click', async () => {
    const v = $('wCalSec').value.trim(); if (!v) return;
    try { await setDoc(doc(fs, 'secret/gcal'), { secret: v, at: Date.now() }); $('wCalSec').value = ''; calSay('저장했어요. 이제 위에서 연결하기를 눌러 보세요.'); } catch (er) { calSay('저장하지 못했어요: ' + (er.code || er.message), true); }
  });
  const shut = () => { close('wCalModal'); drawn = false; };
  $('wCalNo').addEventListener('click', shut); $('wCalModal').querySelector('.wclose').addEventListener('click', shut);
  const openCal = () => { closeMenu(); calSay(''); drawn = false; draw(); $('wCalAdm').hidden = !CREATOR; open('wCalModal'); if (cfg.conn && !cfg.conn.bad) calJob('cal-cals', {}, '캘린더 목록을 새로 불러오는 중…').then(() => { if (drawn) { const keep = collect(); cfg = { ...cfg, ...keep }; draw(); } calSay(''); }); };
  const acct = $('wAcct');
  if (acct) { acct.insertAdjacentHTML('afterbegin', `<button class="mrowbtn" id="wCalBtn" type="button"><span>달력 연동</span><span class="mval" id="wCalVal"></span><span class="chev">›</span></button>`); $('wCalBtn').addEventListener('click', openCal); }
  onSnapshot(ref(), (s) => { const x = s.exists() ? s.data() : {}; const v = $('wCalVal'); if (v) v.textContent = x.on === true ? '켜짐' : '';
    W.ftCal = { st: x.on === true ? (x.conn && x.conn.bad ? 'bad' : 'on') : (x.conn ? 'conn' : ''), at: (x.last && x.last.at) || 0 }; ftKick(); }, () => {});
  if (/[?&]cal=1\b/.test(location.search)) setTimeout(openCal, 1500);
})();

// 알림을 눌렀을 때 이미 열린 일지 창을 그 주소로 '바꿔치기'(sw.js가 부탁) — 뒤로가기에 앞 화면(예: 시험판)이 쌓이지 않게
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
  const d = e.data; if (!d || d.type !== 'diary-open' || typeof d.url !== 'string') return;
  try { if (e.ports && e.ports[0]) e.ports[0].postMessage('ok'); } catch (er) {}
  const u = new URL(d.url, location.href); if (u.origin !== location.origin) return;
  if (u.href !== location.href) location.replace(u.href);
});
