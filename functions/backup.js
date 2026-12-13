// DIGICAD Dental — gece yedeği (Firebase'e bağımlı değil, testlerle doğrulanır)
// Her çalışma alanı (db/<ws>) ayrı bir JSON dosyası olarak Storage'da
// backups/<ws>/<YYYY-AA-GG>.json altına yazılır; dizini meta/backups'a
// (yalnız yönetici okur) indirme bağlantısıyla kaydedilir. KEEP_DAYS
// günden eski yedekler silinir. Dosya, Yönetim Sistemi → Ayarlar →
// "Yedek yükle" ile doğrudan geri yüklenebilir biçimdedir.
'use strict';
const KEEP_DAYS = 30;

function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }

// deps: { readDb() → {ws: data}, save(path, text) → url, listFiles(prefix) → [path], deleteFile(path),
//         setIndex(ws, date, rec), removeIndex(ws, date) }
async function runBackup(today, deps) {
  const all = (await deps.readDb()) || {};
  const done = [];
  for (const [ws, data] of Object.entries(all)) {
    if (!data || typeof data !== 'object') continue;
    const path = `backups/${ws}/${today}.json`;
    const text = JSON.stringify(Object.assign({ _yedek: { ws, tarih: today, olusturma: new Date().toISOString(), surum: 1 } }, data));
    const url = await deps.save(path, text);
    const jobs = Object.keys(data.jobs || {}).length, doctors = Object.keys(data.doctors || {}).length;
    await deps.setIndex(ws, today, { path, url, bytes: Buffer.byteLength(text), at: new Date().toISOString(), jobs, doctors });
    // eski yedekleri temizle
    const files = await deps.listFiles(`backups/${ws}/`);
    for (const f of files) {
      const m = /(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
      if (m && daysBetween(m[1], today) > KEEP_DAYS) { await deps.deleteFile(f); await deps.removeIndex(ws, m[1]); }
    }
    done.push({ ws, path, jobs });
  }
  return done;
}
module.exports = { runBackup, KEEP_DAYS };
