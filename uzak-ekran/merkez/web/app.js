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
  $('#gLongL').hidden = st.setup; $('#gLong').checked = true;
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
      else await api('login', { pass: $('#gPass').value, code: $('#gCode').value, long: $('#gLong').checked });
      location.reload();
    } catch (x) { $('#gErr').textContent = x.message; $('#gBtn').disabled = false; }
  };
}

/* ---- ana ekran ---- */
let pcs = [], totp = false; const thumbs = new Map(), cards = new Map(), minis = new Map();
const setSize = v => { document.documentElement.style.setProperty('--w', v + 'px'); store.set('boy', v); };
function start(st) {
  totp = st.totp; $('#home').hidden = false; setSize(store.get('boy', 300));
  $('#search').oninput = draw; $('#btnAdd').onclick = addDlg; $('#btnSet').onclick = settings;
  $('#guvBtn').onclick = guard(totpOn); $('#guvX').onclick = () => { store.set('guvKapat', '1'); warn(); };
  warn(); banner(); panel(); setInterval(draw, 60000);
}
const warn = () => { $('#guv').hidden = totp || !!store.get('guvKapat', ''); };
let backoff = 1000, panelWs = null;
function panel() {
  const ws = panelWs = new WebSocket(wsURL('/ws/panel')); ws.binaryType = 'arraybuffer';
  ws.onopen = () => { backoff = 1000; $('#conn').hidden = true; };
  ws.onmessage = e => {
    if (typeof e.data === 'string') { const old = pcs; pcs = JSON.parse(e.data).pcs; draw(); joined(old); if (view) viewState(); return; }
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
    const img = el('img', { alt: '', hidden: true }), over = el('i'), scr = el('button', { className: 'scr' }, img, over, el('span', { className: 'bag', textContent: 'Bağlan' }));
    const name = el('b'), info = el('small'), ed = el('button', { textContent: '⋯', title: 'Düzenle' });
    c = { root: el('div', { className: 'pc' }, scr, el('div', { className: 'cap' }, el('span', { className: 'dot' }), name, info, ed)), img, over, scr, name, info };
    scr.onclick = () => openView(p.id); ed.onclick = () => editDlg(p.id);
    ed.setAttribute('aria-label', 'Düzenle');
    if (thumbs.has(p.id)) { img.src = thumbs.get(p.id); img.hidden = false; }
    map.set(p.id, c);
  }
  c.root.classList.toggle('off', !p.online); c.root.classList.toggle('cur', !!view && view.id === p.id);
  c.name.textContent = p.name; c.scr.setAttribute('aria-label', p.name + ' bilgisayarına bağlan'); c.name.title = p.name + (p.host ? ' (' + p.host + ')' : '') + (p.ver ? ', sürüm ' + p.ver : '');
  c.info.textContent = p.online ? '' : ago(p.seen); c.scr.disabled = !p.online;
  const t = !p.online ? 'Kapalı' : p.paused ? 'Erişim duraklatıldı' : p.locked ? 'Ekran kilitli' : '';
  c.over.textContent = t; c.over.hidden = !t;
  return c.root;
}
function draw() {
  const g = $('#grid'), q = $('#search').value.trim().toLocaleLowerCase('tr');
  const on = pcs.filter(p => p.online).length;
  $('#count').textContent = pcs.length ? `${pcs.length} bilgisayar, ${on} açık` : '';
  for (const id of cards.keys()) if (!pcs.some(p => p.id === id)) { cards.delete(id); minis.delete(id); }
  $('#search').hidden = pcs.length < 9 && !q;
  const plus = () => el('div', { className: 'pc' }, el('button', { className: 'arti', onclick: addDlg }, el('b', { textContent: '+' }), 'Bilgisayar ekle'));
  const list = pcs.filter(p => !q || (p.name + ' ' + p.place + ' ' + p.host).toLocaleLowerCase('tr').includes(q))
    .sort((a, b) => a.place.localeCompare(b.place, 'tr') || a.name.localeCompare(b.name, 'tr', { numeric: true }));
  const by = new Map(); for (const p of list) by.set(p.place, [...(by.get(p.place) || []), p]);
  const out = [];
  for (const [place, ps] of by) {
    out.push(by.size === 1 && !place ? el('br') : el('h2', {}, place || 'Diğer', el('span', { textContent: `${ps.filter(p => p.online).length}/${ps.length} açık` })), el('div', { className: 'row' }, ...ps.map(p => card(cards, p))));
  }
  if (!q && list.length) out.at(-1).append(plus()); else if (!pcs.length) out.push(el('br'), el('div', { className: 'row' }, plus()));
  else if (!list.length) out.push(el('p', { textContent: 'Aramaya uyan bilgisayar yok.' }));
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
  const l = field('Yeri (isteğe bağlı)', { value: v, placeholder: 'Örnek: Laboratuvar', maxLength: 60 }), dl = el('datalist', { id: 'yerler' });
  new Set(pcs.map(p => p.place).filter(Boolean)).forEach(x => dl.append(el('option', { value: x }))); l.input.setAttribute('list', 'yerler'); l.append(dl); return l;
}
function submit(f, fn) {
  const err = el('p', { className: 'err' }); f.insertBefore(err, f.querySelector('.btns'));
  f.onsubmit = async e => { e.preventDefault(); err.textContent = ''; const b = f.querySelector('button.main'); b.disabled = true; try { await fn(); } catch (x) { err.textContent = x.message; } b.disabled = false; };
}
const isLocal = u => /^https?:\/\/(localhost|127\.|\[::1\])/.test(u);
/* bilgisayar ekleme: tek link, açılan bilgisayar kendiliğinden listeye düşer */
let adding = false;
$('#dlg').addEventListener('close', () => { adding = false; });
async function addDlg() {
  let j; try { j = await api('join'); } catch (e) { return toast(e.message); }
  if (!j.link) return dialog('Önce merkeze internet adresi verin', el('p', { textContent: 'Diğer bilgisayarlar bu merkeze internetten bağlanır. Merkez bilgisayarda UzakEkran-Internet-Adresi.bat dosyasını bir kez çalıştırın, sonra buraya yeniden basın.' }), el('div', { className: 'btns' }, closeB('Tamam')));
  showAdd(j.link);
}
function showAdd(link) {
  const box = el('input', { readOnly: true, value: link, ariaLabel: 'Ekleme linki', onclick: e => e.target.select() });
  const copy = el('button', { type: 'button', className: 'main', textContent: 'Kopyala', onclick: async () => { try { await navigator.clipboard.writeText(link); } catch { box.select(); document.execCommand('copy'); } copy.textContent = 'Kopyalandı'; setTimeout(() => { copy.textContent = 'Kopyala'; }, 2000); } });
  dialog('Bilgisayar ekle', el('p', { textContent: 'Eklemek istediğiniz bilgisayarda bu linki açın ve "İndir ve kur" deyin.' }), el('div', { className: 'link' }, box, copy),
    el('a', { className: 'btn2', target: '_blank', rel: 'noopener', href: 'https://wa.me/?text=' + encodeURIComponent(link), textContent: "WhatsApp'tan gönder" }),
    el('a', { className: 'btn2', href: '/api/join/bat', download: '', textContent: 'Client dosyasını indir (.bat)', title: 'Çalıştıran kişi ad ve şifre yazar' }),
    el('div', { className: 'bekle', textContent: 'Bilgisayar bekleniyor, eklenince burada görünür' }),
    el('div', { className: 'btns' }, el('button', { type: 'button', textContent: 'Linki yenile', title: 'Eski link çalışmaz olur', onclick: guard(async () => { showAdd((await api('join', {})).link); toast('Eski link artık çalışmaz'); }) }), closeB('Kapat')));
  adding = true;
}
function joined(old) {
  if (!adding) return; const p = pcs.find(x => x.online && !old.some(o => o.id === x.id && o.online)); if (!p) return;
  const n = field('Adı', { required: true, maxLength: 60, value: p.name }), y = placeField(p.place);
  const f = dialog('Bilgisayar eklendi', el('p', { textContent: 'İsterseniz tanıyacağınız bir ad verin.' }), n, y, el('div', { className: 'btns' }, el('button', { type: 'button', textContent: 'Bir tane daha', onclick: guard(async () => { await save(); await addDlg(); }) }), el('button', { className: 'main', textContent: 'Tamam' })));
  const save = () => api('pc/edit', { id: p.id, name: n.input.value || p.name, place: y.input.value });
  adding = false; submit(f, async () => { await save(); $('#dlg').close(); }); n.input.select();
}
function editDlg(id) {
  const c = pcs.find(p => p.id === id); if (!c) return;
  const n = field('Bilgisayarın adı', { required: true, maxLength: 60, value: c.name }), p = placeField(c.place);
  const f = dialog('Bilgisayarı düzenle', n, p, el('div', { className: 'btns' },
    el('button', { type: 'button', className: 'danger', textContent: 'Sil', onclick: () => confirmDlg(`${c.name} listeden silinsin mi?`, 'Bağlantısı hemen kesilir. Yeniden eklemek için ekleme linkini o bilgisayarda açın.', 'Sil', () => api('pc/delete', { id })) }), closeB(), el('button', { className: 'main', textContent: 'Kaydet' })));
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
  const row = (t, d, b) => el('div', { className: 'satir' }, el('div', {}, el('h3', { textContent: t }), typeof d === 'string' ? el('p', { textContent: d }) : d), b);
  const btn = (t, f, c = '') => el('button', { type: 'button', textContent: t, className: c, onclick: f });
  chk.textContent = 'Denetle';
  dialog('Ayarlar',
    row('Telefon kodu', totp ? 'Açık' : 'Kapalı. Şifreniz ele geçse bile girişi engeller.', btn(totp ? 'Kapat' : 'Aç', guard(totp ? totpOff : totpOn), totp ? '' : 'main')),
    ...(standalone ? [] : [row('Telefon uygulaması', 'Bilgisayarlara telefonunuzdan bağlanın.', btn('Kur', touch ? phoneSteps : phoneDlg))]),
    ...(touch ? [] : [row('Mini ekran boyutu', '', el('input', { type: 'range', min: 170, max: 560, step: 10, value: store.get('boy', 300), ariaLabel: 'Mini ekran boyutu', oninput: e => setSize(e.target.value) }))]),
    row('Şifre', '', btn('Değiştir', passDlg)),
    row('Kurulum şifresi', 'Client kuracak kişilere yönetici şifreniz yerine bunu verin. Yalnız bilgisayar ekler, paneli açmaz.', btn('Belirle', guard(addPassDlg))),
    row('Sürüm', ver, chk),
    row('Diğer cihazlar', 'Telefon veya bilgisayar kaybolursa oturumlarını kapatın.', btn('Çıkış yaptır', guard(async () => { await api('logout-all', {}); $('#dlg').close(); toast('Diğer cihazlardaki oturumlar kapatıldı'); }))),
    el('div', { className: 'btns' }, btn('Çıkış yap', guard(async () => { await api('logout', {}); location.reload(); })), closeB('Kapat')));
}
async function totpOn() {
  const r = await api('totp/begin', {}), c = field('Uygulamada görünen 6 haneli kod', { required: true, inputMode: 'numeric', maxLength: 6 });
  const f = dialog('Telefon kodu', el('p', { textContent: 'Google Authenticator veya Microsoft Authenticator ile bu kareyi okutun.' }), el('img', { src: r.qr, alt: 'Kurulum karekodu', width: 220 }),
    el('p', {}, 'Okutamıyorsanız anahtarı elle girin: ', el('code', { textContent: r.secret })), c, el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: 'Aç' })));
  submit(f, async () => { await api('totp/enable', { code: c.input.value }); totp = true; warn(); $('#dlg').close(); toast('Telefon kodu açıldı'); });
}
function totpOff() {
  const p = field('Şifreniz', { type: 'password', required: true });
  const f = dialog('Telefon kodunu kapat', p, el('div', { className: 'btns' }, closeB(), el('button', { className: 'main', textContent: 'Kapat' })));
  submit(f, async () => { await api('totp/disable', { pass: p.input.value }); totp = false; warn(); $('#dlg').close(); });
}
async function addPassDlg() {
  const { on } = await api('addpass'), n = field('Kurulum şifresi (en az 10 karakter)', { type: 'password', required: true, autocomplete: 'new-password' });
  const f = dialog('Kurulum şifresi', el('p', { textContent: on ? 'Bir kurulum şifresi var. Yenisini yazarsanız eskisi geçersiz olur.' : 'Bu şifreyle yalnız bilgisayar eklenebilir.' }), n, el('div', { className: 'btns' },
    ...(on ? [el('button', { type: 'button', className: 'danger', textContent: 'Kaldır', onclick: guard(async () => { await api('addpass', { pass: '' }); $('#dlg').close(); toast('Kurulum şifresi kaldırıldı'); }) })] : []), closeB(), el('button', { className: 'main', textContent: 'Kaydet' })));
  submit(f, async () => { await api('addpass', { pass: n.input.value }); $('#dlg').close(); toast('Kurulum şifresi kaydedildi'); });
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
  zm.z = 1; zm.x = zm.y = 0; cr.x = cr.y = .5; kbv = KB0; view = { id, mon: 0, bytes: 0, t: performance.now(), chain: Promise.resolve() };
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
  if (!v.seen) { v.seen = true; viewState(); if (!touch) cv.focus(); awake(); applyZoom(); }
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
  if (!view) return; releaseAll(); const v = view; view = null; v.ws.close(); $('#kb').blur(); awake(); $('#vMore').open = false;
  if (!sw) { $('#view').hidden = true; $('#home').hidden = false; if (document.fullscreenElement) document.exitFullscreen(); draw(); }
}
setInterval(() => { if (!view) return; const n = performance.now(); const kb = view.bytes / 1024 / ((n - view.t) / 1000); view.bytes = 0; view.t = n; $('#vStat').textContent = kb >= 1 ? (kb > 1024 ? (kb / 1024).toFixed(1).replace('.', ',') + ' MB/sn' : Math.round(kb) + ' KB/sn') : ''; }, 2000);
function fit() { const s = $('#stage'), k = Math.min(s.clientWidth / cv.width, s.clientHeight / cv.height); cv.style.width = Math.floor(cv.width * k) + 'px'; cv.style.height = Math.floor(cv.height * k) + 'px'; applyZoom(); }
new ResizeObserver(fit).observe($('#stage'));
window.addEventListener('popstate', () => closeView());
$('#vBack').onclick = () => history.back();
$('#vQ').onchange = () => { store.set('kalite', $('#vQ').value); begin(); cv.focus(); };
$('#vMon').onchange = () => { view.mon = +$('#vMon').value; begin(); cv.focus(); };
$('#vStrip').onclick = () => { const s = $('#strip'); s.hidden = !s.hidden; };
$('#vFull').onclick = async () => {
  if (document.fullscreenElement) return document.exitFullscreen();
  await $('#view').requestFullscreen(); try { await navigator.keyboard.lock(); } catch {} cv.focus();
};

