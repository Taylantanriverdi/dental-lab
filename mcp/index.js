// DIGICAD Dental — Claude için YALNIZ OKUYAN bağlantı (MCP sunucusu)
//
// Bu klasör, mevcut sunucu fonksiyonlarından (functions/) AYRI yüklenir ve
// onlara, panellere ya da veritabanı kurallarına dokunmaz. Bozulsa bile
// DIGICAD uygulamaları çalışmaya devam eder.
//
//  • Yalnız okur: aşağıdaki "read" dışında veritabanına erişen kod yoktur.
//  • Giriş: Claude'da bağlantı eklenirken bir kez yönetici e-posta/şifresiyle
//    (Firebase Auth) giriş yapılır; yalnız meta/admins'te kayıtlı hesaplar.
//  • Gizli anahtar: Secret Manager'da MCP_TOKEN_SECRET. Kodda/GitHub'da yok.
//  • Kapatma: veritabanında meta/mcpDisabled = true, ya da fonksiyonu silmek.
// Kurulum: mcp/README.md
'use strict';
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const { createHandler } = require('./lib/server');

initializeApp();

const TOKEN_SECRET = defineSecret('MCP_TOKEN_SECRET');
const WS = process.env.DIGICAD_WS || 'digicad';

// Web uygulamalarındaki herkese açık Firebase yapılandırması (PrimerLab.html ile aynı)
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBKf0ze58oEbOcSVfPPdqX1ElTaxm7JN8E',
  authDomain: 'primer-dental.firebaseapp.com',
  projectId: 'primer-dental'
};

// ── Yalnız okuyan veri erişimi + kısa önbellek ─────────────
// Aynı soruya art arda gelen araç çağrıları veritabanını tekrar indirmesin
// diye her bölüm 30 saniye bellekte tutulur.
const CACHE_MS = 30 * 1000;
const cache = new Map();
function read(path) {
  if (!/^(db\/[A-Za-z0-9_-]+\/[A-Za-z]+|meta\/(admins\/[A-Za-z0-9]+|mcpDisabled))$/.test(path)) return Promise.reject(new Error('izin verilmeyen yol: ' + path));
  const hit = cache.get(path);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit.p;
  const p = getDatabase().ref(path).get().then(s => s.val());
  cache.set(path, { t: Date.now(), p });
  p.catch(() => cache.delete(path));
  return p;
}

const deps = {
  ws: WS,
  firebaseConfig: FIREBASE_CONFIG,
  functionName: 'digicadMcp',
  publicUrl: process.env.MCP_PUBLIC_URL || '',
  now: () => Date.now(),
  getSecret: async () => TOKEN_SECRET.value(),
  read,
  isAdmin: async uid => typeof uid === 'string' && /^[A-Za-z0-9]{1,128}$/.test(uid) && (await read(`meta/admins/${uid}`)) === true,
  isDisabled: async () => (await read('meta/mcpDisabled')) === true,
  verifyIdToken: idToken => getAuth().verifyIdToken(idToken, true),
  // Hesap kapatıldıysa ya da "tüm oturumları kapat"/şifre değişikliği olduysa yenileme reddedilir
  userValid: async (uid, sinceSec) => {
    const u = await getAuth().getUser(uid).catch(() => null);
    if (!u || u.disabled) return false;
    const after = u.tokensValidAfterTime ? Date.parse(u.tokensValidAfterTime) / 1000 : 0;
    return !(after && sinceSec < Math.floor(after));
  },
  log: (msg, data) => console.log('[digicad-mcp]', msg, JSON.stringify(data || {}))
};

const handler = createHandler(deps);

exports.digicadMcp = onRequest({
  region: 'europe-west1',
  secrets: [TOKEN_SECRET],
  invoker: 'public',          // giriş kontrolünü OAuth yapar
  memory: '512MiB',
  timeoutSeconds: 60,
  maxInstances: 3,
  concurrency: 20
}, handler);
