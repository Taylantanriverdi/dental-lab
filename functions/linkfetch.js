// Hekimin gönderdiği paylaşım bağlantısından (WeTransfer, Google Drive, Dropbox,
// doğrudan dosya bağlantısı) dosyayı sunucuda indirip Firebase depolamaya koyar
// ve vakanın dosya listesine ekler. Tarayıcı bu sitelerden doğrudan dosya
// alamadığı (CORS) için indirme sunucuda yapılır.
'use strict';
const crypto = require('crypto');

const MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

class LinkError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

function classify(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch (e) { throw new LinkError('invalid', 'Geçersiz bağlantı'); }
  if (u.protocol !== 'https:') throw new LinkError('invalid', 'Bağlantı https:// ile başlamalı');
  const h = u.hostname.replace(/^www\./, '').toLowerCase();
  if (h === 'we.tl' || h.endsWith('wetransfer.com')) return { kind: 'wetransfer', u };
  if (h === 'drive.google.com' || h === 'docs.google.com' || h === 'drive.usercontent.google.com') return { kind: 'gdrive', u };
  if (h.endsWith('dropbox.com') || h === 'db.tt' || h.endsWith('dropboxusercontent.com')) return { kind: 'dropbox', u };
  if (h === '1drv.ms' || h.endsWith('onedrive.live.com') || h.endsWith('sharepoint.com')) return { kind: 'onedrive', u };
  if (/(^|\.)(localhost|internal|local)$/.test(h) || /^(\d+\.){3}\d+$/.test(h) || h.includes(':')) throw new LinkError('invalid', 'Bu adres desteklenmiyor');
  return { kind: 'direct', u };
}

// WeTransfer: /downloads/<transferId>/<securityHash>  ya da  /downloads/<transferId>/<recipientId>/<securityHash>
function parseWeTransferPath(pathname) {
  const p = pathname.split('/').filter(Boolean);
  const i = p.indexOf('downloads');
  if (i < 0) return null;
  const rest = p.slice(i + 1);
  if (rest.length === 2) return { transferId: rest[0], securityHash: rest[1] };
  if (rest.length >= 3) return { transferId: rest[0], recipientId: rest[1], securityHash: rest[2] };
  return null;
}

function cookieJar() {
  const jar = new Map();
  return {
    take(res) {
      const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
      list.forEach(c => { const kv = String(c).split(';')[0]; const k = kv.split('=')[0].trim(); if (k) jar.set(k, kv); });
    },
    header() { return [...jar.values()].join('; '); }
  };
}

async function resolveWeTransfer(u, fetchImpl) {
  const jar = cookieJar();
  let url = u.href, info = parseWeTransferPath(u.pathname);
  // Kısa bağlantı (we.tl/t-…) → yönlendirmeleri izleyerek asıl adresi bul
  for (let hop = 0; !info && hop < 6; hop++) {
    const r = await fetchImpl(url, { redirect: 'manual', headers: { 'user-agent': UA, cookie: jar.header() } });
    jar.take(r);
    const loc = r.headers.get('location');
    if (!loc) break;
    url = new URL(loc, url).href;
    info = parseWeTransferPath(new URL(url).pathname);
  }
  if (!info) throw new LinkError('unsupported', 'WeTransfer bağlantısı çözülemedi (süresi dolmuş olabilir)');
  // Oturum + güvenlik belirteci
  const page = await fetchImpl('https://wetransfer.com/', { headers: { 'user-agent': UA, cookie: jar.header() } });
  jar.take(page);
  const html = await page.text();
  const m = html.match(/name="csrf-token"\s+content="([^"]+)"/);
  const body = { intent: 'entire_transfer', security_hash: info.securityHash };
  if (info.recipientId) body.recipient_id = info.recipientId;
  const r = await fetchImpl(`https://wetransfer.com/api/v4/transfers/${encodeURIComponent(info.transferId)}/download`, {
    method: 'POST',
    headers: Object.assign({ 'user-agent': UA, 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest', cookie: jar.header() }, m ? { 'x-csrf-token': m[1] } : {}),
    body: JSON.stringify(body)
  });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j || !j.direct_link) {
    const expired = r.status === 404 || /expired|not.?found/i.test(JSON.stringify(j || {}));
    throw new LinkError(expired ? 'expired' : 'unsupported', expired ? 'WeTransfer bağlantısının süresi dolmuş' : 'WeTransfer indirme bağlantısı alınamadı');
  }
  return { url: j.direct_link, fallbackName: `wetransfer_${info.transferId.slice(0, 8)}.zip` };
}