/* fare */
const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
let mv = null, raf = 0; const downB = new Set();
const flush = () => { raf = 0; if (mv) { tx({ t: 'm', ...mv }); mv = null; } };
const moveTo = p => { mv = p; if (!raf) raf = requestAnimationFrame(flush); };
const btnAt = (p, b, d) => { mv = null; tx({ t: 'b', b, d, x: p.x, y: p.y }); };
const clickAt = (p, b = 0) => { btnAt(p, b, true); btnAt(p, b, false); };
cv.addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') return;
  e.preventDefault(); cv.focus(); $('#vMore').open = false; cv.setPointerCapture(e.pointerId);
  if (e.button > 2) return; downB.add(e.button); btnAt(pos(e), e.button, true);
});
cv.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') moveTo(pos(e)); });
cv.addEventListener('pointerup', e => { if (e.pointerType !== 'touch' && downB.delete(e.button)) btnAt(pos(e), e.button, false); });
cv.addEventListener('pointercancel', e => { if (e.pointerType !== 'touch') releaseAll(); });
$('#stage').addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { e.preventDefault(); const k = e.deltaMode === 1 ? 40 : 1.2; tx({ t: 'w', x: e.deltaX * k, y: e.deltaY * k }); }, { passive: false });

/* telefon: yakınlaştırma, imleç ve parmak hareketleri */
const touch = matchMedia('(pointer: coarse)').matches; document.body.classList.toggle('touch', touch);
const zm = { z: 1, x: 0, y: 0 }, cr = { x: .5, y: .5 };
let pad = store.get('mod', 'fare') === 'fare';
const clamp = (v, m) => Math.min(Math.max(v, -m), m);
function applyZoom() {
  const s = $('#stage'), w = cv.offsetWidth * zm.z, h = cv.offsetHeight * zm.z;
  zm.x = clamp(zm.x, Math.max(0, (w - s.clientWidth) / 2)); zm.y = clamp(zm.y, Math.max(0, (h - s.clientHeight) / 2));
  cv.style.transform = zm.z === 1 ? '' : `translate(${zm.x}px,${zm.y}px) scale(${zm.z})`; drawCursor();
}
function drawCursor() {
  const c = $('#imlec'), on = touch && pad && !!view && !!view.seen; c.toggleAttribute('hidden', !on); if (!on) return;
  const r = cv.getBoundingClientRect(), s = $('#stage').getBoundingClientRect();
  c.style.transform = `translate(${r.left - s.left + cr.x * r.width}px,${r.top - s.top + cr.y * r.height}px)`;
}
function follow() { // yakınken görüntü imleci izler
  if (zm.z === 1) return drawCursor();
  const s = $('#stage'), w = cv.offsetWidth * zm.z, h = cv.offsetHeight * zm.z, mx = s.clientWidth * .3, my = s.clientHeight * .3;
  zm.x = clamp(zm.x + (cr.x - .5) * w, mx) - (cr.x - .5) * w; zm.y = clamp(zm.y + (cr.y - .5) * h, my) - (cr.y - .5) * h; applyZoom();
}
function setMod(p) { pad = p; store.set('mod', p ? 'fare' : 'dokun'); $('#aMod').textContent = p ? 'Mod: fare' : 'Mod: dokun'; drawCursor(); }
$('#aMod').onclick = () => { setMod(!pad); toast(pad ? 'Fare modu: parmağınız imleci kaydırır. Dokun: tıkla. İki parmakla dokun: sağ tık. Çift dokunup sürükle: taşı.' : 'Dokunma modu: dokunduğunuz yere tıklanır. Basılı tut: sağ tık.'); };
$('#aSag').onclick = () => clickAt(cr, 2);
$('#aSig').onclick = () => { zm.z = 1; zm.x = zm.y = 0; applyZoom(); };
setMod(pad);
const G = { n: 0 }; const st = $('#stage');
const mid = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2, d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) });
const ptDrop = () => { if (G.drag) { btnAt(cr, 0, false); G.drag = false; } clearTimeout(G.long); };
st.addEventListener('touchstart', e => {
  if (!view || e.target.closest('textarea')) return; e.preventDefault(); $('#vMore').open = false;
  const t = e.touches;
  if (t.length === 1) {
    Object.assign(G, { n: 1, sx: t[0].clientX, sy: t[0].clientY, lx: t[0].clientX, ly: t[0].clientY, t: Date.now(), moved: false, used: false, arm: false });
    if (pad && G.tap) { clearTimeout(G.tap); G.tap = 0; G.arm = true; }
    if (!pad) { const p = pos(t[0]); G.long = setTimeout(() => { if (G.moved) return; G.used = true; Object.assign(cr, p); clickAt(p, 2); navigator.vibrate?.(15); }, 550); }
  } else if (t.length === 2) { ptDrop(); if (G.arm) { G.arm = false; } G.n = 2; G.two = mid(t); G.kind = ''; G.t2 = Date.now(); G.moved = false; }
}, { passive: false });
st.addEventListener('touchmove', e => {
  if (!view || !G.n) return; e.preventDefault(); const t = e.touches;
  if (G.n === 1 && t.length === 1) {
    const x = t[0].clientX, y = t[0].clientY, dx = x - G.lx, dy = y - G.ly;
    if (!G.moved && Math.hypot(x - G.sx, y - G.sy) < 7) return;
    if (!G.moved) { G.moved = true; clearTimeout(G.long); if (G.used) return; if (pad && G.arm) { btnAt(cr, 0, true); G.drag = true; } else if (!pad && zm.z === 1) { Object.assign(cr, pos({ clientX: G.sx, clientY: G.sy })); btnAt(cr, 0, true); G.drag = true; } }
    G.lx = x; G.ly = y; if (G.used) return;
    if (pad) {
      const r = cv.getBoundingClientRect(), k = 1.1 + Math.min(Math.hypot(dx, dy) / 14, 1.6);
      cr.x = Math.min(Math.max(cr.x + dx * k / r.width, 0), .9999); cr.y = Math.min(Math.max(cr.y + dy * k / r.height, 0), .9999); moveTo({ ...cr }); follow();
    } else if (G.drag) { Object.assign(cr, pos(t[0])); moveTo({ ...cr }); }
    else { zm.x += dx; zm.y += dy; applyZoom(); }
  } else if (G.n === 2 && t.length === 2) {
    const m = mid(t), o = G.two;
    if (!G.kind) { if (Math.abs(m.d - o.d) > 22) G.kind = 'zoom'; else if (Math.hypot(m.x - o.x, m.y - o.y) > 12) G.kind = 'wheel'; else return; G.moved = true; G.two = m; return; }
    if (G.kind === 'wheel') tx({ t: 'w', x: -(m.x - o.x) * 3, y: -(m.y - o.y) * 4 });
    else {
      const r = st.getBoundingClientRect(), z = Math.min(Math.max(zm.z * m.d / o.d, 1), 6), k = z / zm.z, cx0 = r.left + r.width / 2, cy0 = r.top + r.height / 2;
      zm.x = (m.x - cx0) - (o.x - cx0 - zm.x) * k; zm.y = (m.y - cy0) - (o.y - cy0 - zm.y) * k; zm.z = z < 1.03 ? 1 : z; applyZoom();
    }
    G.two = m;
  }
}, { passive: false });
const tEnd = e => {
  if (!view || !G.n) return; e.preventDefault(); if (e.touches.length) return;
  const quick = Date.now() - G.t < 300, c = e.type === 'touchcancel'; clearTimeout(G.long);
  if (G.n === 2) { if (!c && !G.moved && Date.now() - G.t2 < 350) { if (!pad) Object.assign(cr, pos({ clientX: G.two.x, clientY: G.two.y })); clickAt(cr, 2); } }
  else if (G.drag) { flush(); ptDrop(); }
  else if (!c && !G.moved && !G.used) {
    if (!pad) { Object.assign(cr, pos({ clientX: G.sx, clientY: G.sy })); if (cr.x >= 0 && cr.x <= 1 && cr.y >= 0 && cr.y <= 1) clickAt(cr); }
    else if (G.arm) { clickAt(cr); clickAt(cr); }
    else if (quick) G.tap = setTimeout(() => { G.tap = 0; clickAt(cr); }, 190);
  }
  G.n = 0; G.arm = false;
};
st.addEventListener('touchend', tEnd, { passive: false }); st.addEventListener('touchcancel', tEnd, { passive: false });

