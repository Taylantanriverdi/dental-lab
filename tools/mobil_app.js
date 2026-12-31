// ═══════════════════════════════════════════════════════
//  DIGICAD YÖNETİCİ (MOBİL) — Yönetim Sistemi'nin telefon sürümü.
//  İş kuralları (durum, onay, atama, adet, tarih) PrimerLab.html ile AYNI kodu kullanır (yukarıdaki blok).
//  Kayıt alan bazlıdır: yalnız değişen alanlar tek seferde yazılır.
// ═══════════════════════════════════════════════════════
const COLS = ['jobs', 'pendingJobs', 'doctorSubmissions', 'doctors', 'technicians', 'payments', 'settings'];
const SAVE_COLS = ['jobs', 'pendingJobs', 'doctorSubmissions', 'payments', 'orderForms', 'expenses'];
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

// ── Ekran: sayfa kaymaz, yalnız #view / pencere içi kayar. Klavye açılınca pencereler görünen alana sığar;
// kapanınca iPhone'un kaydırılmış bıraktığı ekran yerine oturtulur (alt çubuk yukarıda kalmasın).
const vv = window.visualViewport, isField = e => !!e && /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !/^(checkbox|file)$/.test(e.type);
function fit() {
  if (vv && vv.scale > 1.05) return;
  const R = document.documentElement, a = document.activeElement, full = Math.max(R.clientHeight, window.innerHeight), kb = vv && isField(a) ? full - vv.height : 0, on = kb > 120, was = R.classList.contains('kb');
  R.classList.toggle('kb', on);
  if (on) { R.style.setProperty('--vh', vv.height + 'px'); R.style.setProperty('--vt', vv.offsetTop + 'px'); R.style.setProperty('--kb', Math.max(0, full - vv.height - vv.offsetTop) + 'px'); if (!was) a.scrollIntoView({ block: 'nearest' }); }
  else { ['--vh', '--vt', '--kb'].forEach(k => R.style.removeProperty(k)); if (window.scrollY || (vv && vv.offsetTop)) window.scrollTo(0, 0); }
}
if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
['focusin', 'focusout'].forEach(e => document.addEventListener(e, () => { setTimeout(fit, 60); setTimeout(fit, 400); }));
window.addEventListener('orientationchange', () => setTimeout(fit, 400));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { fit(); draw(); } });
// Aynı içerik yeniden çizilmez (dokunma ve kaydırma yarıda kesilmesin)
function setH(el, html) {
  if (el._h === html) return; const c = el.querySelector('.chips'), x = c ? c.scrollLeft : 0, y = el.scrollTop;
  el.innerHTML = html; el._h = html; el.scrollTop = y; const n = el.querySelector('.chips'); if (n) { n.scrollLeft = x; const on = n.querySelector('.on'); if (on && (on.offsetLeft < n.scrollLeft || on.offsetLeft + on.offsetWidth > n.scrollLeft + n.clientWidth)) n.scrollLeft = on.offsetLeft - 40; }
}
function setList() { $('v-list').innerHTML = tab === 'isler' ? jobsList() : doctorsList(); $('view')._h = null; }

function toast(msg, type) {
  const el = $('toast'), ic = { error: '⚠️', success: '✅' }[type] || ''; msg = String(msg || '');
  el.textContent = (ic && !/^\p{Extended_Pictographic}/u.test(msg) ? ic + ' ' : '') + msg; el.className = type || 'info'; el.style.display = 'block';
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.style.display = 'none'; }, type === 'error' ? 5000 : 3000);
}
// ── Giriş ──
function lgMsg(t) { $('lg-msg').textContent = t || ''; }
function showLogin(msg) { $('boot').hidden = true; $('app').hidden = true; $('login').hidden = false; lgMsg(msg); }
fbAuth.onAuthStateChanged(async user => {
  if (!user || user.isAnonymous) { if (_started) return location.reload(); showLogin(sessionStorage.getItem('ym_msg') || ''); sessionStorage.removeItem('ym_msg'); return; }
  let admin = false, err = null;
  try { admin = (await rtdb.ref('meta/admins/' + user.uid).once('value')).val() === true; } catch (e) { err = e; }
  if (err && !/permission/i.test(err.message || '')) { $('boot').hidden = false; $('login').hidden = true; return bootFail(); }
  if (!admin) { try { sessionStorage.setItem('ym_msg', 'Bu hesap yönetici hesabı değil.'); } catch (e) {} await fbAuth.signOut(); return showLogin('Bu hesap yönetici hesabı değil.'); }
  $('boot').hidden = $('login').hidden = true; $('app').hidden = false; start();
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
  COLS.forEach(listen);
  rtdb.ref(dbPath('chats')).on('value', s => { _chats = s.val() || {}; draw(); }, () => {});
  rtdb.ref('.info/connected').on('value', s => { clearTimeout(start.t); start.t = setTimeout(() => { $('offline').hidden = s.val() !== false; }, s.val() ? 0 : 4000); });
  try { if (!localStorage.getItem('ym_chat0')) localStorage.setItem('ym_chat0', new Date().toISOString()); } catch (e) {}
  draw();
}
const _on = {};
function listen(c) {
  if (_on[c]) return; _on[c] = true;
  rtdb.ref(dbPath(c)).on('value', s => {
    DB[c] = Object.assign({}, s.val() || {}); BASE[c] = clone(DB[c]); _got[c] = true; draw(); if (c === 'jobs') fromHash();
  }, e => { _on[c] = false; toast('Veriler okunamadı: ' + e.message, 'error'); });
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
  const o = { el, live, set(t, s, b, f) { const y = el.children[1].scrollTop; el.querySelector('.tt b').textContent = t; el.querySelector('.tt small').textContent = s || ''; setH(el.children[1], b); el.children[2].hidden = !f; if (el.children[2]._h !== f) { el.children[2].innerHTML = f || ''; el.children[2]._h = f; } el.children[1].scrollTop = y; } };
  el.addEventListener('input', () => { o.dirty = true; });
  o.set(title, sub, body, foot); $('sheets').appendChild(el); _sh.push(o); 
  history.pushState({ ym: _sh.length }, ''); return o;
}
// Çift dokunuş iki pencereyi birden kapatmasın
function back() { const t = Date.now(); if (t - (back.t || 0) < 400) return; back.t = t; history.back(); }
const topSheet = () => _sh[_sh.length - 1];
// Kayıt bitince yalnız kendi penceresini kapatır (bu arada kapatıldıysa bir şey yapmaz)
function leave(o) { if (!_sh.includes(o)) return; o.form = false; if (topSheet() === o) history.back(); else { _sh.splice(_sh.indexOf(o), 1); o.el.remove(); } }
function popSheet() { const o = _sh.pop(); if (o) { if (o.el.contains(document.activeElement)) document.activeElement.blur(); o.el.remove(); } draw(); }
window.addEventListener('popstate', () => {
  // Önce en üstteki kapanır: soru → 3D → pencere
  const again = () => { if (_sh.length) history.pushState({ ym: _sh.length }, ''); };
  if (!$('ask').hidden) { $('ask')._no(); return again(); }
  if (document.querySelector('.v3d')) { Viewer3D.close(); return again(); }
  const o = topSheet();
  if (o && o.form && o.dirty) { again(); ask('Kaydetmeden çıkılsın mı?', 'Girdiğiniz bilgiler silinir.', 'Çık', { danger: true }).then(v => { if (v) leave(o); }); return; }
  if (o) popSheet();
});
function ask(title, text, yes, opt) {
  opt = opt || {};
  return new Promise(res => {
    const a = $('ask'), done = v => { if (a.contains(document.activeElement)) document.activeElement.blur(); a.hidden = true; a.innerHTML = ''; res(v); };
    a.innerHTML = `<div role="alertdialog"><b>${escHtml(title)}</b>${text ? `<p>${escHtml(text)}</p>` : ''}${opt.input ? `<label class="f">${escHtml(opt.input)}<textarea id="ask-in">${escHtml(opt.value || '')}</textarea></label><p id="ask-er" style="color:var(--bad);margin:-6px 0 8px" hidden>Bu alan boş bırakılamaz.</p>` : ''}<div class="acts"><button class="b" id="ask-no">Vazgeç</button><button class="b ${opt.danger ? 'd' : 'p'}" id="ask-ok">${escHtml(yes || 'Tamam')}</button></div></div>`;
    $('toast').style.display = 'none'; a.hidden = false; a._no = () => done(opt.input ? null : false);
    $('ask-no').onclick = a._no; a.onclick = e => { if (e.target === a) a._no(); };
    $('ask-ok').onclick = () => { if (!opt.input) return done(true); const v = $('ask-in').value.trim(); if (!v && opt.required) { $('ask-er').hidden = false; return; } done(v); };
    if (opt.input) $('ask-in').focus();
  });
}

// ── Çizim ──
let tab = 'ozet', jf = 'all', jq = '', jdr = '', jtk = '', jn = 40, hq = '', _dt = null;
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
  if (!_got.jobs || !_got.doctors) setH($('view'), '<div class="sk"></div>'.repeat(5));
  else if (typing && $('v-list')) setList();
  else setH($('view'), ({ ozet: vOzet, isler: vIsler, onay: vOnay, hekim: vHekim })[tab](A));
  if (tab === 'ozet') drawMobChart();
  const t = topSheet();
  if (t && t.chat) t.chat(t);
  else if (t && t.live && !(a && t.el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) t.live(t);
}
function badge(id, n) { const e = $(id); e.hidden = !n; e.textContent = n > 99 ? '99+' : n; }
function go(t, f) { tab = t; if (f) { jf = f; jq = ''; jdr = ''; jtk = ''; } jn = 40; if (document.activeElement) document.activeElement.blur(); drawNow(); $('view').scrollTop = 0; }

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
// Arama: yazılan her kelime işin herhangi bir bilgisinde geçmeli (hasta, hekim, iş, teknisyen, renk, makine, not, iş no)
const _hay = new WeakMap();
const hay = j => { let h = _hay.get(j); if (!h) { h = trl([j.patient, j.drName, j.type, j.techName, j.toothColor, (j.mill || {}).machine, j.note, j.id].filter(Boolean).join(' | ')); _hay.set(j, h); } return h; };
const hits = (h, q) => trl(q).split(/\s+/).filter(Boolean).every(w => h.includes(w));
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
  const mach = ac.filter(j => j.status === 'Üretimde' && j.mill && (j.mill.state === 'machine' || j.mill.state === 'sinter')).sort((a, b) => (a.mill.sinterAt || a.mill.startedAt || 0) - (b.mill.sinterAt || b.mill.startedAt || 0)), late = ac.filter(isLate), dn = ac.filter(j => j.dateout === t);
  const undel = live().filter(FIL.undel[1]);
  return `<div class="k4">
    <button class="kp now" onclick="go('isler','all')"><b>${ac.length}</b><span>Devam eden iş</span></button>
    <button class="kp ${A.n ? 'bad' : ''}" onclick="go('onay')"><b>${A.n}</b><span>Onayınızı bekleyen</span></button>
    <button class="kp ${late.length ? 'bad' : ''}" onclick="go('isler','late')"><b>${late.length}</b><span>Geciken</span></button>
    <button class="kp" onclick="go('isler','today')"><b>${dn.length}</b><span>Bugün teslim</span></button></div>
  <h2>Teslim takvimi</h2><div class="cal">${[0, 1, 2, 3, 4, 5, 6].map(n => { const g = dayAdd(n), c = ac.filter(j => j.dateout === g).length; return `<button class="${c ? '' : 'nil'} ${n ? '' : 'now'}" onclick="${ol('due', g)}"><span>${n ? new Date(g + 'T12:00').toLocaleDateString('tr-TR', { weekday: 'short' }) : 'Bugün'}</span><b>${c}</b><small>${dmy(g).slice(0, 5)}</small></button>`; }).join('')}</div>
  <h2>İşler hangi aşamada?</h2><div class="box flow">${STAGES.slice(0, 5).map(s => `<button onclick="${s === 'Tamamlama Onayı' ? "go('onay')" : `go('isler','${s}')`}"><b>${cnt(s)}</b><span>${STAGE_TXT[s] || s}</span></button>`).join('')}</div>
  <h2>Sinterde <em>${mach.length}</em></h2>${mach.length ? mach.slice(0, 3).map(card).join('') + (mach.length > 3 ? `<button class="b w" onclick="${ol('sin')}">Sinterdeki ${mach.length} işin hepsi</button>` : '') : '<div class="box" style="color:var(--mut)">Şu an sinterde iş yok.</div>'}
  ${incomeHtml()}
  ${teamHtml(ac)}
  <h2>Hesap <button class="b s t" style="margin-left:auto" onclick="toggleMoney()">${hidden() ? 'Tutarları göster' : 'Tutarları gizle'}</button></h2>
  <div class="box"><button class="row" onclick="go('hekim')"><span>Açık alacak</span><b>${sums(bal)}</b></button><button class="row" onclick="${ol('mon', ym)}"><span>Bu ay biten</span><b>${mon.length} iş</b></button><button class="row" onclick="openReport()"><span>Bu ay iş tutarı</span><b>${sums(rev)}</b></button><button class="row" onclick="openPays()"><span>Bu ay tahsil edilen</span><b>${sums(cSum(payArr().filter(p => String(p.date || '').startsWith(ym)).map(p => [p.currency, Number(p.amount) || 0])))}</b></button>
  <button class="row" onclick="go('isler','undel')"><span>Biten, teslim edilmeyen (14 gün)</span><b>${undel.length} iş</b></button></div>
  <h2>Son gelen işler</h2>${ac.sort(newest).slice(0, 5).map(card).join('') || empty('Devam eden iş yok')}${ac.length > 5 ? `<button class="b w" onclick="go('isler','all')">Devam eden ${ac.length} işin hepsi</button>` : ''}`;
}
async function toggleMoney() {
  const v = !hidden(); DB.settings = Object.assign({}, DB.settings, { moneyHidden: v }); drawNow();
  rtdb.ref(dbPath('settings/moneyHidden')).set(v).catch(e => toast('Kaydedilemedi: ' + e.message, 'error'));
}

