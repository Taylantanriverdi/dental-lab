'use strict';
const $ = s => document.querySelector(s);
const el = (tag, p = {}, ...kids) => { const e = Object.assign(document.createElement(tag), p); e.append(...kids); return e; };
const store = { get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const wsURL = p => location.origin.replace(/^http/, 'ws') + p;

async function api(path, body) {
  let r;
  try {
    r = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Uzak': '1' }, body: JSON.stringify(body) });
  } catch { throw new Error('Merkeze ulaşılamadı'); }
  const j = await r.json().catch(() => ({ error: 'Beklenmeyen yanıt' }));
  if (r.status === 401 && path !== 'login') location.reload();
  if (!r.ok || j.error) throw new Error(j.error || 'İşlem başarısız');
  return j;
}
let tt;
function toast(m) { $('#toast').textContent = m; $('#toast').classList.add('on'); clearTimeout(tt); tt = setTimeout(() => $('#toast').classList.remove('on'), 4200); }
const guard = f => async (...a) => { try { await f(...a); } catch (e) { toast(e.message); } };

/* ---- giriş ---- */
let setupCode = '';
async function boot() {
  const m = location.hash.match(/^#kur=([0-9a-f]+)$/);
  if (m) { setupCode = m[1]; history.replaceState(null, '', '/'); }
  let st;
  try { st = await api('state'); } catch (e) { toast(e.message); setTimeout(boot, 3000); return; }
  if (st.auth) return start(st);
  $('#gate').hidden = false;
  $('#gPass2L').hidden = !st.setup; $('#gCodeL').hidden = !st.totp || st.setup;
  $('#gPass').autocomplete = st.setup ? 'new-password' : 'current-password';
  if (st.setup) {
    $('#gateText').textContent = setupCode ? 'Bu paneli açmak için kullanacağınız şifreyi belirleyin. En az 10 karakter olmalı; bu şifre bütün bilgisayarlarınıza erişim verir.'
      : 'Henüz şifre belirlenmemiş. İlk şifreyi belirlemek için paneli merkez bilgisayarda saatin yanındaki simgeden açın.';
    $('#gBtn').textContent = 'Şifreyi kaydet'; $('#gBtn').disabled = !setupCode;
  }
  $('#gPass').focus();
  $('#gateForm').onsubmit = async e => {
    e.preventDefault(); $('#gErr').textContent = '';
    if (st.setup && $('#gPass').value !== $('#gPass2').value) { $('#gErr').textContent = 'Şifreler aynı değil'; return; }
    $('#gBtn').disabled = true;
    try {
      if (st.setup) await api('setup', { code: setupCode, pass: $('#gPass').value });
      else await api('login', { pass: $('#gPass').value, code: $('#gCode').value });
      location.reload();
    } catch (x) { $('#gErr').textContent = x.message; $('#gBtn').disabled = false; }
  };
}

/* ---- ana ekran ---- */
let pcs = [], totp = false; const thumbs = new Map(), cards = new Map(), minis = new Map();
function start(st) {
  totp = st.totp; $('#home').hidden = false;
  const s = $('#size'); s.value = store.get('boy', 300);
  const f = () => { document.documentElement.style.setProperty('--w', s.value + 'px'); store.set('boy', s.value); };
  s.oninput = f; f();
  $('#search').oninput = draw; $('#btnAdd').onclick = addDlg; $('#btnSet').onclick = settings;
  panel(); setInterval(draw, 60000);
}
let backoff = 1000;
function panel() {
  const ws = new WebSocket(wsURL('/ws/panel')); ws.binaryType = 'arraybuffer';
  ws.onopen = () => { backoff = 1000; $('#conn').hidden = true; };
  ws.onmessage = e => {
    if (typeof e.data === 'string') { pcs = JSON.parse(e.data).pcs; draw(); if (view) viewState(); return; }
    const b = new Uint8Array(e.data), n = b[0], id = String.fromCharCode(...b.subarray(1, 1 + n));
    const old = thumbs.get(id), u = URL.createObjectURL(new Blob([b.subarray(1 + n)], { type: 'image/jpeg' }));
    thumbs.set(id, u);
    for (const m of [cards, minis]) { const c = m.get(id); if (c) { c.img.src = u; c.img.hidden = false; } }
    if (old) setTimeout(() => URL.revokeObjectURL(old), 3000);
  };
  ws.onclose = async () => {
    $('#conn').hidden = false;
    setTimeout(async () => { try { const s = await api('state'); if (!s.auth) return location.reload(); } catch {} panel(); }, backoff);
    backoff = Math.min(backoff * 2, 15000);
  };
}
function ago(t) {
  const m = Math.floor((Date.now() / 1000 - t) / 60);
  return m < 1 ? 'az önce' : m < 60 ? m + ' dk önce' : m < 1440 ? Math.floor(m / 60) + ' sa önce' : Math.floor(m / 1440) + ' gün önce';
}
function card(map, p) {
  let c = map.get(p.id);
  if (!c) {
    const img = el('img', { alt: '', hidden: true }), over = el('i'), scr = el('button', { className: 'scr' }, img, over);
    const name = el('b'), info = el('small'), ed = el('button', { textContent: '⋯', title: 'Düzenle' });
    c = { root: el('div', { className: 'pc' }, scr, el('div', { className: 'cap' }, el('span', { className: 'dot' }), name, info, ed)), img, over, scr, name, info };
    scr.onclick = () => openView(p.id); ed.onclick = () => editDlg(p.id);
    ed.setAttribute('aria-label', 'Düzenle');
    if (thumbs.has(p.id)) { img.src = thumbs.get(p.id); img.hidden = false; }
    map.set(p.id, c);
  }
  c.root.classList.toggle('off', !p.online); c.root.classList.toggle('cur', !!view && view.id === p.id);
  c.name.textContent = p.name; c.scr.setAttribute('aria-label', p.name + ' ekranını aç'); c.name.title = p.name + (p.host ? ' (' + p.host + ')' : '') + (p.ver ? ', sürüm ' + p.ver : '');
  c.info.textContent = p.online ? '' : ago(p.seen); c.scr.disabled = !p.online;
  const t = !p.online ? 'Kapalı veya internete bağlı değil' : p.paused ? 'Erişim duraklatıldı' : p.locked ? 'Ekran kilitli' : '';
  c.over.textContent = t; c.over.hidden = !t;
  return c.root;
}
function draw() {
  const g = $('#grid'), q = $('#search').value.trim().toLocaleLowerCase('tr');
  const on = pcs.filter(p => p.online).length;
  $('#count').textContent = pcs.length ? `${pcs.length} bilgisayar, ${on} açık` : '';
  for (const id of cards.keys()) if (!pcs.some(p => p.id === id)) { cards.delete(id); minis.delete(id); }
  if (!pcs.length) {
    g.replaceChildren(el('div', { className: 'empty' }, el('h2', { textContent: 'Henüz bilgisayar yok' }),
      el('p', { textContent: 'Kurulum dosyasını indirin ve izlemek istediğiniz her bilgisayarda çift tıklayın.' }), el('br'),
      el('button', { className: 'main', textContent: 'Bilgisayar ekle', onclick: addDlg })));
    return;
  }
  const list = pcs.filter(p => !q || (p.name + ' ' + p.place + ' ' + p.host).toLocaleLowerCase('tr').includes(q))
    .sort((a, b) => a.place.localeCompare(b.place, 'tr') || a.name.localeCompare(b.name, 'tr', { numeric: true }));
  const by = new Map(); for (const p of list) by.set(p.place, [...(by.get(p.place) || []), p]);
  const out = [];
  for (const [place, ps] of by) {
    out.push(el('h2', {}, place || 'Yeri belirtilmemiş', el('span', { textContent: `${ps.filter(p => p.online).length}/${ps.length} açık` })), el('div', { className: 'row' }, ...ps.map(p => card(cards, p))));
  }
  if (!list.length) out.push(el('p', { textContent: 'Aramaya uyan bilgisayar yok.' }));
  const foc = document.activeElement; g.replaceChildren(...out); if (g.contains(foc)) foc.focus({ preventScroll: true });
  $('#strip').replaceChildren(...list.map(p => card(minis, p)));
}

/* ---- pencereler ---- */
function dialog(title, ...body) {
  const d = $('#dlg'), f = $('#dlgF'); f.onsubmit = null;
  f.replaceChildren(el('h2', { textContent: title }), ...body); if (!d.open) d.showModal(); return f;
}
const closeB = (t = 'Vazgeç') => el('button', { type: 'button', textContent: t, onclick: () => $('#dlg').close() });
const field = (t, p = {}) => { const i = el('input', p), l = el('label', {}, t, i); l.input = i; return l; };
function placeField(v = '') {
  const l = field('Yer', { value: v, placeholder: 'Örnek: Ankara laboratuvar', maxLength: 60 }), dl = el('datalist', { id: 'yerler' });
  new Set(pcs.map(p => p.place).filter(Boolean)).forEach(x => dl.append(el('option', { value: x }))); l.input.setAttribute('list', 'yerler'); l.append(dl); return l;
}
function submit(f, fn) {
  const err = el('p', { className: 'err' }); f.insertBefore(err, f.querySelector('.btns'));
  f.onsubmit = async e => { e.preventDefault(); err.textContent = ''; const b = f.querySelector('button.main'); b.disabled = true; try { await fn(); } catch (x) { err.textContent = x.message; } b.disabled = false; };
}
const isLocal = u => /^https?:\/\/(localhost|127\.|\[::1\])/.test(u);
function urlField() {
  const u = field('Merkezin internet adresi', { required: true, type: 'url', placeholder: 'https://….ts.net', value: isLocal(location.origin) ? store.get('adres', '') : location.origin });
  return u;
}
function addDlg() {
  const p = placeField(), u = urlField(), d = el('select', {}, ...[[1, '1 gün'], [7, '7 gün'], [30, '30 gün']].map(([v, t]) => el('option', { value: v, textContent: t }))); d.value = 7;
  const act = el('p');
  const f = dialog('Bilgisayar ekle', el('p', { textContent: 'Tek bir dosya iner ve bütün bilgisayarlarda kullanılır. Çift tıklanan bilgisayar kendi Windows adıyla listeye eklenir, adını sonra değiştirebilirsiniz.' }),
    p, u, el('label', {}, 'Dosya ne kadar geçerli olsun ', d), act, el('div', { className: 'btns' }, el('button', { type: 'button', textContent: 'Tek bilgisayar için .exe', onclick: addOne }), closeB(), el('button', { className: 'main', textContent: 'Tek tık dosyasını indir (.bat)' })));
  const info = r => { act.replaceChildren(...(r.active ? [`Geçerli ${r.active} kurulum dosyası var. `, el('button', { type: 'button', className: 'danger', textContent: 'Hepsini iptal et', onclick: guard(async () => { info(await api('bulk/revoke', {})); toast('Eski dosyalarla artık bilgisayar eklenemez'); }) })] : [])); };
  api('bulk').then(info, () => {});
  submit(f, async () => {
    const url = new URL(u.input.value).origin;
    if (isLocal(url)) throw new Error('127.0.0.1 yalnız bu bilgisayarda çalışır. Merkezin https://… internet adresini yazın.');
    const { token } = await api('bulk/new', { place: p.input.value, url, days: +d.value });
    store.set('adres', url); el('a', { href: '/api/bulk/bat?token=' + token, download: '' }).click();
    dialog('Kurulum dosyası indiriliyor', el('ol', {}, ...['UzakEkran-Bilgisayar-Ekle.bat dosyasını eklenecek bilgisayarlara taşıyın.', 'Her birinde çift tıklayın ve Windows izin sorunca "Evet" deyin.', 'Bilgisayar birkaç saniyede burada görünür.'].map(t => el('li', { textContent: t }))),
      el('p', { textContent: 'Dosyayı yalnız güvendiğiniz kişilere verin: ona sahip olan kişi listenize bilgisayar ekleyebilir, ama panelinizi açamaz.' }), el('div', { className: 'btns' }, closeB('Tamam')));
  });
}
function addOne() {
  const n = field('Bilgisayarın adı', { required: true, maxLength: 60, placeholder: 'Örnek: Freze bilgisayarı' }), p = placeField();
  const loc = /^(localhost|127\.|\[::1\])/.test(location.host);
  const u = field('Merkezin adresi', { required: true, type: 'url', value: store.get('adres', '') || location.origin });
  const note = el('p', { textContent: loc ? 'Başka yerlerdeki bilgisayarlar için buraya merkezin internet adresini (https://…) yazın. 127.0.0.1 yalnız bu bilgisayarda çalışır.' : 'Kurulan program bu adrese bağlanır.' });
  const f = dialog('Bilgisayar ekle', n, p, u, note, el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: 'Kurulum dosyasını indir' })));
  submit(f, async () => {
    const url = new URL(u.input.value).origin;
    const { token } = await api('pc/add', { name: n.input.value, place: p.input.value, url });
    if (!loc || url !== location.origin) store.set('adres', url);
    el('a', { href: '/api/pc/installer?token=' + token, download: '' }).click();
    dialog('Kurulum dosyası indiriliyor', el('ol', {}, ...['Dosyayı USB bellek, e-posta veya bulut ile o bilgisayara taşıyın.', 'Çift tıklayın. Windows "bilinmeyen yayımcı" uyarısı verirse "Ek bilgi", sonra "Yine de çalıştır" deyin.', 'Kurulumu ve yönetici iznini onaylayın. Bilgisayar birkaç saniyede burada görünür.'].map(t => el('li', { textContent: t }))),
      el('p', { textContent: 'Dosya 24 saat geçerlidir ve yalnız bir bilgisayarda kullanılabilir.' }), el('div', { className: 'btns' }, el('button', { type: 'button', textContent: 'Bir tane daha ekle', onclick: addOne }), closeB('Tamam')));
  });
}
function editDlg(id) {
  const c = pcs.find(p => p.id === id); if (!c) return;
  const n = field('Bilgisayarın adı', { required: true, maxLength: 60, value: c.name }), p = placeField(c.place);
  const f = dialog('Bilgisayarı düzenle', n, p, el('div', { className: 'btns' },
    el('button', { type: 'button', className: 'danger', textContent: 'Listeden sil', onclick: () => confirmDlg(`${c.name} listeden silinsin mi?`, 'Bağlantısı hemen kesilir. Yeniden eklemek için yeni kurulum dosyası gerekir.', 'Sil', () => api('pc/delete', { id })) }), closeB(), el('button', { className: 'main', textContent: 'Kaydet' })));
  submit(f, async () => { await api('pc/edit', { id, name: n.input.value, place: p.input.value }); $('#dlg').close(); });
}
function confirmDlg(t, text, yes, fn) {
  const f = dialog(t, el('p', { textContent: text }), el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: yes })));
  submit(f, async () => { await fn(); $('#dlg').close(); });
}
function settings() {
  const ver = el('p', { textContent: 'Bakılıyor…' }), chk = el('button', { type: 'button', textContent: 'Güncellemeyi şimdi denetle' });
  const show = r => { ver.textContent = `${r.version}. ` + (r.msg ? r.msg : r.latest && r.latest !== r.version ? `${r.latest} kuruluyor; uzak kontrol açıksa bitmesi beklenir.` : 'Güncel. Yeni sürümler kendiliğinden kurulur.'); };
  chk.onclick = async () => { chk.disabled = true; ver.textContent = 'Denetleniyor…'; try { show(await api('update', {})); } catch { ver.textContent = 'Merkez yeniden başlıyor, birkaç saniye bekleyin.'; } chk.disabled = false; };
  api('update').then(show, () => {});
  dialog('Ayarlar',
    el('h3', { textContent: 'İki adımlı giriş' }),
    el('p', { textContent: totp ? 'Açık. Girişte telefonunuzdaki kod da isteniyor.' : 'Kapalı. Merkez internete açıksa mutlaka açın: şifreniz ele geçse bile giriş yapılamaz.' }),
    el('button', { type: 'button', textContent: totp ? 'Kapat' : 'Telefonla kur', className: totp ? '' : 'main', onclick: guard(totp ? totpOff : totpOn) }),
    el('h3', { textContent: 'Sürüm' }), ver, chk,
    el('h3', { textContent: 'Oturum' }),
    el('div', { className: 'btns' }, el('button', { type: 'button', textContent: 'Şifreyi değiştir', onclick: passDlg }), el('button', { type: 'button', textContent: 'Çıkış yap', onclick: guard(async () => { await api('logout', {}); location.reload(); }) }), closeB('Kapat')));
}
async function totpOn() {
  const r = await api('totp/begin', {}), c = field('Uygulamada görünen 6 haneli kod', { required: true, inputMode: 'numeric', maxLength: 6 });
  const f = dialog('İki adımlı giriş', el('p', { textContent: 'Google Authenticator veya Microsoft Authenticator ile bu kareyi okutun.' }), el('img', { src: r.qr, alt: 'Kurulum karekodu', width: 220 }),
    el('p', {}, 'Okutamıyorsanız anahtarı elle girin: ', el('code', { textContent: r.secret })), c, el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: 'Aç' })));
  submit(f, async () => { await api('totp/enable', { code: c.input.value }); totp = true; $('#dlg').close(); toast('İki adımlı giriş açıldı'); });
}
function totpOff() {
  const p = field('Şifreniz', { type: 'password', required: true });
  const f = dialog('İki adımlı girişi kapat', p, el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: 'Kapat' })));
  submit(f, async () => { await api('totp/disable', { pass: p.input.value }); totp = false; $('#dlg').close(); });
}
function passDlg() {
  const o = field('Şu anki şifre', { type: 'password', required: true }), n = field('Yeni şifre (en az 10 karakter)', { type: 'password', required: true, autocomplete: 'new-password' });
  const f = dialog('Şifreyi değiştir', o, n, el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: 'Değiştir' })));
  submit(f, async () => { await api('password', { old: o.input.value, new: n.input.value }); $('#dlg').close(); toast('Şifre değişti, diğer cihazlardaki oturumlar kapatıldı'); });
}

