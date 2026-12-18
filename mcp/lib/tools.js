// DIGICAD bağlantısı — Claude'un kullandığı araçlar (YALNIZ OKUR)
// Bu dosya Firebase'e bağımlı değildir: veri, read(path) ile verilen bir
// okuyucudan gelir. Yazma, silme, güncelleme yapan hiçbir kod yoktur.
'use strict';
const { matchScore, CLINIC_STOP } = require('./text');

const CURS = ['TRY', 'USD', 'EUR'];
const MILL = { queue: 'Kazıma sırasında', machine: 'Makinede (kazınıyor)', sinter: 'Sinterde', done: 'Kazıma bitti' };
const DESIGN = { submitted: 'Tasarım yüklendi, laboratuvar onayı bekliyor', revision: 'Tasarım revizyonda', approved: 'Tasarım onaylandı', waiting: 'Tasarım bekleniyor' };
const SUB_STATUS = { 'Yeni': 'Hekimden yeni geldi, henüz işlenmedi', 'İncelendi': 'Laboratuvar inceledi, henüz işe dönüşmedi', 'Reddedildi': 'Laboratuvar reddetti', 'İptal': 'Hekim iptal etti', 'Aktarıldı': 'İşe dönüştürüldü' };

const arr = o => (o && typeof o === 'object') ? Object.values(o).filter(x => x && typeof x === 'object') : [];
const qtyOf = j => { const q = j && j.qty; return (q === undefined || q === null || q === '') ? 1 : (Number(q) || 0); };
const lineTotal = j => round((Number(j.price) || 0) * qtyOf(j));
const round = n => Math.round((Number(n) || 0) * 100) / 100;
const cur = x => CURS.includes(x && x.currency) ? x.currency : 'TRY';
function istDate(v) {
  if (v == null || v === '') return null;
  const d = typeof v === 'number' ? new Date(v) : new Date(String(v).length === 10 ? v + 'T12:00:00Z' : v);
  return isNaN(d) ? null : d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
}
const todayIst = now => new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const clampInt = (v, d, min, max) => { const n = parseInt(v, 10); return isNaN(n) ? d : Math.max(min, Math.min(max, n)); };
const sumsOut = s => { const o = {}; CURS.forEach(c => { if (Math.abs(s[c]) > 0.004) o[c] = round(s[c]); }); return o; };
const zero = () => ({ TRY: 0, USD: 0, EUR: 0 });

// Hekim Portalı'ndaki aşama modeliyle aynı (notify.js → stageOf)
function doctorStage(j) {
  if (j.status === 'Tamamlandı') return j.deliveredAt ? 'Teslim Edildi' : 'Tamamlandı (teslime hazır)';
  if (j.status === 'Tamamlama Onayı') return 'Son Kontrol';
  if (j.status === 'Üretimde' || j.status === 'Makyajda') return 'Üretim';
  return 'Tasarım';
}

class ToolError extends Error {}

// ── Veri yükleme ────────────────────────────────────────────
// read(path) → Promise<değer>. Her çağrıda yalnız gerekli bölümler okunur.
async function load(read, ws, parts) {
  const out = {};
  await Promise.all(parts.map(async p => { out[p] = (await read(`db/${ws}/${p}`)) || {}; }));
  return out;
}

function doctorsList(doctors) {
  // Şifre, kullanıcı adı, e-posta gibi alanlar HİÇBİR ZAMAN dışarı verilmez.
  return Object.entries(doctors && typeof doctors === 'object' ? doctors : {})
    .filter(([, d]) => d && typeof d === 'object' && d.name)
    .map(([k, d]) => ({ id: d.id != null ? d.id : (/^\d+$/.test(k) ? Number(k) : k), name: String(d.name), phone: d.phone ? String(d.phone) : '' }));
}

