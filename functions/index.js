// DIGICAD Dental — Firebase Cloud Functions
//  • Hekime: iş aşaması değişince / siparişi işleme alınınca bildirim
//  • Laboratuvara: yeni sipariş, yeniden yapım talebi, tasarım yüklendi, sabah özeti
//  • Teknisyene: yeni iş atandı, revizyon istendi
//  • Her gece 03:00 otomatik yedek (30 gün saklanır)
//  • Hekimin WeTransfer/Drive/Dropbox bağlantısındaki dosyayı vakaya indir (baglantiIndir)
// Kurulum: FIREBASE-KURALLARI.md → Adım 6.
'use strict';
const crypto = require('crypto');
const { onValueWritten } = require('firebase-functions/v2/database');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getMessaging } = require('firebase-admin/messaging');
const { getStorage } = require('firebase-admin/storage');
const N = require('./notify');
const { runBackup } = require('./backup');
const LF = require('./linkfetch');
const AS = require('./asistan');
const { defineSecret } = require('firebase-functions/params');
const DEEPSEEK_KEY = defineSecret('DEEPSEEK_API_KEY');

initializeApp();

// Veritabanı europe-west1 bölgesinde; tetikleyiciler aynı bölgede çalışmalı.
const REGION = 'europe-west1';
const OPTS = { region: REGION, instance: 'primer-dental-default-rtdb' };

const deps = {
  getTokens: path => getDatabase().ref(path).get().then(s => s.val()),
  send: messages => messages.length ? getMessaging().sendEach(messages).then(r => r.responses) : Promise.resolve([]),
  removeToken: (path, key) => getDatabase().ref(`${path}/${key}`).remove()
};

exports.hekimIsAsamasi = onValueWritten({ ...OPTS, ref: '/db/{ws}/jobs/{jid}' }, async event => {
  const before = event.data.before.val(), after = event.data.after.val(), { ws, jid } = event.params;
  const tasks = [N.deliver(ws, N.jobMessage(before, after, jid), deps)];
  for (const ev of N.jobStaffEvents(before, after, jid)) tasks.push(N.routeEvent(ws, ev, deps));
  return Promise.all(tasks);
});

exports.hekimTalepAlindi = onValueWritten({ ...OPTS, ref: '/db/{ws}/doctorSubmissions/{sid}' }, async event => {
  const before = event.data.before.val(), after = event.data.after.val(), { ws, sid } = event.params;
  return Promise.all([
    N.deliver(ws, N.submissionMessage(before, after, sid), deps),
    N.routeEvent(ws, N.submissionStaffEvent(before, after, sid), deps)
  ]);
});

// Onay bekleyen işe teknisyen atanmışsa (otomatik teknisyenli hekimler) — teknisyene haber
exports.bekleyenIsAtama = onValueWritten({ ...OPTS, ref: '/db/{ws}/pendingJobs/{pid}' }, async event => {
  const before = event.data.before.val(), after = event.data.after.val(), { ws, pid } = event.params;
  const evs = N.jobStaffEvents(before, after, pid).filter(e => e.to === 'tech');
  return Promise.all(evs.map(ev => N.routeEvent(ws, ev, deps)));
});

exports.sabahOzeti = onSchedule({ schedule: '30 8 * * *', timeZone: 'Europe/Istanbul', region: REGION }, async () => {
  const today = N.istanbulDate();
  const all = (await getDatabase().ref('db').get()).val() || {};
  return Promise.all(Object.entries(all).map(([ws, data]) => N.routeEvent(ws, N.morningSummary(data, today), deps)));
});

exports.geceYedegi = onSchedule({ schedule: '0 3 * * *', timeZone: 'Europe/Istanbul', region: REGION, timeoutSeconds: 300, memory: '512MiB' }, async () => {
  const bucket = getStorage().bucket();
  const db = getDatabase();
  return runBackup(N.istanbulDate(), {
    readDb: () => db.ref('db').get().then(s => s.val()),
    save: async (path, text) => {
      const token = crypto.randomUUID();
      await bucket.file(path).save(text, { contentType: 'application/json; charset=utf-8', metadata: { metadata: { firebaseStorageDownloadTokens: token } }, resumable: false });
      return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
    },
    listFiles: prefix => bucket.getFiles({ prefix }).then(([files]) => files.map(f => f.name)),
    deleteFile: path => bucket.file(path).delete({ ignoreNotFound: true }),
    setIndex: (ws, date, rec) => db.ref(`meta/backups/${ws}/${date}`).set(rec),
    removeIndex: (ws, date) => db.ref(`meta/backups/${ws}/${date}`).remove()
  });
});


