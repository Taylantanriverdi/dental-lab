// DIGICAD bağlantısı — Türkçe ad eşleştirme (bulanık arama)
// "Ceyodent", "ceyo dent", "CEYO DENT DİŞ KLİNİĞİ" aynı kliniği bulur;
// "Ayse Kaya", "AYŞE KAYA" aynı hastayı bulur; küçük yazım hatalarını tolere eder.
'use strict';

const TR_MAP = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'i̇': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'â': 'a', 'î': 'i', 'û': 'u' };

// Klinik adlarında ayırt edici olmayan kelimeler
const CLINIC_STOP = new Set([
  'dis', 'disci', 'klinik', 'klinigi', 'klinikleri', 'poliklinik', 'poliklinigi', 'polikinligi', 'agiz', 've', 'sagligi',
  'merkezi', 'merkez', 'hastanesi', 'hastane', 'dt', 'dr', 'doktor', 'hekim', 'hekimi', 'ltd', 'sti', 'as', 'a', 's',
  'ozel', 'saglik', 'hizmetleri', 'tic', 'san'
]);

function norm(s) {
  return String(s == null ? '' : s)
    .toLocaleLowerCase('tr-TR')
    .normalize('NFC')
    .replace(/i̇|[çğıöşüâîû]/g, ch => TR_MAP[ch] || ch)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
const tokens = s => norm(s).split(' ').filter(Boolean);
const compact = s => norm(s).replace(/ /g, '');

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}
// 0..1 benzerlik
function sim(a, b) {
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

// Bir sorgu kelimesi, aday kelimelerden birine ne kadar uyuyor
function tokenScore(q, cands) {
  let best = 0;
  for (const c of cands) {
    if (c === q) return 1;
    if (q.length >= 3 && c.startsWith(q)) best = Math.max(best, 0.92);
    else if (q.length >= 4 && c.includes(q)) best = Math.max(best, 0.85);
    else best = Math.max(best, sim(q, c) >= 0.75 ? sim(q, c) * 0.9 : 0);
  }
  return best;
}

// Genel eşleşme puanı (0 = eşleşmez, 1 = birebir). stop: önemsiz kelime kümesi
function matchScore(query, target, stop) {
  const qc = compact(query), tc = compact(target);
  if (!qc || !tc) return 0;
  if (qc === tc) return 1;
  const strip = arr => stop ? arr.filter(t => !stop.has(t)) : arr;
  const qt = tokens(query), tt = tokens(target);
  const qs = strip(qt).length ? strip(qt) : qt;
  const ts = strip(tt).length ? strip(tt) : tt;
  const qsc = qs.join(''), tsc = ts.join('');
  if (qsc && qsc === tsc) return 0.98;                 // "ceyodent" ↔ "Ceyo Dent Diş Kliniği"
  if (qsc.length >= 4 && tc.includes(qsc)) return 0.9; // bitişik yazılmış kısım
  if (tsc.length >= 4 && qc.includes(tsc)) return 0.88;
  // kelime kelime: sorgunun her kelimesi bir yerde geçmeli
  const scores = qs.map(q => tokenScore(q, tt));
  if (scores.every(s => s > 0)) return Math.min(0.87, scores.reduce((a, b) => a + b, 0) / scores.length);
  // tek parça yazım hatası: "ceyodnet"
  const whole = sim(qsc, tsc);
  return whole >= 0.8 ? whole * 0.85 : 0;
}

module.exports = { norm, tokens, compact, levenshtein, sim, matchScore, CLINIC_STOP };