// Klinik/hekim adını bulanık eşleştirir
function resolveClinic(doctors, query) {
  const q = String(query || '').trim();
  if (!q) throw new ToolError('Klinik ya da hekim adı gerekli.');
  const scored = doctorsList(doctors).map(d => ({ d, s: matchScore(q, d.name, CLINIC_STOP) }))
    .filter(x => x.s >= 0.7).sort((a, b) => b.s - a.s);
  if (!scored.length) return { match: null, candidates: [] };
  const top = scored[0];
  const close = scored.filter(x => top.s - x.s < 0.03);
  if (close.length > 1 && top.s < 1) return { match: null, candidates: close.slice(0, 8).map(x => x.d.name) };
  return { match: top.d, candidates: scored.slice(1, 4).map(x => x.d.name) };
}
function needClinic(doctors, query) {
  const r = resolveClinic(doctors, query);
  if (r.match) return r;
  if (r.candidates.length) return { ambiguous: { message: `"${query}" birden fazla klinikle eşleşti; hangisi olduğunu belirtin.`, adaylar: r.candidates } };
  return { notFound: { message: `"${query}" adında bir klinik/hekim bulunamadı.`, benzer_klinikler: suggest(doctors, query) } };
}
function suggest(doctors, q) {
  return doctorsList(doctors).map(d => ({ n: d.name, s: matchScore(q, d.name) })).filter(x => x.s > 0.4).sort((a, b) => b.s - a.s).slice(0, 5).map(x => x.n);
}

function jobOut(j, today, drName) {
  const open = j.status !== 'Tamamlandı';
  const o = {
    kayit: 'iş', no: j.id, hasta: j.patient || '', is_turu: j.type || '', adet: qtyOf(j),
    klinik: drName || j.drName || '', laboratuvar_durumu: j.status || 'Bekliyor', hekimin_gordugu_asama: doctorStage(j),
    teknisyen: j.techName || (j.techId == null ? 'Atanmadı' : ''),
    renk: j.toothColor || undefined,
    alis_tarihi: istDate(j.approvedAt) || istDate(Number(j.id)),
    teslim_tarihi_hedef: j.dateout || null,
    tamamlanma: istDate(j.completedAt) || undefined,
    teslim_edildi: istDate(j.deliveredAt) || undefined,
    tutar: lineTotal(j), para_birimi: cur(j)
  };
  if (open && j.dateout && j.dateout < today) o.gecikti = true;
  if (open && j.designStatus && DESIGN[j.designStatus]) o.tasarim = DESIGN[j.designStatus] + (j.designStatus === 'revision' && j.designRevisionNote ? ` (not: ${String(j.designRevisionNote).slice(0, 200)})` : '');
  if (open && j.mill && MILL[j.mill.state]) o.kazima = MILL[j.mill.state];
  if (j.techDeclinedAt) o.teknisyen_reddi = String(j.techDeclineReason || 'sebep yazılmamış').slice(0, 200);
  if (j.closureId) o.donem = 'kapatılmış (arşiv) dönem';
  if (j.doctorFeedback && j.doctorFeedback.remake) o.yeniden_yapim_talebi = true;
  Object.keys(o).forEach(k => o[k] === undefined && delete o[k]);
  return o;
}
function pendingOut(p, drName) {
  return {
    kayit: 'onay bekleyen sipariş', no: p.id, hasta: p.patient || '', is_turu: p.type || '', adet: qtyOf(p),
    klinik: drName || p.drName || '', laboratuvar_durumu: p.status === 'Reddedildi' ? `Reddedildi (${String(p.rejectReason || '').slice(0, 120)})` : 'Laboratuvarın onayını bekliyor',
    hekimin_gordugu_asama: 'Sipariş alındı', teslim_tarihi_hedef: p.dateout || null,
    gelis_tarihi: istDate(Number(p.id)), tutar: lineTotal(p), para_birimi: cur(p)
  };
}
function subOut(s, drName) {
  return {
    kayit: 'hekim talebi', no: s.id, hasta: s.patient || '', is_turu: s.jobType || (Array.isArray(s.jobTypes) && s.jobTypes[0] && s.jobTypes[0].type) || '',
    klinik: drName || s.doctorName || '', laboratuvar_durumu: SUB_STATUS[s.status] || s.status || 'Yeni',
    teslim_tarihi_hedef: s.dateout || null, gelis_tarihi: istDate(s.createdAt) || istDate(Number(s.id))
  };
}
const liveSub = s => s && (s.status === 'Yeni' || s.status === 'İncelendi' || !s.status);
const visibleJob = j => j && !j.deleted && !j.isCarryForward;

