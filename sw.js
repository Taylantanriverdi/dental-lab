// DIGICAD Dental — Paylaşılan Service Worker
// (1) Uygulamaların telefona/bilgisayara "uygulama gibi" kurulabilmesi,
// (2) sayfa açıkken gösterilen bildirimler (SHOW_NOTIFICATION mesajı),
// (3) uygulama KAPALIYKEN gelen anlık bildirimler (Firebase Cloud Messaging
//     → Web Push). Gönderen: functions/index.js (iş aşaması değişince).
//     FCM yükü: { data: { title, body, url, tag } }.
// (4) Bildirime dokununca ilgili sayfayı/işi açmak.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const ICON = 'icons/hekim-192.png';

function show(title, opts) {
  return self.registration.showNotification(title || 'DIGICAD Dental', Object.assign({
    icon: ICON, badge: ICON, vibrate: [200, 100, 200], renotify: true
  }, opts || {}));
}

// Uygulama kapalıyken gelen bildirim (FCM web push)
self.addEventListener('push', event => {
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch (e) { p = { data: { body: event.data && event.data.text() } }; }
  const d = Object.assign({}, p.notification || {}, p.data || {});
  // iOS ve Chrome her push için görünür bir bildirim ister — her zaman göster.
  const opts = { body: d.body || 'İşinizle ilgili bir güncelleme var', tag: d.tag || undefined, data: { url: d.url || '' } };
  if (d.icon) { opts.icon = d.icon; opts.badge = d.icon; }
  event.waitUntil(show(d.title, opts));
});

// Bildirime dokununca: ilgili adresi aç (açık pencere varsa onu kullan)
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '';
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const target = url ? new URL(url, self.registration.scope).href : '';
    const samePage = target ? list.find(c => c.url.split('#')[0] === target.split('#')[0]) : list[0];
    if (samePage) {
      if (target && 'navigate' in samePage) { try { await samePage.navigate(target); } catch (e) {} }
      return samePage.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow(target || self.registration.scope);
  })());
});

// Sayfa açıkken (arka planda) gösterilen bildirimler
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const { title, body, tag, url } = event.data;
    show(title, { body, tag, data: { url } });
  }
});