/* ---- uzak kontrol ---- */
const Q = { hizli: [1100, 45], denge: [1600, 65], net: [0, 85] };
const cv = $('#cv'), cx = cv.getContext('2d', { alpha: false });
let view = null;
const tx = m => { if (view && view.ws.readyState === 1) view.ws.send(JSON.stringify(m)); };
function openView(id) {
  const p = pcs.find(x => x.id === id); if (!p || !p.online) return;
  if (view) closeView(true); else history.pushState({ v: 1 }, '');
  $('#home').hidden = true; $('#view').hidden = false;
  view = { id, mon: 0, bytes: 0, t: performance.now(), chain: Promise.resolve() };
  $('#vName').textContent = p.name; $('#vMon').hidden = true; $('#vStat').textContent = ''; $('#vQ').value = store.get('kalite', 'denge');
  cv.width = 16; cv.height = 9; cx.fillRect(0, 0, 16, 9); fit(); viewState('Bağlanıyor…'); connectView(); draw();
  if (!$('#files').hidden) browse('');
}
function connectView() {
  const v = view, ws = v.ws = new WebSocket(wsURL('/ws/view?pc=' + v.id)); ws.binaryType = 'arraybuffer';
  ws.onopen = begin;
  ws.onmessage = e => {
    if (v !== view) return;
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data);
      if (m.t === 'err') { v.dead = true; viewState(m.msg); }
      if (m.t === 'info') {
        v.dead = false;
        const s = $('#vMon'); s.hidden = m.mons < 2;
        s.replaceChildren(...Array.from({ length: m.mons }, (_, i) => el('option', { value: i, textContent: 'Ekran ' + (i + 1) }))); s.value = m.mon;
      }
      return;
    }
    v.bytes += e.data.byteLength; v.chain = v.chain.then(() => paint(v, e.data)).catch(() => {});
  };
  ws.onclose = () => { if (v !== view) return; viewState('Bağlantı koptu, yeniden deneniyor…'); setTimeout(() => { if (v === view && v.ws === ws) connectView(); }, 2500); };
}
function begin() { const [max, q] = Q[$('#vQ').value]; tx({ t: 'start', mon: view.mon, max, q }); }
async function paint(v, buf) {
  const d = new DataView(buf), seq = d.getUint32(0), w = d.getUint16(4), h = d.getUint16(6), n = d.getUint16(8), ps = [];
  for (let i = 0, o = 10; i < n; i++) {
    const x = d.getUint16(o), y = d.getUint16(o + 2), len = d.getUint32(o + 4); o += 8;
    ps.push(createImageBitmap(new Blob([new Uint8Array(buf, o, len)], { type: 'image/jpeg' })).then(b => [b, x, y])); o += len;
  }
  const im = await Promise.all(ps);
  if (v !== view) return;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; fit(); }
  for (const [b, x, y] of im) { cx.drawImage(b, x, y); b.close(); }
  tx({ t: 'ack', seq });
  if (!v.seen) { v.seen = true; viewState(); cv.focus(); }
}
function viewState(msg) {
  const p = pcs.find(x => x.id === view.id), m = $('#vMsg');
  if (!msg && view.dead && p && p.paused) return;
  if (!msg && p) {
    if (!p.online) { msg = 'Bilgisayar çevrimdışı. Açılınca kendiliğinden bağlanacak.'; }
    else if (p.locked) msg = 'Bu bilgisayarın ekranı kilitli veya Windows onay penceresi açık. Ekran, bilgisayarın başında açılınca görüntü geri gelir.';
    else if (view.dead) { view.dead = false; if (view.ws.readyState === 1) begin(); }
    if (!msg && !view.seen) msg = 'Bağlanıyor…';
  }
  m.textContent = msg || ''; m.classList.toggle('on', !!msg);
}
function closeView(sw) {
  if (!view) return; releaseAll(); const v = view; view = null; v.ws.close(); $('#vMore').open = false;
  if (!sw) { $('#view').hidden = true; $('#home').hidden = false; if (document.fullscreenElement) document.exitFullscreen(); draw(); }
}
setInterval(() => { if (!view) return; const n = performance.now(); const kb = view.bytes / 1024 / ((n - view.t) / 1000); view.bytes = 0; view.t = n; $('#vStat').textContent = kb >= 1 ? (kb > 1024 ? (kb / 1024).toFixed(1).replace('.', ',') + ' MB/sn' : Math.round(kb) + ' KB/sn') : ''; }, 2000);
function fit() { const s = $('#stage'), k = Math.min(s.clientWidth / cv.width, s.clientHeight / cv.height); cv.style.width = Math.floor(cv.width * k) + 'px'; cv.style.height = Math.floor(cv.height * k) + 'px'; }
new ResizeObserver(fit).observe($('#stage'));
window.addEventListener('popstate', () => closeView());
$('#vBack').onclick = () => history.back();
$('#vQ').onchange = () => { store.set('kalite', $('#vQ').value); begin(); cv.focus(); };
$('#vMon').onchange = () => { view.mon = +$('#vMon').value; begin(); cv.focus(); };
$('#vStrip').onclick = () => { const s = $('#strip'); s.hidden = !s.hidden; $('#vStrip').setAttribute('aria-pressed', !s.hidden); };
$('#vFull').onclick = async () => {
  if (document.fullscreenElement) return document.exitFullscreen();
  await $('#view').requestFullscreen(); try { await navigator.keyboard.lock(); } catch {} cv.focus();
};

