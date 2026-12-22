// ═══════════════════════════════════════════════════════
//  QR TESLİM — yalnız teslimat: QR okut → tasarım dosyaları + sipariş kâğıdı → "Teslim edildi".
//  "Teslim edildi" doğrudan teslim yazmaz: jobs/<id>/deliveryRequest yazar, Yönetim Sistemi → Onay Bekleyen → Teslim Onayı'nda
//  yönetici onaylayınca deliveredAt dolar.
// ═══════════════════════════════════════════════════════
let allJobsList = [], _tsJobId = null, _appStarted = false;
function startApp() {
  if (_appStarted) return; _appStarted = true;
  rtdb.ref(dbRoot + '/jobs').on('value', snap => {
    allJobsList = Object.values(snap.val() || {}).filter(j => j && !j.deleted);
    renderHome(); if (_tsJobId != null) renderJob();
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
  const done = allJobsList.filter(j => j.deliveredAt && /onaylandı/.test(String(j.deliveredBy || ''))).sort((a, b) => String(b.deliveredAt).localeCompare(String(a.deliveredAt))).slice(0, 8);
  document.getElementById('ts-wait').innerHTML = wait.length ? wait.map(j => it(j, '<span class="ts-chip w">onay bekliyor</span>')).join('') : '<div style="color:#5b6b6e;font-size:13px">Yok</div>';
  document.getElementById('ts-done').innerHTML = done.length ? done.map(j => it(j, `<span class="ts-chip d">${fmtLocalDay(j.deliveredAt)}</span>`)).join('') : '<div style="color:#5b6b6e;font-size:13px">Henüz yok</div>';
}
// ── Tarayıcı ──
const TQ = { stream: null, timer: null, busy: false, det: null, cv: null, last: 0 };
async function tsScanOpen() {
  const ov = document.getElementById('tq-ov'); ov.hidden = false; document.body.style.overflow = 'hidden';
  const hint = document.getElementById('tq-hint'); hint.textContent = 'Kamera açılıyor…';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { hint.textContent = 'Bu tarayıcı kamerayı desteklemiyor — iş numarasını yazın.'; return; }
  try {
    TQ.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    if (ov.hidden) { tsStop(); return; }
    const v = document.getElementById('tq-video'); v.srcObject = TQ.stream; await v.play().catch(() => {});
    hint.textContent = 'Kartın QR kodunu çerçeveye getirin'; TQ.det = null;
    if ('BarcodeDetector' in window) { try { const f = await BarcodeDetector.getSupportedFormats(); if (f.includes('qr_code')) TQ.det = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) {} }
    clearInterval(TQ.timer); TQ.timer = setInterval(tsTick, 180);
  } catch (e) {
    const d = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    hint.textContent = d ? 'Kamera izni verilmedi. Tarayıcı ayarlarından izin verin ya da iş numarasını yazın.' : 'Kamera açılamadı — iş numarasını yazabilirsiniz.';
  }
}
function tsStop() { clearInterval(TQ.timer); TQ.timer = null; if (TQ.stream) { TQ.stream.getTracks().forEach(t => t.stop()); TQ.stream = null; } const v = document.getElementById('tq-video'); if (v) v.srcObject = null; }
function tsScanClose() { tsStop(); document.getElementById('tq-ov').hidden = true; document.body.style.overflow = ''; }
async function tsTick() {
  if (TQ.busy) return; const v = document.getElementById('tq-video'); if (!v || v.readyState < 2 || !v.videoWidth) return; TQ.busy = true;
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
function tsGot(text) {
  const now = Date.now(); if (now - TQ.last < 1500) return; TQ.last = now;
  const id = parseId(text);
  if (!id) { document.getElementById('tq-hint').textContent = 'Bu bir iş kartı QR kodu değil'; return; }
  tsOpen(id, true);
}
function tsScanManual() { const i = document.getElementById('tq-num'); const id = parseId(i.value); if (!id) { toast('Geçerli bir iş numarası yazın', 'error'); return; } i.value = ''; tsOpen(id, true); }
function tsManual() { const i = document.getElementById('ts-num'); const id = parseId(i.value); if (!id) { toast('Geçerli bir iş numarası yazın', 'error'); return; } i.value = ''; tsOpen(id); }
function tsOpen(id, fromScan) {
  const j = findJob(id);
  if (!j) { try { navigator.vibrate && navigator.vibrate([80, 60, 80]); } catch (e) {} toast('İş bulunamadı (#' + id + ')', 'error'); return; }
  try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
  if (fromScan) tsScanClose();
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
  const canDeliver = j.status === 'Tamamlandı' || j.status === 'Tamamlama Onayı';
  if (!canDeliver && j.status === 'Makyajda') note = `<div class="ts-note">İş <b>makyajda</b>. Bittiyse önce "İş tamamlandı" deyin; sonra teslim edebilirsiniz.</div>`;
  else if (!canDeliver) note = `<div class="ts-note">Bu iş henüz <b>tamamlanmadı</b> (durum: ${escHtml(j.status || 'Bekliyor')}). Teslim edilemez.</div>`;
  else if (j.status === 'Tamamlama Onayı') note = `<div class="ts-note">İş tamamlandı olarak bildirildi; yönetici onayı bekliyor. Teslim edebilirsiniz.</div>`;
  const notReady = tsSiblings(j).filter(x => !x.deliveredAt && !['Tamamlandı', 'Tamamlama Onayı'].includes(x.status));
  if (notReady.length) note += `<div class="ts-note">⚠️ Bu siparişin <b>${notReady.length} kalemi</b> henüz hazır değil: ${notReady.map(x => escHtml(x.type || '—') + ' (' + escHtml(x.status || 'Bekliyor') + ')').join(', ')}</div>`;
  b.innerHTML = note + `<div class="ts-paper">${paperHtml(j)}</div>` + filesHtml(j);
  if (j.deliveredAt) f.innerHTML = `<button class="ts-do" disabled>✅ Teslim edildi — ${fmtLocalDay(j.deliveredAt)}</button>`;
  else if (j.deliveryRequest) f.innerHTML = `<button class="ts-do wait" disabled>⏳ Yönetici onayı bekleniyor</button><button type="button" style="margin-top:8px;width:100%;border:1.5px solid #cfd8d6;background:#f4f7f6;border-radius:12px;padding:11px;font:inherit;font-weight:700;cursor:pointer" onclick="tsWithdraw()">↩ Bildirimi geri çek</button>`;
  else if (j.status === 'Makyajda') f.innerHTML = `<button class="ts-do wait" id="ts-comp" onclick="tsComplete()">✅ İş tamamlandı mı?</button>`;
  else if (!canDeliver) f.innerHTML = `<button class="ts-do" disabled>🚚 Teslim edildi</button>`;
  else { let nm = ''; try { nm = localStorage.getItem('teslim_by') || ''; } catch (e) {}
    f.innerHTML = `<div class="ts-by"><label for="ts-by">Teslim eden</label><input id="ts-by" value="${escHtml(nm)}" placeholder="Adınız (isteğe bağlı)" maxlength="40"></div><button class="ts-do" id="ts-do" onclick="tsDeliver()">🚚 Teslim edildi</button>`; }
}
// Aynı siparişin öbür kalemleri (kâğıtta birlikte yazar, birlikte teslim edilir)
function tsSiblings(j) { return j.orderGroupId ? allJobsList.filter(x => x.orderGroupId === j.orderGroupId && Number(x.id) !== Number(j.id)) : []; }
async function tsDeliver() {
  const j = findJob(_tsJobId); if (!j || (j.status !== 'Tamamlandı' && j.status !== 'Tamamlama Onayı') || j.deliveredAt || j.deliveryRequest) return;
  const by = (document.getElementById('ts-by').value || '').trim().slice(0, 40) || 'Teslimat';
  try { localStorage.setItem('teslim_by', by === 'Teslimat' ? '' : by); } catch (e) {}
  const btn = document.getElementById('ts-do'); if (btn) btn.disabled = true;
  try {
    const req = { at: new Date().toISOString(), by }, upd = { [`${j.id}/deliveryRequest`]: req };
    const more = tsSiblings(j).filter(x => (x.status === 'Tamamlandı' || x.status === 'Tamamlama Onayı') && !x.deliveredAt && !x.deliveryRequest);
    more.forEach(x => { upd[`${x.id}/deliveryRequest`] = req; });
    await rtdb.ref(`${dbRoot}/jobs`).update(upd);
    try { navigator.vibrate && navigator.vibrate(80); } catch (e) {}
    toast(`🚚 ${more.length ? (more.length + 1) + ' kalem' : 'Teslim'} bildirildi — yönetici onayı bekleniyor`, 'success');
  } catch (e) { toast('Kaydedilemedi: ' + (e && e.message), 'error'); if (btn) btn.disabled = false; }
}
async function tsComplete() {
  const j = findJob(_tsJobId); if (!j || j.status !== 'Makyajda') return;
  if (!confirm(`"${j.patient || 'İş'}" makyajı bitti, iş tamamlandı mı? (Yönetici onayına da gider)`)) return;
  const btn = document.getElementById('ts-comp'); if (btn) btn.disabled = true;
  const now = new Date().toISOString();
  try {
    await rtdb.ref(`${dbRoot}/jobs/${j.id}`).update({ status: 'Tamamlama Onayı', statusUpdatedAt: now, submittedForApprovalAt: now });
    toast('✅ Tamamlandı olarak bildirildi — artık teslim edebilirsiniz', 'success');
  } catch (e) { toast('Kaydedilemedi: ' + (e && e.message), 'error'); if (btn) btn.disabled = false; }
}
async function tsWithdraw() {
  const j = findJob(_tsJobId); if (!j || !j.deliveryRequest) return;
  if (!confirm('Teslim bildirimi geri çekilsin mi?')) return;
  try { await rtdb.ref(`${dbRoot}/jobs/${j.id}/deliveryRequest`).remove(); toast('Geri çekildi', 'info'); } catch (e) { toast('Hata: ' + (e && e.message), 'error'); }
}
window.addEventListener('hashchange', openFromHash);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!document.getElementById('tq-ov').hidden) tsScanClose(); else tsJobClose(); } });
