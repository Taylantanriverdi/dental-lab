const assert = require('assert');
const { jobMessage, submissionMessage, deliver, stageOf, jobStaffEvents, submissionStaffEvent, morningSummary, routeEvent, istanbulDate, APP } = require('./notify');
const { runBackup } = require('./backup');
let n = 0; const t = (name, fn) => Promise.resolve(fn()).then(() => { n++; console.log('PASS', name); });
(async () => {
  const base = { drId: 101, patient: 'AYŞE K', type: 'Zirkonya Kron', status: 'Bekliyor' };
  await t('stage map', () => { assert.equal(stageOf({ status: 'Makyajda' }), 'production'); assert.equal(stageOf({ status: 'Tamamlandı', deliveredAt: 'x' }), 'delivered'); });
  await t('no msg on creation', () => assert.equal(jobMessage(null, base, 1), null));
  await t('Bekliyor→Tasarımda same stage: no msg', () => assert.equal(jobMessage(base, { ...base, status: 'Tasarımda' }, 1), null));
  await t('→Üretimde msg', () => { const m = jobMessage(base, { ...base, status: 'Üretimde' }, 7); assert.match(m.body, /AYŞE K — Zirkonya Kron: üretime alındı/); assert.equal(m.drId, 101); assert.match(m.url, /#job=7$/); });
  await t('Üretimde→Makyajda same stage: no msg', () => assert.equal(jobMessage({ ...base, status: 'Üretimde' }, { ...base, status: 'Makyajda' }, 1), null));
  await t('→Tamamlandı → rate link', () => { const m = jobMessage({ ...base, status: 'Tamamlama Onayı' }, { ...base, status: 'Tamamlandı' }, 9); assert.match(m.url, /#rate=9$/); assert.match(m.body, /tamamlandı/); });
  await t('delivered', () => { const m = jobMessage({ ...base, status: 'Tamamlandı' }, { ...base, status: 'Tamamlandı', deliveredAt: 'x' }, 9); assert.match(m.body, /teslim edildi/); });
  await t('design revision', () => { const m = jobMessage({ ...base, status: 'Tasarımda', designStatus: 'submitted' }, { ...base, status: 'Tasarımda', designStatus: 'revision' }, 3); assert.match(m.body, /tasarım düzenleniyor/); });
  await t('price edit: no msg', () => assert.equal(jobMessage({ ...base, status: 'Üretimde' }, { ...base, status: 'Üretimde', price: 5 }, 1), null));
  await t('deleted: no msg', () => assert.equal(jobMessage(base, { ...base, status: 'Üretimde', deleted: true }, 1), null));
  await t('no drId: no msg', () => assert.equal(jobMessage(base, { ...base, drId: null, status: 'Üretimde' }, 1), null));
  await t('submission Yeni→Aktarıldı', () => { const m = submissionMessage({ status: 'Yeni', drId: 5 }, { status: 'Aktarıldı', drId: 5, patient: 'P', jobType: 'Kron' }, 2); assert.match(m.body, /işleme alındı/); });
  await t('submission other change: none', () => assert.equal(submissionMessage({ status: 'Yeni', drId: 5 }, { status: 'Yeni', drId: 5, notes: 'x' }, 2), null));
  await t('deliver: sends to all tokens, removes dead ones', async () => {
    const removed = []; let sentMsgs;
    const deps = {
      getTokens: async (path) => { assert.equal(path, 'db/digicad/pushTokens/101'); return { a: { t: 'tokA' }, b: { t: 'tokB' }, c: { t: '' } }; },
      send: async msgs => { sentMsgs = msgs; return [{ success: true }, { success: false, error: { code: 'messaging/registration-token-not-registered' } }]; },
      removeToken: async (path, k) => removed.push(k)
    };
    const r = await deliver('digicad', jobMessage(base, { ...base, status: 'Üretimde' }, 7), deps);
    assert.equal(r.sent, 1); assert.deepEqual(removed, ['b']); assert.equal(sentMsgs.length, 2);
    assert.equal(sentMsgs[0].data.tag, 'job-7'); assert.equal(sentMsgs[0].webpush.headers.Urgency, 'high');
    assert.ok(Object.values(sentMsgs[0].data).every(v => typeof v === 'string'));
  });
  await t('deliver: no tokens → nothing sent', async () => { const r = await deliver('digicad', { drId: 1, title: 'x', body: 'y', url: 'u', tag: 't' }, { getTokens: async () => null, send: async () => { throw new Error('should not send'); }, removeToken: async () => {} }); assert.equal(r.sent, 0); });

  // ── laboratuvar / teknisyen olayları ──
  const J = { drId: 101, drName: 'AYŞE', patient: 'HASTA X', type: 'Kron', status: 'Tasarımda', techId: 7, techName: 'Ali', dateout: '2026-12-20' };
  await t('design submitted → lab', () => { const e = jobStaffEvents({ ...J, designStatus: 'waiting' }, { ...J, designStatus: 'submitted' }, 5); assert.equal(e.length, 1); assert.equal(e[0].to, 'lab'); assert.match(e[0].body, /HASTA X — Kron · Ali — onayınızı bekliyor/); assert.equal(e[0].urlFor({ role: 'staff' }), APP.staff + '#job=5'); assert.equal(e[0].urlFor({ role: 'admin' }), APP.admin); });
  await t('tech assigned → tech', () => { const e = jobStaffEvents({ ...J, techId: null }, J, 5); assert.equal(e.length, 1); assert.equal(e[0].to, 'tech'); assert.equal(e[0].techId, 7); assert.match(e[0].body, /teslim 20\.12/); });
  await t('tech reassigned → new tech', () => { const e = jobStaffEvents(J, { ...J, techId: 8 }, 5); assert.equal(e[0].techId, 8); });
  await t('approved job created with tech → tech', () => { const e = jobStaffEvents(null, J, 5); assert.equal(e.length, 1); assert.equal(e[0].to, 'tech'); });
  await t('revision → tech with note', () => { const e = jobStaffEvents({ ...J, designStatus: 'submitted' }, { ...J, designStatus: 'revision', designRevisionNote: 'kontakt aç' }, 5); assert.equal(e.length, 1); assert.match(e[0].body, /kontakt aç/); });
  await t('status change only → no lab/tech event', () => assert.equal(jobStaffEvents(J, { ...J, status: 'Tamamlama Onayı' }, 5).length, 0));
  await t('→Makyajda → only finish event', () => { const e = jobStaffEvents({ ...J, status: 'Üretimde' }, { ...J, status: 'Makyajda' }, 5); assert.equal(e.length, 1); assert.equal(e[0].to, 'finish'); assert.match(e[0].url, /mod=makyaj#job=5$/); });
  await t('→Üretimde → only mill event', () => { const e = jobStaffEvents(J, { ...J, status: 'Üretimde' }, 5); assert.equal(e.length, 1); assert.equal(e[0].to, 'mill'); });
  await t('completed job reassigned → no tech event', () => assert.equal(jobStaffEvents({ ...J, status: 'Tamamlandı', techId: null }, { ...J, status: 'Tamamlandı' }, 5).length, 0));
  await t('new submission → lab', () => { const e = submissionStaffEvent(null, { status: 'Yeni', doctorName: 'AYŞE', patient: 'P', jobType: 'Kron', dateout: '2026-12-22' }, 9); assert.match(e.body, /Dr\. AYŞE: P — Kron · teslim 22\.12/); assert.equal(e.title, '📨 Yeni sipariş'); });
  await t('remake submission → lab remake title', () => assert.equal(submissionStaffEvent(null, { status: 'Yeni', remakeOf: 3 }, 9).title, '🔁 Yeniden yapım talebi'));
  await t('submission edit → none', () => assert.equal(submissionStaffEvent({ status: 'Yeni' }, { status: 'Yeni', notes: 'x' }, 9), null));
  await t('morning summary counts', () => {
    const ws = { jobs: { 1: { status: 'Üretimde', dateout: '2026-12-13', techId: 1 }, 2: { status: 'Tasarımda', dateout: '2026-12-10', designStatus: 'submitted', techId: 1 }, 3: { status: 'Tamamlandı' }, 4: { status: 'Tamamlandı', deliveredAt: 'x' }, 5: { status: 'Bekliyor', dateout: '2026-12-30' }, 6: { status: 'Üretimde', deleted: true, dateout: '2026-12-01' } }, pendingJobs: { a: {} }, doctorSubmissions: { s: { status: 'Yeni' }, t: { status: 'Aktarıldı' } } };
    const m = morningSummary(ws, '2026-12-13');
    assert.match(m.body, /1 iş bugün teslim · 1 geciken · 1 teslime hazır · 1 tasarım onayı · 1 kazımada · 1 onay bekleyen sipariş · 1 yeni hekim talebi · 1 teknisyensiz iş/); assert.match(m.title, /geciken/);
  });
  await t('quiet day → no summary', () => assert.equal(morningSummary({ jobs: { 1: { status: 'Tamamlandı', deliveredAt: 'x' } } }, '2026-12-13'), null));
  await t('route lab/tech paths', async () => { const paths = []; const d = { getTokens: async p => { paths.push(p); return {}; }, send: async () => [], removeToken: async () => {} }; await routeEvent('digicad', { to: 'lab' }, d); await routeEvent('digicad', { to: 'tech', techId: 7 }, d); assert.deepEqual(paths, ['db/digicad/pushTokensLab', 'db/digicad/pushTokensTech/7']); });
  await t('lab url per device role', async () => { let msgs; const d = { getTokens: async () => ({ a: { t: 'T1', role: 'admin' }, b: { t: 'T2', role: 'staff' } }), send: async m => { msgs = m; return m.map(() => ({ success: true })); }, removeToken: async () => {} }; await routeEvent('digicad', jobStaffEvents({ ...J, designStatus: 'x' }, { ...J, designStatus: 'submitted' }, 5)[0], d); assert.equal(msgs[0].data.url, APP.admin); assert.equal(msgs[1].data.url, APP.staff + '#job=5'); assert.ok(Object.values(msgs[0].data).every(v => typeof v === 'string')); });
  await t('istanbul date', () => { assert.equal(istanbulDate(Date.parse('2026-12-12T22:30:00Z')), '2026-12-13'); });
  // ── gece yedeği ──
  await t('backup per workspace + index + 30-day cleanup', async () => {
    const saved = {}, idx = {}, deleted = [], unindexed = [];
    const files = ['backups/digicad/2026-11-01.json', 'backups/digicad/2026-11-20.json', 'backups/digicad/2026-12-13.json'];
    const r = await runBackup('2026-12-13', {
      readDb: async () => ({ digicad: { jobs: { 1: {}, 2: {} }, doctors: { 9: {} } }, bos: null }),
      save: async (p, text) => { saved[p] = JSON.parse(text); return 'https://dl/' + p; },
      listFiles: async () => files, deleteFile: async p => deleted.push(p),
      setIndex: async (ws, d, rec) => { idx[ws + '/' + d] = rec; }, removeIndex: async (ws, d) => unindexed.push(d)
    });
    assert.equal(r.length, 1); const b = saved['backups/digicad/2026-12-13.json'];
    assert.ok(b.jobs && b.doctors && b._yedek.tarih === '2026-12-13'); // "Yedek yükle" ile uyumlu: doctors + jobs üstte
    assert.equal(idx['digicad/2026-12-13'].jobs, 2); assert.match(idx['digicad/2026-12-13'].url, /^https:/);
    assert.deepEqual(deleted, ['backups/digicad/2026-11-01.json']); assert.deepEqual(unindexed, ['2026-11-01']);
  });
  console.log(n, 'tests passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });

// ── Kazıma bildirimleri ──
{
  const N = require('./notify');
  const check = (name, ok) => { if (!ok) { console.log('FAIL', name); process.exitCode = 1; } else console.log('PASS', name); };
  const ev = N.jobStaffEvents({ status: 'Tasarımda', techId: 9 }, { status: 'Üretimde', techId: 9, patient: 'Ayşe', type: 'Kron', toothColor: 'A2', dateout: '2026-12-16', orderForm: { material: 'ZIRCONIA' } }, 77).find(e => e.to === 'mill');
  check('mill event on Üretimde', ev && ev.title.includes('Kazımaya') && ev.body.includes('ZIRCONIA A2') && ev.url.endsWith('?mod=kazima#job=77'));
  check('no mill event if already Üretimde', !N.jobStaffEvents({ status: 'Üretimde', techId: 9 }, { status: 'Üretimde', techId: 9, note: 'x' }, 77).some(e => e.to === 'mill'));
  const sentTo = [];
  const deps = {
    getTokens: async p => p.endsWith('/technicians') ? { 8: { id: 8, mill: true }, 9: { id: 9 }, 10: { id: 10, mill: true } } : { k1: { t: 'tok-' + p.split('/').pop() } },
    send: async msgs => { msgs.forEach(m => sentTo.push(m.token)); return msgs.map(() => ({ success: true })); },
    removeToken: async () => {}
  };
  N.routeEvent('digicad', ev, deps).then(r => {
    check('mill event delivered only to mill techs (8, 10)', JSON.stringify(sentTo.sort()) === JSON.stringify(['tok-10', 'tok-8']) && r.sent === 2);
    const fe = N.jobStaffEvents({ status: 'Üretimde', techId: 9 }, { status: 'Makyajda', techId: 9, patient: 'A' }, 78).find(e => e.to === 'finish');
    sentTo.length = 0;
    const d2 = Object.assign({}, deps, { getTokens: async p => p.endsWith('/technicians') ? { 8: { id: 8, mill: true }, 11: { id: 11, finish: true } } : { k1: { t: 'tok-' + p.split('/').pop() } } });
    return N.routeEvent('digicad', fe, d2).then(r2 => check('finish event only to makeup techs (11)', JSON.stringify(sentTo) === JSON.stringify(['tok-11']) && r2.sent === 1));
  });
  const ms = N.morningSummary({ jobs: { 1: { status: 'Üretimde', dateout: '2099-01-01' }, 2: { status: 'Makyajda', dateout: '2099-01-01' } } }, '2026-12-14');
  check('morning summary counts milling + makeup', ms && /1 kazımada/.test(ms.body) && /1 makyajda/.test(ms.body));
}