/* fare ve dokunma */
const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
let mv = null, raf = 0; const downB = new Set(), touches = new Map(); let hold = 0, tdrag = false, twoY = 0, tstart = null;
const flush = () => { raf = 0; if (mv) { tx({ t: 'm', ...mv }); mv = null; } };
const btn = (e, b, d) => { mv = null; tx({ t: 'b', b, d, ...pos(e) }); };
cv.addEventListener('pointerdown', e => {
  e.preventDefault(); if (e.pointerType !== 'touch' || document.activeElement !== $('#kb')) cv.focus(); $('#vMore').open = false; cv.setPointerCapture(e.pointerId);
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, e); clearTimeout(hold);
    if (touches.size === 1) { tdrag = false; tstart = e; hold = setTimeout(() => { btn(e, 2, true); btn(e, 2, false); tstart = null; }, 600); }
    else { if (tdrag) btn(e, 0, false); tdrag = false; tstart = null; twoY = e.clientY; }
    return;
  }
  if (e.button > 2) return; downB.add(e.button); btn(e, e.button, true);
});
cv.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') {
    if (touches.size > 1) { const last = [...touches.keys()].at(-1); if (e.pointerId === last) { const dy = e.clientY - twoY; if (Math.abs(dy) > 6) { tx({ t: 'w', x: 0, y: -dy * 4 }); twoY = e.clientY; } } return; }
    if (tstart && !tdrag && Math.hypot(e.clientX - tstart.clientX, e.clientY - tstart.clientY) > 9) { clearTimeout(hold); tdrag = true; btn(tstart, 0, true); }
    if (!tdrag) return;
  }
  mv = pos(e); if (!raf) raf = requestAnimationFrame(flush);
});
const upP = e => {
  if (e.pointerType === 'touch') {
    clearTimeout(hold); touches.delete(e.pointerId);
    if (tdrag) btn(e, 0, false); else if (tstart && e.type === 'pointerup') { btn(e, 0, true); btn(e, 0, false); }
    tdrag = false; tstart = null; return;
  }
  if (downB.delete(e.button)) btn(e, e.button, false);
};
cv.addEventListener('pointerup', upP); cv.addEventListener('pointercancel', e => { if (e.pointerType === 'touch') upP(e); else releaseAll(); });
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { e.preventDefault(); const k = e.deltaMode === 1 ? 40 : 1.2; tx({ t: 'w', x: e.deltaX * k, y: e.deltaY * k }); }, { passive: false });

