// ═══════════════════════════════════════════════════════
//  DIGICAD YÖNETİCİ (MOBİL) — Yönetim Sistemi'nin telefon sürümü.
//  İş kuralları (durum, onay, atama, adet, tarih) PrimerLab.html ile AYNI kodu kullanır (yukarıdaki blok).
//  Kayıt alan bazlıdır: yalnız değişen alanlar tek seferde yazılır.
// ═══════════════════════════════════════════════════════
const COLS = ['jobs', 'pendingJobs', 'doctorSubmissions', 'doctors', 'technicians', 'payments', 'settings'];
const SAVE_COLS = ['jobs', 'pendingJobs', 'doctorSubmissions', 'payments', 'orderForms'];
const STAGES = ['Bekliyor', 'Tasarımda', 'Üretimde', 'Makyajda', 'Tamamlama Onayı', 'Tamamlandı'];
const STAGE_TXT = { 'Tamamlama Onayı': 'Son onay', 'Tamamlandı': 'Bitti' };
let DB = { orderForms: {} }, BASE = { orderForms: {} }, _got = {}, _started = false;
const $ = id => document.getElementById(id);
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const list = v => toArr(v);
const num = v => { const n = parseFloat(String(v == null ? '' : v).trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const trl = s => String(s || '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const dmy = s => s ? String(s).slice(0, 10).split('-').reverse().join('.') : '—';
const dayOf = iso => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const CUR = { TRY: '₺', USD: '$', EUR: '€' };
const money = (n, c) => (CUR[c || 'TRY'] || c + ' ') + (Number(n) || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const hidden = () => !!(DB.settings && DB.settings.moneyHidden === true);
const m$ = (n, c) => hidden() ? '•••••' : money(n, c);
const sums = o => { const e = Object.entries(o).filter(([, v]) => Math.abs(v) > 0.004); return e.length ? e.map(([c, v]) => m$(v, c)).join(' + ') : m$(0, 'TRY'); };
const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? escHtml(u) : '';
const live = () => jobArr().filter(j => !j.deleted && !j.isCarryForward);
const active = () => live().filter(j => j.status !== 'Tamamlandı');
const newest = (a, b) => (Number(b.id) || 0) - (Number(a.id) || 0);
const isOfflineWorkspace = () => false;
// PrimerLab kodunun çağırdığı ekran işlevleri: telefonda tek çizim yeterli
const renderPendingPage = () => draw(), updateBadges = () => {}, renderDoctorSubmissions = () => draw(), renderJobs = () => {}, renderDash = () => {};

function toast(msg, type) {
  const el = $('toast'), ic = { error: '⚠️', success: '✅' }[type] || ''; msg = String(msg || '');
  el.textContent = (ic && !/^\p{Extended_Pictographic}/u.test(msg) ? ic + ' ' : '') + msg; el.className = type || 'info'; el.style.display = 'block';
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.style.display = 'none'; }, type === 'error' ? 5000 : 3000);
}
// ── Giriş ──
function lgMsg(t) { $('lg-msg').textContent = t || ''; }
function showLogin(msg) { $('app').hidden = true; $('login').hidden = false; lgMsg(msg); }
fbAuth.onAuthStateChanged(async user => {
  if (!user || user.isAnonymous) { if (!_started) showLogin(sessionStorage.getItem('ym_msg') || ''); sessionStorage.removeItem('ym_msg'); return; }
  let admin = false, err = null;
  try { admin = (await rtdb.ref('meta/admins/' + user.uid).once('value')).val() === true; } catch (e) { err = e; }
  if (err && !/permission/i.test(err.message || '')) return showLogin('Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin.');
  if (!admin) { try { sessionStorage.setItem('ym_msg', 'Bu hesap yönetici hesabı değil.'); } catch (e) {} await fbAuth.signOut(); return showLogin('Bu hesap yönetici hesabı değil.'); }
  $('login').hidden = true; $('app').hidden = false; start();
});
$('lg-form').addEventListener('submit', async ev => {
  ev.preventDefault(); const b = $('lg-btn'); b.disabled = true; b.textContent = 'Giriş yapılıyor…'; lgMsg('');
  try {
    const P = firebase.auth.Auth.Persistence; await fbAuth.setPersistence($('lg-keep').checked ? P.LOCAL : P.SESSION);
    await fbAuth.signInWithEmailAndPassword($('lg-email').value.trim(), $('lg-pass').value); $('lg-pass').value = '';
  } catch (e) {
    const c = (e && e.code) || '';
    lgMsg(c === 'auth/too-many-requests' ? 'Çok fazla hatalı deneme. Birkaç dakika bekleyin.' : c === 'auth/network-request-failed' ? 'İnternet bağlantısı yok.' : 'E-posta veya şifre hatalı.');
  }
  b.disabled = false; b.textContent = 'Giriş yap';
});
async function forgotPw() {
  const m = $('lg-email').value.trim(); if (!m) return lgMsg('Önce e-posta adresinizi yazın.');
  try { await fbAuth.sendPasswordResetEmail(m); } catch (e) {}
  lgMsg('Hesap varsa şifre yenileme bağlantısı e-postanıza gönderildi.');
}
async function logout() { if (!await ask('Çıkış yapılsın mı?', 'Tekrar girmek için e-posta ve şifreniz gerekir.', 'Çıkış yap')) return; await fbAuth.signOut(); location.reload(); }

// ── Veri ──
function start() {
  if (_started) return; _started = true;
  COLS.forEach(c => rtdb.ref(dbPath(c)).on('value', s => {
    DB[c] = Object.assign({}, s.val() || {}); BASE[c] = clone(DB[c]); _got[c] = true; draw(); if (c === 'jobs') fromHash();
  }, e => toast('Veriler okunamadı: ' + e.message, 'error')));
  rtdb.ref(dbPath('chats')).on('value', s => { _chats = s.val() || {}; draw(); }, () => {});
  rtdb.ref('.info/connected').on('value', s => { clearTimeout(start.t); start.t = setTimeout(() => { $('offline').hidden = s.val() !== false; }, s.val() ? 0 : 4000); });
  try { if (!localStorage.getItem('ym_chat0')) localStorage.setItem('ym_chat0', new Date().toISOString()); } catch (e) {}
  draw();
}
// Yalnız değişen alanları tek seferde yazar (jobs, onay bekleyen, talep, ödeme, form arşivi)
function saveDB() {
  const upd = {};
  SAVE_COLS.forEach(c => {
    const now = DB[c] || {}, old = BASE[c] || {};
    Object.keys(now).forEach(id => {
      if (now[id] === old[id]) return;
      if (!old[id]) { upd[`${c}/${id}`] = clone(now[id]); return; }
      new Set(Object.keys(now[id]).concat(Object.keys(old[id]))).forEach(k => {
        const a = now[id][k], b = old[id][k];
        if (JSON.stringify(a) !== JSON.stringify(b)) upd[`${c}/${id}/${k}`] = a === undefined ? null : clone(a);
      });
    });
    Object.keys(old).forEach(id => { if (!now[id]) upd[`${c}/${id}`] = null; });
    BASE[c] = clone(now);
  });
  if (!Object.keys(upd).length) return Promise.resolve(true);
  const w = setTimeout(() => toast('Bağlantı bekleniyor. İnternet gelince kaydedilecek, uygulamayı kapatmayın.', 'info'), 6000);
  const p = rtdb.ref(dbPath('')).update(upd).then(() => { clearTimeout(w); return true; }, e => { clearTimeout(w); toast('Kaydedilemedi: ' + e.message, 'error'); return false; });
  draw(); return p;
}

// ── Pencereler (geri tuşu en üsttekini kapatır) ──
const _sh = [];
function sheet(title, sub, body, foot, live) {
  const el = document.createElement('section'); el.className = 'sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
  el.innerHTML = `<div class="sh"><button class="ib" onclick="back()" aria-label="Geri">←</button><div class="tt"><b></b><small></small></div></div><div class="sb"></div><div class="sf" hidden></div>`;
  const o = { el, live, set(t, s, b, f) { const y = el.children[1].scrollTop; el.querySelector('.tt b').textContent = t; el.querySelector('.tt small').textContent = s || ''; el.children[1].innerHTML = b; el.children[2].hidden = !f; el.children[2].innerHTML = f || ''; el.children[1].scrollTop = y; } };
  o.set(title, sub, body, foot); $('sheets').appendChild(el); _sh.push(o); document.body.style.overflow = 'hidden';
  history.pushState({ ym: _sh.length }, ''); return o;
}
function back() { history.back(); }
function popSheet() { const o = _sh.pop(); if (o) o.el.remove(); if (!_sh.length) document.body.style.overflow = ''; draw(); }
window.addEventListener('popstate', () => {
  // Önce en üstteki kapanır: soru → 3D → pencere
  const again = () => { if (_sh.length) history.pushState({ ym: _sh.length }, ''); };
  if (!$('ask').hidden) { $('ask')._no(); return again(); }
  if (document.querySelector('.v3d')) { Viewer3D.close(); return again(); }
  if (_sh.length) popSheet();
});
function ask(title, text, yes, opt) {
  opt = opt || {};
  return new Promise(res => {
    const a = $('ask'), done = v => { a.hidden = true; a.innerHTML = ''; res(v); };
    a.innerHTML = `<div role="alertdialog"><b>${escHtml(title)}</b>${text ? `<p>${escHtml(text)}</p>` : ''}${opt.input ? `<label class="f">${escHtml(opt.input)}<textarea id="ask-in">${escHtml(opt.value || '')}</textarea></label><p id="ask-er" style="color:var(--bad);margin:-6px 0 8px" hidden>Bu alan boş bırakılamaz.</p>` : ''}<div class="acts"><button class="b" id="ask-no">Vazgeç</button><button class="b ${opt.danger ? 'd' : 'p'}" id="ask-ok">${escHtml(yes || 'Tamam')}</button></div></div>`;
    $('toast').style.display = 'none'; a.hidden = false; a._no = () => done(opt.input ? null : false);
    $('ask-no').onclick = a._no; a.onclick = e => { if (e.target === a) a._no(); };
    $('ask-ok').onclick = () => { if (!opt.input) return done(true); const v = $('ask-in').value.trim(); if (!v && opt.required) { $('ask-er').hidden = false; return; } done(v); };
    if (opt.input) $('ask-in').focus();
  });
}

// ── Çizim ──
let tab = 'ozet', jf = 'all', jq = '', jdr = '', jn = 40, hq = '', _dt = null;
const TITLES = { ozet: 'Özet', isler: 'İşler', onay: 'Onaylar', hekim: 'Hekimler' };
function draw() { clearTimeout(_dt); _dt = setTimeout(drawNow, 30); }
function drawNow() {
  if (!_started) return;
  const A = approvals(), msg = unreadTotal();
  badge('bd-onay', A.n); badge('bd-msg', msg);
  document.querySelectorAll('.nav button[data-tab]').forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
  $('top-title').textContent = TITLES[tab];
  $('top-sub').textContent = tab === 'ozet' ? new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'DIGICAD Dental';
  const a = document.activeElement, typing = a && a.closest && a.closest('#view') && /^(INPUT|SELECT)$/.test(a.tagName);
  if (!_got.jobs || !_got.doctors) $('view').innerHTML = '<div class="sk"></div>'.repeat(5);
  else if (typing && $('v-list')) $('v-list').innerHTML = tab === 'isler' ? jobsList() : doctorsList();
  else $('view').innerHTML = ({ ozet: vOzet, isler: vIsler, onay: vOnay, hekim: vHekim })[tab](A);
  const t = _sh[_sh.length - 1];
  if (t && t.live && !(a && t.el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) t.live(t);
}
function badge(id, n) { const e = $(id); e.hidden = !n; e.textContent = n > 99 ? '99+' : n; }
function go(t, f) { tab = t; if (f) { jf = f; jq = ''; jdr = ''; } jn = 40; if (document.activeElement) document.activeElement.blur(); drawNow(); window.scrollTo(0, 0); }

const isLate = j => j.status !== 'Tamamlandı' && j.dateout && j.dateout < today();
function due(j) {
  if (j.status === 'Tamamlandı') return `<span class="due">${j.deliveredAt ? 'Teslim ' + dmy(j.deliveredAt) : 'Bitti ' + dmy(getJobIncomeDate(j))}</span>`;
  if (!j.dateout) return '<span class="due">Tarih yok</span>';
  const n = Math.round((Date.parse(j.dateout) - Date.parse(today())) / 864e5);
  return n < 0 ? `<span class="due late">${-n} gün gecikti</span>` : n === 0 ? '<span class="due tod">Bugün</span>' : n === 1 ? '<span class="due">Yarın</span>' : `<span class="due">${dmy(j.dateout)}</span>`;
}
function stage(j) {
  if (j.deliveryRequest && !j.deliveredAt) return ['warn', '🚚 Teslim onayı bekliyor'];
  if (j.status === 'Tamamlandı') return j.deliveredAt ? ['ok', '🚚 Teslim edildi'] : ['ok', '✅ Bitti, teslim edilmedi'];
  if (j.status === 'Tamamlama Onayı') return ['warn', '📨 Tamamlama onayı bekliyor'];
  return jobStageInfo(j);
}
function card(j) {
  const s = stage(j), q = qtyOf(j);
  return `<button class="jc" onclick="openJob(${Number(j.id)})"><div class="l1"><b>${escHtml(j.patient || 'İsimsiz')}</b>${due(j)}</div>
    <div class="l2">${escHtml(j.drName || '—')}</div><div class="l2">${escHtml(j.type || 'Belirsiz')}${q !== 1 ? ' × ' + q : ''}${j.toothColor ? ', ' + escHtml(j.toothColor) : ''}</div>
    <div class="l3"><span class="st ${s[0]}">${escHtml(s[1])}</span>${j.techName && j.techId ? `<span class="st">🔧 ${escHtml(j.techName)}</span>` : ''}</div></button>`;
}
const empty = (t, s) => `<div class="empty"><b>${t}</b>${s || ''}</div>`;

// ── Özet ──
function balances() {
  const b = {}; const add = (r, v) => { const k = r.drId, c = r.currency || 'TRY'; (b[k] = b[k] || {})[c] = Math.round((((b[k] || {})[c] || 0) + v) * 100) / 100; };
  jobArr().filter(j => !j.deleted && j.status === 'Tamamlandı' && !j.closureId).forEach(j => add(j, (Number(j.price) || 0) * qtyOf(j)));
  payArr().filter(p => !p.closureId).forEach(p => add(p, -(Number(p.amount) || 0)));
  return b;
}
function vOzet(A) {
  const ac = active(), t = today(), ym = t.slice(0, 7), cnt = s => ac.filter(j => (j.status || 'Bekliyor') === s).length;
  const done = live().filter(j => j.status === 'Tamamlandı'), mon = done.filter(j => getJobIncomeDate(j).startsWith(ym)), rev = {}, bal = {};
  mon.forEach(j => { const c = j.currency || 'TRY'; rev[c] = (rev[c] || 0) + (Number(j.price) || 0) * qtyOf(j); });
  Object.values(balances()).forEach(o => Object.entries(o).forEach(([c, v]) => { if (v > 0) bal[c] = (bal[c] || 0) + v; }));
  const mach = ac.filter(j => j.status === 'Üretimde' && j.mill && j.mill.state === 'machine'), late = ac.filter(isLate), dn = ac.filter(j => j.dateout === t);
  const undel = done.filter(j => !j.deliveredAt && getJobIncomeDate(j) >= localDateOf(new Date(Date.now() - 14 * 864e5)));
  return `<div class="k4">
    <button class="kp now" onclick="go('isler','all')"><b>${ac.length}</b><span>Devam eden iş</span></button>
    <button class="kp ${A.n ? 'bad' : ''}" onclick="go('onay')"><b>${A.n}</b><span>Onayınızı bekleyen</span></button>
    <button class="kp ${late.length ? 'bad' : ''}" onclick="go('isler','late')"><b>${late.length}</b><span>Geciken</span></button>
    <button class="kp" onclick="go('isler','today')"><b>${dn.length}</b><span>Bugün teslim</span></button></div>
  <h2>İşler hangi aşamada?</h2><div class="box flow">${STAGES.slice(0, 5).map(s => `<button onclick="${s === 'Tamamlama Onayı' ? "go('onay')" : `go('isler','${s}')`}"><b>${cnt(s)}</b><span>${STAGE_TXT[s] || s}</span></button>`).join('')}</div>
  <h2>Makinede <em>${mach.length}</em></h2>${mach.length ? mach.map(card).join('') : '<div class="box" style="color:var(--mut)">Şu an makinede iş yok.</div>'}
  <h2>Hesap <button class="b s t" style="margin-left:auto" onclick="toggleMoney()">${hidden() ? 'Tutarları göster' : 'Tutarları gizle'}</button></h2>
  <div class="box"><div class="row"><span>Açık alacak</span><b>${sums(bal)}</b></div><div class="row"><span>Bu ay biten</span><b>${mon.length} iş</b></div><div class="row"><span>Bu ay iş tutarı</span><b>${sums(rev)}</b></div>
  <div class="row"><span>Biten, teslim edilmeyen (14 gün)</span><b>${undel.length} iş</b></div></div>
  <h2>Son gelen işler</h2>${ac.sort(newest).slice(0, 5).map(card).join('') || empty('Devam eden iş yok')}`;
}
async function toggleMoney() {
  const v = !hidden(); DB.settings = Object.assign({}, DB.settings, { moneyHidden: v }); drawNow();
  rtdb.ref(dbPath('settings/moneyHidden')).set(v).catch(e => toast('Kaydedilemedi: ' + e.message, 'error'));
}

// ── İşler ──
const FIL = {
  all: ['Tümü', j => j.status !== 'Tamamlandı'], late: ['Geciken', isLate], today: ['Bugün', j => j.status !== 'Tamamlandı' && j.dateout === today()],
  free: ['Atanmamış', j => j.status !== 'Tamamlandı' && !j.techId && j.designSource !== 'doctor'],
  'Bekliyor': ['Bekliyor', j => (j.status || 'Bekliyor') === 'Bekliyor'], 'Tasarımda': ['Tasarımda', j => j.status === 'Tasarımda'], 'Üretimde': ['Üretimde', j => j.status === 'Üretimde'], 'Makyajda': ['Makyajda', j => j.status === 'Makyajda'],
  done: ['Bitenler', j => j.status === 'Tamamlandı']
};
const doneKey = j => String(j.completionApprovedAt || j.completedAt || j.statusUpdatedAt || '');
function vIsler() {
  const L = live(), drs = [...new Map(L.filter(jf === 'done' ? FIL.done[1] : FIL.all[1]).map(j => [String(j.drId), j.drName || '—']))].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  if (jdr && !drs.some(d => d[0] === jdr)) jdr = '';
  return `<div class="srch"><input type="search" placeholder="Hasta, hekim ya da iş no ara" value="${escHtml(jq)}" oninput="jq=this.value;jn=40;$('v-list').innerHTML=jobsList()" aria-label="Ara"></div>
  <div class="chips">${Object.entries(FIL).map(([k, f]) => `<button class="chip ${jf === k ? 'on' : ''}" onclick="jf='${k}';jn=40;drawNow()">${f[0]}<b>${L.filter(f[1]).length}</b></button>`).join('')}</div>
  <select style="margin-bottom:10px" onchange="jdr=this.value;jn=40;this.blur();drawNow()" aria-label="Hekime göre süz"><option value="">Tüm hekimler</option>${drs.map(d => `<option value="${escHtml(d[0])}" ${d[0] === jdr ? 'selected' : ''}>${escHtml(d[1])}</option>`).join('')}</select>
  <div id="v-list">${jobsList()}</div>`;
}
function jobsList() {
  const q = trl(jq.trim());
  let L = live().filter(q ? () => true : FIL[jf][1]);   // arama yazınca bitenler dahil tüm işlerde arar
  if (jdr) L = L.filter(j => String(j.drId) === jdr);
  if (q) L = L.filter(j => trl(j.patient).includes(q) || trl(j.drName).includes(q) || String(j.id).includes(q));
  L.sort(jf === 'done' && !q ? (a, b) => doneKey(b).localeCompare(doneKey(a)) : newest);
  if (!L.length) return empty(q ? 'Sonuç bulunamadı' : 'Bu listede iş yok', q ? 'Hasta ya da hekim adını kısaltarak deneyin.' : '');
  return (q ? `<p style="color:var(--mut);margin:0 2px 8px">${L.length} sonuç, bitenler dahil</p>` : '') + L.slice(0, jn).map(card).join('') + (L.length > jn ? `<button class="b w" onclick="jn+=60;$('v-list').innerHTML=jobsList()">Daha fazla göster (${L.length - jn})</button>` : '');
}

// ── Onaylar ──
const hasDesign = j => list(j.designFiles).length > 0;
function approvals() {
  const s = list(DB.doctorSubmissions), J = jobArr().filter(j => !j.deleted);
  const o = {
    cancel: s.filter(x => x.cancelRequested), sub: s.filter(x => (!x.status || x.status === 'Yeni' || x.status === 'İncelendi') && !x.cancelRequested && (x.drId || x.patient)).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    pend: pendingArr().filter(p => p.status !== 'Reddedildi').sort(newest), design: J.filter(j => j.designStatus === 'submitted' && ['Bekliyor', 'Tasarımda', undefined].includes(j.status)).sort(newest),
    fin: J.filter(j => j.status === 'Tamamlama Onayı' && !j.deliveryRequest).sort(newest), del: J.filter(j => j.deliveryRequest && !j.deliveredAt).sort(newest)
  };
  o.n = o.cancel.length + o.sub.length + o.pend.length + o.design.length + o.fin.length + o.del.length; return o;
}
const subType = s => s.jobType || list(s.jobTypes).map(t => t.type).filter(Boolean).join(' + ') || 'İş türü yazılmamış';
function vOnay(A) {
  if (!A.n) return empty('Bekleyen onay yok 🎉', 'Yeni sipariş, tasarım ya da teslim gelince burada görünür.');
  const sec = (t, l, f) => l.length ? `<h2>${t} <em>${l.length}</em></h2>${l.map(f).join('')}` : '';
  const jc = (j, extra, b) => `<div class="jc"><div onclick="openJob(${Number(j.id)})"><div class="l1"><b>${escHtml(j.patient || 'İsimsiz')}</b>${due(j)}</div><div class="l2">${escHtml(j.drName || '—')}, ${escHtml(j.type || '')}</div>${extra ? `<div class="l2">${extra}</div>` : ''}</div><div class="acts">${b}</div></div>`;
  return sec('❗ İptal talebi', A.cancel, s => `<div class="jc"><div class="l1"><b>${escHtml(s.patient || 'İsimsiz')}</b></div><div class="l2">${escHtml(s.doctorName || '')}, ${escHtml(subType(s))}</div><div class="l2">Sebep: ${escHtml(s.cancelRequestReason || 'yazılmamış')}</div><div class="acts"><button class="b" onclick="cancelNo(${Number(s.id)})">Reddet</button><button class="b d" onclick="cancelYes(${Number(s.id)})">İptali onayla</button></div></div>`)
    + sec('📨 Hekimden yeni sipariş', A.sub, s => `<div class="jc"><div class="l1"><b>${escHtml(s.patient || 'İsimsiz')}</b><span class="due">${s.dateout ? 'Teslim ' + dmy(s.dateout) : ''}</span></div><div class="l2">${escHtml(s.doctorName || '—')}</div><div class="l2">${escHtml(subType(s))}${list(s.teeth).length || (s.teeth || []).length ? ', ' + (s.teeth || []).length + ' diş' : ''}${s.color ? ', ' + escHtml(s.color) : ''}, ${list(s.files).length} dosya</div>${s.remakeOf ? '<div class="l3"><span class="st warn">🔁 Yeniden yapım</span></div>' : ''}<div class="acts"><button class="b p" onclick="openOrder(${Number(s.id)})">İncele ve işe al</button></div></div>`)
    + sec('📥 Onay bekleyen iş', A.pend, p => `<div class="jc"><div class="l1"><b>${escHtml(p.patient || 'İsimsiz')}</b>${due(p)}</div><div class="l2">${escHtml(p.drName || '—')}</div><div class="l2">${escHtml(p.type || 'Belirsiz')} × ${qtyOf(p)}, ${m$((Number(p.price) || 0) * qtyOf(p), p.currency)}${p.techName ? ', 🔧 ' + escHtml(p.techName) : ''}</div><div class="acts"><button class="b d" onclick="pendNo(${Number(p.id)})">Reddet</button><button class="b" onclick="openEdit(${Number(p.id)},'pendingJobs')">Düzenle</button><button class="b p" onclick="pendYes(${Number(p.id)})">Onayla</button></div></div>`)
    + sec('🎨 Tasarım onayı', A.design, j => jc(j, '🔧 ' + escHtml(j.techName || '—'), `<button class="b" onclick="view3D(${Number(j.id)})">3D</button><button class="b" onclick="designNo(${Number(j.id)})">Revizyon</button><button class="b p" onclick="designYes(${Number(j.id)})">Onayla</button>`))
    + sec('✅ Tamamlama onayı', A.fin, j => jc(j, '', `<button class="b" onclick="finNo(${Number(j.id)})">Geri gönder</button><button class="b p" onclick="finYes(${Number(j.id)})">Onayla</button>`))
    + sec('🚚 Teslim onayı', A.del, j => jc(j, `${escHtml((j.deliveryRequest || {}).by || '')}, ${dayOf((j.deliveryRequest || {}).at)}`, `<button class="b" onclick="delNo(${Number(j.id)})">Reddet</button><button class="b p" onclick="delYes(${Number(j.id)})">Teslimi onayla</button>`));
}
async function did(p, t) { if (await p) toast(t, 'success'); }
async function pendYes(id) {
  const p = DB.pendingJobs[id]; if (!p) return;
  if (p.techId && p.designSource !== 'doctor' && !list(p.files).length && !await ask('Tarama dosyası yok', 'Bu iş yine de teknisyene atansın mı?', 'Yine de onayla')) return;
  if (!DB.pendingJobs[id]) return toast('Bu iş zaten işleme alınmış', 'info');
  approvePendingJob(Number(p.id), true);
}
async function pendNo(id) { const r = await ask('İş reddedilsin mi?', 'Ret nedeni gönderene gösterilir.', 'Reddet', { input: 'Ret nedeni', value: 'Eksik/hatalı bilgi', danger: true }); if (r === null || !DB.pendingJobs[id]) return; Object.assign(DB.pendingJobs[id], { status: 'Reddedildi', rejectReason: r || 'Reddedildi' }); did(saveDB(), 'İş reddedildi'); }
function designYes(id) { const j = DB.jobs[id]; if (!j) return; if (!hasDesign(j)) return toast('Bu işe henüz tasarım dosyası yüklenmemiş', 'error'); Object.assign(j, _designApprovalFields(j)); did(saveDB(), 'Tasarım onaylandı, kazıma sırasına alındı'); }
async function designNo(id) {
  const n = await ask('Revizyon iste', 'Not teknisyene iletilir.', 'Gönder', { input: 'Ne düzeltilsin?', required: true }); const j = DB.jobs[id]; if (!n || !j) return;
  const now = new Date().toISOString(); Object.assign(j, { designStatus: 'revision', designRevisionNote: n, designRevisionAt: now }); if (!j.status || j.status === 'Bekliyor') j.status = 'Tasarımda';
  if (await saveDB()) { sendMsg('job_' + Number(id), '🔁 Revizyon: ' + n); toast('Revizyon teknisyene iletildi', 'success'); }
}
function complete(j) { setJobStatusClean(j, 'Tamamlandı'); const t = new Date().toISOString(); j.completedAt = t; j.completionApprovedBy = 'admin'; j.completionApprovedAt = t; }
function finYes(id) { const j = DB.jobs[id]; if (!j || j.status !== 'Tamamlama Onayı') return; complete(j); did(saveDB(), 'Tamamlandı olarak onaylandı'); }
async function finNo(id) {
  const r = await ask('Makyaja geri gönder', 'Sebep teknisyene gösterilir.', 'Geri gönder', { input: 'Sebep' }); const j = DB.jobs[id]; if (r === null || !j) return;
  setJobStatusClean(j, 'Makyajda'); j.completionRejectedAt = new Date().toISOString(); j.completionRejectReason = r || 'Yönetici reddetti'; delete j.submittedForApprovalAt; did(saveDB(), 'İş makyaja geri gönderildi');
}
async function delYes(id) {
  let j = DB.jobs[id]; if (!j || !j.deliveryRequest) return;
  if (j.status !== 'Tamamlandı' && !await ask('İş henüz tamamlanmamış görünüyor', `Şu anki durum: ${j.status || 'Bekliyor'}. Onaylarsanız iş hem tamamlandı hem teslim edildi olur.`, 'Onayla')) return;
  j = DB.jobs[id]; if (!j || !j.deliveryRequest) return; const r = j.deliveryRequest;
  if (j.status !== 'Tamamlandı') complete(j);
  j.deliveredAt = r.at || new Date().toISOString(); j.deliveredBy = (r.by || 'Teslimat') + ' (onaylandı)'; delete j.deliveryRequest; did(saveDB(), 'Teslim onaylandı');
}
async function delNo(id) { if (!await ask('Teslim bildirimi reddedilsin mi?', 'İş teslim edilmemiş olarak kalır.', 'Reddet', { danger: true })) return; const j = DB.jobs[id]; if (!j) return; delete j.deliveryRequest; did(saveDB(), 'Teslim bildirimi reddedildi'); }
async function cancelYes(id) { if (!await ask('Sipariş iptal edilsin mi?', 'Bu talebe bağlı işler de silinenlere taşınır.', 'İptali onayla', { danger: true })) return; _yes(() => approveCancelRequest(id)); }
async function cancelNo(id) { if (!await ask('İptal talebi reddedilsin mi?', 'Sipariş devam eder, hekim bunu portalda görür.', 'Reddet')) return; _yes(() => rejectCancelRequest(id)); }
// PrimerLab kodu kendi onayını confirm() ile sorar; telefonda soruyu biz sorduk
function _yes(fn) { const c = window.confirm; window.confirm = () => true; try { fn(); } finally { window.confirm = c; } }

const can3D = f => !!(f && f.url && Viewer3D.isViewable(f.name));
// ── İş ayrıntısı ──
function openJob(id) { const j = DB.jobs[id]; if (!j) return toast('İş bulunamadı', 'error'); const o = sheet('', '', '', '', s => { const x = DB.jobs[id]; if (!x || x.deleted) return s.set('İş silindi', '', empty('Bu iş artık listede yok')); jobSheet(s, x); }); jobSheet(o, j); }
function files(j, id) {
  const one = (a, t) => a.length ? `<div style="font-weight:700;margin-top:6px">${t}</div>` + a.map(f => `<div class="fl"><span>${escHtml(f.name || 'dosya')}</span>${safeUrl(f.url) ? `<a class="b s" href="${safeUrl(f.url)}" target="_blank" rel="noopener">Aç</a>` : ''}</div>`).join('') : '';
  const s = list(j.files), d = list(j.designFiles), v = v3dJobFiles(j).some(can3D);
  return s.length || d.length ? `<h2>Dosyalar</h2><div class="box">${v ? `<button class="b p w" onclick="${id}">🦷 3D görüntüle</button>` : ''}${one(d, 'Tasarım')}${one(s, 'Tarama')}</div>` : '<h2>Dosyalar</h2><div class="box" style="color:var(--mut)">Dosya yüklenmemiş.</div>';
}
function view3D(id) { const j = DB.jobs[id]; if (!j) return; const f = v3dJobFiles(j); if (!f.some(can3D)) return toast('3D gösterilecek dosya yok', 'info'); if (!_sh.length) history.pushState({ ym: 0 }, ''); Viewer3D.open(f, `${j.patient || '—'} · ${j.type || ''}`); }
function jobSheet(o, j) {
  const id = Number(j.id), s = stage(j), st = j.status || 'Bekliyor', ix = STAGES.indexOf(st), d = DB.doctors[j.drId] || {}, m = j.mill || {}, r = (k, v) => v ? `<div class="row"><span>${k}</span><b>${v}</b></div>` : '';
  let act = '';
  if (j.deliveryRequest && !j.deliveredAt) act = `<button class="b" onclick="delNo(${id})">Teslimi reddet</button><button class="b p" onclick="delYes(${id})">Teslimi onayla</button>`;
  else if (st === 'Tamamlama Onayı') act = `<button class="b" onclick="finNo(${id})">Geri gönder</button><button class="b p" onclick="finYes(${id})">Onayla</button>`;
  else if (j.designStatus === 'submitted' && ix < 2) act = `<button class="b" onclick="designNo(${id})">Revizyon iste</button><button class="b p" onclick="designYes(${id})">Tasarımı onayla</button>`;
  else if (st === 'Tamamlandı') act = j.deliveredAt ? `<button class="b" onclick="undeliver(${id})">Teslimi geri al</button>` : `<button class="b p" onclick="deliver(${id})">🚚 Teslim edildi</button>`;
  const ph = phone(d.phone);
  o.set(j.patient || 'İsimsiz', j.drName || '', `
    <div class="box"><span class="st ${s[0]}" style="font-size:15.5px">${escHtml(s[1])}</span> <span style="float:right">${due(j)}</span></div>
    <h2>Durum</h2><div class="stg">${STAGES.map((x, i) => `<button class="${i === ix ? 'on' : i < ix ? 'done' : ''}" onclick="setSt(${id},'${x}')">${STAGE_TXT[x] || x}</button>`).join('')}</div>
    <h2>Teknisyen</h2><select onchange="setTech(${id},this)" aria-label="Teknisyen"><option value="">Atanmamış</option>${techArr().map(t => `<option value="${Number(t.id)}" ${Number(t.id) === Number(j.techId) ? 'selected' : ''}>${escHtml(t.name || '')}${t.type === 'dis' ? ' (dış)' : ''}</option>`).join('')}</select>
    <h2>Bilgiler</h2><div class="box">${r('İş', escHtml(j.type || 'Belirsiz'))}${r('Adet', String(qtyOf(j)))}${r('Renk', escHtml(j.toothColor || ''))}${r('Teslim tarihi', j.dateout ? dmy(j.dateout) : '')}${r('Tutar', m$((Number(j.price) || 0) * qtyOf(j), j.currency) + (qtyOf(j) !== 1 && !hidden() ? ` (${money(j.price, j.currency)} × ${qtyOf(j)})` : ''))}${r('Makine', escHtml([m.machine, m.disk].filter(Boolean).join(', ')))}${r('İmplant', escHtml([j.implantBrand, typeof j.implantParts === 'string' ? j.implantParts : ''].filter(Boolean).join(', ')))}${r('Tamamlandı', j.completedAt ? dmy(getJobIncomeDate(j)) : '')}${r('Teslim eden', j.deliveredAt ? escHtml(j.deliveredBy || '') : '')}${r('İş no', String(id))}${j.note ? `<div style="padding-top:9px;white-space:pre-wrap;overflow-wrap:anywhere">${escHtml(j.note)}</div>` : ''}</div>
    ${files(j, `view3D(${id})`)}
    <div class="acts" style="margin-top:16px"><button class="b" onclick="openEdit(${id},'jobs')">✏️ Düzenle</button><button class="b" onclick="openChat('job_${id}')">💬 Yazış</button></div>
    ${ph ? `<div class="acts"><a class="b" href="tel:+${ph}">📞 Hekimi ara</a><a class="b" href="https://wa.me/${ph}" target="_blank" rel="noopener">WhatsApp</a></div>` : ''}
    <button class="b d w" style="margin-top:18px" onclick="delJ(${id})">İşi sil</button>`, act);
}
function phone(p) { let s = String(p || '').replace(/\D/g, ''); if (s.startsWith('00')) s = s.slice(2); if (s.length === 11 && s[0] === '0') s = '9' + s; if (s.length === 10 && s[0] === '5') s = '90' + s; return s.length >= 11 ? s : ''; }
async function setSt(id, s) {
  let j = DB.jobs[id]; if (!j || (j.status || 'Bekliyor') === s) return;
  const from = j.status || 'Bekliyor', back = STAGES.indexOf(s) < STAGES.indexOf(from);
  if (!await ask(`"${STAGE_TXT[s] || s}" yapılsın mı?`, `${j.patient || 'İş'}: ${from} → ${s}${back && from === 'Tamamlandı' ? '\nTamamlanma ve teslim kaydı silinir, tutar hekimin borcundan düşer.' : ''}`, 'Değiştir')) return;
  j = DB.jobs[id]; if (!j) return;
  if (s === 'Tamamlandı') complete(j); else { setJobStatusClean(j, s); if (s === 'Tamamlama Onayı') j.submittedForApprovalAt = new Date().toISOString(); }
  did(saveDB(), 'Durum güncellendi');
}
async function setTech(id, el) {
  el.blur(); let j = DB.jobs[id]; const t = el.value ? techArr().find(x => String(x.id) === el.value) : null; if (!j) return;
  if (t && j.designSource !== 'doctor' && !list(j.files).length && !await ask('Tarama dosyası yok', 'Yine de teknisyene atansın mı?', 'Ata')) { return drawNow(); }
  j = DB.jobs[id]; if (!j) return; applyTechAssignment(j, t, undefined, true); did(saveDB(), t ? `${t.name} atandı` : 'Atama kaldırıldı');
}
function deliver(id) { const j = DB.jobs[id]; if (!j) return; j.deliveredAt = new Date().toISOString(); j.deliveredBy = 'Yönetici'; delete j.deliveryRequest; did(saveDB(), 'Teslim edildi olarak kaydedildi'); }
async function undeliver(id) { if (!await ask('Teslim kaydı geri alınsın mı?', '', 'Geri al')) return; const j = DB.jobs[id]; if (!j) return; delete j.deliveredAt; delete j.deliveredBy; delete j.deliveryRequest; did(saveDB(), 'Teslim kaydı geri alındı'); }
async function delJ(id) {
  if (!await ask('İş silinsin mi?', 'Yönetim Sistemi → Silinenler bölümünden geri yükleyebilirsiniz.', 'Sil', { danger: true })) return;
  const j = DB.jobs[id]; if (!j) return; j.deleted = true; j.deletedAt = Date.now();
  const sid = j.sourceDoctorSubmissionId; if (sid && !submissionInUse(sid)) delete DB.doctorSubmissions[sid];
  if (await saveDB()) { toast('İş silindi', 'success'); back(); }
}

// ── Düzenleme (iş ya da onay bekleyen) ──
const drOpts = v => drArr().filter(d => !d.deleted).map(d => `<option value="${Number(d.id)}" ${Number(d.id) === Number(v) ? 'selected' : ''}>${escHtml(d.name || '')}</option>`).join('');
const techOpts = v => '<option value="">Atanmamış</option>' + techArr().map(t => `<option value="${Number(t.id)}" ${Number(t.id) === Number(v) ? 'selected' : ''}>${escHtml(t.name || '')}</option>`).join('');
const curOpts = v => Object.keys(CUR).map(c => `<option ${c === (v || 'TRY') ? 'selected' : ''}>${c}</option>`).join('');
const inNum = v => String(Number(v) || 0).replace('.', ',');
function openEdit(id, col) {
  const j = DB[col][id]; if (!j) return;
  sheet('Düzenle', j.patient || '', `<label class="f">Hekim<select id="e-dr">${DB.doctors[j.drId] ? '' : '<option value="">Hekim seçin</option>'}${drOpts(j.drId)}</select></label><label class="f">Hasta adı<input id="e-pt" value="${escHtml(j.patient || '')}"></label><label class="f">İş türü<input id="e-ty" list="e-types" value="${escHtml(j.type || '')}"><datalist id="e-types">${list((DB.doctors[j.drId] || {}).prices).filter(p => p.name).map(p => `<option value="${escHtml(p.name)}" data-p="${Number(p.price) > 0 ? escHtml(m$(p.price, p.currency)) : ''}">`).join('')}</datalist></label>
    <div class="g2"><label class="f">Adet (üye)<input id="e-qt" inputmode="numeric" value="${qtyOf(j)}"></label><label class="f">Renk<input id="e-co" value="${escHtml(j.toothColor || '')}"></label></div>
    <div class="g2"><label class="f">Birim fiyat<input id="e-pr" inputmode="decimal" value="${inNum(j.price)}"></label><label class="f">Para birimi<select id="e-cu">${curOpts(j.currency)}</select></label></div>
    <label class="f">Teslim tarihi<input id="e-du" type="date" value="${escHtml(j.dateout || '')}"></label>${col === 'pendingJobs' ? `<label class="f">Teknisyen<select id="e-te">${techOpts(j.techId)}</select></label>` : ''}
    <label class="f">Not<textarea id="e-no">${escHtml(j.note || '')}</textarea></label>`, `<button class="b" onclick="back()">Vazgeç</button><button class="b p" id="e-ok" onclick="saveEdit(${Number(id)},'${col}')">Kaydet</button>`);
}
async function saveEdit(id, col) {
  let j = DB[col][id]; if (!j) return toast('Kayıt artık yok', 'error');
  const dr = DB.doctors[$('e-dr').value], v = { patient: $('e-pt').value.trim(), type: $('e-ty').value.trim(), qty: parseInt($('e-qt').value) || 1, toothColor: $('e-co').value.trim(), price: num($('e-pr').value), currency: $('e-cu').value, dateout: $('e-du').value, note: $('e-no').value.trim() }, te = $('e-te') && $('e-te').value;
  if (!dr) return toast('Hekim seçin', 'error'); if (!v.patient) return toast('Hasta adını yazın', 'error');
  if (v.price < 0 || v.qty < 1) return toast('Adet ve fiyatı kontrol edin', 'error');
  const oT = (Number(j.price) || 0) * qtyOf(j), nT = v.price * v.qty, oC = j.currency || 'TRY';
  if (j.status === 'Tamamlandı' && (oT !== nT || oC !== v.currency || Number(j.drId) !== Number(dr.id))) {
    if (!await ask('Tamamlanmış işin tutarı değişiyor', `${money(oT, oC)} → ${money(nT, v.currency)}\nHekim hesabını ve raporları etkiler.`, 'Değiştir')) return;
    j = DB[col][id]; if (!j) return;
    j.corrections = list(j.corrections).concat([{ at: Date.now(), changes: ['Mobil: tutar/hekim düzeltmesi'], oldTotal: oT, oldCurrency: oC, newTotal: nT, newCurrency: v.currency }]);
  }
  $('e-ok').disabled = true;
  // Arşivdeki sipariş formu da güncellensin (tekrar yazdırma eski bilgiyi basmasın)
  const fid = j.approvedFrom || j.id; let arcQ = 0;
  try { const f = (await rtdb.ref(dbPath('orderForms/' + fid)).once('value')).val(); if (f) { DB.orderForms[fid] = f; BASE.orderForms[fid] = clone(f); arcQ = Number(f.qty) || 0; } } catch (e) {}
  j = DB[col][id]; if (!j) return toast('Kayıt bu sırada değişti, tekrar açın', 'error');
  if (v.qty !== qtyOf(j) || (arcQ && arcQ !== v.qty)) j.qtyByAdmin = true;
  Object.assign(j, v, { drId: dr.id, drName: dr.name });
  if (col === 'pendingJobs') { const t = te ? techArr().find(x => String(x.id) === te) : null; j.techId = t ? t.id : null; j.techName = t ? t.name : null; j.editedBy = 'admin'; }
  syncOrderFormArchive(j);
  if (await saveDB()) { back(); toast('Kaydedildi', 'success'); } else if ($('e-ok')) $('e-ok').disabled = false;
}

// ── Yeni iş / hekim siparişini işe alma ──
let _of = null;
function openOrder(sid) {
  const s = sid ? DB.doctorSubmissions[sid] : null; if (sid && !s) return;
  const d = s && DB.doctors[s.drId], teeth = s ? list(s.teeth).length ? list(s.teeth) : (Array.isArray(s.teeth) ? s.teeth : Object.values(s.teeth || {})) : [];
  const ty = s ? (list(s.jobTypes).length ? list(s.jobTypes).map(t => ({ type: t.type || '', qty: Number(t.qty) || 1 })) : [{ type: s.jobType || '', qty: teeth.length || 1 }]) : [{ type: '', qty: 1 }];
  _of = { sid: s ? s.id : null, s, teeth, files: s ? list(s.files) : [], up: 0, lines: ty.map(l => Object.assign(l, priceOf(d, l.type))) };
  const own = !!(s && (s.designSource === 'doctor' || (d && d.millOnly && list(s.files).length)));
  sheet(s ? 'Siparişi işe al' : 'Yeni iş', s ? s.doctorName || '' : '', `${s && s.notes ? `<div class="box" style="margin-bottom:12px"><b>Hekimin notu</b><div style="white-space:pre-wrap;overflow-wrap:anywhere">${escHtml(s.notes)}</div></div>` : ''}
    <label class="f">Hekim<select id="o-dr" onchange="ofPrices()"><option value="">Hekim seçin</option>${drOpts(s && s.drId)}</select></label><label class="f">Hasta adı<input id="o-pt" value="${escHtml(s ? s.patient || '' : '')}"></label>
    <datalist id="o-types"></datalist><div id="o-lines"></div><button class="b s t" onclick="ofRead();_of.lines.push({type:'',qty:1,price:0,currency:'TRY'});ofLines()">＋ Kalem ekle</button>
    <div class="g2" style="margin-top:8px"><label class="f">Renk<input id="o-co" value="${escHtml(s ? s.color || '' : '')}"></label><label class="f">Teslim tarihi<input id="o-du" type="date" value="${escHtml(s ? s.dateout || '' : '')}"></label></div>
    <label class="f">Dişler<input id="o-th" inputmode="text" placeholder="örn. 11, 12, 21" value="${escHtml(teeth.join(', '))}"></label>
    <label class="ck"><input type="checkbox" id="o-own" ${own ? 'checked' : ''} onchange="$('o-tw').hidden=this.checked"> Hazır tasarım geldi, doğrudan kazımaya gitsin</label>
    <label class="f" id="o-tw" ${own ? 'hidden' : ''}>Teknisyen<select id="o-te">${techOpts(d && d.autoTechId)}</select></label>
    <label class="f">Laboratuvar notu<textarea id="o-no">${escHtml(s ? '' : '')}</textarea></label>
    <h2>Dosyalar</h2><div class="box"><div id="o-files"></div>${s && v3dSub(s).some(can3D) ? `<button class="b w" onclick="Viewer3D.open(v3dSub(_of.s),_of.s.patient||'')">🦷 3D görüntüle</button>` : ''}<label class="b w" style="margin-top:8px">＋ Dosya ekle<input type="file" multiple hidden onchange="ofUpload(this)"></label></div>`,
    `<button class="b" onclick="back()">Vazgeç</button><button class="b p" id="o-ok" onclick="ofSave()">${s ? 'İşe al' : 'İşi oluştur'}</button>`);
  ofLines(); ofFiles(); ofTypes();
}
const v3dSub = s => list(s.files).map(f => s.designSource === 'doctor' ? Object.assign({}, f, { kind: 'design' }) : f);
function priceOf(d, type) { const p = d && list(d.prices).find(x => trl(x.name) === trl(type)); return p ? { price: Number(p.price) || 0, currency: p.currency || 'TRY' } : { price: 0, currency: 'TRY' }; }
function ofTypes() { const d = DB.doctors[$('o-dr').value], n = new Set(d ? list(d.prices).map(p => p.name).filter(Boolean) : []); live().slice(-300).forEach(j => j.type && n.add(j.type)); $('o-types').innerHTML = [...n].map(x => `<option value="${escHtml(x)}">`).join(''); }
function ofPrices() { ofRead(); const d = DB.doctors[$('o-dr').value]; _of.lines.forEach(l => { if (!l.price) Object.assign(l, priceOf(d, l.type)); }); if (d && d.autoTechId && !$('o-te').value) $('o-te').value = d.autoTechId; ofLines(); ofTypes(); }
function ofType(i, el) { ofRead(); const l = _of.lines[i], p = priceOf(DB.doctors[$('o-dr').value], el.value); if (p.price) { Object.assign(l, p); ofLines(); } }
function ofLines() {
  $('o-lines').innerHTML = _of.lines.map((l, i) => `<div class="line"><label class="f">İş türü${_of.lines.length > 1 ? ' ' + (i + 1) : ''}<input class="ol-t" list="o-types" value="${escHtml(l.type)}" onchange="ofType(${i},this)"></label><div class="g2"><label class="f">Adet (üye)<input class="ol-q" inputmode="numeric" value="${l.qty}"></label><label class="f">Birim fiyat (${CUR[l.currency] || l.currency})<input class="ol-p" inputmode="decimal" value="${inNum(l.price)}"></label></div>${_of.lines.length > 1 ? `<button class="b s d" style="margin-bottom:12px" onclick="ofRead();_of.lines.splice(${i},1);ofLines()">Kalemi çıkar</button>` : ''}</div>`).join('');
}
function ofRead() { document.querySelectorAll('#o-lines .line').forEach((e, i) => { const l = _of.lines[i]; l.type = e.querySelector('.ol-t').value.trim(); l.qty = parseInt(e.querySelector('.ol-q').value) || 1; l.price = num(e.querySelector('.ol-p').value); }); }
function ofFiles() { const e = $('o-files'); if (e) e.innerHTML = _of.files.map((f, i) => `<div class="fl"><span>${escHtml(f.name || 'dosya')}</span>${f._new ? `<button class="b s" onclick="_of.files.splice(${i},1);ofFiles()">Çıkar</button>` : safeUrl(f.url) ? `<a class="b s" href="${safeUrl(f.url)}" target="_blank" rel="noopener">Aç</a>` : ''}</div>`).join('') + (_of.up ? `<div class="fl"><span>⏳ ${_of.up} dosya yükleniyor…</span></div>` : '') || '<div style="color:var(--mut)">Henüz dosya yok.</div>'; }
async function ofUpload(el) {
  const o = _of, fs = [...el.files]; el.value = ''; o.up += fs.length; ofFiles();
  await Promise.all(fs.map(async f => {
    try { const r = fbStorage.ref(userStoragePath(`jobFiles/digicad/mobil/${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${f.name}`)); await r.put(f); o.files.push({ name: f.name, url: await r.getDownloadURL(), size: f.size, _new: true }); }
    catch (e) { toast(`"${f.name}" yüklenemedi`, 'error'); } finally { o.up--; if (o === _of) ofFiles(); }
  }));
}
async function ofSave() {
  ofRead(); const o = _of, d = DB.doctors[$('o-dr').value], pt = $('o-pt').value.trim(), own = $('o-own').checked, dt = $('o-du').value;
  if (!d) return toast('Hekim seçin', 'error'); if (!pt) return toast('Hasta adını yazın', 'error');
  if (o.lines.some(l => !l.type)) return toast('İş türünü yazın', 'error'); if (o.up) return toast('Dosyaların yüklenmesini bekleyin', 'info');
  if (!dt) return toast('Teslim tarihini seçin', 'error');
  const fl = o.files.map(f => { const x = Object.assign({}, f); delete x._new; return x; });
  if (own && !fl.length) return toast('Hazır tasarım için dosya ekleyin', 'error');
  const t = !own && $('o-te').value ? techArr().find(x => String(x.id) === $('o-te').value) : null;
  const teeth = ($('o-th').value.match(/\d{2}/g) || []).map(Number), co = $('o-co').value.trim(), nt = $('o-no').value.trim();
  if (t && !fl.length && !await ask('Tarama dosyası yok', 'Yine de teknisyene atansın mı?', 'Ata')) return;
  const s = o.sid ? DB.doctorSubmissions[o.sid] : null;
  if (o.sid && (!s || s.status === 'Aktarıldı')) return toast('Bu sipariş zaten işe alınmış', 'error');
  $('o-ok').disabled = true;
  const g = Date.now(), n = o.lines.length, now = new Date().toISOString(), hn = s ? s.notes || '' : '', fn = [hn, s && s.implantBrand ? 'İMPLANT: ' + s.implantBrand : '', nt].filter(Boolean).join('\n');
 
  o.lines.forEach((l, i) => {
    const id = g + i, note = [teeth.length ? 'DİŞLER: ' + teeth.join(', ') : '', n > 1 ? `KALEM: ${i + 1}/${n} — aynı siparişin parçası` : '', fn].filter(Boolean).join('\n');
    const gr = n > 1 ? { orderGroupId: g, orderGroupIndex: i, orderGroupTotal: n } : { orderGroupId: null, orderGroupIndex: null, orderGroupTotal: null };
    DB.orderForms[id] = Object.assign({ id, createdAt: now, drId: d.id, drName: d.name, patient: pt, jobType: l.type, material: '', finalType: l.type, color: co, qty: l.qty, dateout: dt, notes: fn, teeth, price: l.price, currency: l.currency || 'TRY', pendingJobId: null, printed: false, printedAt: null, source: 'yoneticiMobil' }, gr);
    DB.jobs[id] = Object.assign({ id, drId: d.id, drName: d.name, patient: pt, type: l.type, price: l.price, currency: l.currency || 'TRY', qty: l.qty, dateout: dt, techId: t ? t.id : null, techName: t ? t.name : null, toothColor: co,
      status: own ? 'Üretimde' : t ? 'Tasarımda' : 'Bekliyor', statusUpdatedAt: now, acceptedByTech: false, deleted: false, approvedFrom: null, approvedAt: now, note, files: fl, designFiles: own ? fl : [], designFilesUpdatedAt: own ? now : null, designSource: own ? 'doctor' : 'lab',
      implantBrand: s ? s.implantBrand || '' : '', sourceDoctorSubmissionId: s ? s.id : null, remakeOf: s ? s.remakeOf || null : null, remakeReason: s ? s.remakeReason || null : null, sourceType: 'manual',
      orderForm: { teeth, material: '', jobType: l.type, doctorName: d.name, color: co, notes: fn } }, gr, l.qty !== teeth.length ? { qtyByAdmin: true } : {});
  });
  if (s) Object.assign(s, { status: 'Aktarıldı', transferredAt: now, drId: d.id, doctorName: d.name, patient: pt, jobTypes: o.lines.map(l => ({ type: l.type, qty: l.qty })), teeth, color: co, orderFormNotes: fn });
  if (await saveDB()) { back(); toast(n > 1 ? `${n} kalem oluşturuldu` : t ? `İş oluşturuldu, ${t.name} atandı` : 'İş oluşturuldu', 'success'); } else if ($('o-ok')) $('o-ok').disabled = false;
}

// ── Hekimler ──
function vHekim() { return `<div class="srch"><input type="search" placeholder="Hekim ara" value="${escHtml(hq)}" oninput="hq=this.value;$('v-list').innerHTML=doctorsList()" aria-label="Hekim ara"></div><div id="v-list">${doctorsList()}</div>`; }
function doctorsList() {
  const b = balances(), q = trl(hq), ac = {}; active().forEach(j => ac[j.drId] = (ac[j.drId] || 0) + 1);
  const mx = d => Math.max(0, ...Object.values(b[d.id] || { TRY: 0 }));
  const L = drArr().filter(d => !d.deleted && (!q || trl(d.name).includes(q))).sort((x, y) => mx(y) - mx(x) || String(x.name).localeCompare(String(y.name), 'tr'));
  return L.map(d => { const o = b[d.id] || {}, owe = Object.values(o).some(v => v > 0.004); return `<button class="jc" onclick="openDoctor(${Number(d.id)})"><div class="l1"><b>${escHtml(d.name || '—')}</b><span class="due ${owe ? 'late' : ''}">${sums(o)}</span></div><div class="l2">${ac[d.id] ? ac[d.id] + ' devam eden iş' : 'Devam eden iş yok'}</div></button>`; }).join('') || empty('Hekim bulunamadı');
}
function openDoctor(id) { const o = sheet('', '', '', '', s => drSheet(s, id)); drSheet(o, id); }
function drSheet(o, id) {
  const d = DB.doctors[id]; if (!d) return; const b = balances()[id] || {}, ph = phone(d.phone), L = live().filter(j => Number(j.drId) === id);
  const ac = L.filter(j => j.status !== 'Tamamlandı').sort(newest), dn = L.filter(j => j.status === 'Tamamlandı').sort((x, y) => doneKey(y).localeCompare(doneKey(x))), P = payArr().filter(p => Number(p.drId) === id).sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')) || newest(x, y));
  o.set(d.name || '—', d.phone || '', `<div class="box"><div class="row"><span>Kalan borç (açık dönem)</span><b style="font-size:20px">${sums(b)}</b></div></div>
    <div class="acts">${ph ? `<a class="b" href="tel:+${ph}">📞 Ara</a><a class="b" href="https://wa.me/${ph}" target="_blank" rel="noopener">WhatsApp</a>` : ''}<button class="b" onclick="openChat('dr_${id}')">💬 Yazış</button></div>
    <h2>Devam eden <em>${ac.length}</em></h2>${ac.map(card).join('') || '<div class="box" style="color:var(--mut)">Devam eden iş yok.</div>'}
    <h2>Son tahsilatlar</h2><div class="box">${P.slice(0, 8).map(p => `<div class="row"><span>${dmy(p.date)}${p.note ? ', ' + escHtml(p.note) : ''}</span><b>${m$(p.amount, p.currency)}</b></div>`).join('') || '<span style="color:var(--mut)">Kayıtlı tahsilat yok.</span>'}</div>
    <h2>Son bitenler <em>${dn.length}</em></h2>${dn.slice(0, 15).map(card).join('') || '<div class="box" style="color:var(--mut)">Biten iş yok.</div>'}`, `<button class="b p" onclick="openPay(${id})">＋ Tahsilat ekle</button>`);
}
function openPay(id) {
  const d = DB.doctors[id], b = balances()[id] || {}, c = Object.keys(b).find(k => b[k] > 0) || 'TRY';
  sheet('Tahsilat ekle', d.name || '', `<div class="box" style="margin-bottom:14px"><div class="row"><span>Kalan borç</span><b>${sums(b)}</b></div></div><div class="g2"><label class="f">Tutar<input id="p-am" inputmode="decimal" placeholder="0"></label><label class="f">Para birimi<select id="p-cu">${curOpts(c)}</select></label></div>
    <label class="f">Tarih<input id="p-da" type="date" value="${today()}"></label><label class="f">Tahsil eden<select id="p-co"><option value="">Belirtilmedi</option>${techArr().map(t => `<option value="${Number(t.id)}">${escHtml(t.name || '')}</option>`).join('')}</select></label><label class="f">Not<input id="p-no" placeholder="örn. nakit, havale"></label>`,
    `<button class="b" onclick="back()">Vazgeç</button><button class="b p" id="p-ok" onclick="savePay(${id})">Kaydet</button>`);
}
async function savePay(id) {
  const d = DB.doctors[id], a = num($('p-am').value), c = $('p-cu').value, dt = $('p-da').value, co = techArr().find(t => String(t.id) === $('p-co').value), no = $('p-no').value.trim();
  if (!(a > 0)) return toast('Tutarı yazın', 'error'); if (!dt) return toast('Tarihi seçin', 'error');
  if (!await ask(`${money(a, c)} kaydedilsin mi?`, `${d.name}, ${dmy(dt)}`, 'Kaydet')) return;
  if ($('p-ok').disabled) return; $('p-ok').disabled = true;
  const pid = Date.now(); DB.payments[pid] = { id: pid, drId: d.id, drName: d.name, amount: a, currency: c, date: dt, note: no, collectorId: co ? co.id : null, collectorName: co ? co.name : '' };
  if (await saveDB()) { back(); toast(`${money(a, c)} tahsilat kaydedildi`, 'success'); } else if ($('p-ok')) $('p-ok').disabled = false;
}

// ── Mesajlar ──
let _chats = {};
const seen = t => { try { const a = localStorage.getItem('admin_chat_seen_' + t) || '', b = localStorage.getItem('ym_chat0') || ''; return a > b ? a : b; } catch (e) { return ''; } };
const msgs = t => list((_chats[t] || {}).messages).sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || '')));
const unread = t => { const s = seen(t); return msgs(t).filter(m => m.senderRole !== 'admin' && m.timestamp > s).length; };
const unreadTotal = () => Object.keys(_chats).reduce((n, t) => n + unread(t), 0);
function openMessages() { const f = o => { const L = Object.keys(_chats).map(t => ({ t, i: resolveThreadInfo(t), l: msgs(t).pop(), u: unread(t) })).filter(x => x.l).sort((a, b) => String(b.l.timestamp || '').localeCompare(String(a.l.timestamp || ''))).slice(0, 80);
  o.set('Mesajlar', '', L.map(x => `<button class="jc" onclick="openChat('${escHtml(x.t).replace(/[^\w]/g, '')}')"><div class="l1"><b>${escHtml(x.i.name)}</b>${x.u ? `<span class="st bad">${x.u} yeni</span>` : `<span class="due">${dayOf(x.l.timestamp).slice(0, 5)}</span>`}</div><div class="l2">${escHtml((x.l.text || '📎 ' + (x.l.fileName || 'Dosya')).slice(0, 90))}</div></button>`).join('') || empty('Henüz mesaj yok', 'Bir işi ya da hekimi açıp "Yazış" ile başlayın.')); }; f(sheet('Mesajlar', '', '', '', f)); }