// ── Araç: hasta adına göre vaka ara ─────────────────────────
async function searchCases(read, ws, args, now) {
  const q = String(args.patient || '').trim();
  if (q.length < 2) throw new ToolError('Hasta adı en az 2 harf olmalı.');
  const limit = clampInt(args.limit, 15, 1, 50);
  const includeDone = args.include_completed !== false;
  const d = await load(read, ws, ['doctors', 'jobs', 'pendingJobs', 'doctorSubmissions']);
  const names = {}; doctorsList(d.doctors).forEach(x => { names[x.id] = x.name; });
  let drFilter = null, clinicNote;
  if (args.clinic) {
    const r = needClinic(d.doctors, args.clinic);
    if (r.ambiguous || r.notFound) return r.ambiguous || r.notFound;
    drFilter = r.match.id; clinicNote = r.match.name;
  }
  const today = todayIst(now);
  const hits = [];
  const consider = (rec, kind, out) => {
    if (drFilter != null && rec.drId != drFilter) return;   // eslint-disable-line eqeqeq
    const s = matchScore(q, rec.patient);
    if (s >= 0.7) hits.push({ s, t: Number(rec.id) || 0, kind, out });
  };
  arr(d.jobs).filter(visibleJob).filter(j => includeDone || j.status !== 'Tamamlandı')
    .forEach(j => consider(j, 'job', () => jobOut(j, today, names[j.drId])));
  arr(d.pendingJobs).filter(p => !p.deleted).forEach(p => consider(p, 'pending', () => pendingOut(p, names[p.drId])));
  arr(d.doctorSubmissions).filter(liveSub).forEach(s => consider(s, 'sub', () => subOut(s, names[s.drId])));
  hits.sort((a, b) => (b.s - a.s) || (b.t - a.t));
  const best = hits.length ? hits[0].s : 0;
  const shown = hits.filter(h => h.s >= Math.min(best, 0.9) - 0.15).slice(0, limit);
  return {
    aranan: q, ...(clinicNote ? { klinik: clinicNote } : {}), bugun: today,
    bulunan: hits.length, gosterilen: shown.length,
    ...(hits.length ? {} : { not: 'Bu adla kayıt bulunamadı. Adın farklı yazılmış olabilir; soyadıyla ya da klinikle tekrar deneyin.' }),
    kayitlar: shown.map(h => h.out())
  };
}

// ── Araç: bir kliniğin açık işleri ─────────────────────────
async function clinicOpenCases(read, ws, args, now) {
  const d = await load(read, ws, ['doctors', 'jobs', 'pendingJobs', 'doctorSubmissions']);
  const r = needClinic(d.doctors, args.clinic);
  if (r.ambiguous || r.notFound) return r.ambiguous || r.notFound;
  const dr = r.match, today = todayIst(now);
  const jobs = arr(d.jobs).filter(j => visibleJob(j) && j.drId == dr.id && j.status !== 'Tamamlandı') // eslint-disable-line eqeqeq
    .sort((a, b) => String(a.dateout || '9999').localeCompare(String(b.dateout || '9999')));
  const ready = arr(d.jobs).filter(j => visibleJob(j) && j.drId == dr.id && j.status === 'Tamamlandı' && !j.deliveredAt && !j.closureId); // eslint-disable-line eqeqeq
  const pend = arr(d.pendingJobs).filter(p => !p.deleted && p.status !== 'Reddedildi' && p.drId == dr.id); // eslint-disable-line eqeqeq
  const subs = arr(d.doctorSubmissions).filter(s => liveSub(s) && s.drId == dr.id); // eslint-disable-line eqeqeq
  const byStatus = {};
  jobs.forEach(j => { byStatus[j.status || 'Bekliyor'] = (byStatus[j.status || 'Bekliyor'] || 0) + 1; });
  return {
    klinik: dr.name, bugun: today,
    ozet: { devam_eden_is: jobs.length, geciken: jobs.filter(j => j.dateout && j.dateout < today).length, durumlara_gore: byStatus,
      teslime_hazir_ama_teslim_edilmedi: ready.length, onay_bekleyen_siparis: pend.length, islenmemis_hekim_talebi: subs.length },
    devam_eden_isler: jobs.slice(0, 60).map(j => jobOut(j, today, dr.name)),
    ...(jobs.length > 60 ? { not: `${jobs.length - 60} iş daha var; hasta adıyla arayabilirsiniz.` } : {}),
    teslime_hazir: ready.slice(0, 30).map(j => jobOut(j, today, dr.name)),
    onay_bekleyen_siparisler: pend.map(p => pendingOut(p, dr.name)),
    islenmemis_hekim_talepleri: subs.map(s => subOut(s, dr.name)),
    ...(r.candidates.length ? { benzer_adli_diger_klinikler: r.candidates } : {})
  };
}