/* klavye */
let altgr = false;
cv.addEventListener('keydown', e => {
  if (e.isComposing) return; e.preventDefault(); e.stopPropagation();
  if (e.key === 'AltGraph') { if (!altgr) tx({ t: 'k', c: 'ControlLeft', d: false }); altgr = true; return; }
  if (e.key === 'Dead' || e.key === 'Process' || e.code === 'CapsLock' || e.code === 'NumLock') return;
  if ((altgr || e.getModifierState('AltGraph')) && [...e.key].length === 1) return tx({ t: 'x', s: e.key });
  tx({ t: 'k', c: e.code, k: e.key, d: true });
});
cv.addEventListener('keyup', e => { e.preventDefault(); if (e.key === 'AltGraph' || e.code === 'AltRight') { altgr = false; return; } tx({ t: 'k', c: e.code, k: e.key, d: false }); });
function releaseAll() { altgr = false; downB.clear(); tx({ t: 'up' }); }
cv.addEventListener('blur', releaseAll); window.addEventListener('blur', releaseAll);
$('#vKb').onclick = () => $('#kb').focus();
$('#kb').addEventListener('input', e => {
  const t = e.target.value; e.target.value = ' ';
  if (e.inputType === 'deleteContentBackward') { tapKeys(['Backspace']); return; }
  const s = e.data ?? t.trim(); if (e.inputType === 'insertLineBreak') tapKeys(['Enter']); else if (s) tx({ t: 'x', s });
});
$('#kb').addEventListener('focus', e => { e.target.value = ' '; });
function tapKeys(cs) { const k = c => c.startsWith('Key') ? c[3].toLowerCase() : c; cs.forEach(c => tx({ t: 'k', c, k: k(c), d: true })); [...cs].reverse().forEach(c => tx({ t: 'k', c, k: k(c), d: false })); }

