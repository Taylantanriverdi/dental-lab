const assert = require('assert');
const { jobMessage, submissionMessage, deliver, stageOf } = require('./notify');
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
      getTokens: async (ws, dr) => { assert.equal(ws, 'digicad'); assert.equal(dr, '101'); return { a: { t: 'tokA' }, b: { t: 'tokB' }, c: { t: '' } }; },
      send: async msgs => { sentMsgs = msgs; return [{ success: true }, { success: false, error: { code: 'messaging/registration-token-not-registered' } }]; },
      removeToken: async (ws, dr, k) => removed.push(k)
    };
    const r = await deliver('digicad', jobMessage(base, { ...base, status: 'Üretimde' }, 7), deps);
    assert.equal(r.sent, 1); assert.deepEqual(removed, ['b']); assert.equal(sentMsgs.length, 2);
    assert.equal(sentMsgs[0].data.tag, 'job-7'); assert.equal(sentMsgs[0].webpush.headers.Urgency, 'high');
    assert.ok(Object.values(sentMsgs[0].data).every(v => typeof v === 'string'));
  });
  await t('deliver: no tokens → nothing sent', async () => { const r = await deliver('digicad', { drId: 1, title: 'x', body: 'y', url: 'u', tag: 't' }, { getTokens: async () => null, send: async () => { throw new Error('should not send'); }, removeToken: async () => {} }); assert.equal(r.sent, 0); });
  console.log(n, 'tests passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