// Cari hesap: PrimerLab "Kasa / Arşiv" ve "Kalan Alacak" ile aynı hesap.
// Açık dönem = "Yeni Dönem Başlat" ile kapatılmamış kayıtlar (devreden bakiye satırı dahil).
function balanceFor(drId, jobs, payments) {
  const billed = zero(), paid = zero(), allBilled = zero(), allPaid = zero(), wip = zero();
  jobs.forEach(j => {
    if (!j || j.deleted || j.drId != drId) return;                     // eslint-disable-line eqeqeq
    if (j.status === 'Tamamlandı') {
      if (!j.closureId) billed[cur(j)] += lineTotal(j);
      if (!j.isCarryForward) allBilled[cur(j)] += lineTotal(j);
    } else wip[cur(j)] += lineTotal(j);
  });
  payments.forEach(p => {
    if (!p || p.drId != drId) return;                                   // eslint-disable-line eqeqeq
    const a = Number(p.amount) || 0;
    if (!p.closureId) paid[cur(p)] += a;
    allPaid[cur(p)] += a;
  });
  const rem = zero(); CURS.forEach(c => { rem[c] = billed[c] - paid[c]; });
  return { billed, paid, rem, allBilled, allPaid, wip };
}

// ── Araç: klinik cari bakiyesi ─────────────────────────────
async function clinicBalance(read, ws, args) {
  const d = await load(read, ws, ['doctors', 'jobs', 'payments', 'statementClosures']);
  const r = needClinic(d.doctors, args.clinic);
  if (r.ambiguous || r.notFound) return r.ambiguous || r.notFound;
  const dr = r.match, n = clampInt(args.payments_limit, 5, 0, 50);
  const pays = arr(d.payments);
  const b = balanceFor(dr.id, arr(d.jobs), pays);
  const used = CURS.filter(c => b.billed[c] || b.paid[c] || b.allBilled[c] || b.allPaid[c] || b.wip[c]);
  const perCur = {};
  used.forEach(c => {
    perCur[c] = { acik_donem_toplam_is: round(b.billed[c]), acik_donem_tahsilat: round(b.paid[c]), kalan: round(b.rem[c]),
      ...(b.rem[c] < -0.004 ? { aciklama: 'Eksi kalan = hekim fazla ödemiş (avans)' } : {}) };
  });
  const lastPays = pays.filter(p => p.drId == dr.id) // eslint-disable-line eqeqeq
    .sort((a, c) => String(c.date || '').localeCompare(String(a.date || '')) || (Number(c.id) - Number(a.id)))
    .slice(0, n).map(p => ({ tarih: p.date || istDate(Number(p.id)), tutar: round(p.amount), para_birimi: cur(p),
      not: p.note ? String(p.note).slice(0, 200) : undefined, tahsil_eden: p.collectorName || undefined,
      donem: p.closureId ? 'kapatılmış dönem' : 'açık dönem' }));
  lastPays.forEach(p => Object.keys(p).forEach(k => p[k] === undefined && delete p[k]));
  const closures = arr(d.statementClosures).filter(c => c.drId == dr.id) // eslint-disable-line eqeqeq
    .sort((a, c) => String(c.closedAt || '').localeCompare(String(a.closedAt || '')))
    .map(c => ({ kapanis_tarihi: istDate(c.closedAt), is_toplami: sumsOut(Object.assign(zero(), c.jobTotal)), tahsilat: sumsOut(Object.assign(zero(), c.paymentTotal)),
      kapanis_bakiyesi: sumsOut(Object.assign(zero(), c.balance)), yeni_doneme_devredildi: !!c.carriedForward }));
  return {
    klinik: dr.name,
    acik_donem: Object.keys(perCur).length ? perCur : 'Açık dönemde iş ya da tahsilat yok.',
    devam_eden_islerin_tutari: Object.keys(sumsOut(b.wip)).length ? Object.assign(sumsOut(b.wip), { aciklama: 'Henüz tamamlanmadığı için cariye yazılmadı' }) : undefined,
    son_tahsilatlar: lastPays,
    kapatilmis_donemler: closures.length ? closures : 'Kapatılmış (arşiv) dönem yok.',
    tum_zamanlar: { toplam_is: sumsOut(b.allBilled), toplam_tahsilat: sumsOut(b.allPaid) },
    ...(r.candidates.length ? { benzer_adli_diger_klinikler: r.candidates } : {})
  };
}

