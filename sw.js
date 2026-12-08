// 앱 설치용 서비스 워커: 늘 네트워크를 먼저 쓰고, 끊겼을 때만 마지막으로 받은 파일을 보여 줌
const CACHE = 'lightning-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then((cache) => cache.put(e.request, c)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
