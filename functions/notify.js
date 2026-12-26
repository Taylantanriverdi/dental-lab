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

// Bir bildirim listesini ilgili cihazlara gönderir; geçersiz cihaz kayıtlarını siler.
// msg: { title, body, tag, url | urlFor(tokenRecord) }, path: cihazların durduğu yer
// deps: { getTokens(path) → {key: {t, role?}}, send(messages) → [{success, error}], removeToken(path, key) }
async function deliverTo(path, msg, deps) {
  if (!msg) return { sent: 0 };
  const map = (await deps.getTokens(path)) || {};
  const entries = Object.entries(map).filter(([, v]) => v && typeof v.t === 'string' && v.t);
  if (!entries.length) return { sent: 0, total: 0 };
  const messages = entries.map(([, v]) => ({
    token: v.t,
    data: { title: msg.title, body: msg.body, url: msg.urlFor ? msg.urlFor(v) : msg.url, tag: msg.tag, icon: msg.icon || '' },
    webpush: { headers: { Urgency: 'high', TTL: '86400' } }
  }));
  const res = await deps.send(messages);
  let sent = 0;
  await Promise.all(res.map((r, i) => {
    if (r.success) { sent++; return null; }
    const code = (r.error && (r.error.code || r.error.errorInfo && r.error.errorInfo.code)) || '';
    if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(code)) return deps.removeToken(path, entries[i][0]);
    return null;
  }));
  return { sent, total: entries.length };
}
// Hekim bildirimi (geriye dönük uyumlu ad)
function deliver(ws, msg, deps) { return msg ? deliverTo(`db/${ws}/pushTokens/${msg.drId}`, msg, deps) : Promise.resolve({ sent: 0 }); }

// ── Laboratuvar (yönetici + personel) ve teknisyen bildirimleri ─────────
const BASE = 'https://taylantanriverdi.github.io/dental-lab/';
const APP = { admin: BASE + 'PrimerLab.html', mobil: BASE + 'YoneticiMobil.html', staff: BASE + 'GelenIslerPaneli.html', tech: BASE + 'TeknisyenPaneli.html', mill: BASE + 'TeknisyenPaneli.html?mod=kazima', finish: BASE + 'TeknisyenPaneli.html?mod=makyaj' };
const ICON = { lab: 'icons/personel-192.png', tech: 'icons/teknisyen-192.png', mill: 'icons/kazima-192.png' };
// Yönetici telefonundaki bildirim mobil uygulamayı, bilgisayardaki Yönetim Sistemi'ni açar
const isPhone = v => /Mobi|Android|iPhone|iPod/i.test(String((v && v.ua) || ''));
function labUrl(hash) { return v => (v && v.role === 'admin' ? (isPhone(v) ? APP.mobil + (hash || '') : APP.admin) : APP.staff + (hash || '')); }
function fmtTR(d) { return /^\d{4}-\d{2}-\d{2}/.test(d || '') ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : ''; }
const who = j => [j.patient, j.type || j.jobType].filter(Boolean).join(' — ') || 'İş';

// İş kaydı değişikliği → laboratuvar ve teknisyen bildirimleri
function jobStaffEvents(before, after, jobId) {
  const out = [];
  if (!after || after.deleted || after.isCarryForward) return out;
  const b = before || {};
  // Teknisyen tasarımı yükledi → laboratuvar onayı bekliyor
  if (after.designStatus === 'submitted' && b.designStatus !== 'submitted' && before) {
    out.push({ to: 'lab', title: '🎨 Tasarım yüklendi', body: `${who(after)}${after.techName ? ' · ' + after.techName : ''} — onayınızı bekliyor`, tag: `design-${jobId}`, urlFor: labUrl(`#job=${jobId}`), icon: ICON.lab });
  }
  // Paketlenip teslim edildi ama bir onay eksik → sırası gelen kişiye
  const ms = j => (j && j.missed && j.missed.wait && j.status === 'Tamamlandı') ? (j.missed.wait === 'design' && j.acceptedAt ? 'mill' : j.missed.wait) : null, mk = ms(after);
  if (mk && mk !== ms(b)) {
    const e = { title: '⚠️ Onayınız eksik', body: `${who(after)}: paketlenip teslim edildi, onayınızı bekliyor`, tag: `miss-${jobId}` };
    if (mk === 'mill') out.push({ ...e, to: 'mill', url: APP.mill, icon: ICON.mill });
    else if (mk === 'design' && after.techId != null) out.push({ ...e, to: 'tech', techId: after.techId, url: APP.tech, icon: ICON.tech });
    else out.push({ ...e, to: 'lab', urlFor: labUrl(''), icon: ICON.lab });
  }
  // Tasarımı onaylanıp üretime geçti → kazımacılara (kazıma kuyruğu)
  if (after.status === 'Üretimde' && b.status !== 'Üretimde') {
    const due = fmtTR(after.dateout);
    const mat = (after.orderForm && after.orderForm.material) || '';
    out.push({ to: 'mill', title: '⚙️ Kazımaya yeni iş', body: `${who(after)}${mat ? ' · ' + mat : ''}${after.toothColor ? ' ' + after.toothColor : ''}${due ? ' · teslim ' + due : ''}`, tag: `mill-${jobId}`, url: APP.mill + `#job=${jobId}`, icon: ICON.mill });
  }
  // Kazıması bitip makyaja geçti → makyajcılara
  if (after.status === 'Makyajda' && b.status !== 'Makyajda' && before) {
    const due = fmtTR(after.dateout);
    out.push({ to: 'finish', title: '💄 Makyaja yeni iş', body: `${who(after)}${after.toothColor ? ' · ' + after.toothColor : ''}${due ? ' · teslim ' + due : ''}`, tag: `fin-${jobId}`, url: APP.finish + `#job=${jobId}`, icon: ICON.tech });
  }
  if (after.status !== 'Tamamlandı' && after.techId != null) {
    // Teknisyene yeni iş (yeni atama ya da onaylanıp doğrudan atanmış iş)
    if (String(after.techId) !== String(b.techId == null ? '' : b.techId)) {
      const due = fmtTR(after.dateout);
      out.push({ to: 'tech', techId: after.techId, title: '🆕 Yeni iş', body: `${who(after)}${after.drName ? ' · Dr. ' + after.drName : ''}${due ? ' · teslim ' + due : ''}`, tag: `job-${jobId}`, url: APP.tech, icon: ICON.tech });
    } else if (after.designStatus === 'revision' && b.designStatus !== 'revision') {
      const note = String(after.designRevisionNote || '').slice(0, 120);
      out.push({ to: 'tech', techId: after.techId, title: '✏️ Revizyon istendi', body: `${who(after)}${note ? ': ' + note : ''}`, tag: `job-${jobId}`, url: APP.tech, icon: ICON.tech });
    }
  }
  return out;
}