// ── Araç: klinik listesi ───────────────────────────────────
async function listClinics(read, ws, args, now) {
  const d = await load(read, ws, ['doctors', 'jobs', 'payments']);
  const jobs = arr(d.jobs), pays = arr(d.payments), today = todayIst(now);
  let list = doctorsList(d.doctors);
  if (args.query) list = list.map(x => ({ x, s: matchScore(args.query, x.name, CLINIC_STOP) })).filter(y => y.s >= 0.6).sort((a, b) => b.s - a.s).map(y => y.x);
  const rows = list.map(dr => {
    const b = balanceFor(dr.id, jobs, pays);
    const open = jobs.filter(j => visibleJob(j) && j.drId == dr.id && j.status !== 'Tamamlandı'); // eslint-disable-line eqeqeq
    return { klinik: dr.name, telefon: dr.phone || undefined, devam_eden_is: open.length,
      geciken: open.filter(j => j.dateout && j.dateout < today).length, kalan_bakiye: sumsOut(b.rem) };
  });
  rows.forEach(r => { if (!r.telefon) delete r.telefon; });
  let out = rows;
  if (args.only_with_balance) out = rows.filter(r => Object.values(r.kalan_bakiye).some(v => v > 0));
  const sort = args.sort === 'balance' ? (a, b) => (b.kalan_bakiye.TRY || 0) - (a.kalan_bakiye.TRY || 0)
    : args.sort === 'open_cases' ? (a, b) => b.devam_eden_is - a.devam_eden_is
    : (a, b) => a.klinik.localeCompare(b.klinik, 'tr', { sensitivity: 'base' });
  out.sort(sort);
  const tot = zero(); rows.forEach(r => CURS.forEach(c => { if ((r.kalan_bakiye[c] || 0) > 0) tot[c] += r.kalan_bakiye[c]; }));
  return { klinik_sayisi: out.length, toplam_alacak_acik_donem: sumsOut(tot), klinikler: out.slice(0, clampInt(args.limit, 200, 1, 500)) };
}