// ── Paylaşım bağlantısındaki dosyayı sunucuda indirip vakaya ekle ──
// Yalnız yönetici ve laboratuvar personeli; yalnız vakada zaten kayıtlı bir bağlantı indirilebilir.
const LINK_COLLS = ['jobs', 'pendingJobs', 'doctorSubmissions'];
exports.baglantiIndir = onCall({ region: REGION, timeoutSeconds: 540, memory: '1GiB' }, async req => {
  const auth = req.auth;
  if (!auth || auth.token.firebase.sign_in_provider !== 'password') throw new HttpsError('unauthenticated', 'Giriş gerekli');
  const { ws, coll, id, url } = req.data || {};
  if (!/^[a-z0-9_-]{1,40}$/i.test(String(ws || '')) || !LINK_COLLS.includes(coll) || !/^\d{1,20}$/.test(String(id || '')) || typeof url !== 'string') throw new HttpsError('invalid-argument', 'Eksik bilgi');
  const db = getDatabase();
  const [isAdmin, role] = await Promise.all([db.ref(`meta/admins/${auth.uid}`).get().then(s => s.val() === true), db.ref(`roles/${auth.uid}`).get().then(s => s.val())]);
  if (!isAdmin && !(role && role.role === 'staff' && role.ws === ws)) throw new HttpsError('permission-denied', 'Bu işlem için yetkiniz yok');
  const recRef = db.ref(`db/${ws}/${coll}/${id}`);
  const rec = (await recRef.get()).val();
  if (!rec) throw new HttpsError('not-found', 'Kayıt bulunamadı');
  const files = Array.isArray(rec.files) ? rec.files : (rec.files ? Object.values(rec.files) : []);
  if (!files.some(f => f && f.url === url)) throw new HttpsError('failed-precondition', 'Bu bağlantı vakada kayıtlı değil');
  const done = files.find(f => f && f.fromLink === url);
  if (done) return { already: true, file: done };
  const bucket = getStorage().bucket();
  let r;
  try {
    r = await LF.fetchToStorage(url, `linked/${ws}/${coll}/${id}`, {
      fetch: (u, o) => fetch(u, o),
      now: () => Date.now(),
      createWrite: (path, contentType, token) => bucket.file(path).createWriteStream({ resumable: false, metadata: { contentType, metadata: { firebaseStorageDownloadTokens: token } } })
    });
  } catch (e) {
    if (e instanceof LF.LinkError) throw new HttpsError(e.code === 'invalid' ? 'invalid-argument' : 'failed-precondition', e.message, { reason: e.code });
    console.error('baglantiIndir', url, e);
    throw new HttpsError('internal', 'İndirme başarısız: ' + (e.message || e));
  }
  const entry = { name: r.name, size: r.size, fromLink: url, fetchedAt: new Date().toISOString(),
    url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(r.path)}?alt=media&token=${r.token}` };
  await recRef.child('files').transaction(cur => {
    const arr = Array.isArray(cur) ? cur.filter(Boolean) : (cur ? Object.values(cur).filter(Boolean) : []);
    if (arr.some(f => f.fromLink === url)) return;   // aynı anda iki kez basıldıysa
    arr.push(entry); return arr;
  });
  return { file: entry };
});

// ── Yönetim asistanı (DeepSeek) — yalnız yönetici; anahtar Secret Manager'da ──
let _asCache = { ws: '', at: 0, data: null };
exports.asistan = onCall({ region: REGION, timeoutSeconds: 120, memory: '512MiB', secrets: [DEEPSEEK_KEY] }, async req => {
  const auth = req.auth;
  if (!auth || auth.token.firebase.sign_in_provider !== 'password') throw new HttpsError('unauthenticated', 'Giriş gerekli');
  const { ws, messages } = req.data || {};
  if (!/^[a-z0-9_-]{1,40}$/i.test(String(ws || '')) || !Array.isArray(messages) || !messages.length) throw new HttpsError('invalid-argument', 'Eksik bilgi');
  const db = getDatabase();
  if ((await db.ref(`meta/admins/${auth.uid}`).get()).val() !== true) throw new HttpsError('permission-denied', 'Yalnız yönetici');
  const mk = new Date().toISOString().slice(0, 7), usageRef = db.ref(`db/${ws}/aiUsage/${mk}`);
  const used = (await usageRef.get()).val() || {};
  if ((used.tokens || 0) > AS.MONTH_TOKEN_CAP) throw new HttpsError('resource-exhausted', 'Bu ayın asistan kullanım sınırına ulaşıldı');
  // Yalnız gereken bölümler okunur ve 45 sn bellekte tutulur (arka arkaya sorular hem hızlı hem az trafik)
  let data = _asCache.ws === ws && Date.now() - _asCache.at < 45000 ? _asCache.data : null;
  if (!data) {
    const keys = ['jobs', 'pendingJobs', 'doctorSubmissions', 'payments', 'doctors'];
    const vals = await Promise.all(keys.map(k => db.ref(`db/${ws}/${k}`).get().then(s => s.val() || {})));
    data = Object.fromEntries(keys.map((k, n) => [k, vals[n]]));
    _asCache = { ws, at: Date.now(), data };
  }
  try {
    const r = await AS.ask({ messages, data, apiKey: DEEPSEEK_KEY.value(), fetchFn: (u, o) => fetch(u, o), now: Date.now() });
    await usageRef.transaction(c => ({ tokens: ((c && c.tokens) || 0) + r.tokens, calls: ((c && c.calls) || 0) + 1 }));
    return { reply: r.reply };
  } catch (e) { console.error('asistan', e); throw new HttpsError('internal', 'Asistan şu an cevap veremedi'); }
});
