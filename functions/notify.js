// DIGICAD Dental — hekim bildirimlerinin karar mantığı (Firebase'e bağımlı değil,
// testlerle doğrulanabilir). index.js bu modülü Cloud Functions tetikleyicisine bağlar.
'use strict';

const PORTAL_URL = 'https://taylantanriverdi.github.io/dental-lab/HekimPortali.html';

// Hekim Portalı'ndaki aşama modeliyle BİREBİR aynı (HekimPortali.html → doctorStageOfJob)
const STAGE = {
  design: { label: 'Tasarım', order: 1 },
  production: { label: 'Üretim', order: 2 },
  check: { label: 'Son Kontrol', order: 3 },
  done: { label: 'Tamamlandı', order: 4 },
  delivered: { label: 'Teslim Edildi', order: 5 }
};
function stageOf(j) {
  if (!j) return null;
  if (j.status === 'Tamamlandı') return j.deliveredAt ? 'delivered' : 'done';
  if (j.status === 'Tamamlama Onayı') return 'check';
  if (j.status === 'Üretimde' || j.status === 'Makyajda') return 'production';
  return 'design';
}

const TEXT = {
  design: 'tasarım aşamasında',
  production: 'üretime alındı',
  check: 'son kontrolde',
  done: 'tamamlandı, teslime hazırlanıyor ✅',
  delivered: 'teslim edildi 🚚 — işi değerlendirebilirsiniz'
};

// İş kaydı değişti → hekime gidecek bildirim (yoksa null)
function jobMessage(before, after, jobId) {
  if (!after || after.deleted || after.isCarryForward) return null;
  if (!before) return null;                           // yeni kayıt: hekim talebi bildirimi zaten gider
  if (after.drId == null) return null;
  const a = stageOf(after), b = stageOf(before);
  let key = null;
  if (a !== b) key = a;
  else if (a === 'design' && after.designStatus === 'revision' && before.designStatus !== 'revision') key = 'revision';
  if (!key) return null;
  const who = [after.patient, after.type].filter(Boolean).join(' — ') || 'İşiniz';
  const body = key === 'revision' ? `${who}: tasarım düzenleniyor` : `${who}: ${TEXT[key]}`;
  const url = PORTAL_URL + (key === 'delivered' || key === 'done' ? '#rate=' : '#job=') + jobId;
  return { drId: after.drId, title: 'DIGICAD Dental', body, url, tag: `job-${jobId}` };
}

// Hekim talebi laboratuvara aktarıldı → "siparişiniz alındı"
function submissionMessage(before, after, subId) {
  if (!before || !after || after.drId == null) return null;
  if (before.status === after.status || after.status !== 'Aktarıldı') return null;
  const who = [after.patient, after.jobType].filter(Boolean).join(' — ') || 'Siparişiniz';
  return { drId: after.drId, title: 'DIGICAD Dental', body: `${who}: siparişiniz laboratuvarda işleme alındı`, url: PORTAL_URL, tag: `sub-${subId}` };
}

// Mesajı hekimin tüm cihazlarına gönderir; geçersiz cihaz kayıtlarını siler.
// deps: { getTokens(ws, drId) → {key: {t}}, send(messages) → [{success, error}], removeToken(ws, drId, key) }
async function deliver(ws, msg, deps) {
  if (!msg) return { sent: 0 };
  const map = (await deps.getTokens(ws, String(msg.drId))) || {};
  const entries = Object.entries(map).filter(([, v]) => v && typeof v.t === 'string' && v.t);
  if (!entries.length) return { sent: 0 };
  const messages = entries.map(([, v]) => ({
    token: v.t,
    data: { title: msg.title, body: msg.body, url: msg.url, tag: msg.tag },
    webpush: { headers: { Urgency: 'high', TTL: '86400' } }
  }));
  const res = await deps.send(messages);
  let sent = 0;
  await Promise.all(res.map((r, i) => {
    if (r.success) { sent++; return null; }
    const code = (r.error && (r.error.code || r.error.errorInfo && r.error.errorInfo.code)) || '';
    if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(code)) return deps.removeToken(ws, String(msg.drId), entries[i][0]);
    return null;
  }));
  return { sent, total: entries.length };
}

module.exports = { stageOf, jobMessage, submissionMessage, deliver, PORTAL_URL, STAGE };
