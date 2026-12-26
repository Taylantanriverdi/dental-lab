// ═══════════════════════════════════════════════════════
//  QR TESLİM — kamera açık kalır, arka arkaya okutulur. Biten iş okutulduğu an teslim edilir
//  (jobs/<id>/deliveredAt). Makyajdaki ya da son onayı beklenen iş aynı anda
//  Tamamlandı da olur. Makyaja gelmemiş iş (tasarım, kazıma) sorulup teslim edilir,
//  eksik onayı jobs/<id>/missed ile takıldığı kişinin ekranına düşer. Yönetici onayı beklenmez. (deliveryRequest yalnız eski kayıtlarda kalmıştır.)
// ═══════════════════════════════════════════════════════
let _jobsReady = false, allJobsList = [], _tsJobId = null, _appStarted = false;
function startApp() {
  if (_appStarted) return; _appStarted = true;
  document.getElementById('ts-by').value = tsName();
  rtdb.ref(dbRoot + '/jobs').on('value', snap => {
    allJobsList = Object.values(snap.val() || {}).filter(j => j && !j.deleted);
    _jobsReady = true; renderHome(); if (_tsJobId != null) renderJob();
    openFromHash();
  }, err => { console.error(err); toast('Veriler okunamadı: ' + (err && err.message), 'error'); });
}
function staffLogout() {
  if (!confirm('Çıkış yapılsın mı?')) return;
  credForget();
  if (SECURE) fbAuth.signOut().finally(() => location.reload()); else location.reload();
}
function lockPanel(msg) { if (msg) { try { sessionStorage.setItem('teslim_lock_msg', msg); } catch (e) {} } location.reload(); }
function parseId(t) { t = String(t || '').trim(); let m = t.match(/[#?&]job=(\d{1,15})\b/); if (m) return Number(m[1]); m = t.match(/^#?(\d{1,15})$/); return m ? Number(m[1]) : null; }
function findJob(id) { id = Number(id); return allJobsList.find(x => Number(x.id) === id) || allJobsList.find(x => Number(x.approvedFrom) === id) || null; }
function _arr(v) { return (Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : [])).filter(f => f && typeof f === 'object'); }
function renderHome() {
  const it = (j, chip) => `<div class="ts-it" onclick="tsOpen(${Number(j.id)})"><div class="g"><b>${escHtml(j.patient || '—')}</b><small>${escHtml(j.drName || '—')} · ${escHtml(j.type || '')} · #${Number(j.id)}</small></div>${chip}</div>`;
  const wait = allJobsList.filter(j => j.deliveryRequest && !j.deliveredAt).sort((a, b) => String(b.deliveryRequest.at).localeCompare(String(a.deliveryRequest.at))).slice(0, 30);
  const done = allJobsList.filter(j => j.deliveredAt).sort((a, b) => String(b.deliveredAt).localeCompare(String(a.deliveredAt)));
  const today = fmtLocalDay(new Date().toISOString()), n = done.filter(j => fmtLocalDay(j.deliveredAt) === today).length;
  document.getElementById('ts-wait').innerHTML = wait.length ? '<div class="ts-h">Eskiden kalan, onay bekleyenler</div>' + wait.map(j => it(j, '<span class="ts-chip w">onay bekliyor</span>')).join('') : '';
  document.getElementById('ts-doneh').textContent = n ? `Bugün ${n} iş teslim edildi` : 'Son teslim edilenler';
  document.getElementById('ts-done').innerHTML = done.length ? done.slice(0, Math.max(n, 8)).map(j => it(j, `${missedInfo(j) ? '<span class="ts-chip w">onayı eksik</span> ' : ''}<span class="ts-chip d">${fmtLocalDay(j.deliveredAt) === today ? tsClock(j.deliveredAt) : fmtLocalDay(j.deliveredAt)}</span>`)).join('') : '<div style="color:#5b6b6e;font-size:13px">Henüz yok</div>';
}
// ── Tarayıcı ──
const TQ = { stream: null, timer: null, busy: false, det: null, cv: null, key: '', seen: 0, ask: null, res: 0, lock: null, torch: false, cam: 0, camAt: 0, busyAt: 0, vt: -1, vtAt: 0, skip: new Map() };
async function tsScanOpen() {
  const ov = document.getElementById('tq-ov'); ov.hidden = false; document.body.style.overflow = 'hidden';
  TQ.key = ''; TQ.ask = null; TQ.skip.clear(); _round = []; tsRound(); tsResult('', 'Kartı okutun', 'Kamera açık kalır, sırayla okutabilirsiniz.'); tsBeep(''); tsAwake();
  await tsCamera();
}
async function tsCamera() {
  const ov = document.getElementById('tq-ov'), hint = document.getElementById('tq-hint'); hint.textContent = 'Kamera açılıyor…'; tsStop(); const me = ++TQ.cam; TQ.camAt = TQ.vtAt = Date.now(); TQ.vt = -1; TQ.busy = false;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { hint.textContent = 'Bu tarayıcı kamerayı desteklemiyor — iş numarasını yazın.'; return; }
  try {
    const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    if (ov.hidden || me !== TQ.cam) { st.getTracks().forEach(t => t.stop()); return; }
    TQ.stream = st; TQ.camAt = TQ.vtAt = Date.now();
    const v = document.getElementById('tq-video'); v.srcObject = TQ.stream; await v.play().catch(() => {});
    hint.textContent = 'Kartın QR kodunu çerçeveye getirin'; TQ.det = null;
    try { const c = TQ.stream.getVideoTracks()[0].getCapabilities(); document.getElementById('tq-torch').hidden = !(c && c.torch); } catch (e) {}
    if ('BarcodeDetector' in window) { try { const f = await BarcodeDetector.getSupportedFormats(); if (f.includes('qr_code')) TQ.det = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) {} }
    if (ov.hidden || me !== TQ.cam) return;
    clearInterval(TQ.timer); TQ.timer = setInterval(tsTick, 180);
  } catch (e) {
    const d = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    hint.textContent = d ? 'Kamera izni verilmedi. Tarayıcı ayarlarından izin verin ya da iş numarasını yazın.' : 'Kamera açılamadı — iş numarasını yazabilirsiniz.';
  }
}
function tsStop() { clearInterval(TQ.timer); TQ.timer = null; TQ.torch = false; { const b = document.getElementById('tq-torch'); b.hidden = true; b.classList.remove('on'); } if (TQ.stream) { TQ.stream.getTracks().forEach(t => t.stop()); TQ.stream = null; } const v = document.getElementById('tq-video'); if (v) v.srcObject = null; }
function tsScanClose() { tsStop(); TQ.ask = null; try { TQ.lock && TQ.lock.release(); } catch (e) {} TQ.lock = null; document.getElementById('tq-ov').hidden = true; document.body.style.overflow = ''; }
// Görüntü durduysa canlandırır: önce oynatır, 2 sn içinde akmazsa kamerayı yeniden açar
function tsAlive() {
  const v = document.getElementById('tq-video'), now = Date.now(), tr = TQ.stream && TQ.stream.getVideoTracks()[0]; if (!v || !tr) return;
  if (v.currentTime !== TQ.vt) { TQ.vt = v.currentTime; TQ.vtAt = now; }
  if (v.paused) v.play().catch(() => {});
  if (TQ.busy && now - TQ.busyAt > 3000) TQ.busy = false;
  if (document.visibilityState === 'visible' && now - TQ.camAt > 4000 && (tr.readyState === 'ended' || now - TQ.vtAt > 2000)) tsCamera();
}
async function tsTick() {
  tsAlive();
  if (TQ.busy || TQ.ask || _tsJobId != null) return; const v = document.getElementById('tq-video'); if (!v || v.readyState < 2 || !v.videoWidth) return; TQ.busy = true; TQ.busyAt = Date.now();
  try {
    let text = null;
    if (TQ.det) { const r = await TQ.det.detect(v); if (r && r.length) text = r[0].rawValue; }
    else if (window.jsQR) {
      const sc = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * sc), h = Math.round(v.videoHeight * sc);
      if (!TQ.cv) TQ.cv = document.createElement('canvas'); TQ.cv.width = w; TQ.cv.height = h;
      const cx = TQ.cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(v, 0, 0, w, h);
      const q = jsQR(cx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' }); if (q && q.data) text = q.data;
    }
    if (text) tsGot(text);
  } catch (e) {} finally { TQ.busy = false; }
}
// Aynı kart kamerada durdukça tekrar işlenmez; karttan 2,5 sn uzaklaşınca yeniden okunabilir
function tsGot(text) {
  const now = Date.now(), same = text === TQ.key && now - TQ.seen < 2500;
  const id = parseId(text), sj = id && TQ.skip.size ? findJob(id) : null, sk = sj && TQ.skip.get(Number(sj.id));
  // Yeni geri alınan kart hâlâ kameradaysa kendiliğinden yeniden teslim edilmesin; uzaklaştırılıp gösterilince okunur
  if (sk) { if (now - sk < 3000) { TQ.skip.set(Number(sj.id), now); return; } TQ.skip.delete(Number(sj.id)); TQ.key = ''; }
  TQ.seen = now; if (same && !sk) return; TQ.key = text;
  if (!id) { tsResult('err', 'Bu bir iş kartı değil', 'Sipariş kâğıdındaki QR kodu okutun.'); return; }
  tsScanned(id);
}
function tsScanManual() { const i = document.getElementById('tq-num'); const id = parseId(i.value); if (!id) { toast('Geçerli bir iş numarası yazın', 'error'); return; } i.value = ''; i.blur(); TQ.ask = null; tsScanned(id); }
let _round = [];   // bu turda okutulanlar: {ids, prev, name, sub, state, msg}
const tsClock = iso => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
function tsName() { try { return localStorage.getItem('teslim_by') || ''; } catch (e) { return ''; } }
function tsSaveName(v) { try { localStorage.setItem('teslim_by', String(v || '').trim().slice(0, 40)); } catch (e) {} }
let _ac = null;
function tsBeep(kind) {
  try {
    _ac = _ac || new (window.AudioContext || window.webkitAudioContext)(); if (_ac.state === 'suspended') _ac.resume();
    ({ ok: [[880, 0], [1320, .11]], warn: [[520, 0]], err: [[220, 0], [220, .2]] }[kind] || []).forEach(([f, t]) => { const o = _ac.createOscillator(), g = _ac.createGain(); o.frequency.value = f; g.gain.value = .18; o.connect(g); g.connect(_ac.destination); o.start(_ac.currentTime + t); o.stop(_ac.currentTime + t + .12); });
  } catch (e) {}
  try { if (kind && navigator.vibrate) navigator.vibrate(kind === 'ok' ? 80 : [90, 60, 90]); } catch (e) {}
}
// Sonuç şeridi. Dönen numara, yavaş gelen kayıt yanıtının sonraki kartın sonucunu ezmesini önler.
function tsResult(cls, title, sub, ask) {   // ask: onay düğmesinin yazısı
  const el = document.getElementById('tq-res'); el.className = 'tq-res ' + cls;
  el.innerHTML = `<b>${escHtml(title)}</b><span>${escHtml(sub || '')}</span>` + (ask ? '<div class="tq-ask"><button type="button" class="no" onclick="tsAsk(false)">Vazgeç</button><button type="button" onclick="tsAsk(true)">' + escHtml(ask) + '</button></div>' : '');
  if (cls) tsBeep(cls);
  return ++TQ.res;
}
function tsRound() {
  const n = _round.filter(x => x.state !== 'err').length;
  document.getElementById('tq-count').textContent = n ? `${n} iş okutuldu` : 'QR ile teslim';
  document.getElementById('tq-list').innerHTML = _round.map((x, i) => `<div class="tq-li"><button type="button" class="g" onclick="tsOpen(${x.ids[0]})"><b>${{ ok: '✅', save: '📶', err: '❌' }[x.state]} ${escHtml(x.name)}</b><small>${escHtml(x.msg)}</small></button>${x.state === 'err' ? '' : `<button type="button" class="u" ${x.sure ? 'style="background:#B83A32;border-color:#B83A32"' : ''} onclick="tsUndo(${i})">${x.sure ? 'Emin misiniz?' : 'Geri al'}</button>`}</div>`).join('');
}
// ⚠️ Onayı eksik teslim: paketlenip QR ile teslim edilmiş ama tasarım/kazıma adımı programda onaylanmamış iş.
//  jobs/<id>/missed = {wait: 'design'|'mill'|'admin' (sırası gelen), first: ilk takıldığı adım, from: o anki durum, at, by}
//  Teknisyen onayı acceptedAt ile anlaşılır (teslimde boşaltılır); sıra kazımaya geçer. Son adımda wait silinir, doneAt yazılır.
function missedInfo(j) {
  const m = j && j.missed; if (!m || !m.wait || j.deleted || j.status !== 'Tamamlandı' || j.deliveredAt !== m.at) return null;   // teslim geri alındıysa geçersiz
  return { stage: m.wait === 'design' && j.acceptedAt ? 'mill' : m.wait, first: m.first || m.wait, from: m.from || '', at: m.at || '', by: m.by || '' };
}
function tsScanned(id) {
  if (!_jobsReady) { TQ.key = ''; tsResult('warn', 'İşler yükleniyor', 'Birkaç saniye sonra yeniden okutun.'); return; }
  const j = findJob(id);
  if (!j) { tsResult('err', 'İş bulunamadı', '#' + id + ' numaralı iş kayıtlarda yok.'); return; }
  const who = j.patient || 'İsimsiz', st = j.status || 'Bekliyor';
  const open = _open(j);
  if (!open.length) { tsResult('warn', who, `Zaten teslim edildi: ${fmtLocalDay(j.deliveredAt)} ${tsClock(j.deliveredAt)}`); return; }
  if (_ready(j).length) { tsGive(j); return; }
  // Bitmiş kalem yok: paket elde olduğuna göre iş yapılmış ama bir adım programda onaylanmamış
  const bad = open.filter(x => !TS_OK.includes(x.status)); TQ.ask = Number(j.id);
  const n = open.length > 1 ? ` Siparişin ${open.length} kalemi birlikte teslim edilir.` : '';
  if (!bad.length) { tsResult('warn', who, `Siparişin kalan ${open.length} kalemi de teslim edilsin mi? (${open.map(x => x.type || '—').join(', ')})`, 'Evet, teslim et'); return; }
  tsResult('err', who, `ONAYI EKSİK: iş ${missStage(bad[0])[1]}.${n} Paket hazırsa teslim edin, eksik onay ${missWho(bad[0])} ekranına düşer.`, 'Paket hazır, teslim et');
}
// Eksik adım: [anahtar, açıklama]
function missStage(j) {
  if (j.status === 'Üretimde') { const m = (j.mill || {}).state; return ['mill', m === 'machine' || m === 'sinter' ? 'sinterden makyaja gönderilmemiş' : 'kazımada kalmış']; }
  if (!j.techId) return ['admin', 'teknisyene hiç atanmamış'];
  if (j.techDeclinedAt) return ['admin', 'teknisyen tarafından reddedilmiş'];
  if (j.designStatus === 'submitted') return ['admin', 'tasarım onayında kalmış'];
  if (j.designStatus === 'approved') return ['admin', 'kazımaya gönderilmemiş'];
  return ['design', 'tasarımda kalmış'];
}
const missWho = j => ({ mill: 'kazıma', admin: 'yönetici', design: (j.techName || 'teknisyen') + ' (teknisyen)' })[missStage(j)[0]];
function tsAsk(yes) {
  const j = findJob(TQ.ask); TQ.ask = null; TQ.seen = Date.now();
  if (!yes || !j) { tsResult('', 'Kartı okutun', 'Teslim edilmedi.'); return; }
  tsGive(j, true);
}
// Bu aşamalardaki işler sorusuz teslim edilir; öncekiler onayı eksik sayılır
const TS_OK = ['Makyajda', 'Tamamlama Onayı', 'Tamamlandı'];
const _open = j => [j].concat(tsSiblings(j)).filter(x => !x.deliveredAt);
// Bu okutmayla birlikte teslim edilen kalemler: kendisi, aynı siparişin bitmiş kalemleri ve onunla aynı aşamada olanlar
function _ready(j, all) {
  if (all) return _open(j);
  return _open(j).filter(x => TS_OK.includes(x.status) && (x.status !== 'Makyajda' || (!j.deliveredAt && j.status === 'Makyajda')));
}
// Teslimde yazılan alanlar: henüz tamamlanmamışsa iş aynı anda tamamlanır
function deliverFields(j, now, by) {
  const f = { deliveredAt: now, deliveredBy: by, deliveryRequest: null };
  if (!TS_OK.includes(j.status)) {
    const [k, t] = missStage(j); f.missed = { wait: k, first: k, from: t, at: now, by };
    if (k === 'design') { f.acceptedAt = null; f.missed.tech = String(j.techName || '').slice(0, 60); }
  } else if (j.missed) f.missed = null;
  if (j.mill && (j.mill.state === 'machine' || j.mill.state === 'sinter')) Object.assign(f, { 'mill/state': 'done', 'mill/doneAt': Date.parse(now), 'mill/doneBy': by });   // makinede açık kalmasın
  if (j.designStatus === 'submitted') Object.assign(f, { designStatus: 'approved', designApprovedAt: now, designApprovedBy: by });
  if (j.status !== 'Tamamlandı') Object.assign(f, { status: 'Tamamlandı', statusUpdatedAt: now, statusUpdatedBy: by, completedAt: now, completionApprovedBy: by, completionApprovedAt: now, submittedForApprovalAt: null });
  return f;
}
async function tsGive(j, sure) {
  const now = new Date().toISOString(), by = (tsName() || 'Teslimat').slice(0, 40), upd = {}, prev = {};
  const list = _ready(j, sure);
  if (!list.length) return false;
  list.forEach(x => {
    const k = Number(x.id), f = deliverFields(x, now, by + ' (QR)'); prev[k] = {};
    Object.keys(f).forEach(n => { const v = n.split('/').reduce((o, p) => o == null ? undefined : o[p], x); prev[k][n] = v === undefined ? null : v; upd[`${k}/${n}`] = f[n]; });
  });
  const late = tsSiblings(j).filter(x => !list.includes(x) && !x.deliveredAt);
  const name = j.patient || 'İsimsiz', miss = list.filter(x => !TS_OK.includes(x.status)).map(x => missStage(x)[1]);
  const done = 'Teslim edildi' + (list.length > 1 ? `, ${list.length} kalem birlikte` : '');
  const lateT = late.length ? `. DİKKAT: ${late.length} kalem teslim edilmedi (${late.map(x => x.type || '—').join(', ')})` : '';
  const row = { id: Number(j.id), ids: list.map(x => Number(x.id)), at: now, prev, name, state: 'save', msg: 'Kaydediliyor…' };
  _round.unshift(row); tsRound();
  const no = tsResult(late.length || miss.length ? 'warn' : 'ok', name, `${done}${miss.length ? `. Eksik onay bildirildi (${miss[0]})` : ''}${lateT}`);
  // Bağlantı zayıfsa kayıt telefonda bekler; kullanıcı bunu bilsin ama okutmaya devam edebilsin
  const slow = setTimeout(() => { row.msg = 'İnternet bekleniyor, uygulamayı kapatmayın'; tsRound(); if (TQ.res === no) tsResult('warn', name, 'İnternet zayıf. Bağlantı gelince kaydedilecek, uygulamayı kapatmayın.'); }, 5000);
  try {
    await rtdb.ref(`${dbRoot}/jobs`).update(upd);
    clearTimeout(slow); if (row.state === 'save') { row.state = 'ok'; row.msg = `${miss.length ? '⚠️ onayı eksik, ' : ''}${j.drName || '—'}, ${tsClock(now)}`; }
    tsRound(); return true;
  } catch (e) {
    clearTimeout(slow); row.state = 'err'; row.msg = 'Kaydedilemedi, yeniden okutun'; tsRound(); TQ.key = '';
    tsResult('err', name, 'KAYDEDİLEMEDİ. Yeniden okutun. ' + (e && e.message || '')); toast('Kaydedilemedi: ' + (e && e.message), 'error'); return false;
  }
}
// Tarayıcının kendi soru penceresi iPhone'da kamerayı donduruyor; onay düğmenin üstünde alınır (ikinci dokunuş)
async function tsUndo(i, sure) {
  const row = _round[i]; if (!row) return;
  if (!sure && !row.sure) { row.sure = true; tsRound(); setTimeout(() => { if (row.sure) { row.sure = false; tsRound(); } }, 4000); return; }
  row.sure = false;
  const upd = {};
  row.ids.forEach(k => {
    const j = findJob(k), p = row.prev[k]; if (!j || j.deliveredAt !== row.at) return;
    Object.keys(p).forEach(n => { upd[`${k}/${n}`] = p[n]; });   // iş okutulmadan önceki hâline döner
  });
  if (!Object.keys(upd).length) { toast('Bu kayıt sonradan değişti, geri alınamadı', 'error'); return; }
  _round = _round.filter(x => x !== row); tsRound();
  const t = Date.now(); (row.ids.concat(row.id || [])).forEach(k => TQ.skip.set(Number(k), t));
  tsResult('warn', row.name, 'Teslim geri alındı. Yeniden teslim etmek için kartı kameradan çekip tekrar gösterin.');
  try { await rtdb.ref(`${dbRoot}/jobs`).update(upd); } catch (e) { tsResult('err', row.name, 'Geri alınamadı: ' + (e && e.message)); }
}
async function tsTorch() {
  try { const t = TQ.stream.getVideoTracks()[0]; TQ.torch = !TQ.torch; await t.applyConstraints({ advanced: [{ torch: TQ.torch }] }); document.getElementById('tq-torch').classList.toggle('on', TQ.torch); } catch (e) { TQ.torch = false; toast('Işık açılamadı', 'error'); }
}
async function tsAwake() { try { if (navigator.wakeLock) TQ.lock = await navigator.wakeLock.request('screen'); } catch (e) {} }
// Telefon kilitlenip açılınca kamera donar: ekran geri gelince yeniden başlat
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !document.getElementById('tq-ov').hidden) { tsAwake(); tsCamera(); } });
function tsManual() { const i = document.getElementById('ts-num'); const id = parseId(i.value); if (!id) { toast('Geçerli bir iş numarası yazın', 'error'); return; } i.value = ''; tsOpen(id); }
function tsOpen(id) {
  const j = findJob(id);
  if (!j) { try { navigator.vibrate && navigator.vibrate([80, 60, 80]); } catch (e) {} toast('İş bulunamadı (#' + id + ')', 'error'); return; }
  try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
  _tsJobId = Number(j.id); renderJob(); document.getElementById('ts-job').classList.add('open');
}
function tsJobClose() { document.getElementById('ts-job').classList.remove('open'); _tsJobId = null; }
function openFromHash() { const m = (location.hash || '').match(/^#job=(\d+)$/); if (!m || !allJobsList.length) return; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} tsOpen(Number(m[1])); }
// ── İş ekranı: sipariş kâğıdı + tasarım dosyaları + teslim ──
function _teeth(j) { if (j.orderForm && Array.isArray(j.orderForm.teeth)) return j.orderForm.teeth.map(Number); const m = String(j.note || '').match(/^DİŞLER:\s*(.+)$/m); return m ? m[1].split(/[,\s]+/).map(Number).filter(n => n >= 11 && n <= 48) : []; }
function _notes(j) { if (j.orderForm && typeof j.orderForm.notes === 'string') return j.orderForm.notes; return String(j.note || '').split('\n').filter(l => !/^(DİŞLER|MATERYAL|KALEM):/.test(l)).join('\n').trim(); }
function paperHtml(j) {
  const group = j.orderGroupId ? allJobsList.filter(x => x.orderGroupId === j.orderGroupId).sort((a, b) => (a.orderGroupIndex ?? 0) - (b.orderGroupIndex ?? 0) || a.id - b.id) : [j];
  const teeth = new Set(_teeth(j)), sorted = [...teeth].sort((a, b) => a - b);
  const mat = (j.orderForm && j.orderForm.material) || '';
  const color = j.toothColor || (j.orderForm && j.orderForm.color) || '';
  const tb = n => `<button type="button" class="qf-t ${teeth.has(n) ? 'sel' : ''}" disabled>${n}</button>`;
  const quad = q => `<div class="qf-quad">${FDI_QUADRANTS[q].map(tb).join('')}</div>`;
  const qr = window.qrcode ? (() => { try { const x = qrcode(0, 'M'); x.addData(new URL('GelenIslerPaneli.html', location.href).href.split('#')[0].split('?')[0] + '#job=' + Number(j.id)); x.make(); return x.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } catch (e) { return ''; } })() : '';
  return `<div class="qf locked">
    <div class="qf-head">
      <div class="of-logo-wrap qf-logo"><div class="of-logo">DC</div><div class="of-name">DIGICAD DENTAL STUDIO</div>
        <div class="of-addr">Oğuzlar Mh. 1379 Sk. 13/12<br>Balgat / Çankaya / Ankara<br>0(505) 648 18 93 · 0(553) 002 76 76</div></div>
      <div class="qf-qr">${qr}<div class="no">İŞ #${Number(j.id)}${group.length > 1 ? ` +${group.length - 1}` : ''}</div></div>
      <div class="qf-chart"><div class="qf-jaw">${quad('ur')}<span class="qf-mid"></span>${quad('ul')}</div><div class="qf-jaw lower">${quad('br')}<span class="qf-mid"></span>${quad('bl')}</div>
        <div class="of-title">SİPARİŞ TAKİP FORMU</div></div>
    </div>
    <div class="of-row of-row-2 qf-r">
      <div class="of-cell"><div class="of-lbl">KLİNİK / HEKİM</div><div class="qf-val">${escHtml(j.drName || '—')}</div></div>
      <div class="of-cell"><div class="of-lbl">HASTA ADI - SOYADI</div><div class="qf-val">${escHtml(j.patient || '—')}</div></div>
    </div>
    <div class="of-row qf-r"><div class="of-cell"><div class="of-lbl">İŞ TÜRÜ / KALEMLERİ</div>
      ${group.map(l => `<div class="qf-val">${escHtml(String(l.type || '—').toLocaleUpperCase('tr-TR'))} <b>× ${Number(l.qty) || 1}</b></div>`).join('')}</div></div>
    <div class="of-row of-row-2 qf-r">
      <div class="of-cell qf-stack">
        <div><div class="of-lbl">RENK</div><div class="qf-val">${escHtml(color || '—')}</div></div>
        <div><div class="of-lbl">ÜYE SAYISI</div><div class="qf-val">${group.some(x => x.qtyByAdmin) ? group.reduce((n, x) => n + (Number(x.qty) || 0), 0) : (sorted.length || '—')}</div></div>
        <div><div class="of-lbl">TESLİM TARİHİ</div><div class="qf-val">${j.dateout ? fmtDate(j.dateout) : '—'}</div></div>
      </div>
      <div class="of-cell"><div class="of-lbl">MATERYAL</div><div class="mat-list">
        ${ORDER_MATERIALS.map(m => `<label class="mat-row"><input type="checkbox" disabled ${matHas(mat, m) ? 'checked' : ''}><span>${escHtml(m)}</span></label>`).join('')}
      </div></div>
    </div>
    <div class="of-notes-box qf-r"><div class="of-lbl">NOTLAR</div><div class="qf-val" style="white-space:pre-wrap">${escHtml(_notes(j) || '—')}</div></div>
    <div class="of-teeth-summary"><span style="color:var(--text-soft);font-weight:600">Seçilen Dişler:</span> <b>${sorted.length ? escHtml(sorted.join(', ')) : '—'}</b></div>
  </div>`;
}
function filesHtml(j) {
  const sec = (title, files, kind) => {
    if (!files.length) return '';
    return `<div class="ts-files"><h4>${title} (${files.length})</h4>${files.map((f, i) => `<div class="ts-f"><span class="nm" title="${escHtml(f.name || '')}">${escHtml(f.name || 'dosya')}</span>
      ${f.url && Viewer3D.isViewable(f.name) ? `<button type="button" onclick="tsView('${kind}',${i})">🦷 3D</button>` : ''}
      ${f.url ? `<a href="${safeUrl(f.url)}" target="_blank" rel="noopener" download>⬇ İndir</a>` : ''}</div>`).join('')}</div>`;
  };
  const des = _arr(j.designFiles), scan = _arr(j.files);
  return (sec('🎨 Tasarım dosyaları', des, 'design') + sec('📎 Tarama dosyaları', scan, 'scan')) || '<div class="ts-files" style="color:#5b6b6e;font-size:13px">Bu işe yüklenmiş dosya yok.</div>';
}
function tsView(kind, i) {
  const j = findJob(_tsJobId); if (!j) return;
  const files = kind === 'design' ? _arr(j.designFiles) : _arr(j.files);
  const f = files[i]; if (!f) return;
  Viewer3D.open([Object.assign({}, f, kind === 'design' ? { kind: 'design' } : {})], `${j.patient || '—'} · ${f.name || ''}`);
}
function renderJob() {
  const j = findJob(_tsJobId); const b = document.getElementById('ts-jb'), f = document.getElementById('ts-jf');
  if (!j) { b.innerHTML = '<p>İş bulunamadı.</p>'; f.innerHTML = ''; return; }
  _tsJobId = Number(j.id);
  document.getElementById('ts-jt').textContent = `${j.patient || '—'} · #${j.id}`;
  let note = '';
  if (!j.deliveredAt && !TS_OK.includes(j.status)) note = `<div class="ts-note">⚠️ <b>Onayı eksik:</b> iş ${escHtml(missStage(j)[1])}. Paket hazırsa teslim edin; eksik onay ${escHtml(missWho(j))} ekranına düşer.</div>`;
  const notReady = tsSiblings(j).filter(x => !x.deliveredAt && !TS_OK.includes(x.status));
  if (notReady.length) note += `<div class="ts-note">⚠️ Bu siparişin <b>${notReady.length} kalemi</b> henüz hazır değil: ${notReady.map(x => escHtml(x.type || '—') + ' (' + escHtml(x.status || 'Bekliyor') + ')').join(', ')}</div>`;
  b.innerHTML = note + `<div class="ts-paper">${paperHtml(j)}</div>` + filesHtml(j);
  if (j.deliveredAt) f.innerHTML = `<button class="ts-do" disabled>✅ Teslim edildi, ${fmtLocalDay(j.deliveredAt)}</button>` + (fmtLocalDay(j.deliveredAt) === fmtLocalDay(new Date().toISOString()) ? '<button type="button" class="ts-back" onclick="tsUndeliver(this)">↩ Teslimi geri al</button>' : '');
  else if (!TS_OK.includes(j.status)) f.innerHTML = '<button class="ts-do" id="ts-do" style="background:#A6402F" onclick="tsJobGive()">🚚 Paket hazır, teslim et</button>';
  else f.innerHTML = `<button class="ts-do" id="ts-do" onclick="tsJobGive()">🚚 Teslim edildi</button>`;
}
// Aynı siparişin öbür kalemleri (kâğıtta birlikte yazar, birlikte teslim edilir)
function tsSiblings(j) { return j.orderGroupId ? allJobsList.filter(x => x.orderGroupId === j.orderGroupId && Number(x.id) !== Number(j.id)) : []; }
async function tsJobGive() {
  const j = findJob(_tsJobId); if (!j || j.deliveredAt) return;
  document.querySelectorAll('#ts-jf .ts-do').forEach(b => { b.disabled = true; });
  if (await tsGive(j, !TS_OK.includes(j.status))) toast('🚚 Teslim edildi', 'success'); else renderJob();
}
async function tsUndeliver(el) {
  const j = findJob(_tsJobId); if (!j || !j.deliveredAt) return;
  if (el && !el.dataset.sure) { el.dataset.sure = 1; const t = el.textContent; el.textContent = 'Emin misiniz? Geri almak için tekrar dokunun'; setTimeout(() => { delete el.dataset.sure; el.textContent = t; }, 4000); return; }
  const ri = _round.findIndex(x => x.state !== 'err' && x.at === j.deliveredAt && x.ids.includes(Number(j.id))); if (ri >= 0) return tsUndo(ri, true);
  try { await rtdb.ref(`${dbRoot}/jobs/${j.id}`).update({ deliveredAt: null, deliveredBy: null }); _round = _round.filter(x => !x.ids.includes(Number(j.id))); tsRound(); toast('Teslim geri alındı', 'info'); } catch (e) { toast('Hata: ' + (e && e.message), 'error'); }
}
window.addEventListener('hashchange', openFromHash);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (_tsJobId != null) tsJobClose(); else tsScanClose(); } });