// Hekimden yeni sipariş / yeniden yapım talebi → laboratuvar
function submissionStaffEvent(before, after, subId) {
  if (before || !after || after.status !== 'Yeni') return null;
  const dr = after.doctorName ? 'Dr. ' + after.doctorName : 'Hekim';
  const due = fmtTR(after.dateout);
  return after.remakeOf
    ? { to: 'lab', title: '🔁 Yeniden yapım talebi', body: `${dr}: ${who(after)}`, tag: `sub-${subId}`, urlFor: labUrl(''), icon: ICON.lab }
    : { to: 'lab', title: '📨 Yeni sipariş', body: `${dr}: ${who(after)}${due ? ' · teslim ' + due : ''}`, tag: `sub-${subId}`, urlFor: labUrl(''), icon: ICON.lab };
}

// Sabah özeti (laboratuvar). today: 'YYYY-AA-GG' (İstanbul)
function morningSummary(ws, today) {
  const jobs = Object.values((ws && ws.jobs) || {}).filter(j => j && !j.deleted && !j.isCarryForward);
  const open = jobs.filter(j => j.status !== 'Tamamlandı');
  const c = {
    due: open.filter(j => j.dateout === today).length,
    late: open.filter(j => j.dateout && j.dateout < today).length,
    design: open.filter(j => j.designStatus === 'submitted').length,
    approve: open.filter(j => j.status === 'Tamamlama Onayı').length,
    ready: jobs.filter(j => j.status === 'Tamamlandı' && !j.deliveredAt).length,
    pending: Object.values((ws && ws.pendingJobs) || {}).filter(p => p && !p.deleted).length,
    fresh: Object.values((ws && ws.doctorSubmissions) || {}).filter(x => x && x.status === 'Yeni').length,
    unassigned: open.filter(j => j.techId == null && j.status !== 'Tamamlama Onayı').length,
    mill: open.filter(j => j.status === 'Üretimde').length,
    finish: open.filter(j => j.status === 'Makyajda').length
  };
  const parts = [];
  if (c.due) parts.push(`${c.due} iş bugün teslim`);
  if (c.late) parts.push(`${c.late} geciken`);
  if (c.ready) parts.push(`${c.ready} teslime hazır`);
  if (c.design) parts.push(`${c.design} tasarım onayı`);
  if (c.mill) parts.push(`${c.mill} kazımada`);
  if (c.finish) parts.push(`${c.finish} makyajda`);
  if (c.approve) parts.push(`${c.approve} tamamlama onayı`);
  if (c.pending) parts.push(`${c.pending} onay bekleyen sipariş`);
  if (c.fresh) parts.push(`${c.fresh} yeni hekim talebi`);
  if (c.unassigned) parts.push(`${c.unassigned} teknisyensiz iş`);
  if (!parts.length) return null;
  return { to: 'lab', title: c.late ? '☀️ Günaydın — geciken iş var' : '☀️ Günaydın — bugünün özeti', body: parts.join(' · '), tag: `ozet-${today}`, urlFor: labUrl(''), icon: ICON.lab, counts: c };
}

// Etkinliği doğru cihaz listesine yönlendirir
function routeEvent(ws, ev, deps) {
  if (!ev) return Promise.resolve({ sent: 0 });
  if (ev.to === 'lab') return deliverTo(`db/${ws}/pushTokensLab`, ev, deps);
  if (ev.to === 'tech') return deliverTo(`db/${ws}/pushTokensTech/${ev.techId}`, ev, deps);
  if (ev.to === 'mill' || ev.to === 'finish') {
    // "Kazımacı" / "Makyajcı" bayrağı olan tüm teknisyenlerin cihazlarına
    const flag = ev.to;
    return Promise.resolve(deps.getTokens(`db/${ws}/technicians`)).then(techs => {
      const ids = Object.values(techs || {}).filter(t => t && t[flag] === true && t.id != null).map(t => t.id);
      return Promise.all(ids.map(id => deliverTo(`db/${ws}/pushTokensTech/${id}`, ev, deps)))
        .then(rs => ({ sent: rs.reduce((n, r) => n + ((r && r.sent) || 0), 0) }));
    });
  }
  return Promise.resolve({ sent: 0 });
}

// İstanbul saatine göre bugünün tarihi (YYYY-AA-GG)
function istanbulDate(now) { return new Date(now || Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }); }

module.exports = { stageOf, jobMessage, submissionMessage, deliver, deliverTo, jobStaffEvents, submissionStaffEvent, morningSummary, routeEvent, istanbulDate, PORTAL_URL, STAGE, APP };