/* telefon: klavye ve özel tuşlar */
const mods = new Set();
const markMods = () => document.querySelectorAll('[data-m]').forEach(b => b.setAttribute('aria-pressed', mods.has(b.dataset.m)));
function dropMods() { for (const m of mods) tx({ t: 'k', c: m, k: '', d: false }); mods.clear(); markMods(); }
const tapped = (b, f) => { b.addEventListener('touchstart', e => { G.kx = e.touches[0].clientX; }, { passive: true }); b.addEventListener('touchend', e => { e.preventDefault(); if (Math.abs(e.changedTouches[0].clientX - G.kx) < 9) f(); }); b.addEventListener('mousedown', e => e.preventDefault()); b.addEventListener('click', f); };
document.querySelectorAll('[data-m]').forEach(b => tapped(b, () => {
  const m = b.dataset.m;
  if (mods.has(m)) { mods.delete(m); tx({ t: 'k', c: m, k: '', d: false }); } else { mods.add(m); tx({ t: 'k', c: m, k: '', d: true }); } markMods();
}));
document.querySelectorAll('[data-k]').forEach(b => tapped(b, () => { tapKeys([b.dataset.k]); dropMods(); }));
const kbOpen = o => { document.body.classList.toggle('klavye', o); $('#tuslar').hidden = !o; $('#aKb').setAttribute('aria-pressed', o); if (!o) dropMods(); };
tapped($('#aKb'), () => { const k = $('#kb'); if (document.activeElement === k) k.blur(); else k.focus(); });
if (window.visualViewport && touch) {
  const v = visualViewport, f = () => { const d = document.documentElement.style; d.setProperty('--vh', v.height + 'px'); d.setProperty('--vy', v.offsetTop + 'px'); };
  v.addEventListener('resize', f); v.addEventListener('scroll', f); f();
}

