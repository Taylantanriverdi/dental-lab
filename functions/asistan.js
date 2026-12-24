// DIGICAD — Yönetim asistanı (DeepSeek). Yalnız yönetici. Hasta adları, laboratuvar sahibinin isteğiyle asistana gönderilir.
'use strict';
const API = 'https://api.deepseek.com/chat/completions';
const MODEL = 'deepseek-flash';
const MONTH_TOKEN_CAP = 6000000;
const arr = o => Array.isArray(o) ? o.filter(Boolean) : Object.values(o || {}).filter(Boolean);
// Arama: Türkçe büyük/küçük harf ve ı/i, ş/s, ğ/g… farkı gözetilmez ("doga dis" → "DOĞA DİŞ")
const lc = s => String(s || '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
// Yönetim Sistemi'ndeki qtyOf ile aynı: boş = 1, gerçek 0 = 0
const qtyOf = j => (j.qty === undefined || j.qty === null || j.qty === '') ? 1 : (Number(j.qty) || 0);
const num = v => Number(v) || 0;

const TOOLS = [
  { n: 'ozet', d: 'Laboratuvarın genel durumu: aşamalara göre iş sayısı, geciken, bugün teslim, onay bekleyen.', p: {} },
  { n: 'is_ara', d: 'İşleri filtreleyip listeler (hasta adı dahil). Alanlar: hekim (ad parçası), hasta (ad parçası), sirala (yeni = en son kaydedilen önce, teslim = teslim tarihine göre), durum (Bekliyor/Tasarımda/Üretimde/Makyajda/Tamamlama Onayı/Tamamlandı), teknisyen, geciken (true), limit.',
    p: { hekim: 's', hasta: 's', sirala: 's', durum: 's', teknisyen: 's', geciken: 'b', limit: 'n' } },
  { n: 'hekim_bakiye', d: 'Hekimin cari bakiyesi: tamamlanan işlerin toplamı eksi ödemeler. hekim: ad parçası. Boşsa borcu olan ilk 15 hekim.', p: { hekim: 's' } },
  { n: 'makine_kuyrugu', d: 'Kazıma durumu: kazıma sırasında bekleyen ve kazıması yapılıp sinterde olan (çıkınca makyaja gidecek) işler. Makinede ne var sorusu da buradan cevaplanır.', p: {} },
  { n: 'tamamlanan_sayisi', d: 'Son N günde tamamlanan iş sayısı ve hekime göre dağılımı.', p: { gun: 'n', hekim: 's' } },
];

function istDate(now) { return new Date(now + 3 * 3600e3).toISOString().slice(0, 10); }
// Devreden bakiye satırları iş değildir; yalnız bakiyede sayılır
function liveJobs(data) { return arr(data.jobs).filter(j => !j.deleted && !j.isCarryForward); }
function kayit(j) { const t = Number(j.id); return t > 1e12 ? new Date(t + 3 * 3600e3).toISOString().slice(0, 10) : null; }
const onMachine = j => !!j.mill && (j.mill.state === 'machine' || j.mill.state === 'sinter');
function pick(j) {
  return { no: j.id, hasta: j.patient || null, kayit_tarihi: kayit(j), hekim: j.drName, tur: j.type, adet: qtyOf(j), durum: j.status, teslim_tarihi: j.dateout || null, teknisyen: j.techName || null, kazima: j.status === 'Üretimde' ? (onMachine(j) ? 'kazındı, sinterde' : 'sırada') : null, teslim_edildi: j.deliveredAt ? String(j.deliveredAt).slice(0, 10) : null };
}
function runTool(name, a, data, now) {
  a = a || {};
  const today = istDate(now), jobs = liveJobs(data);
  const dr = s => lc(s).includes(lc(a.hekim));
  if (name === 'ozet') {
    const by = {}; let late = 0, due = 0;
    jobs.filter(j => j.status !== 'Tamamlandı').forEach(j => { by[j.status || '?'] = (by[j.status || '?'] || 0) + 1; if (j.dateout && j.dateout < today) late++; if (j.dateout === today) due++; });
    return { bugun: today, devam_eden_asamalara_gore: by, geciken: late, bugun_teslim_edilecek: due, onay_bekleyen_siparis: arr(data.pendingJobs).filter(p => !p.deleted && p.status !== 'Reddedildi').length, hekimden_gelen_talep: arr(data.doctorSubmissions).filter(x => x.status === 'Yeni').length, tamamlanip_teslim_edilmemis: jobs.filter(j => j.status === 'Tamamlandı' && !j.deliveredAt).length };
  }
  if (name === 'is_ara') {
    let r = jobs;
    if (a.durum) r = r.filter(j => j.status === a.durum); else if (!a.hekim && !a.hasta) r = r.filter(j => j.status !== 'Tamamlandı');
    if (a.hasta) r = r.filter(j => lc(j.patient).includes(lc(a.hasta)));
    if (a.hekim) r = r.filter(j => dr(j.drName));
    if (a.teknisyen) r = r.filter(j => lc(j.techName).includes(lc(a.teknisyen)));
    if (a.geciken) r = r.filter(j => j.status !== 'Tamamlandı' && j.dateout && j.dateout < today);
    if (a.sirala === 'yeni') r.sort((x, y) => num(y.id) - num(x.id)); else r.sort((x, y) => String(x.dateout || '9').localeCompare(String(y.dateout || '9')));
    return { toplam: r.length, isler: r.slice(0, Math.min(num(a.limit) || 15, 30)).map(pick) };
  }
  if (name === 'hekim_bakiye') {
    // Yönetim Sistemi → Kasa/Arşiv "Kalan Bakiye" ile aynı hesap: yalnız AÇIK dönem; devreden bakiye dahil
    const bal = {}, names = {};
    arr(data.doctors).forEach(d => { names[d.id] = d.name; });
    const add = (rec, amt) => {
      const k = rec.drId != null ? String(rec.drId) : 'ad:' + lc(rec.drName), c = rec.currency || 'TRY';
      const b = bal[k] = bal[k] || { hekim: names[rec.drId] || rec.drName || '?', bakiye: {} };
      b.bakiye[c] = Math.round(((b.bakiye[c] || 0) + amt) * 100) / 100;
    };
    arr(data.jobs).filter(j => !j.deleted && j.status === 'Tamamlandı' && !j.closureId).forEach(j => add(j, num(j.price) * qtyOf(j)));
    arr(data.payments).filter(p => !p.closureId).forEach(p => add(p, -num(p.amount)));
    let rows = Object.values(bal);
    if (a.hekim) rows = rows.filter(x => dr(x.hekim));
    else rows = rows.filter(x => Object.values(x.bakiye).some(v => v > 0)).sort((x, y) => Math.max(...Object.values(y.bakiye)) - Math.max(...Object.values(x.bakiye))).slice(0, 15);
    return { not: 'Pozitif = hekimin borcu, negatif = fazla ödeme. Açık dönem bakiyesidir (kapatılmış dönemler hariç).', hekimler: rows };
  }
  if (name === 'makine_kuyrugu') {
    const inMill = jobs.filter(j => j.status === 'Üretimde').sort((x, y) => String(x.dateout || '9').localeCompare(String(y.dateout || '9')));
    const q = inMill.filter(j => !onMachine(j));
    const m = inMill.filter(onMachine).map(j => ({ ...pick(j), makine: j.mill.machine || null, disk: j.mill.disk || null, kazindigi_gun: num(j.mill.sinterAt || j.mill.startedAt) ? istDate(num(j.mill.sinterAt || j.mill.startedAt)) : null }));
    return { kuyrukta: q.length, kuyruk_ornek: q.slice(0, 15).map(pick), sinterde: m };
  }
  if (name === 'tamamlanan_sayisi') {
    const days = Math.min(num(a.gun) || 7, 90), since = new Date(now - days * 864e5).toISOString();
    let r = jobs.filter(j => j.status === 'Tamamlandı' && String(j.completionApprovedAt || j.completedAt || '') >= since);
    if (a.hekim) r = r.filter(j => dr(j.drName));
    const by = {}; r.forEach(j => by[j.drName || '?'] = (by[j.drName || '?'] || 0) + 1);
    return { gun: days, toplam: r.length, hekime_gore: by };
  }
  return { hata: 'Bilinmeyen araç' };
}

function toolSpecs() {
  return TOOLS.map(t => ({ type: 'function', function: { name: t.n, description: t.d, parameters: { type: 'object', properties: Object.fromEntries(Object.entries(t.p).map(([k, v]) => [k, { type: v === 's' ? 'string' : v === 'b' ? 'boolean' : 'number' }])) } } }));
}
const SYSTEM = (today) => `Sen DIGICAD Dental Laboratuvar'ın yönetim asistanısın. Türkçe, kısa, sıcak ve net konuş; insan gibi sohbet et. Veriyi YALNIZ araçlardan al, asla uydurma; bulamazsan söyle. Bugün ${today}. Hasta adlarını işlerde görebilirsin, istenince söyle. Bir hekimin 'son işi' sorulursa sirala:'yeni' ve o hekimle ara, durumdan bağımsız (tamamlananlar dahil) en yeni kaydı ver. Kalın yazı için ** kullanabilirsin. Para tutarlarını para birimiyle yaz. Şimdilik yalnız bilgi veriyorsun, kayıt değiştiremezsin; istenirse bunu nazikçe söyle.`;

async function ask({ messages, data, apiKey, fetchFn, now }) {
  const today = istDate(now);
  const msgs = [{ role: 'system', content: SYSTEM(today) }, ...messages.slice(-12).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 2000) }))];
  let tokens = 0;
  for (let i = 0; i < 5; i++) {
    const r = await fetchFn(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model: MODEL, messages: msgs, tools: toolSpecs(), max_tokens: 700, temperature: 0.4 }) });
    if (!r.ok) throw new Error('DeepSeek ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json(); tokens += (j.usage && j.usage.total_tokens) || 0;
    const m = j.choices && j.choices[0] && j.choices[0].message; if (!m) throw new Error('Boş cevap');
    if (!m.tool_calls || !m.tool_calls.length) return { reply: (m.content || '').trim(), tokens };
    msgs.push({ role: 'assistant', content: m.content || '', tool_calls: m.tool_calls, ...(m.reasoning_content ? { reasoning_content: m.reasoning_content } : {}) });
    for (const tc of m.tool_calls) {
      let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch (e) {}
      msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(runTool(tc.function.name, args, data, now)) });
    }
  }
  return { reply: 'Bu soruyu şu an tam çözemedim, biraz daha net sorar mısınız?', tokens };
}
module.exports = { ask, runTool, TOOLS, MONTH_TOKEN_CAP, MODEL };
