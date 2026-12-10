# 일지 서식(내용 없는 빈 서식 template_utf8.html)으로 웹앱 index.html을 만들어요
#  - 서식 코드는 그대로 두고, 로그인 화면과 Firebase 연결(shim.js)을 끼워 넣어요
#  - 화면 코드는 로그인과 일지 공간이 정해진 뒤에 실행되도록 type="text/x-app"으로 바꿔 둬요
import re, sys
src = sys.argv[1] if len(sys.argv) > 1 else 'src/app.html'; out = sys.argv[2] if len(sys.argv) > 2 else 'index.html'
s = open(src, encoding='utf-8').read()
BUILD_NO = re.search(r'const BUILD = (\d+);', s).group(1)  # web.js 주소에 붙여서 새 버전마다 새로 받게(브라우저가 옛 web.js를 쓰던 문제)
s = re.sub(r'<!--\s*Diary template.*?-->', '', s, count=1, flags=re.S)
i0 = s.index('const TEMPLATE = true;')  # 첫 번째가 실제 정의(뒤쪽은 문자열·검사용)
assert s.rfind('\n', 0, i0) < i0 and s[s.rfind('\n', 0, i0)+1:i0].strip() == ''
s = s.replace('const TEMPLATE = true;', 'const TEMPLATE = !window.__CREATOR; // 웹앱: 제작자(노현우) 본인 일지에서만 제작자 기능', 1)
assert s.count("const DEF_LABEL0 = '메모';") == 1
s = s.replace("const DEF_LABEL0 = '메모';", "const DEF_LABEL0 = window.__DEF_LABEL || '메모'; // 웹앱: 일지 공간마다 정한 아래 칸 기본 이름", 1)
main = '<script>\n(() => {\n  const WD = '
assert s.count(main) == 1
s = s.replace(main, '<script type="text/x-app">\n(() => {\n  const WD = ', 1)
head_add = '''<script>
/* 로그인 전 감시: 20초가 지나도 로그인 화면이 안 뜨고 '불러오는 중'에 멈춰 있으면, 기기·브라우저·오류만 담아 보고해요(로그인 없이, 이름·메일 없음) */
(function () {
  var errs = [];
  window.addEventListener('error', function (e) { if (errs.length < 6) errs.push((e.message || 'load error') + ' @' + ((e.filename || (e.target && (e.target.src || e.target.href)) || '') + '').split('/').pop() + ':' + (e.lineno || '')); }, true);
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; if (errs.length < 6) errs.push('promise: ' + ((r && (r.message || r.code)) || r)); });
  // 6초가 지나도 '불러오는 중'이면 기다려 달라는 안내를 붙여요(로그인 화면 · 일지 여는 자물쇠 화면 둘 다)
  setTimeout(function () {
    var hint = ' 조금만 기다려 주세요. 20초가 지나도 안 열리면 문제 내용을 자동으로 전달해요.';
    var g = document.getElementById('gate'), m = document.getElementById('gateMsg');
    if (g && !g.hidden && m && /불러오는 중|여는 중|로그인 중/.test(m.textContent || '') && (m.textContent || '').indexOf('기다려') < 0) m.textContent += hint;
    var lk = document.getElementById('lock'), lt = document.getElementById('lkText');
    if (lk && getComputedStyle(lk).display !== 'none' && lt && /불러오는 중/.test(lt.textContent || '') && (lt.textContent || '').indexOf('기다려') < 0) lt.textContent += hint;
  }, 6000);
  setTimeout(function () {
    var g = document.getElementById('gate'), m = document.getElementById('gateMsg'); if (!g || g.hidden || !m) return;
    var t = m.textContent || ''; if (!/불러오는 중|여는 중|로그인 중/.test(t)) return;
    var S = function (v) { return { stringValue: String(v || '').slice(0, 900) }; };
    var body = { fields: { at: { integerValue: String(Date.now()) }, ua: S(navigator.userAgent.slice(0, 220)), msg: S(t.slice(0, 100)), errs: S(errs.join(' | ')), url: S(location.href.slice(0, 200)), gsi: { booleanValue: !!(window.google && google.accounts && google.accounts.id) }, step: S(window.__step || '(로그인 코드가 시작되지 않음)') } };
    try { fetch('https://firestore.googleapis.com/v1/projects/life-diary-1c3b8/databases/(default)/documents/prereports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(function () {}); } catch (e) {}
    m.textContent = t.replace(/ 조금만 기다려.*$/, '') + ' — 오래 걸리고 있어요. 문제 내용은 자동으로 전달됐어요. 잠시 뒤 새로고침해 보세요.';
  }, 20000);
})();
</script>
<link rel="modulepreload" href="shim.js">
<link rel="modulepreload" href="https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js">
<link rel="modulepreload" href="https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js">
<link rel="modulepreload" href="https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js">
<link rel="preload" href="title.woff2" as="font" type="font/woff2" crossorigin>
<link rel="manifest" href="manifest.webmanifest">
<meta name="apple-mobile-web-app-title" content="하나찌">
<meta name="application-name" content="하나찌">
<meta name="theme-color" content="#1f5bc4">
<link rel="icon" href="dog-48.png?v=face1" sizes="48x48">
<link rel="icon" href="dog-192.png?v=face1" sizes="192x192">
<link rel="apple-touch-icon" href="apple-180.png?v=face1">
<style>
#gate { position: fixed; inset: 0; z-index: 2147483000; display: grid; place-items: center; background: var(--kf5f7fa, #f5f7fa); padding: 24px 16px; font-family: system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }
#gate[hidden] { display: none; }
/* 일지 화면은 다 불러오기 전까지 자물쇠 말고 전부 숨기는데(body.locked), 로그인 화면·안내 띠·진단 상자·새 버전 단추는 보여야 해요 */
html body.locked > #gate, html body.locked > #wDiag, html body.locked > #wInapp, html body.locked > #wNew, html body.locked > #testBadge { visibility: visible !important; }
#gate .gcard { width: 100%; max-width: 360px; text-align: center; }
#gate #gMolly { display: block; width: 150px; height: 150px; margin: 0 auto 6px; }
/* 앱 이름 '하나찌': 개구 굵은 글씨체(OFL)를 세 글자만 담아 넣었어요 — 따로 받지 않아 글씨가 늦게 바뀌지 않아요 */
@font-face { font-family: "HanaLogo"; src: url(data:font/woff2;base64,d09GMgABAAAAAAjgABAAAAAAEjgAAAiJAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGxAcMAZgAEQIMAmFZhEICpIIj3oBNgIkAwwLCgAEIAWFMgcgDIE3GwoQUZRR0ggQPwtyMtf0wOHQxBURzbJsW13Z/1mdSqXQbcVxvkXveNz07+UlSII3gdq2UFOqQvVvzKvMW6czOlPYHDZHCrPM6ObMM9GvZgTUfr99UupXCc0FkwRRS3iZmEieIpXG9Mv/whOo1S00Xok8BId0D8iNB8/za9/qnP/3rhoQbRIamlkjZEp589be+75iPh9RqRsynkgmUXRCJxQaJXiM5MoiXrU+TXG15/MAAaApqJzVrD+WIQueN4xtBvahY14fjHzpWDQPRiIBwP/4J5FJCnELBeDZ3AWogN4n/tEbQ9gC+aQxGwsPQnjo1fb4j5D+Iv7yk9YCdEEoW3g/mg7FAFgYCiUkU4eMTPyA8NAzildvgu2ux7a839qn+/sxstrNMA0ADkHRDkD0RE8SIaVrEUF+0n6BHexWRGER6nLXyeG7GZmi1C7P19vqwuierk/r7vVtI2HSJe/fEMa1hsnt8VbeVXRtul18A9/f0R0ma6i3PaHHZc3mw5pubJ99m2+M4bE1hjqox2otzRRlNBUmlYEKzfxAI+EBL9l/9doyu5bwpkl9Yvuk9rCjLiY8rrPGGI18ffjexBtg6sh6q1UxmTVYD+1ebYscNtn1We0UMzVkmoqpTkOsry5GX7wxnJWRGFfFus0lupe3GZFxo6jRXXGtXkTZidRkPhITFabq66wxRmtdpiina2lqr69j5BitV5C76mvlkR/Oo2C1b3ThxhdtQDEloeJ/tdStWXYwICigduaQmkAGctCv818rDIb/ABAwvKtVzTRpWppW/uUwcgZDIdp1jPUqrkojp1PvR86DKX2QGQwcXi7KG+AcHnAEAgFwDEUCZPvB4eBiPfU9jjPu4UNH49sY77Bh1mnkPKVvp80V0pe2fQbfYQ7FtiAKPepPsNZRvqUIfNoDnPfZ4GeQlMELzHB6W274Wp/vnN5/3nDlCufxDJ1o9YXoVhfhA0fU8SuJ6WC23HPixBDr8Br671Z5AwEvlz1RNXPcv+90jP80Bobhnho2nExk+ZAz6PPpP17w+8/HhJ4qbCDSaM+JDuc+YdV8U9G+Ej02rgYHN0DPXsXi/UNDwU8yboRG+Z3I6ezzsB4P7Qoip98wzHgDbaFQ6GqSrfXIVHz9owzjPp547LJ4JjZwIHAy0fEIMjzsZxj/6dP7DP4YX1Dvu5HkvcK4Df59yFl/MPrTyOk7daM0zUe7zoAjkHic816fe0tM8Lyp6GDQFzoinvHe4IWt3+82FBHfpiHvMFg64pjcKFUNDso16xatU2skNEvQivjGjdN/iM6Pp6LYqdEmlqCwlGW1WEJCapCckqLxgFRJsacjtJaLExJaZVJ754ur0+t0qi1d3Mev/sxpvWGGZg0krTerZVhZFaF9hSUSI0olzOW/WcVGUYqNcx4N0khDHK6l5eaLtKKWlpr2/MsSpR33xLPb8tjGwY93nP9weuHWx/9WT2XJ15/dTSsGv9Dr85bVzq1H+GUDXv1eNK3yxd3+9N4zRwnAj8Tud6PkzBsfj/h5/7n+/rZ6o7m7v7ih5tYRgn/y2R0yhf1MSKu58a/67WURWX839Q8/xB1NjwSZWLVCH43luh1Jdw3sezqFkilKreBGytXqaJksLjE5TqOxGbIHpPUUQ0noXyhFSVvDl4zyqgRXTjup2LBCeZc4+vLCT1Rc9fEVthWKETvzorWHE2YtJoecCeavf387llOIuI+IDy/2fYLlZ2zTHkqZX/Fjvlb/8ZSbaimz+dH7vxpQOjchQnhEztZpmeNJRSvyWgveuj0OXajcg/R75WpdXEN8wZabBPN0iIWJWpKifFiFCQlmRmdvX85qLJdmJjgjX1wolQ2+9P8lgDfIHbgBLWyCgkFLGBod0STIka4j20gyhjG00E47m1glq1gra1kn69gqW3GnubORCDt4tjBk11+OZnVwElZY9OgpJEmSSJVUsiSLHMkhT/IooYQdzGXudTNuLsxgWnyap0M66KabudjFzkKNsmR4iUw5S1nWi9yqfHpv6UpE6N3QoaOXgV0GhG6AfdV7RbAPrJpkoSxksW+xzBS8FevhK+AjbI4B+bseojyplDAaKzaWs5UAJ7nOk01K3wNWN60WiUMcuMXNLnZhxyte/OJvDb4w7TIKU+dizqNlHHynhoY5wpNAQrbyjImVAwUU2ASSWmrRMJGJUFzmsrWb2Tk+PkfExcjFRSyRkarQkvMgHGCOAQky9IAkCmmglV6WsAkfIa7y2GcobabgVTI+JYOwCOeXXs/CpMa20pVUSegRQfaFp1SKoDZrIudZGVt56xAyBQQEBAQEBAQEBAQEhLCAwA52ILCb3Qj48CEQIIDAPvYhcPSgo9mmHEAA+Aphwy+dqS7/VRaDvwDg/bHqDegAAK9dHXXPE9R4kPgLIkEAAEDgj/Z6nK/gPDwHIOcYEb8A/FIwjVHqFBntISvPR+OVAwL5IRzIcAGGUjlZMRG4CG2iS5CZ4mIpOl0Sy+VSIh10JVhXXRnaU2vKXWXEwyvBVfKjX9Saz265BWz69FuEl8skR3GxzUx62ht1oO19Fkc7UX3X+Qb06KrWLBhfpN/8ev5C5T9ZY745uuXIYmJSpoVFm/HKFBOZ9Xh2Ft/Zqqdha2P1zMM3d+omJscYzYLogVubYSevoeqB2iaC3valOrbuHrySnYOmd+kxz8Iy3o23mKSbBfFFSzDeZLSxsXMCu/oJjV84thEyTjlwDaqW9NRd1w6ovcMS0G4zp9KphWZp1UPRW1XXnWaTSMWmVN80Va097pot20JdN7PdbpHvzLKwuWjW7Xn4+2SboMFYs0bs3NF/X+HpH4UO+tuYUn4H3aVWLleyWFoApR24C0pVXJW2Vyl7LtwADVJJR6T4V6JDhBTBFEJI66IUSVsbh0xrI0xrEyETJNkZAA==) format("woff2"); font-display: block; }
#gate h1 { font-family: "HanaLogo", system-ui, sans-serif; font-weight: 400; font-size: 42px; line-height: 1.15; color: #1f2329; margin: 0 0 4px; }
#gate p { color: #6b7385; margin: 0 0 20px; font-size: 15px; line-height: 1.6; }
#gate #gbtn { display: flex; justify-content: center; min-height: 44px; }
#gate #gbtn[hidden] { visibility: hidden; pointer-events: none; } /* 불러오는 중엔 구글 로그인 단추(내 계정 이름이 든 단추)를 숨겨요 — 자리는 그대로 둬서 화면이 안 움직여요 */
#gate #gOut { margin-top: 16px; background: none; border: 0; color: #1f5bc4; font: inherit; font-size: 14px; text-decoration: underline; cursor: pointer; }
html.dark #gate { background: #16191f; } html.dark #gate p { color: #9aa3b5; } html.dark #gate h1 { color: #f1f3f6; }
</style>
'''
assert s.count('</head>') == 1
s = s.replace('</head>', head_add + '</head>', 1)
m = re.search(r'<body[^>]*>', s)
gate = '\n<div id="gate"><div class="gcard"><img id="gMolly" src="molly.png" alt="" width="150" height="150"><h1>하나찌</h1><p id="gateMsg">불러오는 중…</p><div id="gbtn" hidden></div><button id="gOut" hidden>다른 계정으로 로그인</button></div></div>\n'
s = s[:m.end()] + gate + s[m.end():]
tail = '<script src="https://accounts.google.com/gsi/client" async></script>\n<script>window.__WEBV = ' + repr(BUILD_NO) + ';</script>\n<script type="module" src="shim.js"></script>\n<script>if (\'serviceWorker\' in navigator) { navigator.serviceWorker.register(\'sw.js\').catch(() => {}); navigator.serviceWorker.addEventListener(\'message\', (e) => { if (e.data !== \'diary-update\' || document.getElementById(\'wNew\')) return; const b = document.createElement(\'button\'); b.id = \'wNew\'; b.type = \'button\'; b.textContent = \'새 버전이 있어요 · 눌러서 새로고침\'; b.style.cssText = \'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));z-index:2147483001;border:0;border-radius:20px;padding:10px 18px;background:#1f5bc4;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.2)\'; b.onclick = () => location.reload(); document.body.appendChild(b); }); }</script>\n'
i = s.rindex('</body>')
s = s[:i] + tail + s[i:]
open(out, 'w', encoding='utf-8').write(s)
print('built', out, len(s))