/* telefon: uygulama gibi davranma */
let lock = null, hidAt = 0;
async function awake() { try { if (view && !document.hidden) lock = await navigator.wakeLock.request('screen'); else { await lock?.release(); lock = null; } } catch {} }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hidAt = Date.now(); if (view) releaseAll(); return; }
  awake();
  if (hidAt && Date.now() - hidAt > 8000) { panelWs?.close(); if (view) view.ws.close(); } // arka planda donan bağlantıyı tazele
});
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let askInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); askInstall = e; });
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
function banner() {
  if (!touch || standalone || store.get('kurKapat', '')) return;
  $('#kur').hidden = false; $('#kur span').textContent = 'Uygulama olarak ana ekrana ekleyin';
  $('#kurX').onclick = () => { $('#kur').hidden = true; store.set('kurKapat', '1'); };
  $('#kurBtn').onclick = async () => { if (askInstall) { askInstall.prompt(); await askInstall.userChoice; askInstall = null; $('#kur').hidden = true; } else phoneSteps(); };
}
const stepsIOS = ['Bu sayfayı Safari ile açın.', 'Paylaş düğmesine (yukarı oklu kare) basın.', '"Ana Ekrana Ekle" deyin ve Ekle\'ye basın.'], stepsAnd = ['Bu sayfayı Chrome ile açın.', 'Sağ üstteki üç noktaya basın.', '"Ana ekrana ekle" veya "Uygulamayı yükle" deyin.'];
const ol = a => el('ol', {}, ...a.map(t => el('li', { textContent: t })));
function phoneSteps() { dialog('Telefona kur', ol(ios ? stepsIOS : stepsAnd), el('p', { textContent: 'Sonra ana ekrandaki Uzak Ekran simgesinden açıp bir kez giriş yapın.' }), el('div', { className: 'btns' }, closeB('Tamam'))); }
async function phoneDlg() {
  let u = location.origin;
  if (isLocal(u)) { try { const l = (await api('join')).link; u = l && new URL(l).origin; } catch (e) { return toast(e.message); } }
  if (!u) return addDlg();
  dialog('Telefon uygulaması', el('p', { textContent: 'Telefonun kamerasıyla bu kareyi okutun, açılan sayfayı ana ekrana ekleyin.' }), el('img', { src: '/api/qr?u=' + encodeURIComponent(u), alt: 'Panel adresinin karekodu', width: 220 }), el('p', {}, el('code', { textContent: u })),
    el('h3', { textContent: 'iPhone' }), ol(stepsIOS), el('h3', { textContent: 'Android' }), ol(stepsAnd), el('div', { className: 'btns' }, closeB('Tamam')));
}

