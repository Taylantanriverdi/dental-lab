// Yalnız merkez kapalıyken anlaşılır bir sayfa gösterir; ekran görüntüsü veya veri saklamaz.
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open('uzak-1').then(c => c.addAll(['/kapali.html', '/style.css', '/app-192.png']))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then(r => r.status >= 502 ? caches.match('/kapali.html') : r).catch(() => caches.match('/kapali.html')));
  else if (/\/(style\.css|app-192\.png)$/.test(e.request.url)) e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