/* komutlar */
$('#vMore').addEventListener('toggle', () => { if ($('#vMore').open) { const r = $('#vMore').getBoundingClientRect(), d = $('#vMore div'); d.style.top = r.bottom + 5 + 'px'; d.style.left = Math.max(6, Math.min(r.left, innerWidth - d.offsetWidth - 6)) + 'px'; } });
const ask = (op, o = {}) => api('ask', { pc: view.id, op, ...o });
$('#vMore').onclick = guard(async e => {
  const b = e.target.closest('div button'); if (!b) return; $('#vMore').open = false;
  if (b.dataset.keys) { tapKeys(b.dataset.keys.split('+')); cv.focus(); return; }
  const n = $('#vName').textContent;
  if (b.dataset.op === 'lock') return confirmDlg(`${n} kilitlensin mi?`, 'Kilitlenen ekran uzaktan açılamaz; Windows şifresi o bilgisayarın başında girilmelidir.', 'Kilitle', () => ask('lock'));
  const re = b.dataset.op === 'restart';
  confirmDlg(re ? `${n} yeniden başlatılsın mı?` : `${n} kapatılsın mı?`, (re ? 'Windows oturumu yeniden açılana kadar bilgisayara uzaktan ulaşılamaz. ' : 'Bilgisayar elle açılana kadar uzaktan ulaşılamaz. ') + 'Kaydedilmemiş işler kaybolabilir.', re ? 'Yeniden başlat' : 'Kapat', () => ask(b.dataset.op));
});
$('#vClip').onclick = guard(async () => {
  const t = el('textarea', { ariaLabel: 'Metin' });
  const f = dialog('Pano', el('p', { textContent: 'Aşağıdaki metin uzak bilgisayarda kopyalanmış olan metindir. Değiştirip geri gönderebilirsiniz.' }), t,
    el('div', { className: 'btns' }, closeB('Kapat'), el('button', { type: 'button', textContent: 'Bana kopyala', onclick: guard(async () => { await navigator.clipboard.writeText(t.value); toast('Kopyalandı'); }) }), el('button', { className: 'main', textContent: 'Uzak panoya gönder' })));
  submit(f, async () => { await ask('clipset', { text: t.value }); $('#dlg').close(); toast('Gönderildi. Uzak bilgisayarda Ctrl+V ile yapıştırın.'); cv.focus(); });
  t.value = (await ask('clipget')).text;
});