/* klavye */
let altgr = false;
cv.addEventListener('keydown', e => {
  if (e.isComposing) return; e.preventDefault(); e.stopPropagation();
  if (e.key === 'AltGraph') { if (!altgr) tx({ t: 'k', c: 'ControlLeft', d: false }); altgr = true; return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !altgr && navigator.clipboard?.readText) {
    if (e.code === 'KeyV') { if (!e.repeat) paste(); return; }
    if ((e.code === 'KeyC' || e.code === 'KeyX') && !e.repeat) copyBack();
  }
  if (e.key === 'Dead' || e.key === 'Process' || e.code === 'CapsLock' || e.code === 'NumLock') return;
  if ((altgr || e.getModifierState('AltGraph')) && [...e.key].length === 1) return tx({ t: 'x', s: e.key });
  tx({ t: 'k', c: e.code, k: e.key, d: true });
});
cv.addEventListener('keyup', e => { e.preventDefault(); if (e.key === 'AltGraph' || e.code === 'AltRight') { altgr = false; return; } tx({ t: 'k', c: e.code, k: e.key, d: false }); });
// Ctrl+C / Ctrl+V iki bilgisayar arasında kendiliğinden çalışır (yalnız metin).
let lastClip = null, ctl = false;
for (const t of ['keydown', 'keyup']) cv.addEventListener(t, e => { ctl = e.ctrlKey; }, true);
async function paste() {
  const v = view;
  try { const t = await navigator.clipboard.readText(); if (t && t !== lastClip && v === view) { await ask('clipset', { text: t }); lastClip = t; } } catch {}
  if (v !== view) return;
  tapKeys(['ControlLeft', 'KeyV']); if (ctl) tx({ t: 'k', c: 'ControlLeft', k: '', d: true }); // Ctrl hâlâ basılıysa sonraki kısayol da çalışsın
}
function copyBack() {
  const v = view;
  setTimeout(async () => { try { if (v !== view) return; const t = (await ask('clipget')).text; if (t && t !== lastClip && v === view) { await navigator.clipboard.writeText(t); lastClip = t; } } catch {} }, 350);
}
function releaseAll() { altgr = ctl = false; downB.clear(); mods.clear(); markMods(); tx({ t: 'up' }); }
cv.addEventListener('blur', releaseAll); window.addEventListener('blur', releaseAll);
// Telefon klavyesi harfleri tek tek bildirmez; kutudaki farka bakılır.
const KB0 = '\u00a0\u00a0'; let kbv = KB0;
$('#kb').addEventListener('input', e => {
  const k = e.target, now = k.value; let i = 0; while (i < now.length && i < kbv.length && now[i] === kbv[i]) i++;
  for (let n = [...kbv.slice(i)].length; n > 0; n--) tapKeys(['Backspace']);
  const add = now.slice(i);
  if (add && mods.size === 1 && mods.has('ShiftLeft')) { const t = add.toLocaleUpperCase('tr'); dropMods(); tx({ t: 'x', s: t }); }
  else if (mods.size && add) { for (const c of add) { const o = c === ' ' ? 'Space' : /[a-z]/i.test(c) ? 'Key' + c.toUpperCase() : 'T' + c; tx({ t: 'k', c: o, k: c.toLocaleLowerCase('tr'), d: true }); tx({ t: 'k', c: o, k: c, d: false }); } }
  else for (const p of add.split(/(\n)/)) { if (p === '\n') tapKeys(['Enter']); else if (p) tx({ t: 'x', s: p.replaceAll('\u00a0', ' ') }); }
  if (mods.size) dropMods();
  kbv = now; if (!e.isComposing) { k.value = kbv = KB0; k.setSelectionRange(2, 2); }
});
$('#kb').addEventListener('compositionend', e => setTimeout(() => { e.target.value = kbv = KB0; e.target.setSelectionRange(2, 2); }));
$('#kb').addEventListener('focus', e => { e.target.value = kbv = KB0; e.target.setSelectionRange(2, 2); kbOpen(true); });
$('#kb').addEventListener('blur', () => kbOpen(false));
function tapKeys(cs) { const k = c => c.startsWith('Key') ? c[3].toLowerCase() : c; cs.forEach(c => tx({ t: 'k', c, k: k(c), d: true })); [...cs].reverse().forEach(c => tx({ t: 'k', c, k: k(c), d: false })); }

