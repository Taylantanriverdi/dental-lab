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
  // Laboratuvara gelen yeni hekim siparişi: kapatılana kadar ekranda kalır, düğmeleri vardır
  const sub = /^sub-(\d+)$/.exec(d.tag || ''), staff = /GelenIslerPaneli\.html/.test(d.url || ''), lab = staff || /PrimerLab\.html/.test(d.url || '');
  if (!sub || !lab) { event.waitUntil(show(d.title, opts)); return; }
  Object.assign(opts, { requireInteraction: true, actions: [{ action: 'open', title: 'İşi aç' }, { action: 'close', title: 'Kapat' }] });
  opts.data = { url: staff ? d.url.split('#')[0] + '#sub=' + sub[1] : d.url, sub: staff ? sub[1] : '' };
  event.waitUntil((async () => {
    // Panel açıkken aynı uyarıyı daha ayrıntılı gösterdiyse onu koru, ikinci kez ses çıkarma
    let old = null; try { old = (await self.registration.getNotifications({ tag: d.tag }))[0]; } catch (e) {}
    if (old && old.data && old.data.sub) return show(old.title, Object.assign(opts, { body: old.body, data: old.data, renotify: false, silent: true }));
    return show(d.title, opts);
  })());
});

// Uyarı Windows'ta kapatılınca paneldeki kart da kapansın
async function tellPanels(msg) { (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).forEach(c => { if (/GelenIslerPaneli/.test(c.url)) c.postMessage(msg); }); }
self.addEventListener('notificationclose', event => { const id = event.notification.data && event.notification.data.sub; if (id) event.waitUntil(tellPanels({ type: 'SUB_CLOSED', id })); });

// Bildirime dokununca: ilgili adresi aç (açık pencere varsa onu kullan)
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const sub = (event.notification.data && event.notification.data.sub) || '';
  if (event.action === 'close') { if (sub) event.waitUntil(tellPanels({ type: 'SUB_CLOSED', id: sub })); return; }
  const url = (event.notification.data && event.notification.data.url) || '';
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const target = url ? new URL(url, self.registration.scope).href : '';
    const samePage = target ? list.find(c => c.url.split('#')[0] === target.split('#')[0]) : list[0];
    if (samePage && sub) { samePage.postMessage({ type: 'SUB_OPEN', id: sub }); return samePage.focus(); }   // sayfa yenilenmeden iş açılır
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