function openChat(t) {
  const i = resolveThreadInfo(t); let n = -1;
  const f = o => { const M = msgs(t); try { localStorage.setItem('admin_chat_seen_' + t, new Date().toISOString()); } catch (e) {} if (M.length === n) return; n = M.length;
    o.el.children[1].innerHTML = M.map(m => `<div class="bub ${m.senderRole === 'admin' ? 'me' : ''}">${m.senderRole !== 'admin' ? `<b>${escHtml(m.senderName || '')}</b>\n` : ''}${escHtml(m.text || '')}${m.fileUrl && safeUrl(m.fileUrl) ? `<a href="${safeUrl(m.fileUrl)}" target="_blank" rel="noopener">📎 ${escHtml(m.fileName || 'Dosya')}</a>` : ''}<small>${dayOf(m.timestamp)}</small></div>`).join('') || empty('Henüz mesaj yok', 'İlk mesajı aşağıdan yazın.'); o.el.children[1].scrollTop = 1e9; };
  const o = sheet(i.name, i.sub || '', '', `<input id="c-in" placeholder="Mesaj yazın" onkeydown="if(event.key==='Enter')$('c-go').click()" style="flex:1"><button class="b p" id="c-go" style="flex:none">Gönder</button>`, f); f(o); o.chat = f;
  $('c-go').onclick = () => { const v = $('c-in').value.trim(); if (!v) return; $('c-in').value = ''; sendMsg(t, v); };
}
function sendMsg(t, text) { const id = Date.now(); return rtdb.ref(dbPath(`chats/${t}/messages/${id}`)).set({ id, senderRole: 'admin', senderId: 'admin', senderName: 'DIGICAD Dental Laboratuvar', text, timestamp: new Date().toISOString() }).then(() => { const o = _sh[_sh.length - 1]; if (o && o.chat) o.chat(o); }, e => toast('Mesaj gönderilemedi: ' + e.message, 'error')); }