function resolveGDrive(u) {
  if (/\/folders?\//.test(u.pathname)) throw new LinkError('unsupported', 'Google Drive klasör bağlantıları desteklenmiyor — hekimden dosya bağlantısı ya da ZIP isteyin');
  const m = u.pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/) || [null, u.searchParams.get('id')];
  if (!m[1]) throw new LinkError('unsupported', 'Google Drive dosya kimliği bulunamadı');
  return { url: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(m[1])}&export=download&confirm=t`, fallbackName: `drive_${m[1].slice(0, 8)}` };
}

function resolveDropbox(u) {
  const v = new URL(u.href);
  v.searchParams.delete('dl'); v.searchParams.set('dl', '1');
  return { url: v.href, fallbackName: decodeURIComponent(v.pathname.split('/').pop() || 'dropbox_dosya') };
}

async function resolve(raw, fetchImpl) {
  const c = classify(raw);
  if (c.kind === 'wetransfer') return resolveWeTransfer(c.u, fetchImpl);
  if (c.kind === 'gdrive') return resolveGDrive(c.u);
  if (c.kind === 'dropbox') return resolveDropbox(c.u);
  if (c.kind === 'onedrive') throw new LinkError('unsupported', 'OneDrive bağlantıları otomatik indirilemiyor — bağlantıyı açıp indirin, sonra vakaya yükleyin');
  return { url: c.u.href, fallbackName: decodeURIComponent(c.u.pathname.split('/').pop() || 'dosya') };
}

function filenameFrom(res, fallback) {
  const cd = res.headers.get('content-disposition') || '';
  let name = null;
  const star = cd.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  if (star) { try { name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch (e) {} }
  if (!name) { const m = cd.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/); if (m) name = (m[1] || m[2]).trim(); }
  name = String(name || fallback || 'dosya').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').slice(0, 180) || 'dosya';
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (!/\.[a-z0-9]{2,5}$/i.test(name) && type.includes('zip')) name += '.zip';
  return name;
}

// deps: { fetch, createWrite(path, contentType, token) → WritableStream (Node), now() }
async function fetchToStorage(rawUrl, destDir, deps) {
  const fetchImpl = deps.fetch;
  const r0 = await resolve(rawUrl, fetchImpl);
  const res = await fetchImpl(r0.url, { redirect: 'follow', headers: { 'user-agent': UA } });
  if (!res.ok) throw new LinkError(res.status === 404 || res.status === 410 ? 'expired' : 'download', `Dosya indirilemedi (HTTP ${res.status})`);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (type.startsWith('text/html')) throw new LinkError('unsupported', 'Bağlantı bir dosya değil, web sayfası döndürdü (paylaşım izni "bağlantıya sahip herkes" olmalı)');
  const len = +res.headers.get('content-length') || 0;
  if (len > MAX_BYTES) throw new LinkError('too-large', 'Dosya 2 GB sınırından büyük');
  const name = filenameFrom(res, r0.fallbackName);
  const token = crypto.randomUUID();
  const path = `${destDir}/${deps.now()}_${name}`;
  const out = deps.createWrite(path, type || 'application/octet-stream', token);
  let got = 0;
  const reader = res.body.getReader();
  await new Promise(async (resolveP, rejectP) => {
    out.on('error', rejectP);
    out.on('finish', resolveP);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        if (got > MAX_BYTES) { try { reader.cancel(); } catch (e) {} out.destroy(new LinkError('too-large', 'Dosya 2 GB sınırından büyük')); return; }
        if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
      }
      out.end();
    } catch (e) { out.destroy(e); rejectP(e); }
  });
  if (!got) throw new LinkError('download', 'İndirilen dosya boş');
  return { name, path, size: got, token, contentType: type };
}

module.exports = { classify, parseWeTransferPath, resolve, resolveGDrive, resolveDropbox, filenameFrom, fetchToStorage, LinkError, MAX_BYTES };