/* dosyalar */
let cur = { path: '', up: '' };
const size = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : (n / 1073741824).toFixed(2).replace('.', ',') + ' GB';
const browse = guard(async path => {
  const id = view.id, r = await ask('ls', { path }); if (!view || view.id !== id) return;
  cur = r; $('#fPath').textContent = r.path || 'Bu bilgisayar'; $('#fUp').disabled = !r.path; $('#fPut').disabled = $('#fNew').disabled = !r.path;
  $('#fList').scrollTop = 0;
  const it = r.items || [];
  $('#fList').replaceChildren(...it.map(f => el('div', { className: 'f' + (f.dir ? ' dir' : '') },
    el('button', { textContent: f.name, title: f.name, disabled: !f.dir, onclick: () => browse(f.path) }), el('small', { textContent: f.dir ? '' : size(f.size) }),
    ...(r.path ? [el('button', { className: 'get', textContent: 'Al', title: f.dir ? 'Klasörü .zip olarak indir' : 'Bu bilgisayara indir', onclick: () => el('a', { href: `/api/fs/get?pc=${id}&path=${encodeURIComponent(f.path)}`, download: '' }).click() })] : []))));
  if (!it.length) $('#fList').append(el('p', { textContent: ' Bu klasör boş.' }));
  if (r.total > it.length) $('#fList').append(el('p', { textContent: ` ${r.total} öğeden ilk ${it.length} tanesi gösteriliyor.` }));
});
$('#vFiles').onclick = () => { const f = $('#files'); f.hidden = !f.hidden; if (!f.hidden) browse(''); };
$('#fClose').onclick = () => { $('#files').hidden = true; cv.focus(); };
$('#fHome').onclick = () => browse(''); $('#fUp').onclick = () => browse(cur.up);
$('#fNew').onclick = () => {
  const n = field('Klasör adı', { required: true, maxLength: 120 }), f = dialog('Yeni klasör', n, el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: 'Oluştur' })));
  submit(f, async () => { await ask('mkdir', { path: cur.path, text: n.input.value }); $('#dlg').close(); browse(cur.path); });
};
function send(files) {
  const id = view.id, dir = cur.path; if (!dir) return toast('Önce dosyanın gideceği klasörü açın');
  let chain = Promise.resolve();
  for (const f of files) {
    const bar = el('progress', { max: 1, value: 0 }), row = el('div', {}, f.name, bar); $('#fJobs').append(row);
    chain = chain.then(() => new Promise(done => {
      const x = new XMLHttpRequest(); x.open('POST', `/api/fs/put?pc=${id}&dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(f.name)}`); x.setRequestHeader('X-Uzak', '1');
      x.upload.onprogress = e => { bar.value = e.loaded / (e.total || 1); };
      x.onloadend = () => { let m = {}; try { m = JSON.parse(x.responseText); } catch {}
        if (x.status === 200) row.textContent = f.name + ': gönderildi'; else row.textContent = f.name + ': ' + (m.error || 'gönderilemedi');
        setTimeout(() => row.remove(), 8000); if (view && view.id === id && cur.path === dir) browse(dir); done(); };
      x.send(f);
    }));
  }
}
$('#fPut').onclick = () => $('#fIn').click(); $('#fIn').onchange = e => { send([...e.target.files]); e.target.value = ''; };
const dz = $('#fList');
dz.ondragover = e => { e.preventDefault(); dz.classList.add('drop'); }; dz.ondragleave = () => dz.classList.remove('drop');
dz.ondrop = e => { e.preventDefault(); dz.classList.remove('drop'); send([...e.dataTransfer.files]); };
window.addEventListener('beforeunload', e => { if ($('#fJobs progress')) e.preventDefault(); });
boot();