// ── Asistan ──
let _aiHelperHistory = [{ role: 'bot', text: 'Merhaba! İşler, teslimler, bakiyeler ve makine durumu hakkında soru sorabilirsiniz.' }], _aiBusy = false;
function openAsistan() {
  const o = sheet('Asistan', 'Canlı verilerle cevaplar', '', `<input id="a-in" placeholder="Sorunuzu yazın" onkeydown="if(event.key==='Enter')askAi()" style="flex:1"><button class="b p" style="flex:none" onclick="askAi()">Sor</button>`); o.ai = 1; drawAi();
}
function drawAi() {
  const o = _sh.find(x => x.ai); if (!o) return; const e = o.el.children[1];
  e.innerHTML = _aiHelperHistory.map(m => `<div class="bub ${m.role === 'user' ? 'me' : ''}">${escHtml(m.text).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')}</div>`).join('') + (_aiBusy ? '<div class="bub">Bakıyorum…</div>' : _aiHelperHistory.length < 2 ? `<div class="chips" style="flex-wrap:wrap;overflow:visible">${['Bugün kaç iş teslim?', 'Geciken işler hangileri?', 'Kimin borcu var?', 'Makinede ne var?'].map(q => `<button class="chip" onclick="askAi('${q}')">${q}</button>`).join('')}</div>` : ''); e.scrollTop = 1e9;
}
async function askAi(q) {
  q = q || $('a-in').value.trim(); if (!q || _aiBusy) return; $('a-in').value = ''; _aiHelperHistory.push({ role: 'user', text: q }); _aiBusy = true; drawAi();
  const r = await askAsistanServer(); _aiBusy = false; _aiHelperHistory.push({ role: 'bot', text: r || '⚠️ Asistan sunucusu henüz kurulu değil ya da oturum kapandı.' }); drawAi();
}