// ── Araç: laboratuvarın bugünkü özeti ───────────────────────
async function labSummary(read, ws, args, now) {
  const d = await load(read, ws, ['doctors', 'jobs', 'pendingJobs', 'doctorSubmissions', 'payments']);
  const today = (args.date && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : todayIst(now);
  const names = {}; doctorsList(d.doctors).forEach(x => { names[x.id] = x.name; });
  const jobs = arr(d.jobs).filter(visibleJob);
  const open = jobs.filter(j => j.status !== 'Tamamlandı');
  const pick = (list) => list.slice(0, 25).map(j => ({ hasta: j.patient || '', klinik: names[j.drId] || j.drName || '', is_turu: j.type || '', durum: j.status, teslim_tarihi_hedef: j.dateout || null, teknisyen: j.techName || 'Atanmadı' }));
  const late = open.filter(j => j.dateout && j.dateout < today).sort((a, b) => a.dateout.localeCompare(b.dateout));
  const due = open.filter(j => j.dateout === today);
  const byStatus = {}; open.forEach(j => { byStatus[j.status || 'Bekliyor'] = (byStatus[j.status || 'Bekliyor'] || 0) + 1; });
  const pays = arr(d.payments);
  const recv = zero();
  const allJobs = arr(d.jobs);
  doctorsList(d.doctors).forEach(dr => { const b = balanceFor(dr.id, allJobs, pays); CURS.forEach(c => { if (b.rem[c] > 0) recv[c] += b.rem[c]; }); });
  return {
    tarih: today,
    devam_eden_is: open.length, durumlara_gore: byStatus,
    bugun_teslim: due.length, geciken: late.length,
    teslime_hazir: jobs.filter(j => j.status === 'Tamamlandı' && !j.deliveredAt && !j.closureId).length,
    tasarim_onayi_bekleyen: open.filter(j => j.designStatus === 'submitted').length,
    tamamlama_onayi_bekleyen: open.filter(j => j.status === 'Tamamlama Onayı').length,
    teknisyen_atanmamis: open.filter(j => j.techId == null && j.status !== 'Tamamlama Onayı').length,
    onay_bekleyen_siparis: arr(d.pendingJobs).filter(p => !p.deleted && p.status !== 'Reddedildi').length,
    islenmemis_hekim_talebi: arr(d.doctorSubmissions).filter(s => s.status === 'Yeni').length,
    toplam_alacak_acik_donem: sumsOut(recv),
    bugun_teslim_isler: pick(due), geciken_isler: pick(late)
  };
}

// ── MCP araç tanımları ─────────────────────────────────────
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const TOOLS = [
  { name: 'search_cases', title: 'Hasta adına göre vaka ara',
    description: 'DIGICAD laboratuvarında hasta adına göre vakaları (işleri), onay bekleyen siparişleri ve hekimden gelen işlenmemiş talepleri bulur. Ad bulanık eşleşir (Türkçe harf ve küçük yazım farkları sorun olmaz). Her kayıtta laboratuvar durumu, hekimin gördüğü aşama, klinik, teknisyen, alış/teslim tarihleri, tutar ve para birimi döner. Yalnız okur.',
    inputSchema: { type: 'object', properties: {
      patient: { type: 'string', description: 'Hasta adı ya da soyadı (ör. "Ayşe Kaya")' },
      clinic: { type: 'string', description: 'İsteğe bağlı: aramayı bir klinik/hekimle sınırla (bulanık eşleşir)' },
      include_completed: { type: 'boolean', description: 'Tamamlanmış/teslim edilmiş işler de gelsin mi (varsayılan: evet)' },
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'En fazla kaç kayıt (varsayılan 15)' } }, required: ['patient'], additionalProperties: false },
    annotations: { title: 'Vaka ara', ...RO }, run: searchCases },
  { name: 'list_clinic_open_cases', title: 'Kliniğin açık işleri',
    description: 'Bir kliniğin (hekimin) devam eden işlerini teslim tarihine göre sıralı listeler: durum, aşama, teknisyen, geciken işler; ayrıca teslime hazır işler, onay bekleyen siparişler ve işlenmemiş hekim talepleri. Klinik adı bulanık eşleşir ("Ceyodent" → "Ceyo Dent Diş Kliniği"). Birden çok klinik eşleşirse adayları döner. Yalnız okur.',
    inputSchema: { type: 'object', properties: { clinic: { type: 'string', description: 'Klinik ya da hekim adı' } }, required: ['clinic'], additionalProperties: false },
    annotations: { title: 'Kliniğin açık işleri', ...RO }, run: clinicOpenCases },
  { name: 'get_clinic_balance', title: 'Klinik cari bakiyesi',
    description: 'Bir kliniğin (hekimin) cari hesabını verir: açık dönemde para birimine göre toplam iş, tahsilat ve kalan borç (Yönetim Sistemi\'ndeki "Kalan Alacak" ile aynı hesap), son tahsilatlar, kapatılmış (arşiv) dönemler ve devam eden işlerin henüz cariye yazılmamış tutarı. Klinik adı bulanık eşleşir. Yalnız okur.',
    inputSchema: { type: 'object', properties: {
      clinic: { type: 'string', description: 'Klinik ya da hekim adı' },
      payments_limit: { type: 'integer', minimum: 0, maximum: 50, description: 'Kaç son tahsilat gösterilsin (varsayılan 5)' } }, required: ['clinic'], additionalProperties: false },
    annotations: { title: 'Klinik bakiyesi', ...RO }, run: clinicBalance },
  { name: 'list_clinics', title: 'Klinikleri listele',
    description: 'Laboratuvarın tüm kliniklerini (hekimlerini) devam eden iş sayısı, geciken iş sayısı ve açık dönem kalan bakiyesiyle listeler. İsteğe bağlı ada göre filtre, yalnız borcu olanlar ve sıralama. Yalnız okur.',
    inputSchema: { type: 'object', properties: {
      query: { type: 'string', description: 'İsteğe bağlı: ada göre süz (bulanık)' },
      only_with_balance: { type: 'boolean', description: 'Yalnız kalan borcu olan klinikler' },
      sort: { type: 'string', enum: ['name', 'balance', 'open_cases'], description: 'Sıralama: ad (varsayılan), bakiye (TL, büyükten küçüğe) ya da açık iş sayısı' },
      limit: { type: 'integer', minimum: 1, maximum: 500 } }, additionalProperties: false },
    annotations: { title: 'Klinikler', ...RO }, run: listClinics },
  { name: 'lab_summary', title: 'Laboratuvar günlük özeti',
    description: 'Laboratuvarın genel durumu: devam eden işler (duruma göre), bugün teslim edilecek ve geciken işler (listeleriyle), teslime hazır, onay bekleyen tasarım/iş/sipariş, teknisyensiz işler, işlenmemiş hekim talepleri ve açık dönem toplam alacak. Yalnız okur.',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'İsteğe bağlı gün (YYYY-AA-GG); boşsa bugün (İstanbul)' } }, additionalProperties: false },
    annotations: { title: 'Günlük özet', ...RO }, run: labSummary }
];

module.exports = { TOOLS, ToolError, resolveClinic, balanceFor, doctorStage, _internal: { jobOut, istDate, todayIst } };
