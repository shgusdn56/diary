#!/bin/bash
# 시험판 올리기: 지금 작업 중인 화면(src/app.html, web.js, sw.js 등)을 main의 test/ 폴더에만 올려요.
#  → https://shgusdn56.github.io/diary/test/ 에서 먼저 확인 (모두가 쓰는 /diary/ 는 그대로)
#  - 일지 내용(Firebase)은 진짜 일지와 같아요. 화면만 시험판이에요.
#  - 로그인 연결(shim.js)·서버(functions/)·보안 규칙은 시험판이 없어요(진짜 것을 같이 써요).
# 확인이 끝나면 작업 브랜치를 main에 합쳐 모두에게 올려요.
set -euo pipefail
ROOT=$(git rev-parse --show-toplevel); cd "$ROOT"
OUT=$(mktemp -d); WT=$(mktemp -d)
python3 tools/build.py src/app.html "$OUT/index.html" >/dev/null
cp web.js sw.js manifest.webmanifest icon-192.png icon-512.png dog-48.png dog-192.png dog-512.png apple-180.png maskable-192.png maskable-512.png badge-96.png molly.png title.woff2 diag.html "$OUT/"
# 시험판에서 '앱 설치'를 눌러도 원래 주소(../)가 설치되게: 시험판 앱이 따로 생기면 사용자가 모르고 시험판을 쓰게 돼요
python3 - "$OUT/manifest.webmanifest" <<'PY'
import json, sys
p = sys.argv[1]; m = json.load(open(p, encoding='utf-8'))
m['start_url'] = '../'; m['scope'] = '../'; m['id'] = '../'
m['icons'] = [dict(i, src='../' + i['src']) for i in m['icons']]
json.dump(m, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
PY
cp src/app.html "$OUT/_app.html"   # 올리기 작업이 이걸로 원래 주소의 index.html·src/app.html을 만들어요
python3 - "$OUT/index.html" <<'PY'
import sys; p = sys.argv[1]; s = open(p, encoding='utf-8').read()
# 로그인 연결은 진짜(../shim.js)를 쓰고, 화면 코드(web.js)는 시험판 것을 쓰게
# 시험판 바깥 파일이라 브라우저가 옛것을 잠깐(최대 10분) 다시 쓸 수 있어서, 올릴 때마다 주소 끝을 바꿔 새로 받게 해요
import time; V = str(int(time.time()))
s = s.replace('href="shim.js"', f'href="../shim.js?v={V}"').replace('src="shim.js"', f'src="../shim.js?v={V}"')
s = s.replace(f'<script type="module" src="../shim.js?v={V}">', f'<script>window.__WEBJS = new URL("web.js?v={V}", location.href).href;</script>\n<script type="module" src="../shim.js?v={V}">', 1)
assert 'window.__WEBJS' in s
# 시험판 표시: 원래 주소(../)와 화면 파일을 비교해서 '아직 안 올림'인지 '올라감'인지 보여 줘요
tag = '''<div id="testBadge" style="position:fixed;left:6px;bottom:calc(6px + env(safe-area-inset-bottom));z-index:2147483003;background:#e8710a;color:#fff;font:700 11px/1.4 system-ui,sans-serif;padding:3px 9px;border-radius:999px;cursor:pointer;max-width:70vw;opacity:.92;box-shadow:0 2px 6px rgba(0,0,0,.2)"><span id="tbShort">시험판</span><div id="tbFull" hidden>시험판 · 비교하는 중…</div></div>
<script>(async () => {
  const box = document.getElementById('testBadge'), b = document.getElementById('tbFull'), sh = document.getElementById('tbShort');
  // 평소엔 작은 '시험판 v…' 알약만 보이고(다른 단추를 가리지 않게), 누르면 자세한 내용·업데이트 단추가 펼쳐져요
  box.addEventListener('click', (e) => { if (e.target.closest('button')) return; const open = b.hidden; b.hidden = !open; sh.hidden = open; box.style.borderRadius = open ? '10px' : '999px'; box.style.padding = open ? '4px 10px' : '3px 9px'; });
  const g = async (u) => { try { const r = await fetch(u + '?x=' + Date.now(), { cache: 'no-store' }); return r.ok ? await r.text() : ''; } catch (e) { return ''; } };
  const [li, ti, lw, tw, ls, ts] = await Promise.all([g('../'), g('./'), g('../web.js'), g('web.js'), g('../sw.js'), g('sw.js')]);
  // 반영 중 표시: 업데이트를 누른 순간(web.js)과 새로고침한 뒤(여기) 둘 다 같은 표시를 써요
  window.__relWait = (tbv, at) => {
    try { localStorage.setItem('diary.relPending', JSON.stringify({ b: tbv, at: at || Date.now() })); } catch (e) {}
    box.style.background = '#1f5bc4'; sh.textContent = '시험판 v' + tbv + ' · 반영 중…';
    const tick = async () => {
      const [a1, a2, a3] = await Promise.all([g('../'), g('../web.js'), g('../sw.js')]);
      const same = bn(a1) === tbv && a2 === tw && a3 === ts, m = Math.max(0, Math.round((Date.now() - (at || Date.now())) / 60e3));
      if (same) { try { localStorage.removeItem('diary.relPending'); } catch (e) {} box.style.background = '#188038'; sh.textContent = '시험판 v' + tbv + ' ✓'; b.textContent = '시험판 v' + tbv + ' · 원래 일지에 반영됐어요'; return; }
      if (Date.now() - (at || Date.now()) > 10 * 60e3) { try { localStorage.removeItem('diary.relPending'); } catch (e) {} b.textContent = '시험판 v' + tbv + ' · 10분이 지나도 반영되지 않았어요. 새로고침해서 다시 업데이트해 주세요'; box.style.background = '#d93025'; return; }
      b.textContent = '시험판 v' + tbv + ' · 원래 일지에 반영하는 중이에요 (' + (m ? m + '분째, ' : '') + '보통 1~3분 · 저절로 확인해요). 다시 누르지 않아도 돼요';
      setTimeout(tick, 20000);
    };
    tick();
  };
  const bn = (s) => (s.match(/const BUILD = (\\d+)/) || [])[1] || '?';
  window.__tbBuild = bn(ti);
  const lb = bn(li), tb = bn(ti), diff = [];
  if (lb !== tb) diff.push('일지 화면'); if (lw !== tw) diff.push('메뉴·알림 기능'); if (ls !== ts) diff.push('알림 받기·빠르게 열기');
  sh.textContent = '시험판 v' + tb + (diff.length ? ' · 미반영 ▴' : ' ✓');
  if (!li || !lw) { b.textContent = '시험판 v' + tb + ' · 원래 주소와 비교하지 못했어요'; return; }
  if (!diff.length) { box.style.background = '#188038'; b.textContent = '시험판 v' + tb + ' · 원래 일지에 업데이트됨(같아요)'; }
  else {
    // '원래 일지에 업데이트'를 누른 뒤 반영되는 동안(보통 1~3분)은 '반영 중'으로 보여 주고 단추는 숨겨요 — 다시 누르지 않게.
    //  20초마다 원래 주소를 다시 확인해서 같아지면 초록색으로 바뀌어요(10분이 지나도 안 되면 원래대로 단추를 다시 보여요)
    let pend = null; try { pend = JSON.parse(localStorage.getItem('diary.relPending') || 'null'); } catch (e) {}
    if (pend && pend.b === tb && Date.now() - pend.at < 10 * 60e3) { window.__relWait(tb, pend.at); return; }
    b.textContent = lb === tb ? '시험판 v' + tb + ' · 일지 화면은 원래 일지와 같고, ' + diff.join('·') + '에 고친 게 아직 업데이트 안 됐어요' : '시험판 v' + tb + ' · 아직 업데이트 안 함 (원래 v' + lb + ' · 다른 곳: ' + diff.join(', ') + ')';
    // 제작자: 이 자리에서 바로 원래 주소에 올리기 (실제 동작은 web.js의 window.__testRelease)
    const go = document.createElement('button'); go.type = 'button'; go.textContent = '원래 일지에 업데이트';
    go.style.cssText = 'display:block;margin-top:4px;border:0;border-radius:8px;background:#fff;color:#e8710a;font:700 12px system-ui,sans-serif;padding:4px 10px;pointer-events:auto';
    go.onclick = () => (window.__testRelease ? window.__testRelease(b) : alert('일지가 다 열린 뒤에 눌러 주세요. 노현우님만 올릴 수 있어요.'));
    b.appendChild(go);
  }
})();</script>
'''
i = s.rindex('</body>'); open(p, 'w', encoding='utf-8').write(s[:i] + tag + s[i:])
PY
git fetch -q origin main
git worktree add -q --detach "$WT" origin/main
rm -rf "$WT/test"; mkdir -p "$WT/test"; cp "$OUT"/* "$WT/test/"
cd "$WT"; git add -A test
if git diff --cached --quiet; then echo "시험판이 이미 같아요"; else
  git commit -q -m "시험판 올리기 (test/)" -m "${TEST_NOTE:-}"
  git push -q origin HEAD:main && echo "시험판을 올렸어요: https://shgusdn56.github.io/diary/test/"
fi
cd "$ROOT"; git worktree remove --force "$WT"; rm -rf "$OUT"