// ── Menü ──
function openMenu() {
  sheet('Menü', (fbAuth.currentUser || {}).email || '', `<button class="b w lab-push-btn" style="margin-bottom:10px" onclick="enableLabPush()">🔔 Bildirimleri aç</button><button class="b w" style="margin-bottom:10px" onclick="toggleMoney()">👁 Tutarları göster / gizle</button>
    <a class="b w" style="margin-bottom:10px" href="PrimerLab.html" target="_blank" rel="noopener">🖥 Tam Yönetim Sistemi'ni aç</a><button class="b w d" onclick="logout()">Çıkış yap</button>
    <h2>Ana ekrana ekleme</h2><div class="box">iPhone: Safari'de Paylaş, sonra "Ana Ekrana Ekle".<br>Android: Chrome'da ⋮, sonra "Ana ekrana ekle".</div>
    <h2>Sürüm ${escHtml(APP_INFO.versions[0].v)}</h2><div class="box">${APP_INFO.versions.map(v => `<b>${escHtml(v.v)}, ${escHtml(v.d)}</b><ul style="padding-left:18px;margin-bottom:8px">${v.items.map(i => `<li>${escHtml(i)}</li>`).join('')}</ul>`).join('')}</div>`);
  updateLabPushUI();
}
// Bildirimden gelen bağlantı (#job=…) ilgili işi açar
function fromHash() { const m = location.hash.match(/job=(\d+)/); if (!m || !_got.jobs) return; history.replaceState(null, '', location.pathname); if (DB.jobs[m[1]]) openJob(Number(m[1])); }
window.addEventListener('hashchange', fromHash);
