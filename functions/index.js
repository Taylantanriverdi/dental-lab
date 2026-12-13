// DIGICAD Dental — Firebase Cloud Functions
// İş aşaması değişince / hekim talebi işleme alınınca hekimin telefonuna
// bildirim gönderir (Firebase Cloud Messaging). Kurulum: FIREBASE-KURALLARI.md → Adım 6.
'use strict';
const { onValueWritten } = require('firebase-functions/v2/database');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getMessaging } = require('firebase-admin/messaging');
const { jobMessage, submissionMessage, deliver } = require('./notify');

initializeApp();

// Veritabanı europe-west1 bölgesinde; tetikleyici aynı bölgede çalışmalı.
const OPTS = { region: 'europe-west1', instance: 'primer-dental-default-rtdb' };

const deps = {
  getTokens: (ws, drId) => getDatabase().ref(`db/${ws}/pushTokens/${drId}`).get().then(s => s.val()),
  send: messages => getMessaging().sendEach(messages).then(r => r.responses),
  removeToken: (ws, drId, key) => getDatabase().ref(`db/${ws}/pushTokens/${drId}/${key}`).remove()
};

exports.hekimIsAsamasi = onValueWritten({ ...OPTS, ref: '/db/{ws}/jobs/{jid}' }, async event => {
  const msg = jobMessage(event.data.before.val(), event.data.after.val(), event.params.jid);
  return deliver(event.params.ws, msg, deps);
});

exports.hekimTalepAlindi = onValueWritten({ ...OPTS, ref: '/db/{ws}/doctorSubmissions/{sid}' }, async event => {
  const msg = submissionMessage(event.data.before.val(), event.data.after.val(), event.params.sid);
  return deliver(event.params.ws, msg, deps);
});