/* komutlar */
$('#vMore').addEventListener('toggle', () => { if ($('#vMore').open) { const r = $('#vMore').getBoundingClientRect(), d = $('#vMore div'); d.style.top = r.bottom + 5 + 'px'; d.style.left = Math.max(6, Math.min(r.left, innerWidth - d.offsetWidth - 6)) + 'px'; } });
const ask = (op, o = {}) => api('ask', { pc: view.id, op, ...o });
$('#vMore').onclick = guard(async e => {
  const b = e.target.closest('div button'); if (!b) return; $('#vMore').open = false;
  if (b.dataset.git) return $('#' + b.dataset.git).click();
  if (!b.dataset.keys && !b.dataset.op) return;
  if (b.dataset.keys) { tapKeys(b.dataset.keys.split('+')); cv.focus(); return; }
  const n = $('#vName').textContent;
  if (b.dataset.op === 'lock') return confirmDlg(`${n} kilitlensin mi?`, 'Kilitlenen ekran uzaktan açılamaz; Windows şifresi o bilgisayarın başında girilmelidir.', 'Kilitle', () => ask('lock'));
  const re = b.dataset.op === 'restart';
  confirmDlg(re ? `${n} yeniden başlatılsın mı?` : `${n} kapatılsın mı?`, (re ? 'Windows oturumu yeniden açılana kadar bilgisayara uzaktan ulaşılamaz. ' : 'Bilgisayar elle açılana kadar uzaktan ulaşılamaz. ') + 'Kaydedilmemiş işler kaybolabilir.', re ? 'Yeniden başlat' : 'Kapat', () => ask(b.dataset.op));
});
$('#vClip').onclick = guard(async () => {
  const t = el('textarea', { ariaLabel: 'Metin' });
  const f = dialog('Kopyalanan metin', el('p', { textContent: 'Uzak bilgisayarda en son kopyalanan metin.' }), t,
    el('div', { className: 'btns' }, closeB('Kapat'), el('button', { type: 'button', textContent: 'Bana kopyala', onclick: guard(async () => { await navigator.clipboard.writeText(t.value); toast('Kopyalandı'); }) }), el('button', { className: 'main', textContent: 'Uzak bilgisayara gönder' })));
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
