// DIGICAD bağlantısı — testler: node test/unit.test.js
'use strict';
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const sample = require('./sample-data');
const T = require('../lib/text');
const { TOOLS, resolveClinic } = require('../lib/tools');
const O = require('../lib/oauth');
const { createHandler } = require('../lib/server');

const NOW = Date.parse('2026-12-18T10:00:00Z');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('PASS', name); };

function makeRead(data, log) {
  return async path => {
    if (log) log.push(path);
    return path.split('/').reduce((o, k) => (o == null ? undefined : o[k]), data) ?? null;
  };
}
const tool = name => TOOLS.find(x => x.name === name);

(async () => {
  const data = sample();
  const read = makeRead(data);

  // ── metin eşleştirme ──
  await t('norm türkçe', () => assert.equal(T.norm('ÇİĞDEM Şükrü-Öğün'), 'cigdem sukru ogun'));
  await t('ceyodent ↔ Ceyo Dent Diş Kliniği', () => assert.ok(T.matchScore('Ceyodent', 'Ceyo Dent Diş Kliniği', T.CLINIC_STOP) >= 0.9));
  await t('ayse kaya ↔ AYŞE KAYA', () => assert.equal(T.matchScore('ayse kaya', 'AYŞE KAYA'), 1));
  await t('yazım hatası: ayse kya', () => assert.ok(T.matchScore('ayse kya', 'AYŞE KAYA') >= 0.7));
  await t('alakasız ad eşleşmez', () => assert.equal(T.matchScore('mehmet', 'AYŞE KAYA'), 0));
  await t('klinik çözümleme: ceyodent', () => assert.equal(resolveClinic(data.db.digicad.doctors, 'ceyodent').match.id, 101));
  await t('klinik çözümleme: gülüş', () => assert.equal(resolveClinic(data.db.digicad.doctors, 'gulus poliklinik').match.id, 103));
  await t('klinik çözümleme: mehmet öztürk', () => assert.equal(resolveClinic(data.db.digicad.doctors, 'Mehmet Ozturk').match.id, 102));

  // ── araçlar ──
  await t('search_cases: Ayşe Kaya — işler bulunur, aktarılmış talep tekrar sayılmaz', async () => {
    const r = await tool('search_cases').run(read, 'digicad', { patient: 'ayse kaya' }, NOW);
    assert.equal(r.bulunan, 2);
    const open = r.kayitlar.find(k => k.laboratuvar_durumu === 'Üretimde');
    assert.equal(open.klinik, 'Ceyo Dent Diş Kliniği');
    assert.equal(open.hekimin_gordugu_asama, 'Üretim');
    assert.equal(open.kazima, 'Makinede (kazınıyor)');
    assert.equal(open.gecikti, true);
    assert.equal(open.tutar, 5000);
    const done = r.kayitlar.find(k => k.laboratuvar_durumu === 'Tamamlandı');
    assert.equal(done.hekimin_gordugu_asama, 'Teslim Edildi');
    assert.equal(done.teslim_edildi, '2026-11-02');
  });
  await t('search_cases: silinen iş görünmez', async () => {
    const r = await tool('search_cases').run(read, 'digicad', { patient: 'Silinen Hasta' }, NOW);
    assert.equal(r.bulunan, 0);
  });
  await t('search_cases: onay bekleyen sipariş ve hekim talebi', async () => {
    const a = await tool('search_cases').run(read, 'digicad', { patient: 'murat demir' }, NOW);
    assert.equal(a.kayitlar[0].kayit, 'onay bekleyen sipariş');
    const b = await tool('search_cases').run(read, 'digicad', { patient: 'elif sahin' }, NOW);
    assert.equal(b.kayitlar[0].kayit, 'hekim talebi');
    assert.equal(b.kayitlar[0].klinik, 'Gülüş Ağız ve Diş Sağlığı Polikliniği');
  });
  await t('search_cases: tamamlananlar hariç', async () => {
    const r = await tool('search_cases').run(read, 'digicad', { patient: 'ayşe kaya', include_completed: false }, NOW);
    assert.equal(r.bulunan, 1);
  });
  await t('search_cases: klinik süzgeci', async () => {
    const r = await tool('search_cases').run(read, 'digicad', { patient: 'zeynep', clinic: 'ceyodent' }, NOW);
    assert.equal(r.bulunan, 0);
    const r2 = await tool('search_cases').run(read, 'digicad', { patient: 'zeynep', clinic: 'mehmet öztürk' }, NOW);
    assert.equal(r2.bulunan, 1);
    assert.equal(r2.kayitlar[0].hekimin_gordugu_asama, 'Son Kontrol');
  });
  await t('get_clinic_balance: PrimerLab ile aynı hesap', async () => {
    const r = await tool('get_clinic_balance').run(read, 'digicad', { clinic: 'Ceyodent' }, NOW);
    assert.equal(r.klinik, 'Ceyo Dent Diş Kliniği');
    // TRY: 500 (tamamlandı) + 1500 (devreden) = 2000; tahsilat 2000 → kalan 0. Kapalı dönem ve silinen iş sayılmaz.
    assert.deepEqual(r.acik_donem.TRY, { acik_donem_toplam_is: 2000, acik_donem_tahsilat: 2000, kalan: 0 });
    assert.deepEqual(r.acik_donem.USD, { acik_donem_toplam_is: 100, acik_donem_tahsilat: 40, kalan: 60 });
    assert.equal(r.devam_eden_islerin_tutari.TRY, 8000);
    assert.equal(r.son_tahsilatlar[0].tarih, '2026-12-06');
    assert.equal(r.son_tahsilatlar.length, 3);
    assert.equal(r.kapatilmis_donemler[0].kapanis_bakiyesi.TRY, 1500);
    // Tüm zamanlar: 500+4000 TRY iş (devreden satırı iki kez sayılmaz), tahsilat 4500
    assert.deepEqual(r.tum_zamanlar.toplam_is, { TRY: 4500, USD: 100 });
    assert.deepEqual(r.tum_zamanlar.toplam_tahsilat, { TRY: 4500, USD: 40 });
  });
  await t('get_clinic_balance: adet 0 → tutar 0', async () => {
    const r = await tool('get_clinic_balance').run(read, 'digicad', { clinic: 'Mehmet Öztürk' }, NOW);
    assert.equal(typeof r.acik_donem, 'object');
    assert.equal(r.acik_donem.TRY.acik_donem_toplam_is, 0);
  });
  await t('get_clinic_balance: bulunamayan klinik öneri verir', async () => {
    const r = await tool('get_clinic_balance').run(read, 'digicad', { clinic: 'Yok Böyle Klinik' }, NOW);
    assert.match(r.message, /bulunamadı/);
  });
  await t('list_clinic_open_cases', async () => {
    const r = await tool('list_clinic_open_cases').run(read, 'digicad', { clinic: 'ceyo dent' }, NOW);
    assert.equal(r.ozet.devam_eden_is, 2);
    assert.equal(r.ozet.geciken, 1);
    assert.equal(r.devam_eden_isler[0].hasta, 'AYŞE KAYA'); // en erken teslim tarihi önce
    assert.equal(r.devam_eden_isler[1].tasarim, 'Tasarım yüklendi, laboratuvar onayı bekliyor');
    assert.equal(r.onay_bekleyen_siparisler.length, 1);
    assert.equal(r.ozet.teslime_hazir_ama_teslim_edilmedi, 1); // Can Yılmaz
  });
  await t('list_clinics: şifre/kullanıcı adı/e-posta asla dönmez', async () => {
    const r = await tool('list_clinics').run(read, 'digicad', {}, NOW);
    const txt = JSON.stringify(r);
    assert.ok(!txt.includes('GIZLI-SIFRE') && !txt.includes('ceyo@example.com') && !/password|username/.test(txt));
    assert.equal(r.klinik_sayisi, 4);
    const c = r.klinikler.find(k => k.klinik.startsWith('Ceyo Dent'));
    assert.deepEqual(c.kalan_bakiye, { USD: 60 });
  });
  await t('list_clinics: borcu olanlar', async () => {
    const r = await tool('list_clinics').run(read, 'digicad', { only_with_balance: true }, NOW);
    assert.deepEqual(r.klinikler.map(k => k.klinik), ['Ceyo Dent Diş Kliniği']);
    assert.deepEqual(r.toplam_alacak_acik_donem, { USD: 60 });
  });
  await t('lab_summary', async () => {
    const r = await tool('lab_summary').run(read, 'digicad', {}, NOW);
    assert.equal(r.tarih, '2026-12-18');
    assert.equal(r.devam_eden_is, 3);
    assert.equal(r.bugun_teslim, 1);
    assert.equal(r.geciken, 1);
    assert.equal(r.tasarim_onayi_bekleyen, 1);
    assert.equal(r.tamamlama_onayi_bekleyen, 1);
    assert.equal(r.onay_bekleyen_siparis, 1);
    assert.equal(r.islenmemis_hekim_talebi, 1);
    assert.deepEqual(r.toplam_alacak_acik_donem, { USD: 60 });
  });
  await t('araçların hepsi readOnly işaretli', () => TOOLS.forEach(x => assert.equal(x.annotations.readOnlyHint, true)));

  // ── OAuth yardımcıları ──
  const SECRET = 'test-secret-'.padEnd(48, 'x');
  await t('imza: kurcalanan belirteç reddedilir', () => {
    const s = O.makeSigner(SECRET);
    const tok = s.sign({ typ: 'access', u: 'A', exp: 2e9 });
    assert.ok(s.verify(tok, 'access', 1e9));
    assert.equal(s.verify(tok, 'refresh', 1e9), null);
    const [b, sig] = tok.split('.');
    const forged = Buffer.from(JSON.stringify({ typ: 'access', u: 'EVIL', exp: 2e9 })).toString('base64url') + '.' + sig;
    assert.equal(s.verify(forged, 'access', 1e9), null);
    assert.equal(s.verify(tok, 'access', 2e9 + 1), null);
    assert.equal(O.makeSigner(SECRET + 'y').verify(tok, 'access', 1e9), null);
    assert.ok(b);
  });
  await t('kısa gizli anahtar reddedilir', () => assert.throws(() => O.makeSigner('kisa')));
  await t('dönüş adresi izin listesi', () => {
    assert.ok(O.redirectAllowed('https://claude.ai/api/mcp/auth_callback'));
    assert.ok(O.redirectAllowed('http://localhost:33418/callback'));
    assert.ok(!O.redirectAllowed('https://evil.example/cb'));
    assert.ok(!O.redirectAllowed('https://claude.ai.evil.example/api/mcp/auth_callback'));
    assert.ok(!O.redirectAllowed('http://localhost.evil.example/cb'));
  });

  // ── uçtan uca: gerçek HTTP sunucusu üzerinden OAuth + MCP ──
  const readLog = [];
  const state = { disabled: false, admins: { ADMINUID1: true }, now: NOW, validAfter: 0 };
  const idTokens = {
    'good': { uid: 'ADMINUID1', auth_time: NOW / 1000 - 5, firebase: { sign_in_provider: 'password' } },
    'notadmin': { uid: 'TECH9', auth_time: NOW / 1000 - 5, firebase: { sign_in_provider: 'password' } },
    'anon': { uid: 'ADMINUID1', auth_time: NOW / 1000 - 5, firebase: { sign_in_provider: 'anonymous' } },
    'old': { uid: 'ADMINUID1', auth_time: NOW / 1000 - 3600, firebase: { sign_in_provider: 'password' } }
  };
  const handler = createHandler({
    ws: 'digicad', firebaseConfig: { apiKey: 'k', authDomain: 'primer-dental.firebaseapp.com', projectId: 'primer-dental' },
    now: () => state.now, getSecret: async () => SECRET, read: makeRead(data, readLog),
    isAdmin: async uid => state.admins[uid] === true, isDisabled: async () => state.disabled,
    verifyIdToken: async tok => { if (!idTokens[tok]) throw new Error('bad'); return idTokens[tok]; },
    userValid: async (uid, since) => since >= state.validAfter
  });
  const srv = http.createServer((req, res) => handler(req, res));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${srv.address().port}`;
  const req = async (method, path, { body, headers, form } = {}) => {
    const h = { ...(headers || {}) };
    let payload;
    if (form) { payload = new URLSearchParams(form).toString(); h['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const r = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch (e) {}
    return { status: r.status, headers: r.headers, text, json };
  };

  try {
    await t('MCP: girişsiz → 401 + resource_metadata', async () => {
      const r = await req('POST', '/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
      assert.equal(r.status, 401);
      assert.match(r.headers.get('www-authenticate'), new RegExp(`resource_metadata="${BASE}/.well-known/oauth-protected-resource"`));
    });
    await t('keşif belgeleri', async () => {
      const pr = await req('GET', '/.well-known/oauth-protected-resource');
      assert.equal(pr.json.resource, BASE + '/mcp');
      assert.deepEqual(pr.json.authorization_servers, [BASE]);
      const as = await req('GET', '/.well-known/oauth-authorization-server');
      assert.equal(as.json.issuer, BASE);
      assert.deepEqual(as.json.code_challenge_methods_supported, ['S256']);
      assert.equal(as.json.registration_endpoint, BASE + '/register');
    });
    await t('kayıt: yabancı dönüş adresi reddedilir', async () => {
      const r = await req('POST', '/register', { body: { redirect_uris: ['https://evil.example/cb'], client_name: 'x' } });
      assert.equal(r.status, 400);
    });
    const REDIR = 'https://claude.ai/api/mcp/auth_callback';
    const reg = await req('POST', '/register', { body: { redirect_uris: [REDIR], client_name: 'Claude', token_endpoint_auth_method: 'none' } });
    const clientId = reg.json.client_id;
    await t('kayıt: Claude dönüş adresi kabul', () => { assert.equal(reg.status, 201); assert.ok(clientId); });

    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const authQ = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIR, code_challenge: challenge, code_challenge_method: 'S256', state: 'st123', scope: 'digicad.read', resource: BASE + '/mcp' });
    await t('yetki sayfası açılır, güvenlik başlıkları var', async () => {
      const r = await req('GET', '/authorize?' + authQ);
      assert.equal(r.status, 200);
      assert.match(r.text, /Giriş yap ve izin ver/);
      assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.ok(!r.text.includes('<script>alert'));
    });
    await t('yetki sayfası: PKCE yoksa hata ile geri döner', async () => {
      const q = new URLSearchParams(authQ); q.delete('code_challenge');
      const r = await req('GET', '/authorize?' + q);
      assert.equal(r.status, 302);
      assert.match(r.headers.get('location'), /^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?error=invalid_request/);
    });
    await t('yetki sayfası: kayıtsız dönüş adresi → hata sayfası (yönlendirme yok)', async () => {
      const q = new URLSearchParams(authQ); q.set('redirect_uri', 'https://evil.example/cb');
      const r = await req('GET', '/authorize?' + q);
      assert.equal(r.status, 400);
    });
    await t('yetki sayfası: XSS denemesi kaçırılır', async () => {
      const q = new URLSearchParams(authQ); q.set('state', '</script><script>alert(1)</script>');
      const r = await req('GET', '/authorize?' + q);
      assert.ok(!r.text.includes('</script><script>alert(1)'));
    });
    const authBody = Object.fromEntries(authQ);
    await t('yönetici olmayan hesap reddedilir', async () => {
      const r = await req('POST', '/authorize', { body: { ...authBody, id_token: 'notadmin' } });
      assert.equal(r.status, 403);
    });
    await t('anonim giriş reddedilir', async () => {
      const r = await req('POST', '/authorize', { body: { ...authBody, id_token: 'anon' } });
      assert.equal(r.status, 403);
    });
    await t('eski giriş reddedilir', async () => {
      const r = await req('POST', '/authorize', { body: { ...authBody, id_token: 'old' } });
      assert.equal(r.status, 401);
    });
    await t('başka siteden gelen istek reddedilir', async () => {
      const r = await req('POST', '/authorize', { body: { ...authBody, id_token: 'good' }, headers: { Origin: 'https://evil.example' } });
      assert.equal(r.status, 403);
    });
    const ok = await req('POST', '/authorize', { body: { ...authBody, id_token: 'good' }, headers: { Origin: BASE } });
    const redirect = new URL(ok.json.redirect);
    const code = redirect.searchParams.get('code');
    await t('yönetici girişi → kod ile Claude\'a dönüş', () => {
      assert.equal(ok.status, 200);
      assert.equal(redirect.origin + redirect.pathname, REDIR);
      assert.equal(redirect.searchParams.get('state'), 'st123');
      assert.equal(redirect.searchParams.get('iss'), BASE);
    });
    await t('token: yanlış PKCE reddedilir', async () => {
      const r = await req('POST', '/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIR, client_id: clientId, code_verifier: 'x'.repeat(50) } });
      assert.equal(r.status, 400); assert.equal(r.json.error, 'invalid_grant');
    });
    await t('token: başka istemci reddedilir', async () => {
      const other = (await req('POST', '/register', { body: { redirect_uris: [REDIR] } })).json.client_id;
      const r = await req('POST', '/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIR, client_id: other, code_verifier: verifier } });
      assert.equal(r.json.error, 'invalid_grant');
    });
    const tokRes = await req('POST', '/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIR, client_id: clientId, code_verifier: verifier, resource: BASE + '/mcp' } });
    const access = tokRes.json.access_token, refresh = tokRes.json.refresh_token;
    await t('token: erişim + yenileme belirteci', () => { assert.equal(tokRes.status, 200); assert.ok(access && refresh); assert.equal(tokRes.json.token_type, 'Bearer'); });
    await t('token: kodun süresi 5 dk sonra dolar', async () => {
      state.now = NOW + 301e3;
      const r = await req('POST', '/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIR, client_id: clientId, code_verifier: verifier } });
      state.now = NOW;
      assert.equal(r.json.error, 'invalid_grant');
    });

    const auth = { Authorization: 'Bearer ' + access };
    const rpc = async (method, params, id = 1) => (await req('POST', '/mcp', { headers: auth, body: { jsonrpc: '2.0', id, method, params } }));
    await t('MCP initialize', async () => {
      const r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
      assert.equal(r.status, 200);
      assert.equal(r.json.result.protocolVersion, '2025-06-18');
      assert.ok(r.json.result.capabilities.tools);
    });
    await t('MCP bildirim → 202', async () => {
      const r = await req('POST', '/mcp', { headers: auth, body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
      assert.equal(r.status, 202);
    });
    await t('MCP tools/list: 5 araç, hepsi yalnız okuma', async () => {
      const r = await rpc('tools/list', {});
      assert.deepEqual(r.json.result.tools.map(x => x.name), ['search_cases', 'list_clinic_open_cases', 'get_clinic_balance', 'list_clinics', 'lab_summary']);
      assert.ok(r.json.result.tools.every(x => x.annotations.readOnlyHint && !x.run));
    });
    await t('MCP tools/call: Ceyodent bakiyesi', async () => {
      const r = await rpc('tools/call', { name: 'get_clinic_balance', arguments: { clinic: 'ceyodent' } });
      const out = JSON.parse(r.json.result.content[0].text);
      assert.equal(out.acik_donem.USD.kalan, 60);
    });
    await t('MCP tools/call: eksik bilgi → isError', async () => {
      const r = await rpc('tools/call', { name: 'search_cases', arguments: { patient: 'a' } });
      assert.equal(r.json.result.isError, true);
    });
    await t('MCP: bilinmeyen metot', async () => { const r = await rpc('resources/write', {}); assert.equal(r.json.error.code, -32601); });
    await t('MCP: yalnız izin verilen bölümler okunur (meta, secrets, roles okunmaz)', () => {
      assert.ok(readLog.length > 0);
      assert.ok(readLog.every(p => /^db\/digicad\/(doctors|jobs|pendingJobs|doctorSubmissions|payments|statementClosures)$/.test(p)), readLog.join(','));
    });
    await t('MCP: kurcalanmış/başka amaçlı belirteç reddedilir', async () => {
      const r1 = await req('POST', '/mcp', { headers: { Authorization: 'Bearer ' + refresh }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
      assert.equal(r1.status, 401);
      const r2 = await req('POST', '/mcp', { headers: { Authorization: 'Bearer ' + access.slice(0, -2) + 'AA' }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
      assert.equal(r2.status, 401);
    });
    await t('MCP: yabancı site (Origin) reddedilir', async () => {
      const r = await req('POST', '/mcp', { headers: { ...auth, Origin: 'https://evil.example' }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
      assert.equal(r.status, 403);
    });
    await t('yenileme çalışır', async () => {
      state.now = NOW + 7200e3;
      const exp = await req('POST', '/mcp', { headers: auth, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
      assert.equal(exp.status, 401); // erişim belirteci 1 saatte dolar
      const r = await req('POST', '/token', { form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId } });
      assert.equal(r.status, 200);
      const p = await req('POST', '/mcp', { headers: { Authorization: 'Bearer ' + r.json.access_token }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
      assert.equal(p.status, 200);
      state.now = NOW;
    });
    await t('kapatma anahtarı (meta/mcpDisabled) her şeyi durdurur', async () => {
      state.disabled = true;
      const a = await rpc('ping', {});
      const b = await req('POST', '/token', { form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId } });
      const c = await req('GET', '/authorize?' + authQ);
      state.disabled = false;
      assert.equal(a.status, 503); assert.equal(b.json.error, 'invalid_grant'); assert.equal(c.status, 503);
    });
    await t('yöneticilik kalkınca erişim biter', async () => {
      state.admins.ADMINUID1 = false;
      const a = await rpc('ping', {});
      state.admins.ADMINUID1 = true;
      assert.equal(a.status, 401);
    });
    await t('"tüm oturumları kapat"/şifre değişikliği sonrası yenileme reddedilir', async () => {
      state.validAfter = NOW / 1000 + 10;
      const r = await req('POST', '/token', { form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId } });
      state.validAfter = 0;
      assert.equal(r.json.error, 'invalid_grant');
    });
    await t('GET /mcp → 405', async () => { const r = await req('GET', '/mcp'); assert.equal(r.status, 405); });
  } finally {
    srv.close();
  }
  console.log(`\n${n} test geçti.`);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