// ── Bilgiye ulaşma: her sayı kendi iş listesini açar ──
const amt = j => (Number(j.price) || 0) * qtyOf(j);
const dayAdd = n => { const d = new Date(); return localDateOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const cSum = A => A.reduce((o, [c, v]) => { o[c || 'TRY'] = (o[c || 'TRY'] || 0) + v; return o; }, {});
const jSum = L => cSum(L.map(j => [j.currency, amt(j)]));
const units = L => L.reduce((n, j) => n + qtyOf(j), 0);
const ol = (...a) => escHtml(`openList(${JSON.stringify(a).slice(1, -1)})`);
const isSin = j => j.status === 'Üretimde' && j.mill && (j.mill.state === 'machine' || j.mill.state === 'sinter');
const sinAt = j => j.mill.sinterAt || j.mill.startedAt || 0;
const isDone = j => j.status === 'Tamamlandı';
const monTxt = ym => new Date(ym + '-15T12:00').toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
const byDone = (a, b) => doneKey(b).localeCompare(doneKey(a));
const inArr = (j, a, b) => { const d = jobArrivalDate(j); return !!d && d >= a && d <= b; };
// ad: (…bilgi) → [başlık, süzgeç, sıralama]
const LISTS = {
  due: g => [g === today() ? 'Bugün teslim' : dmy(g) + ' teslim', j => !isDone(j) && j.dateout === g, newest],
  sin: () => ['Sinterdeki işler', isSin, (a, b) => sinAt(a) - sinAt(b)],
  inc: (a, b, t, dr, ty) => [t + ' gelen işler', j => inArr(j, a, b) && (!dr || String(j.drId) === dr) && (!ty || icType(j.type) === ty), newest, [dr && (DB.doctors[dr] || {}).name, ty && ty.toLocaleUpperCase('tr-TR')].filter(Boolean).join(', ')],
  nop: (a, b, t) => ['Fiyatı girilmemiş işler', j => !amt(j) && inArr(j, a, b), newest, t],
  mon: ym => [monTxt(ym) + ' biten işler', j => isDone(j) && getJobIncomeDate(j).startsWith(ym), byDone],
  type: (ym, t) => [t, j => isDone(j) && getJobIncomeDate(j).startsWith(ym) && trl(j.type || 'Belirsiz') === trl(t), byDone, monTxt(ym) + ' biten'],
  dr: (id, ym) => [(DB.doctors[id] || {}).name || 'Hekim', j => Number(j.drId) === id && isDone(j) && (!ym || getJobIncomeDate(j).startsWith(ym)), byDone, ym ? monTxt(ym) + ' biten' : 'Biten işlerin hepsi'],
  drOpen: id => [(DB.doctors[id] || {}).name || 'Hekim', j => Number(j.drId) === id && isDone(j) && !j.closureId, byDone, 'Açık dönemdeki işler'],
  tk: (id, ym) => [(techArr().find(t => Number(t.id) === id) || {}).name || 'Teknisyen', j => Number(j.techId) === id && isDone(j) && getJobIncomeDate(j).startsWith(ym), byDone, monTxt(ym) + ' biten'],
  tkLate: id => [(techArr().find(t => Number(t.id) === id) || {}).name || 'Teknisyen', j => Number(j.techId) === id && isLate(j), (a, b) => String(a.dateout).localeCompare(String(b.dateout)), 'Geciken işleri']
};
function openList(kind, ...a) { const o = sheet('', '', '', '', listSheet); o.lk = [kind, a]; o.q = ''; o.n = 40; listSheet(o); }
function listSheet(o) {
  const [t, f, srt, sub] = LISTS[o.lk[0]](...o.lk[1]), L = live().filter(f).sort(srt); o.L = L; const z = L.filter(j => !amt(j)).length;
  o.set(t, sub || '', L.length ? `<div class="sum"><div><b>${L.length}</b><span>iş</span></div><div><b>${units(L)}</b><span>üye</span></div>${o.lk[0] === 'nop' ? '' : `<div class="w"><b>${sums(jSum(L))}</b><span>tutar${z ? `, ${z} işin fiyatı yok` : ''}</span></div>`}</div>
    ${L.length > 8 ? `<div class="srch"><input type="search" enterkeyhint="search" onkeydown="if(event.key==='Enter')this.blur()" placeholder="Bu listede ara" value="${escHtml(o.q)}" oninput="lsq(this.value)" aria-label="Bu listede ara"></div>` : ''}<div class="ls">${lsRows(o)}</div>` : empty('Bu listede iş yok'));
}
function lsRows(o) {
  const L = o.q ? o.L.filter(j => hits(hay(j), o.q)) : o.L, c = o.lk[0] === 'nop' ? j => actCard(j, `${qtyOf(j)} üye, ${escHtml(stage(j)[1])}`, `<button class="b p" onclick="priceEdit(${Number(j.id)})">Fiyat gir</button>`) : card;
  return L.length ? L.slice(0, o.n).map(c).join('') + (L.length > o.n ? `<button class="b w" onclick="lsMore()">Daha fazla göster (${L.length - o.n})</button>` : '') : empty('Sonuç bulunamadı');
}
function lsDraw(o) { o.el.querySelector('.ls').innerHTML = lsRows(o); o.el.children[1]._h = null; }
function lsq(v) { const o = topSheet(); o.q = v.trim(); o.n = 40; lsDraw(o); }
function lsMore() { const o = topSheet(); o.n += 60; lsDraw(o); }
function priceEdit(id) { openEdit(id, 'jobs'); const e = $('e-pr'); if (e) { e.focus(); e.select(); e.scrollIntoView({ block: 'center' }); } }

// Gelen işler ve ciro: Yönetim Sistemi → Genel Bakış ile aynı hesap (işin geldiği gün, bitmemişler dahil)
function incomeHtml() {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth(), D = d => localDateOf(new Date(y, m, d)), Q = monthQuarters(y, m), cq = Q.findIndex(q => n.getDate() <= q[1]), mon = n.toLocaleDateString('tr-TR', { month: 'long' });
  const A = live(), box = (l, sub, a, b, c) => { const L = A.filter(j => inArr(j, a, b)), z = L.filter(j => !amt(j)).length, t = c ? l + ' (' + sub + ')' : l; return `<div class="inc ${c || ''}"><button onclick="${ol('inc', a, b, t)}"><span>${l}<small>${sub}</small></span><b>${sums(jSum(L))}</b><span>${L.length} iş, ${units(L)} üye</span></button>${z ? `<button class="z" onclick="${ol('nop', a, b, t)}">${z} iş fiyatsız</button>` : ''}</div>`; };
  const t = today(), f = D(n.getDate() - 14);
  return `<h2>Gelen işler ve ciro</h2><div class="ich" id="inc-chart"></div><div class="k4">${box('Bugün', dmy(t).slice(0, 5), t, t)}${box('Bu hafta', `${Q[cq][0]}–${Q[cq][1]} ${mon}`, D(Q[cq][0]), D(Q[cq][1]))}${box('Son 15 gün', `${dmy(f).slice(0, 5)}–${dmy(t).slice(0, 5)}`, f, t)}${box('Bu ay', mon, D(1), D(Q[3][1]))}</div>
    <details class="more" ${_wk ? 'open' : ''} ontoggle="_wk=this.open"><summary>${mon} ayı hafta hafta</summary><div class="k4">${Q.slice(0, cq + 1).map((q, i) => box(`${i + 1}. hafta`, `${q[0]}–${q[1]} ${mon}`, D(q[0]), D(q[1]), i === cq ? 'on' : 'pw')).join('')}</div></details>`;
}
let _wk = false;
// Döviz kuru: Yönetim Sistemi → Ayarlar → Döviz Kuru ile aynı kayıt
function incomeRates() {
  const r = fxRates(), i = (id, l, v, p) => `<label class="f">${l}<input id="${id}" inputmode="decimal" autocomplete="off" placeholder="${p}" value="${v ? String(v).replace('.', ',') : ''}"></label>`;
  const o = sheet('Döviz kuru', 'Günlük ciro grafiği için', `<div class="g2">${i('fx-eur', '1 Euro kaç TL?', r.EUR, 'örn. 52,40')}${i('fx-usd', '1 Dolar kaç TL?', r.USD, 'örn. 45,10')}</div><div style="color:var(--mut)">Euro ve dolarlı işler bu kurla TL'ye çevrilip grafiğe eklenir. Hekimlerin borcunu ve iş fiyatlarını değiştirmez.</div><button class="b w" style="margin-top:14px" onclick="autoRates(this)">${(DB.settings || {}).fxAuto === false ? 'Her gün kendiliğinden güncellensin' : 'Güncel kuru şimdi al'}</button><div style="color:var(--mut);font-size:13px;margin-top:8px">${(DB.settings || {}).fxAuto === false ? 'Otomatik güncelleme kapalı.' : 'Kur her gün kendiliğinden güncellenir. Elle yazarsanız otomatik güncelleme kapanır.'} Kaynak: <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a></div>`, `<button class="b" onclick="back()">Vazgeç</button><button class="b p" onclick="saveRates()">Kaydet</button>`); o.form = true;
}
async function autoRates(b) {
  const me = topSheet(); b.disabled = true; b.textContent = 'Kur alınıyor…'; const h = incomeHost(); await h.save({ fxAuto: null }); const ok = await incomeFxAuto(h, true);
  if (ok) { leave(me); toast('Kur güncellendi', 'success'); } else { b.disabled = false; b.textContent = 'Tekrar dene'; toast('Kur şu an alınamadı', 'error'); }
}
async function saveRates() {
  const me = topSheet(), e = parseRate($('fx-eur').value), u = parseRate($('fx-usd').value); if (e === null || u === null) return toast((e === null ? 'Euro' : 'Dolar') + ' kurunu 52,40 gibi yazın', 'error');
  try { await rtdb.ref(dbPath('settings')).update(Object.assign({ eurRate: e || null, usdRate: u || null, fxAt: Date.now() }, e !== fxRates().EUR || u !== fxRates().USD ? { fxAuto: false } : {})); } catch (x) { return toast('Kaydedilemedi: ' + x.message, 'error'); }
  DB.settings = Object.assign({}, DB.settings, { eurRate: e, usdRate: u }); leave(me); drawNow(); toast('Döviz kuru kaydedildi', 'success');
}
function incomeHost() {
  const D = {}; list(DB.doctors).forEach(d => { D[d.id] = d.name || ''; });
  return { el: $('inc-chart'), ready: !!_got.settings, jobs: live(), pays: payArr(), doctors: D, hide: hidden(), fmt: (v, c) => m$(v, c), open: (a, b, t, f) => openList('inc', a, b, t, f && f.dr || '', f && f.ty || ''), settings: DB.settings || {}, rates: fxRates(), msg: toast,
    save: async f => { try { await rtdb.ref(dbPath('settings')).update(f); DB.settings = Object.assign({}, DB.settings, f); } catch (e) { toast('Kaydedilemedi: ' + e.message, 'error'); } } };
}
function drawMobChart() { drawIncome(); }

// ── Teknisyenler ──
const techRows = ac => techArr().map(t => { const L = ac.filter(j => Number(j.techId) === Number(t.id)); return { t, n: L.length, u: units(L), late: L.filter(isLate).length }; }).sort((a, b) => b.n - a.n || String(a.t.name).localeCompare(String(b.t.name), 'tr'));
const techRow = x => `<button class="row" onclick="openTech(${Number(x.t.id)})"><span style="flex:1">${escHtml(x.t.name || '—')}${x.t.type === 'dis' ? ' (dış)' : ''}${x.late ? ` <i class="lt">${x.late} geciken</i>` : ''}</span><b>${x.n} iş</b></button>`;
function teamHtml(ac) { const R = techRows(ac), B = R.filter(x => x.n).slice(0, 5); return R.length ? `<h2>Kimde kaç iş var?</h2><div class="box">${B.map(techRow).join('')}<button class="row" onclick="openTechs()"><span style="flex:1">Bütün teknisyenler</span><b>${R.length}</b></button></div>` : ''; }
function openTechs() { const f = o => o.set('Teknisyenler', 'Üzerindeki devam eden işler', techArr().length ? `<div class="box">${techRows(active()).map(techRow).join('')}</div>` : empty('Kayıtlı teknisyen yok')); f(sheet('Teknisyenler', '', '', '', f)); }
function openTech(id) { const f = o => techSheet(o, id); f(sheet('', '', '', '', f)); }
function techSheet(o, id) {
  const t = techArr().find(x => Number(x.id) === id); if (!t) return o.set('Teknisyen bulunamadı', '', empty('Kayıt artık yok'));
  const A = live().filter(j => Number(j.techId) === id), ac = A.filter(j => !isDone(j)).sort((a, b) => String(a.dateout || '9').localeCompare(String(b.dateout || '9')) || newest(a, b)), late = ac.filter(isLate), ph = phone(t.phone);
  o.set(t.name || '—', [t.spec, t.type === 'dis' ? 'dış teknisyen' : ''].filter(Boolean).join(', '), `<div class="k4"><div class="kp now"><b>${ac.length}</b><span>Devam eden, ${units(ac)} üye</span></div><button class="kp ${late.length ? 'bad' : ''}" onclick="${ol('tkLate', id)}"><b>${late.length}</b><span>Geciken</span></button></div>
    <div class="acts">${contact(ph)}<button class="b" onclick="openChat('tech_${id}')">💬 Yazış</button></div>
    <h2>Bitirdiği işler</h2><div class="box">${lastMonths(4).map(ym => { const L = A.filter(j => isDone(j) && getJobIncomeDate(j).startsWith(ym)); return `<button class="row" onclick="${ol('tk', id, ym)}"><span style="flex:1">${monTxt(ym)}</span><b>${L.length} iş, ${units(L)} üye</b></button>`; }).join('')}</div>
    <h2>Üzerindeki işler <em>${ac.length}</em></h2>${ac.map(card).join('') || '<div class="box" style="color:var(--mut)">Devam eden işi yok.</div>'}`);
}
const lastMonths = n => { const d = new Date(); return Array.from({ length: n }, (_, i) => localDateOf(new Date(d.getFullYear(), d.getMonth() - i, 15)).slice(0, 7)); };
const contact = ph => ph ? `<a class="b" href="tel:+${ph}">📞 Ara</a><a class="b" href="https://wa.me/${ph}" target="_blank" rel="noopener">WhatsApp</a>` : '';

// ── Her yerde ara: iş, hekim, teknisyen, hekim siparişi ──
function openSearch() { const o = sheet('Ara', '', `<div class="srch"><input type="search" id="s-in" enterkeyhint="search" autocomplete="off" onkeydown="if(event.key==='Enter')this.blur()" placeholder="Hasta, hekim, teknisyen, iş no…" oninput="srch()" aria-label="Her yerde ara"></div><div id="s-res"></div>`, '', srch); o.srch = 1; srch(); $('s-in').focus(); }
let _sn = 30;
function srch(more) {
  const e = $('s-res'); if (!e) return; const q = $('s-in').value.trim(); _sn = more === 1 ? _sn + 40 : typeof more === 'object' ? _sn : 30; let h = '';
  if (!q) { const R = recent().map(i => DB.jobs[i]).filter(j => j && !j.deleted); h = R.length ? `<h2>Son açtıklarınız</h2>${R.map(card).join('')}` : empty('Aramaya başlayın', 'Hasta adı, hekim, teknisyen, iş türü, renk, telefon ya da iş numarası yazın. İki kelime birlikte de olur: "ayşe zirkon".'); }
  else {
    const b = balances(), tel = q.replace(/\D/g, ''), T = x => (tel.length > 3 && phone(x.phone).includes(tel.replace(/^0/, ''))) || hits(trl([x.name, x.email].filter(Boolean).join(' ')), q);
    const D = drArr().filter(d => !d.deleted && T(d)).slice(0, 8), K = techArr().filter(T).slice(0, 6), J = live().filter(j => hits(hay(j), q)).sort(newest);
    const W = pendingArr().filter(p => p.status !== 'Reddedildi').concat(approvals().sub).filter(s => hits(trl([s.patient, s.drName || s.doctorName, s.type || subType(s)].join(' ')), q)).slice(0, 6);
    h = (D.length ? `<h2>Hekimler <em>${D.length}</em></h2><div class="box">${D.map(d => `<button class="row" onclick="openDoctor(${Number(d.id)})"><span style="flex:1">${escHtml(d.name)}</span><b>${sums(b[d.id] || {})}</b></button>`).join('')}</div>` : '')
      + (K.length ? `<h2>Teknisyenler <em>${K.length}</em></h2><div class="box">${K.map(t => techRow({ t, n: active().filter(j => Number(j.techId) === Number(t.id)).length, late: 0 })).join('')}</div>` : '')
      + (W.length ? `<h2>Onay bekleyen <em>${W.length}</em></h2>${W.map(s => `<button class="jc" onclick="toOnay()"><div class="l1"><b>${escHtml(s.patient || 'İsimsiz')}</b><span class="st warn">Onaylara git</span></div><div class="l2">${escHtml(s.drName || s.doctorName || '—')}</div></button>`).join('')}` : '')
      + (J.length ? `<h2>İşler <em>${J.length}</em></h2>${J.slice(0, _sn).map(card).join('')}${J.length > _sn ? `<button class="b w" onclick="srch(1)">Daha fazla göster (${J.length - _sn})</button>` : ''}` : '');
    if (!h) h = empty('Sonuç bulunamadı', 'Kelimeyi kısaltarak deneyin.');
  }
  if (e._h !== h) { e.innerHTML = h; e._h = h; }
}
function toOnay() { const n = _sh.length; go('onay'); if (n) { while (_sh.length) popSheet(); history.go(-n); } }
const recent = () => { try { return JSON.parse(localStorage.getItem('ym_recent') || '[]').slice(0, 8); } catch (e) { return []; } };
function remember(id) { try { localStorage.setItem('ym_recent', JSON.stringify([id].concat(recent().filter(x => x !== id)).slice(0, 8))); } catch (e) {} }

// ── Tahsilatlar (ay ay, bütün hekimler) ──
let pm = '';
function openPays(ym) { pm = ym || today().slice(0, 7); paysSheet(sheet('Tahsilatlar', '', '', '', paysSheet)); }
function payMonth(n) { const [y, m] = pm.split('-').map(Number); pm = localDateOf(new Date(y, m - 1 + n, 15)).slice(0, 7); const o = topSheet(); paysSheet(o); o.el.children[1].scrollTop = 0; }
const payRow = (p, l) => { const c = !!p.closureId; return `<${c ? 'div' : `button onclick="openPay(${Number(p.drId)},${Number(p.id)})"`} class="row"><span style="flex:1">${l}</span><b>${m$(p.amount, p.currency)}</b></${c ? 'div' : 'button'}>`; };
function paysSheet(o) {
  const P = payArr().filter(p => String(p.date || '').startsWith(pm)).sort((a, b) => String(b.date).localeCompare(String(a.date)) || newest(a, b));
  o.set('Tahsilatlar', '', `<div class="mon"><button class="b" onclick="payMonth(-1)" aria-label="Önceki ay">‹</button><b>${monTxt(pm)}</b><button class="b" onclick="payMonth(1)" aria-label="Sonraki ay" ${pm >= today().slice(0, 7) ? 'disabled' : ''}>›</button></div>
    ${P.length ? `<div class="sum"><div><b>${P.length}</b><span>tahsilat</span></div><div class="w"><b>${sums(cSum(P.map(p => [p.currency, Number(p.amount) || 0])))}</b><span>toplam</span></div></div><div class="box">${P.map(p => payRow(p, `${escHtml((DB.doctors[p.drId] || {}).name || p.drName || '—')}<small class="sm">${dmy(p.date)}${p.collectorName ? ', ' + escHtml(p.collectorName) : ''}${p.note ? ', ' + escHtml(p.note) : ''}</small>`)).join('')}</div>` : empty('Bu ay tahsilat yok')}`);
}

// ── İşler ──
const FIL = {
  all: ['Tümü', j => j.status !== 'Tamamlandı'], late: ['Geciken', isLate], today: ['Bugün', j => j.status !== 'Tamamlandı' && j.dateout === today()],
  week: ['7 gün içinde', j => j.status !== 'Tamamlandı' && j.dateout >= today() && j.dateout <= dayAdd(6)],
  free: ['Atanmamış', j => j.status !== 'Tamamlandı' && !j.techId && j.designSource !== 'doctor'],
  'Bekliyor': ['Bekliyor', j => (j.status || 'Bekliyor') === 'Bekliyor'], 'Tasarımda': ['Tasarımda', j => j.status === 'Tasarımda'], 'Üretimde': ['Üretimde', j => j.status === 'Üretimde'], 'Makyajda': ['Makyajda', j => j.status === 'Makyajda'],
  undel: ['Teslim edilmedi', j => j.status === 'Tamamlandı' && !j.deliveredAt && getJobIncomeDate(j) >= localDateOf(new Date(Date.now() - 14 * 864e5))],
  nop: ['Fiyatsız', j => j.status !== 'Tamamlandı' && !amt(j)],
  done: ['Bitenler', j => j.status === 'Tamamlandı']
};
const doneKey = j => String(j.completionApprovedAt || j.completedAt || j.statusUpdatedAt || '');
function vIsler() {
  const L = live(), drs = [...new Map(L.filter(FIL[jf][0] === 'Teslim edilmedi' || jf === 'done' ? FIL[jf][1] : FIL.all[1]).map(j => [String(j.drId), j.drName || '—']))].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  if (jdr && !drs.some(d => d[0] === jdr)) jdr = '';
  const tks = [...new Map(L.filter(FIL[jf][0] === 'Teslim edilmedi' || jf === 'done' ? FIL[jf][1] : FIL.all[1]).filter(j => j.techId).map(j => [String(j.techId), j.techName || '—']))].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  if (jtk && !tks.some(d => d[0] === jtk)) jtk = '';
  const C = L.filter(j => (!jdr || String(j.drId) === jdr) && (!jtk || String(j.techId || '') === jtk)), op = (A, v) => A.map(d => `<option value="${escHtml(d[0])}" ${d[0] === v ? 'selected' : ''}>${escHtml(d[1])}</option>`).join('');
  return `<div class="srch"><input type="search" enterkeyhint="search" onkeydown="if(event.key==='Enter')this.blur()" placeholder="Hasta, hekim, iş türü, teknisyen, renk…" value="${escHtml(jq)}" oninput="jq=this.value;jn=40;setList()" aria-label="Ara"></div>
  <div class="chips">${Object.entries(FIL).map(([k, f]) => `<button class="chip ${jf === k ? 'on' : ''}" onclick="jf='${k}';jn=40;drawNow()">${f[0]}<b>${C.filter(f[1]).length}</b></button>`).join('')}</div>
  <div class="g2" style="margin-bottom:10px"><select onchange="jdr=this.value;jn=40;this.blur();drawNow()" aria-label="Hekime göre süz"><option value="">Tüm hekimler</option>${op(drs, jdr)}</select><select onchange="jtk=this.value;jn=40;this.blur();drawNow()" aria-label="Teknisyene göre süz"><option value="">Tüm teknisyenler</option>${op(tks, jtk)}</select></div>
  <div id="v-list">${jobsList()}</div>`;
}
function jobsList() {
  const q = trl(jq.trim());
  let L = live().filter(q ? () => true : FIL[jf][1]);   // arama yazınca bitenler dahil tüm işlerde arar
  if (jdr) L = L.filter(j => String(j.drId) === jdr);
  if (jtk) L = L.filter(j => String(j.techId || '') === jtk);
  if (q) L = L.filter(j => hits(hay(j), q));
  L.sort((jf === 'done' || jf === 'undel') && !q ? (a, b) => doneKey(b).localeCompare(doneKey(a)) : newest);
  if (!L.length) return empty(q ? 'Sonuç bulunamadı' : 'Bu listede iş yok', q ? 'Kelimeyi kısaltarak deneyin.' : '');
  return (q ? `<p style="color:var(--mut);margin:0 2px 8px">${L.length} sonuç, bitenler dahil</p>` : '') + L.slice(0, jn).map(jf === 'undel' && !q ? j => actCard(j, '', `<button class="b p" onclick="deliver(${Number(j.id)})">🚚 Teslim edildi</button>`) : card).join('') + (L.length > jn ? `<button class="b w" onclick="jn+=60;setList()">Daha fazla göster (${L.length - jn})</button>` : '');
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
  o.miss = J.filter(missedInfo).sort((a, b) => String(a.missed.at).localeCompare(String(b.missed.at)));
  o.n = o.miss.length + o.cancel.length + o.sub.length + o.pend.length + o.design.length + o.fin.length + o.del.length; return o;
}
const subType = s => s.jobType || list(s.jobTypes).map(t => t.type).filter(Boolean).join(' + ') || 'İş türü yazılmamış';
const actCard = (j, extra, b) => `<div class="jc"><div onclick="openJob(${Number(j.id)})"><div class="l1"><b>${escHtml(j.patient || 'İsimsiz')}</b>${due(j)}</div><div class="l2">${escHtml(j.drName || '—')}, ${escHtml(j.type || '')}</div>${extra ? `<div class="l2">${extra}</div>` : ''}</div><div class="acts">${b}</div></div>`;
function vOnay(A) {
  if (!A.n) return empty('Bekleyen onay yok 🎉', 'Yeni sipariş, tasarım ya da teslim gelince burada görünür.');
  const sec = (t, l, f) => l.length ? `<h2>${t} <em>${l.length}</em></h2>${l.map(f).join('')}` : '';
  const jc = actCard;
  return sec('⚠️ Onayı eksik teslimler', A.miss, j => { const m = missedInfo(j); return jc(j, `<span style="color:var(--bad,#B83A32);font-weight:700">İş ${escHtml(m.from)}</span>, ${dayOf(m.at)} teslim edildi. Şimdi ${{ design: 'tasarımcıda' + (j.techName ? ': ' + escHtml(j.techName) : ''), mill: 'kazımada', admin: 'sizde' }[m.stage]}`, `<button class="b" onclick="missClose(${Number(j.id)})">Tüm eksikleri tamamla</button>${m.stage === 'admin' ? `<button class="b p" onclick="missOk(${Number(j.id)})">Onayla</button>` : ''}`); })
    + sec('❗ İptal talebi', A.cancel, s => `<div class="jc"><div class="l1"><b>${escHtml(s.patient || 'İsimsiz')}</b></div><div class="l2">${escHtml(s.doctorName || '')}, ${escHtml(subType(s))}</div><div class="l2">Sebep: ${escHtml(s.cancelRequestReason || 'yazılmamış')}</div><div class="acts"><button class="b" onclick="cancelNo(${Number(s.id)})">Reddet</button><button class="b d" onclick="cancelYes(${Number(s.id)})">İptali onayla</button></div></div>`)
    + sec('📨 Hekimden yeni sipariş', A.sub, s => `<div class="jc"><div class="l1"><b>${escHtml(s.patient || 'İsimsiz')}</b><span class="due">${s.dateout ? 'Teslim ' + dmy(s.dateout) : ''}</span></div><div class="l2">${escHtml(s.doctorName || '—')}</div><div class="l2">${escHtml(subType(s))}${list(s.teeth).length || (s.teeth || []).length ? ', ' + (s.teeth || []).length + ' diş' : ''}${s.color ? ', ' + escHtml(s.color) : ''}, ${list(s.files).length} dosya</div>${s.remakeOf ? '<div class="l3"><span class="st warn">🔁 Yeniden yapım</span></div>' : ''}<div class="acts"><button class="b d" style="flex:none" onclick="subDel(${Number(s.id)})">Sil</button><button class="b p" onclick="openOrder(${Number(s.id)})">İncele ve işe al</button></div></div>`)
    + sec('📥 Onay bekleyen iş', A.pend, p => `<div class="jc"><div class="l1"><b>${escHtml(p.patient || 'İsimsiz')}</b>${due(p)}</div><div class="l2">${escHtml(p.drName || '—')}</div><div class="l2">${escHtml(p.type || 'Belirsiz')} × ${qtyOf(p)}, ${m$((Number(p.price) || 0) * qtyOf(p), p.currency)}${p.techName ? ', 🔧 ' + escHtml(p.techName) : ''}</div><div class="acts"><button class="b d" onclick="pendNo(${Number(p.id)})">Reddet</button><button class="b" onclick="openEdit(${Number(p.id)},'pendingJobs')">Düzenle</button><button class="b p" onclick="pendYes(${Number(p.id)})">Onayla</button></div></div>`)
    + sec('🎨 Tasarım onayı', A.design, j => jc(j, '🔧 ' + escHtml(j.techName || '—'), `<button class="b" onclick="view3D(${Number(j.id)})">3D</button><button class="b" onclick="designNo(${Number(j.id)})">Revizyon</button><button class="b p" onclick="designYes(${Number(j.id)})">Onayla</button>`))
    + sec('✅ Tamamlama onayı', A.fin, j => jc(j, '', `<button class="b" onclick="finNo(${Number(j.id)})">Geri gönder</button><button class="b p" onclick="finYes(${Number(j.id)})">Onayla</button>`))
    + sec('🚚 Teslim onayı', A.del, j => jc(j, `${escHtml((j.deliveryRequest || {}).by || '')}, ${dayOf((j.deliveryRequest || {}).at)}`, `<button class="b" onclick="delNo(${Number(j.id)})">Reddet</button><button class="b p" onclick="delYes(${Number(j.id)})">Teslimi onayla</button>`));
}
function missOk(id) { const j = DB.jobs[id]; if (!missedInfo(j)) return; j.missed = Object.assign({}, j.missed, { wait: 'mill', adminAt: new Date().toISOString() }); did(saveDB(), 'Onaylandı, sıra kazımada'); }
async function missClose(id) {
  if (!missedInfo(DB.jobs[id]) || !await ask('Eksik onaylar tamamlansın mı?', `${DB.jobs[id].patient || 'Bu iş'} için kalan bütün onaylar sizin adınıza verilir.`, 'Tamamla')) return;
  const j = DB.jobs[id]; if (!missedInfo(j)) return; j.missed = Object.assign({}, j.missed, { doneAt: new Date().toISOString(), closedBy: 'Yönetici' }); delete j.missed.wait; did(saveDB(), 'Eksik onaylar tamamlandı');
}
async function subDel(id) {
  const s = DB.doctorSubmissions[id]; if (!s) return;
  if (!await ask('Hekim talebi silinsin mi?', `${s.patient || 'İsimsiz'}, ${s.doctorName || ''}\nTalep hekimin listesinden de kalkar, geri alınamaz.`, 'Sil', { danger: true })) return;
  const x = DB.doctorSubmissions[id]; if (!x) return; if (x.status === 'Aktarıldı') return toast('Bu talep bu arada işe alınmış, silinmedi', 'error');
  delete DB.doctorSubmissions[id]; did(saveDB(), 'Talep silindi');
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
function complete(j) { setJobStatusClean(j, 'Tamamlandı'); const t = new Date().toISOString(); j.completedAt = t; j.completionApprovedBy = 'admin'; j.completionApprovedAt = t; settleDelivery(j); }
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
function openJob(id) { const j = DB.jobs[id]; if (!j) return toast('İş bulunamadı', 'error'); const o = sheet('', '', '', '', s => { const x = DB.jobs[id]; if (!x || x.deleted) return s.set('İş silindi', '', empty('Bu iş artık listede yok')); jobSheet(s, x); }); remember(Number(id)); jobSheet(o, j); }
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
    <h2>Bilgiler</h2><div class="box">${DB.doctors[j.drId] ? `<button class="row" onclick="openDoctor(${Number(j.drId)})"><span>Hekim</span><b>${escHtml(j.drName || '—')}</b></button>` : ''}${r('Geldi', Number(j.id) > 1262304000000 ? dayOf(Number(j.id)) : '')}${r('İş', escHtml(j.type || 'Belirsiz'))}${r('Adet', String(qtyOf(j)))}${r('Dişler', escHtml(Object.values((j.orderForm || {}).teeth || {}).join(', ')))}${r('Renk', escHtml(j.toothColor || ''))}${r('Teslim tarihi', j.dateout ? dmy(j.dateout) : '')}${r('Tutar', m$((Number(j.price) || 0) * qtyOf(j), j.currency) + (qtyOf(j) !== 1 && !hidden() ? ` (${money(j.price, j.currency)} × ${qtyOf(j)})` : ''))}${r('Makine', escHtml([m.machine, m.disk].filter(Boolean).join(', ')))}${r('İmplant', escHtml([j.implantBrand, typeof j.implantParts === 'string' ? j.implantParts : ''].filter(Boolean).join(', ')))}${r('Tamamlandı', j.completedAt ? dmy(getJobIncomeDate(j)) : '')}${r('Teslim eden', j.deliveredAt ? escHtml(j.deliveredBy || '') : '')}${r('İş no', String(id))}${j.note ? `<div style="padding-top:9px;white-space:pre-wrap;overflow-wrap:anywhere">${escHtml(j.note)}</div>` : ''}</div>
    ${files(j, `view3D(${id})`)}
    ${history_(j)}${samePatient(j)}
    <div class="acts" style="margin-top:16px"><button class="b" onclick="openEdit(${id},'jobs')">✏️ Düzenle</button><button class="b" onclick="openChat('job_${id}')">💬 Yazış</button></div>
    ${ph ? `<div class="acts"><a class="b" href="tel:+${ph}">📞 Hekimi ara</a><a class="b" href="https://wa.me/${ph}" target="_blank" rel="noopener">WhatsApp</a></div>` : ''}
    <button class="b d w" style="margin-top:18px" onclick="delJ(${id})">İşi sil</button>`, act);
}
// İşin başından geçenler, eskiden yeniye
function history_(j) {
  const H = [], add = (at, t, x) => { const ms = typeof at === 'number' ? at : Date.parse(at || ''); if (ms) H.push([ms, t, x || '']); }, log = o => Object.values((o || {}).log || {}).filter(e => e && e.at);
  if (Number(j.id) > 1262304000000) add(Number(j.id), '📥 İş geldi');
  if (j.acceptedAt) add(j.acceptedAt, '🔧 Teknisyen kabul etti', j.techName); if (j.techDeclinedAt) add(j.techDeclinedAt, '⛔ Teknisyen reddetti', j.techDeclinedReason);
  add(j.designSubmittedAt, '🎨 Tasarım geldi'); add(j.designRevisionAt, '🔁 Revizyon istendi', j.designRevisionNote); add(j.designApprovedAt, '✓ Tasarım onaylandı');
  log(j.mill).forEach(e => add(e.at, '⚙️ ' + (e.a || 'Kazıma'), [e.machine, e.disk, e.note, e.by].filter(Boolean).join(', '))); log(j.finish).forEach(e => add(e.at, '💄 ' + (e.a || 'Makyaj'), [e.note, e.by].filter(Boolean).join(', ')));
  if (!log(j.mill).length && j.mill) { if (sinAt(j)) add(sinAt(j), '🔥 Kazındı, sintere girdi', j.mill.machine); add(j.mill.doneAt, '⚙️ Kazıma bitti', j.mill.doneBy); }
  if (!log(j.finish).length && j.finish) add(j.finish.doneAt, '💄 Makyaj bitti', j.finish.doneBy);
  add(j.submittedForApprovalAt, '📨 Onayınıza geldi'); add(j.completionApprovedAt || (String(j.completedAt || '').length > 10 ? j.completedAt : ''), '✅ Tamamlandı'); add(j.deliveredAt, '🚚 Teslim edildi', j.deliveredBy);
  list(j.corrections).forEach(c => add(c.at, '✏️ Bittikten sonra düzeltildi', hidden() ? '' : `${money(c.oldTotal, c.oldCurrency)} → ${money(c.newTotal, c.newCurrency)}`));
  H.sort((a, b) => a[0] - b[0]);
  return H.length ? `<h2>İşin geçmişi</h2><div class="box tl">${H.map(h => `<div><small>${dayOf(h[0])}</small><b>${escHtml(h[1])}</b>${h[2] ? `<span>${escHtml(h[2])}</span>` : ''}</div>`).join('')}</div>` : '';
}
function samePatient(j) {
  const p = trl(j.patient).trim(); if (!p) return ''; const L = live().filter(x => x.id !== j.id && Number(x.drId) === Number(j.drId) && trl(x.patient).trim() === p).sort(newest);
  return L.length ? `<h2>Bu hastanın diğer işleri <em>${L.length}</em></h2>${L.slice(0, 6).map(card).join('')}` : '';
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
  if (t && j.designSource !== 'doctor' && !list(j.files).length && !await ask('Tarama dosyası yok', 'Yine de teknisyene atansın mı?', 'Ata')) { el.value = j.techId || ''; return; }
  j = DB.jobs[id]; if (!j) return; applyTechAssignment(j, t, undefined, true); did(saveDB(), t ? `${t.name} atandı` : 'Atama kaldırıldı');
}
function deliver(id) { const j = DB.jobs[id]; if (!j) return; j.deliveredAt = new Date().toISOString(); j.deliveredBy = 'Yönetici'; delete j.deliveryRequest; did(saveDB(), 'Teslim edildi olarak kaydedildi'); }
async function undeliver(id) { if (!await ask('Teslim kaydı geri alınsın mı?', '', 'Geri al')) return; const j = DB.jobs[id]; if (!j) return; delete j.deliveredAt; delete j.deliveredBy; delete j.deliveryRequest; did(saveDB(), 'Teslim kaydı geri alındı'); }
async function delJ(id) {
  if (!await ask('İş silinsin mi?', 'Yönetim Sistemi → Silinenler bölümünden geri yükleyebilirsiniz.', 'Sil', { danger: true })) return;
  const j = DB.jobs[id]; if (!j) return; j.deleted = true; j.deletedAt = Date.now();
  const sid = j.sourceDoctorSubmissionId; if (sid && !submissionInUse(sid)) delete DB.doctorSubmissions[sid];
  const o = topSheet(); if (await saveDB()) { toast('İş silindi', 'success'); if (o) leave(o); }
}

// ── Düzenleme (iş ya da onay bekleyen) ──
const drOpts = v => drArr().filter(d => !d.deleted).map(d => `<option value="${Number(d.id)}" ${Number(d.id) === Number(v) ? 'selected' : ''}>${escHtml(d.name || '')}</option>`).join('');
const techOpts = v => '<option value="">Atanmamış</option>' + techArr().map(t => `<option value="${Number(t.id)}" ${Number(t.id) === Number(v) ? 'selected' : ''}>${escHtml(t.name || '')}</option>`).join('');
const curOpts = v => Object.keys(CUR).map(c => `<option ${c === (v || 'TRY') ? 'selected' : ''}>${c}</option>`).join('');
const inNum = v => String(Number(v) || 0).replace('.', ',');
function openEdit(id, col) {
  const j = DB[col][id]; if (!j) return;
  const o = sheet('Düzenle', j.patient || '', `<label class="f">Hekim<select id="e-dr">${DB.doctors[j.drId] ? '' : '<option value="">Hekim seçin</option>'}${drOpts(j.drId)}</select></label><label class="f">Hasta adı<input id="e-pt" value="${escHtml(j.patient || '')}"></label><label class="f">İş türü<input id="e-ty" list="e-types" value="${escHtml(j.type || '')}"><datalist id="e-types">${list((DB.doctors[j.drId] || {}).prices).filter(p => p.name).map(p => `<option value="${escHtml(p.name)}" data-p="${Number(p.price) > 0 ? escHtml(m$(p.price, p.currency)) : ''}">`).join('')}</datalist></label>
    <div class="g2"><label class="f">Adet (üye)<input id="e-qt" inputmode="numeric" value="${qtyOf(j)}"></label><label class="f">Renk<input id="e-co" value="${escHtml(j.toothColor || '')}"></label></div>
    <div class="g2"><label class="f">Birim fiyat<input id="e-pr" inputmode="decimal" value="${inNum(j.price)}"></label><label class="f">Para birimi<select id="e-cu">${curOpts(j.currency)}</select></label></div>
    <label class="f">Teslim tarihi<input id="e-du" type="date" value="${escHtml(j.dateout || '')}"></label>${col === 'pendingJobs' ? `<label class="f">Teknisyen<select id="e-te">${techOpts(j.techId)}</select></label>` : ''}
    <label class="f">Not<textarea id="e-no">${escHtml(j.note || '')}</textarea></label>`, `<button class="b" onclick="back()">Vazgeç</button><button class="b p" id="e-ok" onclick="saveEdit(${Number(id)},'${col}')">Kaydet</button>`); o.form = true;
}
async function saveEdit(id, col) {
  const me = topSheet(); let j = DB[col][id]; if (!j) return toast('Kayıt artık yok', 'error');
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
  if (await saveDB()) { leave(me); toast('Kaydedildi', 'success'); } else if ($('e-ok')) $('e-ok').disabled = false;
}

// ── Yeni iş / hekim siparişini işe alma ──
let _of = null;
function openOrder(sid) {
  const s = sid ? DB.doctorSubmissions[sid] : null; if (sid && !s) return;
  const d = s && DB.doctors[s.drId], teeth = s ? list(s.teeth).length ? list(s.teeth) : (Array.isArray(s.teeth) ? s.teeth : Object.values(s.teeth || {})) : [];
  const ty = s ? (list(s.jobTypes).length ? list(s.jobTypes).map(t => ({ type: t.type || '', qty: Number(t.qty) || 1 })) : [{ type: s.jobType || '', qty: teeth.length || 1 }]) : [{ type: '', qty: 1 }];
  _of = { tq: teeth.length, sid: s ? s.id : null, s, teeth, files: s ? list(s.files) : [], up: 0, lines: ty.map(l => Object.assign(l, priceOf(d, l.type))) };
  const own = !!(s && (s.designSource === 'doctor' || (d && d.millOnly && list(s.files).length)));
  const w = sheet(s ? 'Siparişi işe al' : 'Yeni iş', s ? s.doctorName || '' : '', `${s && s.notes ? `<div class="box" style="margin-bottom:12px"><b>Hekimin notu</b><div style="white-space:pre-wrap;overflow-wrap:anywhere">${escHtml(s.notes)}</div></div>` : ''}
    <label class="f">Hekim<select id="o-dr" onchange="ofPrices()"><option value="">Hekim seçin</option>${drOpts(s && s.drId)}</select></label><label class="f">Hasta adı<input id="o-pt" value="${escHtml(s ? s.patient || '' : '')}"></label>
    <datalist id="o-types"></datalist><div id="o-lines"></div><button class="b s t" onclick="ofRead();_of.lines.push({type:'',qty:1,price:0,currency:'TRY'});ofLines()">＋ Kalem ekle</button>
    <div class="g2" style="margin-top:8px"><label class="f">Renk<input id="o-co" value="${escHtml(s ? s.color || '' : '')}"></label><label class="f">Teslim tarihi<input id="o-du" type="date" value="${escHtml(s ? s.dateout || '' : '')}"></label></div>
    <label class="f">Dişler<input id="o-th" inputmode="text" placeholder="örn. 11, 12, 21" onchange="ofTeeth()" value="${escHtml(teeth.join(', '))}"></label>
    <label class="ck"><input type="checkbox" id="o-own" ${own ? 'checked' : ''} onchange="$('o-tw').hidden=this.checked"> Hazır tasarım geldi, doğrudan kazımaya gitsin</label>
    <label class="f" id="o-tw" ${own ? 'hidden' : ''}>Teknisyen<select id="o-te">${techOpts(d && d.autoTechId)}</select></label>
    <label class="f">Laboratuvar notu<textarea id="o-no"></textarea></label>
    <h2>Dosyalar</h2><div class="box"><div id="o-files"></div>${s && v3dSub(s).some(can3D) ? `<button class="b w" onclick="Viewer3D.open(v3dSub(_of.s),_of.s.patient||'')">🦷 3D görüntüle</button>` : ''}<label class="b w" style="margin-top:8px">＋ Dosya ekle<input type="file" multiple hidden onchange="ofUpload(this)"></label></div>`,
    `<button class="b" onclick="back()">Vazgeç</button><button class="b p" id="o-ok" onclick="ofSave()">${s ? 'İşe al' : 'İşi oluştur'}</button>`);
  w.form = true; ofLines(); ofFiles(); ofTypes();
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
// Diş numaraları (11-48, süt dişi 51-85); yanlış yazılan atılır
const teethOf = v => [...new Set((String(v).match(/\d+/g) || []).filter(x => /^([1-4][1-8]|[5-8][1-5])$/.test(x)).map(Number))];
// Tek kalemde adet diş sayısından gelir (elle değiştirildiyse dokunulmaz)
function ofTeeth() { ofRead(); const n = teethOf($('o-th').value), l = _of.lines[0]; if (_of.lines.length === 1 && n.length && (l.qty === 1 || l.qty === _of.tq)) { l.qty = n.length; ofLines(); } _of.tq = n.length; }
function ofFiles() { const e = $('o-files'); if (e) e.innerHTML = _of.files.map((f, i) => `<div class="fl"><span>${escHtml(f.name || 'dosya')}</span>${f._new ? `<button class="b s" onclick="_of.files.splice(${i},1);ofFiles()">Çıkar</button>` : safeUrl(f.url) ? `<a class="b s" href="${safeUrl(f.url)}" target="_blank" rel="noopener">Aç</a>` : ''}</div>`).join('') + (_of.up ? `<div class="fl"><span>⏳ ${_of.up} dosya yükleniyor…</span></div>` : '') || '<div style="color:var(--mut)">Henüz dosya yok.</div>'; }
async function ofUpload(el) {
  const o = _of, w = topSheet(), fs = [...el.files]; if (w) w.dirty = true; el.value = ''; o.up += fs.length; ofFiles();
  await Promise.all(fs.map(async f => {
    try { const r = fbStorage.ref(userStoragePath(`jobFiles/digicad/mobil/${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${f.name}`)); await r.put(f); o.files.push({ name: f.name, url: await r.getDownloadURL(), size: f.size, _new: true }); }
    catch (e) { toast(`"${f.name}" yüklenemedi`, 'error'); } finally { o.up--; if (o === _of) ofFiles(); }
  }));
}
async function ofSave() {
  const me = topSheet(); ofRead(); const o = _of, d = DB.doctors[$('o-dr').value], pt = $('o-pt').value.trim(), own = $('o-own').checked, dt = $('o-du').value;
  if (!d) return toast('Hekim seçin', 'error'); if (!pt) return toast('Hasta adını yazın', 'error');
  if (o.lines.some(l => !l.type)) return toast('İş türünü yazın', 'error'); if (o.up) return toast('Dosyaların yüklenmesini bekleyin', 'info');
  if (!dt) return toast('Teslim tarihini seçin', 'error');
  const fl = o.files.map(f => { const x = Object.assign({}, f); delete x._new; return x; });
  if (own && !fl.length) return toast('Hazır tasarım için dosya ekleyin', 'error');
  const t = !own && $('o-te').value ? techArr().find(x => String(x.id) === $('o-te').value) : null;
  const teeth = teethOf($('o-th').value), co = $('o-co').value.trim(), nt = $('o-no').value.trim();
  const bad = ($('o-th').value.match(/\d+/g) || []).length - teeth.length; if (bad > 0 && !await ask('Diş numaralarını kontrol edin', `Kaydedilecek dişler: ${teeth.join(', ') || 'yok'}. Yanlış ya da tekrar yazılanlar çıkarıldı.`, 'Devam et')) return;
  if (dt < today() && !await ask('Teslim tarihi geçmiş', `${dmy(dt)} bugünden önce. Yine de kaydedilsin mi?`, 'Kaydet')) return;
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
  if (await saveDB()) { leave(me); toast(n > 1 ? `${n} kalem oluşturuldu` : t ? `İş oluşturuldu, ${t.name} atandı` : 'İş oluşturuldu', 'success'); } else if ($('o-ok')) $('o-ok').disabled = false;
}

// ── Hekimler ──
function vHekim() { return `<div class="srch"><input type="search" enterkeyhint="search" onkeydown="if(event.key==='Enter')this.blur()" placeholder="Hekim ara" value="${escHtml(hq)}" oninput="hq=this.value;setList()" aria-label="Hekim ara"></div><div id="v-list">${doctorsList()}</div>`; }
function doctorsList() {
  const b = balances(), q = trl(hq), ac = {}; active().forEach(j => ac[j.drId] = (ac[j.drId] || 0) + 1);
  const mx = d => Math.max(0, ...Object.values(b[d.id] || { TRY: 0 }));
  const L = drArr().filter(d => !d.deleted && (!q || trl(d.name).includes(q))).sort((x, y) => mx(y) - mx(x) || String(x.name).localeCompare(String(y.name), 'tr'));
  return L.map(d => { const o = b[d.id] || {}, owe = Object.values(o).some(v => v > 0.004); return `<button class="jc" onclick="openDoctor(${Number(d.id)})"><div class="l1"><b>${escHtml(d.name || '—')}</b><span class="due ${owe ? 'late' : ''}">${sums(o)}</span></div><div class="l2">${ac[d.id] ? ac[d.id] + ' devam eden iş' : 'Devam eden iş yok'}</div></button>`; }).join('') || empty('Hekim bulunamadı');
}
function openDoctor(id) { listen('statementClosures'); const o = sheet('', '', '', '', s => drSheet(s, id)); drSheet(o, id); }
function drSheet(o, id) {
  const d = DB.doctors[id]; if (!d) return; const b = balances()[id] || {}, ph = phone(d.phone), L = live().filter(j => Number(j.drId) === id);
  const ac = L.filter(j => !isDone(j)).sort(newest), dn = L.filter(isDone).sort(byDone), late = ac.filter(isLate).length, P = payArr().filter(p => Number(p.drId) === id).sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')) || newest(x, y));
  const op = dn.filter(j => !j.closureId), cf = jobArr().filter(j => Number(j.drId) === id && !j.deleted && j.isCarryForward && isDone(j) && !j.closureId), pr = list(d.prices).filter(p => p && p.name), C = toArr(DB.statementClosures).filter(c => Number(c.drId) === id).sort(newest);
  const mut = t => `<span style="color:var(--mut)">${t}</span>`, all = o.all || {}, pl = all.p ? P : P.slice(0, 6), rw = (k, v) => `<div class="row"><span>${k}</span><b>${v}</b></div>`;
  o.set(d.name || '—', d.phone || '', `<div class="box"><button class="row" onclick="${ol('drOpen', id)}"><span>Açık dönem, ${op.length} iş</span><b>${sums(jSum(op))}</b></button>${cf.length ? rw('Önceki dönemden devreden', sums(jSum(cf))) : ''}${rw('Tahsil edilen', sums(cSum(P.filter(p => !p.closureId).map(p => [p.currency, Number(p.amount) || 0]))))}<div class="row"><span>Kalan borç</span><b style="font-size:20px">${sums(b)}</b></div></div>
    <div class="acts">${contact(ph)}<button class="b" onclick="openChat('dr_${id}')">💬 Yazış</button></div>
    <h2>Devam eden <em>${ac.length}</em>${late ? `<i class="lt">${late} geciken</i>` : ''}</h2>${(all.a ? ac : ac.slice(0, 5)).map(card).join('') || `<div class="box">${mut('Devam eden iş yok.')}</div>`}${ac.length > 5 && !all.a ? `<button class="b w" onclick="drAll('a')">Hepsini göster (${ac.length})</button>` : ''}
    <h2>Ay ay biten işler</h2><div class="box">${lastMonths(6).map(ym => { const M = dn.filter(j => getJobIncomeDate(j).startsWith(ym)); return `<button class="row" onclick="${ol('dr', id, ym)}"><span style="flex:1">${monTxt(ym)}<small class="sm">${M.length} iş, ${units(M)} üye</small></span><b>${sums(jSum(M))}</b></button>`; }).join('')}<button class="row" onclick="${ol('dr', id)}"><span style="flex:1">Bugüne kadar hepsi</span><b>${dn.length} iş</b></button></div>
    <h2>Tahsilatlar <em>${P.length}</em></h2><div class="box">${pl.map(p => payRow(p, dmy(p.date) + (p.note ? ', ' + escHtml(p.note) : ''))).join('') || mut('Kayıtlı tahsilat yok.')}${P.length > pl.length ? `<button class="b w s" style="margin-top:8px" onclick="drAll('p')">Hepsini göster (${P.length})</button>` : ''}</div>
    ${C.length ? `<h2>Kapanan dönemler <em>${C.length}</em></h2><div class="box">${C.map(c => `<div class="row"><span style="flex:1">${dmy(localDateOf(new Date(c.closedAt || c.id)))}<small class="sm">${Object.keys(c.jobIds || {}).length} iş ${sums(c.jobTotal || {})}, tahsilat ${sums(c.paymentTotal || {})}</small></span><b>${sums(c.balance || {})}</b></div>`).join('')}</div>` : ''}
    <h2>Fiyat listesi <em>${pr.length}</em></h2><div class="box">${pr.map(p => rw(escHtml(p.name), m$(p.price, p.currency))).join('') || mut('Fiyat girilmemiş.')}</div>
    ${d.email || d.username || d.millOnly ? `<h2>Bilgiler</h2><div class="box">${d.email ? rw('E-posta', escHtml(d.email)) : ''}${d.username ? rw('Portal kullanıcı adı', escHtml(d.username)) : ''}${d.millOnly ? rw('Çalışma şekli', 'Yalnız kazıma') : ''}</div>` : ''}`, `<button class="b p" onclick="openPay(${id})">＋ Tahsilat ekle</button>`);
}
function drAll(k) { const o = topSheet(); o.all = Object.assign({}, o.all, { [k]: 1 }); o.live(o); }
const collOpts = v => '<option value="">Belirtilmedi</option>' + techArr().map(t => `<option value="${Number(t.id)}" ${Number(t.id) === Number(v) ? 'selected' : ''}>${escHtml(t.name || '')}</option>`).join('');
function openPay(id, pid) {
  const d = DB.doctors[id], e = pid ? DB.payments[pid] : null, b = balances()[id] || {}, c = e ? e.currency : Object.keys(b).find(k => b[k] > 0) || 'TRY'; if (!d || (pid && !e)) return;
  const o = sheet(e ? 'Tahsilatı düzenle' : 'Tahsilat ekle', d.name || '', `<div class="box" style="margin-bottom:14px"><div class="row"><span>Kalan borç</span><b>${sums(b)}</b></div></div><div class="g2"><label class="f">Tutar<input id="p-am" inputmode="decimal" placeholder="0" value="${e ? inNum(e.amount) : ''}"></label><label class="f">Para birimi<select id="p-cu">${curOpts(c)}</select></label></div>
    <label class="f">Tarih<input id="p-da" type="date" value="${escHtml(e ? e.date || '' : today())}"></label><label class="f">Tahsil eden<select id="p-co">${collOpts(e && e.collectorId)}</select></label><label class="f">Not<input id="p-no" placeholder="örn. nakit, havale" value="${escHtml(e ? e.note || '' : '')}"></label>${e ? `<button class="b d w" onclick="delPay(${Number(pid)})">Tahsilatı sil</button>` : ''}`,
    `<button class="b" onclick="back()">Vazgeç</button><button class="b p" id="p-ok" onclick="savePay(${id},${e ? Number(pid) : 0})">Kaydet</button>`); o.form = true;
}
async function savePay(id, pid) {
  const me = topSheet(), d = DB.doctors[id], a = num($('p-am').value), c = $('p-cu').value, dt = $('p-da').value, co = techArr().find(t => String(t.id) === $('p-co').value), no = $('p-no').value.trim();
  if (!(a > 0)) return toast('Tutarı yazın', 'error'); if (!dt) return toast('Tarihi seçin', 'error');
  if (!await ask(`${money(a, c)} kaydedilsin mi?`, `${d.name}, ${dmy(dt)}`, 'Kaydet')) return;
  if (pid && !DB.payments[pid]) return toast('Bu tahsilat silinmiş', 'error');
  if (!$('p-ok') || $('p-ok').disabled) return; $('p-ok').disabled = true;
  const k = pid || Date.now(); DB.payments[k] = Object.assign({}, DB.payments[k], { id: k, drId: d.id, drName: d.name, amount: a, currency: c, date: dt, note: no, collectorId: co ? co.id : null, collectorName: co ? co.name : '' });
  if (await saveDB()) { leave(me); toast(`${money(a, c)} tahsilat ${pid ? 'güncellendi' : 'kaydedildi'}`, 'success'); } else if ($('p-ok')) $('p-ok').disabled = false;
}
async function delPay(pid) {
  const me = topSheet(), p = DB.payments[pid]; if (!p) return;
  if (!await ask('Tahsilat silinsin mi?', `${money(p.amount, p.currency)}, ${dmy(p.date)}\nTutar hekimin borcuna geri eklenir. Geri alınamaz.`, 'Sil', { danger: true })) return;
  if (!DB.payments[pid]) return; delete DB.payments[pid]; if (await saveDB()) { leave(me); toast('Tahsilat silindi', 'success'); }
}

// ── Aylık rapor ve giderler (Yönetim Sistemi → Aylık Rapor ile aynı hesap) ──
let rm = '';
const expArr = () => toArr(DB.expenses);
function openReport() { rm = today().slice(0, 7); listen('expenses'); listen('sales'); reportSheet(sheet('Aylık rapor', '', '', '', reportSheet)); }
function repMonth(n) { const [y, m] = rm.split('-').map(Number), d = new Date(y, m - 1 + n, 15); rm = localDateOf(d).slice(0, 7); const o = topSheet(); reportSheet(o); o.el.children[1].scrollTop = 0; }
function reportSheet(o) {
  const add = (t, c, v) => { t[c || 'TRY'] = (t[c || 'TRY'] || 0) + v; }, by = {}, ty = {}, inc = {}, sal = {}, exp = {}, pay = {}, net = {}, tk = {}; let unit = 0;
  const J = live().filter(j => j.status === 'Tamamlandı' && getJobIncomeDate(j).startsWith(rm));
  J.forEach(j => { const v = (Number(j.price) || 0) * qtyOf(j), k = String(j.drId), t = trl(j.type || 'Belirsiz'); add(inc, j.currency, v); unit += qtyOf(j); by[k] = by[k] || { id: j.drId, name: j.drName || '—', n: 0, s: {} }; by[k].n++; add(by[k].s, j.currency, v); ty[t] = ty[t] || { name: j.type || 'Belirsiz', q: 0 }; ty[t].q += qtyOf(j); if (j.techId) { const e = tk[j.techId] = tk[j.techId] || { id: j.techId, name: j.techName || '—', n: 0, q: 0 }; e.n++; e.q += qtyOf(j); } });
  toArr(DB.sales).filter(x => x.status !== 'İptal' && String(x.date || '').startsWith(rm)).forEach(x => add(sal, x.currency, Number(x.total) || 0));
  const E = expArr().filter(e => String(e.date || '').startsWith(rm)).sort((a, b) => String(b.date).localeCompare(String(a.date)) || newest(a, b)); E.forEach(e => add(exp, e.currency, Number(e.amount) || 0));
  payArr().filter(p => String(p.date || '').startsWith(rm)).forEach(p => add(pay, p.currency, Number(p.amount) || 0));
  [[inc, 1], [sal, 1], [exp, -1]].forEach(([t, k]) => Object.entries(t).forEach(([c, v]) => add(net, c, k * v)));
  const top = x => Math.max(...Object.values(x.s)), row = (k, v, w) => `<div class="row"><span>${k}</span><b ${w ? 'style="font-size:19px"' : ''}>${v}</b></div>`, ready = _got.expenses && _got.sales;
  o.set('Aylık rapor', '', `<div class="mon"><button class="b" onclick="repMonth(-1)" aria-label="Önceki ay">‹</button><b>${new Date(rm + '-15T12:00').toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })}</b><button class="b" onclick="repMonth(1)" aria-label="Sonraki ay" ${rm >= today().slice(0, 7) ? 'disabled' : ''}>›</button></div>
    ${ready ? `<div class="box">${`<button class="row" onclick="${ol('mon', rm)}"><span>Biten iş</span><b>${J.length} iş, ${unit} üye</b></button>`}${row('İş tutarı', sums(inc))}${Object.keys(sal).length ? row('Satış geliri', sums(sal)) : ''}${row('Gider', sums(exp))}${row('Kalan (gelir − gider)', sums(net), 1)}</div>
    <div class="box" style="margin-top:10px"><button class="row" onclick="openPays('${rm}')"><span>Bu ay tahsil edilen</span><b>${sums(pay)}</b></button></div>` : '<div class="sk"></div><div class="sk"></div>'}
    <h2>Hekimlere göre <em>${Object.keys(by).length}</em></h2><div class="box">${Object.values(by).sort((a, b) => top(b) - top(a) || b.n - a.n).map(x => `<button class="row" onclick="${ol('dr', Number(x.id), rm)}"><span style="flex:1">${escHtml(x.name)}, ${x.n} iş</span><b>${sums(x.s)}</b></button>`).join('') || '<span style="color:var(--mut)">Bu ay biten iş yok.</span>'}</div>
    <h2>En çok yapılan işler</h2><div class="box">${Object.values(ty).sort((a, b) => b.q - a.q).slice(0, 12).map(x => `<button class="row" onclick="${ol('type', rm, x.name)}"><span style="flex:1">${escHtml(x.name)}</span><b>${x.q} üye</b></button>`).join('') || '<span style="color:var(--mut)">Bu ay biten iş yok.</span>'}</div>
    ${Object.keys(tk).length ? `<h2>Teknisyenlere göre</h2><div class="box">${Object.values(tk).sort((a, b) => b.q - a.q).map(x => `<button class="row" onclick="${ol('tk', Number(x.id), rm)}"><span style="flex:1">${escHtml(x.name)}, ${x.n} iş</span><b>${x.q} üye</b></button>`).join('')}</div>` : ''}
    <h2>Giderler <em>${E.length}</em></h2><div class="box">${E.map(e => `<button class="row" onclick="openExp(${Number(e.id)})"><span style="flex:1">${dmy(e.date).slice(0, 5)}, ${escHtml(e.title || e.subcategory || 'Gider')}</span><b>${m$(e.amount, e.currency)}</b></button>`).join('') || '<span style="color:var(--mut)">Bu ay gider yazılmamış.</span>'}</div>`, ready ? '<button class="b p" onclick="openExp()">＋ Gider ekle</button>' : '');
}
const subOpts = (c, v) => { const L = (EXPENSE_TYPES[c] || []).slice(); if (v && !L.includes(v)) L.unshift(v); return L.map(t => `<option ${t === v ? 'selected' : ''}>${escHtml(t)}</option>`).join(''); };
function openExp(id) {
  const e = id ? DB.expenses[id] : null; if (id && !e) return; const c = e ? e.category || 'Sabit' : 'Sabit', cats = Object.keys(EXPENSE_TYPES); if (!cats.includes(c)) cats.push(c); const pm = ['Nakit', 'Havale/EFT', 'Kredi Kartı', 'Çek', 'Diğer']; if (e && e.payment && !pm.includes(e.payment)) pm.push(e.payment);
  const o = sheet(e ? 'Gideri düzenle' : 'Gider ekle', '', `<label class="f">Açıklama<input id="g-ti" placeholder="örn. Aralık kirası" value="${escHtml(e ? e.title || '' : '')}"></label><div class="g2"><label class="f">Tutar<input id="g-am" inputmode="decimal" placeholder="0" value="${e ? inNum(e.amount) : ''}"></label><label class="f">Para birimi<select id="g-cu">${curOpts(e && e.currency)}</select></label></div>
    <div class="g2"><label class="f">Tür<select id="g-ca" onchange="$('g-su').innerHTML=subOpts(this.value)">${cats.map(x => `<option ${x === c ? 'selected' : ''}>${escHtml(x)}</option>`).join('')}</select></label><label class="f">Kalem<select id="g-su">${subOpts(c, e && e.subcategory)}</select></label></div>
    <label class="f">Tarih<input id="g-da" type="date" value="${escHtml(e ? e.date || '' : today())}"></label><label class="f">Ödeme şekli<select id="g-pa">${pm.map(x => `<option ${e && e.payment === x ? 'selected' : ''}>${escHtml(x)}</option>`).join('')}</select></label><label class="f">Firma / kişi<input id="g-ve" value="${escHtml(e ? e.vendor || '' : '')}"></label><label class="f">Harcayan<select id="g-sp">${collOpts(e && e.spenderId)}</select></label><label class="f">Not<textarea id="g-no">${escHtml(e ? e.note || '' : '')}</textarea></label>${e ? `<button class="b d w" onclick="delExp(${Number(id)})">Gideri sil</button>` : ''}`,
    `<button class="b" onclick="back()">Vazgeç</button><button class="b p" id="g-ok" onclick="saveExp(${e ? Number(id) : 0})">Kaydet</button>`); o.form = true;
}
async function saveExp(id) {
  const me = topSheet(), sp = techArr().find(t => String(t.id) === $('g-sp').value), now = new Date().toISOString();
  const v = { date: $('g-da').value, category: $('g-ca').value, subcategory: $('g-su').value, title: $('g-ti').value.trim(), amount: num($('g-am').value), currency: $('g-cu').value, payment: $('g-pa').value, vendor: $('g-ve').value.trim(), note: $('g-no').value.trim(), spenderId: sp ? sp.id : null, spenderName: sp ? sp.name : '' };
  if (!v.title) return toast('Açıklama yazın', 'error'); if (!(v.amount > 0)) return toast('Tutarı yazın', 'error'); if (!v.date) return toast('Tarihi seçin', 'error');
  if (id && !DB.expenses[id]) return toast('Bu gider silinmiş', 'error');
  $('g-ok').disabled = true; const k = id || Date.now();
  DB.expenses[k] = Object.assign({}, DB.expenses[k], v, { id: k }, id ? { updatedAt: now } : { createdAt: now });
  if (await saveDB()) { rm = v.date.slice(0, 7); leave(me); toast('Gider kaydedildi', 'success'); } else if ($('g-ok')) $('g-ok').disabled = false;
}
async function delExp(id) { const me = topSheet(), e = DB.expenses[id]; if (!e || !await ask('Gider silinsin mi?', `${e.title || ''}, ${money(e.amount, e.currency)}\nGeri alınamaz.`, 'Sil', { danger: true })) return; if (!DB.expenses[id]) return; delete DB.expenses[id]; if (await saveDB()) { leave(me); toast('Gider silindi', 'success'); } }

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
  const f = o => { const M = msgs(t), b = o.el.children[1], end = n < 0 || b.scrollHeight - b.scrollTop - b.clientHeight < 120 || (M.length && M[M.length - 1].senderRole === 'admin'); if (document.visibilityState === 'visible' && unread(t)) { try { localStorage.setItem('admin_chat_seen_' + t, new Date().toISOString()); } catch (e) {} badge('bd-msg', unreadTotal()); } if (M.length === n) return; n = M.length;
    o.el.children[1].innerHTML = M.map(m => `<div class="bub ${m.senderRole === 'admin' ? 'me' : ''}">${m.senderRole !== 'admin' ? `<b>${escHtml(m.senderName || '')}</b>\n` : ''}${escHtml(m.text || '')}${m.fileUrl && safeUrl(m.fileUrl) ? `<a href="${safeUrl(m.fileUrl)}" target="_blank" rel="noopener">${/\.(jpe?g|png|gif|webp|heic)$/i.test(m.fileName || '') ? `<img src="${safeUrl(m.fileUrl)}" alt="${escHtml(m.fileName)}" loading="lazy">` : '📎 ' + escHtml(m.fileName || 'Dosya')}</a>` : ''}<small>${dayOf(m.timestamp)}</small></div>`).join('') || empty('Henüz mesaj yok', 'İlk mesajı aşağıdan yazın.'); if (end) b.scrollTop = 1e9; };
  const o = sheet(i.name, i.sub || '', '', `<label class="b att" aria-label="Fotoğraf ya da dosya gönder">📎<input type="file" id="c-fi" hidden></label><input id="c-in" autocomplete="off" enterkeyhint="send" placeholder="Mesaj yazın" onkeydown="if(event.key==='Enter')$('c-go').click()" style="flex:1"><button class="b p" id="c-go" style="flex:none" onmousedown="event.preventDefault()">Gönder</button>`, f); f(o); o.chat = f;
  $('c-go').onclick = () => { const v = $('c-in').value.trim(); if (!v) return; $('c-in').value = ''; sendMsg(t, v); };
  $('c-fi').onchange = async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; if (f.size > 100 * 1048576) return toast('Dosya 100 MB sınırını aşıyor', 'error');
    toast('Dosya gönderiliyor…'); try { const r = fbStorage.ref(userStoragePath(`chatFiles/digicad/${t}/${Date.now()}_${f.name}`)); await r.put(f); await sendMsg(t, '', { fileUrl: await r.getDownloadURL(), fileName: f.name }); toast('Dosya gönderildi', 'success'); } catch (e) { toast('Dosya gönderilemedi: ' + e.message, 'error'); }
  };
}
function sendMsg(t, text, file) { const id = Date.now(); return rtdb.ref(dbPath(`chats/${t}/messages/${id}`)).set({ id, senderRole: 'admin', senderId: 'admin', senderName: 'DIGICAD Dental Laboratuvar', text, ...(file || {}), timestamp: new Date().toISOString() }).then(() => { draw(); }, e => toast('Mesaj gönderilemedi: ' + e.message, 'error')); }

// ── Asistan ──
let _aiHelperHistory = [{ role: 'bot', text: 'Merhaba! İşler, teslimler, bakiyeler ve kazıma durumu hakkında soru sorabilirsiniz.' }], _aiBusy = false;
function openAsistan() {
  const o = sheet('Asistan', 'Canlı verilerle cevaplar', '', `<input id="a-in" placeholder="Sorunuzu yazın" onkeydown="if(event.key==='Enter')askAi()" style="flex:1"><button class="b p" style="flex:none" onmousedown="event.preventDefault()" onclick="askAi()">Sor</button>`); o.ai = 1; drawAi();
}
function drawAi() {
  const o = _sh.find(x => x.ai); if (!o) return; const e = o.el.children[1];
  e.innerHTML = _aiHelperHistory.map(m => `<div class="bub ${m.role === 'user' ? 'me' : ''}">${escHtml(m.text).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')}</div>`).join('') + (_aiBusy ? '<div class="bub">Bakıyorum…</div>' : _aiHelperHistory.length < 2 ? `<div class="chips" style="flex-wrap:wrap;overflow:visible">${['Bugün kaç iş teslim?', 'Geciken işler hangileri?', 'Kimin borcu var?', 'Sinterde ne var?'].map(q => `<button class="chip" onclick="askAi('${q}')">${q}</button>`).join('')}</div>` : ''); e.scrollTop = 1e9;
}
async function askAi(q) {
  q = q || $('a-in').value.trim(); if (!q || _aiBusy) return; $('a-in').value = ''; _aiHelperHistory.push({ role: 'user', text: q }); _aiBusy = true; drawAi();
  let r = null; try { r = await askAsistanServer(); } catch (e) {} _aiBusy = false; _aiHelperHistory.push({ role: 'bot', text: r || '⚠️ Asistan sunucusu henüz kurulu değil ya da oturum kapandı.' }); drawAi();
}

// ── Menü ──
function openMenu() {
  sheet('Menü', (fbAuth.currentUser || {}).email || '', `<div class="tiles">${[['🔍', 'Ara', 'openSearch()'], ['📊', 'Aylık rapor, giderler', 'openReport()'], ['💵', 'Tahsilatlar', 'openPays()'], ['🔧', 'Teknisyenler', 'openTechs()'], ['🏷️', 'Fiyatı olmayan işler', ol('nop', dayAdd(-59), today(), 'Son 60 gün')], ['✅', 'Biten işler', "menuGo('done')"]].map(x => `<button onclick="${x[2]}"><span>${x[0]}</span>${x[1]}</button>`).join('')}</div>
    <button class="b w lab-push-btn" style="margin-bottom:10px" onclick="enableLabPush()">🔔 Bildirimleri aç</button><button class="b w" style="margin-bottom:10px" onclick="incomeRates()">💶 Döviz kuru</button><button class="b w" style="margin-bottom:10px" onclick="toggleMoney();toast(hidden()?'Tutarlar gizlendi':'Tutarlar görünüyor')">👁 Tutarları göster / gizle</button>
    <a class="b w" style="margin-bottom:10px" href="PrimerLab.html" target="_blank" rel="noopener">🖥 Tam Yönetim Sistemi'ni aç</a><button class="b w d" onclick="logout()">Çıkış yap</button>
    <h2>Ana ekrana ekleme</h2><div class="box">iPhone: Safari'de Paylaş, sonra "Ana Ekrana Ekle".<br>Android: Chrome'da ⋮, sonra "Ana ekrana ekle".</div>
    <details class="more"><summary>Sürüm ${escHtml(APP_INFO.versions[0].v)}, yenilikler</summary><div class="box">${APP_INFO.versions.map(v => `<b>${escHtml(v.v)}, ${escHtml(v.d)}</b><ul style="padding-left:18px;margin-bottom:8px">${v.items.map(i => `<li>${escHtml(i)}</li>`).join('')}</ul>`).join('')}</div></details>`);
  updateLabPushUI();
}
function menuGo(f) { go('isler', f); back(); }
// Bildirimden gelen bağlantı (#job=…) ilgili işi açar
function fromHash() { const m = location.hash.match(/job=(\d+)/); if (!m || !_got.jobs) return; history.replaceState(null, '', location.pathname); if (DB.jobs[m[1]]) openJob(Number(m[1])); }
window.addEventListener('hashchange', fromHash);
