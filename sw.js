// 빠르게 열기: 사이트 파일과 Firebase 프로그램을 이 기기에 저장해 두고 바로 열어요.
// 열 때 새 파일을 먼저 받고(느리면 저장해 둔 걸로), 늦게 받은 새 버전은 '새 버전' 알림을 띄워요.
const C = 'diary-v2'; // sw 3 (v1에 깨져 저장된 큰 파일을 버리려고 이름을 바꿔요)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('diary-') && k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
let tm = null;
const notify = () => { clearTimeout(tm); tm = setTimeout(() => self.clients.matchAll({ type: 'window' }).then((cs) => cs.forEach((c) => c.postMessage('diary-update'))), 300); };
self.addEventListener('fetch', (e) => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const scope = new URL(self.registration.scope);
  const same = u.origin === scope.origin && u.pathname.startsWith(scope.pathname);
  const fb = u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/');
  if (!same && !fb) return;
  // 앱 파일(apk)·PDF·사진 같은 큰 파일은 저장하지 않고 그대로 받아요(글자로 바꿔 저장하면서 파일이 깨졌어요)
  if (/\.(apk|pdf|png|jpe?g|webp|gif|zip|woff2?)$/i.test(u.pathname)) return;
  if (fb) { // 버전이 박힌 주소라 바뀌지 않아요: 저장해 둔 걸 그대로
    e.respondWith(caches.open(C).then(async (c) => { const hit = await c.match(r); if (hit) return hit; const res = await fetch(r); if (res.ok) c.put(r, res.clone()); return res; }));
    return;
  }
  const key = new Request(u.origin + u.pathname);
  // 새 파일을 먼저 받아요(4초 안에 못 받으면 저장해 둔 걸로 열고, 늦게 오면 '새 버전' 알림)
  e.respondWith(caches.open(C).then(async (c) => {
    const hit = await c.match(key);
    const net = fetch(r, { cache: 'no-store' }).then(async (res) => {
      if (res.ok && res.type === 'basic') {
        const body = await res.clone().text();
        const old = hit ? await hit.clone().text().catch(() => null) : null;
        await c.put(key, new Response(body, { headers: res.headers }));
        if (late && old !== null && old !== body) notify();
      }
      return res;
    });
    let late = false;
    if (!hit) return net;
    e.waitUntil(net.catch(() => {}));
    return Promise.race([net.catch(() => hit), new Promise((ok) => setTimeout(() => { late = true; ok(hit); }, 4000))]);
  }));
});

// 휴대폰 알림(푸시): 서버가 보낸 제목·내용을 알림으로 띄우고, 누르면 일지를 열어요
self.addEventListener('push', (e) => {
  let p = {}; try { p = e.data ? e.data.json() : {}; } catch (er) { p = { body: e.data ? e.data.text() : '' }; }
  const d = p.data || p.notification || p;
  const opt = { body: d.body || '', icon: 'icon-192.png?v=face1', badge: 'badge-96.png?v=face1', data: { url: d.url || self.registration.scope } };
  if (d.tag) { opt.tag = d.tag; opt.renotify = true; }
  // 아이폰·PC는 아이콘 뱃지를 직접 달아야 해요 — 다른 사람이 일지를 고친 알림(day-)일 때만
  const badge = /^day-/.test(d.tag || '') && self.navigator && self.navigator.setAppBadge ? self.navigator.setAppBadge().catch(() => {}) : null;
  e.waitUntil(Promise.all([self.registration.showNotification(d.title || '하나찌', opt), badge]));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => x.url.startsWith(self.registration.scope));
    if (c) return c.focus().then((w) => {
      if (!w || w.url.includes(new URL(url).search)) return w; // 이미 그 일지를 보고 있으면 그대로
      // 열린 창에 '주소 바꿔치기'를 부탁해요(뒤로가기에 앞 화면이 안 쌓이게). 답이 없으면(옛 화면) 예전처럼 이동
      return new Promise((ok) => { const ch = new MessageChannel(); const t = setTimeout(() => ok(w.navigate ? w.navigate(url) : w), 800); ch.port1.onmessage = () => { clearTimeout(t); ok(w); }; w.postMessage({ type: 'diary-open', url }, [ch.port2]); });
    }).catch(() => self.clients.openWindow(url));
    return self.clients.openWindow(url);
  }));
});
