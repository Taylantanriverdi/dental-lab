// DIGICAD Dental — Firebase Cloud Functions
//  • Hekime: iş aşaması değişince / siparişi işleme alınınca bildirim
//  • Laboratuvara: yeni sipariş, yeniden yapım talebi, tasarım yüklendi, sabah özeti
//  • Teknisyene: yeni iş atandı, revizyon istendi
//  • Her gece 03:00 otomatik yedek (30 gün saklanır)
// Kurulum: FIREBASE-KURALLARI.md → Adım 6.
'use strict';
const crypto = require('crypto');
const { onValueWritten } = require('firebase-functions/v2/database');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getMessaging } = require('firebase-admin/messaging');
const { getStorage } = require('firebase-admin/storage');
const N = require('./notify');
const { runBackup } = require('./backup');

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
