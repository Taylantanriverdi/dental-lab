// Firebase emülatöründe uçtan uca test (gerçek index.js + admin SDK + Auth emülatörü). Çalıştırma: mcp/README.md → "Testler"
import assert from 'assert';
import crypto from 'crypto';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const sample = require(process.argv[2]);

const P = 'demo-digicad', NS = P;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const DB = 'http://127.0.0.1:9000';
const BASE = `http://127.0.0.1:5001/${P}/europe-west1/digicadMcp`;
const j = r => r.json();

const signUp = await fetch(`${AUTH}/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@digicad.test', password: 'Sifre123!', returnSecureToken: true }) }).then(j);
const uid = signUp.localId; assert.ok(uid);
const techUp = await fetch(`${AUTH}/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'tech@digicad.test', password: 'Sifre123!', returnSecureToken: true }) }).then(j);
const data = sample();
data.meta = { admins: { [uid]: true }, owner: uid };
const put = await fetch(`${DB}/.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(data) });
assert.equal(put.status, 200);
const snapshotBefore = await fetch(`${DB}/.json?ns=${NS}`, { headers: { Authorization: 'Bearer owner' } }).then(r => r.text());

const REDIR = 'https://claude.ai/api/mcp/auth_callback';
const noAuth = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' });
assert.equal(noAuth.status, 401);
console.log('401 header:', noAuth.headers.get('www-authenticate'));
const prm = await fetch(`${BASE}/.well-known/oauth-protected-resource`).then(j);
assert.equal(prm.resource, `${BASE}/mcp`);
const asm = await fetch(`${BASE}/.well-known/oauth-authorization-server`).then(j);
const reg = await fetch(asm.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [REDIR], client_name: 'Claude' }) }).then(j);
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
const q = { response_type: 'code', client_id: reg.client_id, redirect_uri: REDIR, code_challenge: challenge, code_challenge_method: 'S256', state: 'abc', resource: `${BASE}/mcp` };
const page = await fetch(`${asm.authorization_endpoint}?${new URLSearchParams(q)}`);
assert.equal(page.status, 200);
const html = await page.text();
assert.match(html, /Giriş yap ve izin ver/);
// sayfanın betiği sözdizimi olarak geçerli mi
const scripts = [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].map(m => m[1]);
new Function(scripts[scripts.length - 1]);

// tarayıcının yapacağı giriş: Auth emülatöründe e-posta/şifre ile
const signIn = async (email) => fetch(`${AUTH}/accounts:signInWithPassword?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Sifre123!', returnSecureToken: true }) }).then(j);
const techTok = (await signIn('tech@digicad.test')).idToken;
const deny = await fetch(asm.authorization_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...q, id_token: techTok }) });
assert.equal(deny.status, 403, 'yönetici olmayan reddedilmeli');
const badTok = await fetch(asm.authorization_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...q, id_token: 'sahte.belirtec.xx' }) });
assert.equal(badTok.status, 401);
const idToken = (await signIn('admin@digicad.test')).idToken;
const ok = await fetch(asm.authorization_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...q, id_token: idToken }) }).then(j);
const code = new URL(ok.redirect).searchParams.get('code');
assert.ok(code, JSON.stringify(ok));
const tok = await fetch(asm.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIR, client_id: reg.client_id, code_verifier: verifier, resource: `${BASE}/mcp` }) }).then(j);
assert.ok(tok.access_token, JSON.stringify(tok));
const call = (method, params) => fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tok.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then(j);
const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'emu', version: '1' } });
assert.equal(init.result.serverInfo.name, 'digicad');
const list = await call('tools/list', {});
console.log('araçlar:', list.result.tools.map(t => t.name).join(', '));
const bal = JSON.parse((await call('tools/call', { name: 'get_clinic_balance', arguments: { clinic: 'Ceyodent' } })).result.content[0].text);
assert.equal(bal.klinik, 'Ceyo Dent Diş Kliniği'); assert.equal(bal.acik_donem.USD.kalan, 60); assert.equal(bal.acik_donem.TRY.kalan, 0);
const cases = JSON.parse((await call('tools/call', { name: 'search_cases', arguments: { patient: 'ayse kaya' } })).result.content[0].text);
assert.equal(cases.bulunan, 2);
const open = JSON.parse((await call('tools/call', { name: 'list_clinic_open_cases', arguments: { clinic: 'ceyo dent' } })).result.content[0].text);
assert.equal(open.ozet.devam_eden_is, 2);
const sum = JSON.parse((await call('tools/call', { name: 'lab_summary', arguments: {} })).result.content[0].text);
console.log('özet:', JSON.stringify({ devam: sum.devam_eden_is, geciken: sum.geciken, alacak: sum.toplam_alacak_acik_donem }));
const cl = await call('tools/call', { name: 'list_clinics', arguments: {} });
assert.ok(!cl.result.content[0].text.includes('GIZLI-SIFRE'));
// refresh
const ref = await fetch(asm.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id }) }).then(j);
assert.ok(ref.access_token, JSON.stringify(ref));
// veritabanı hiç değişmedi mi
const snapshotAfter = await fetch(`${DB}/.json?ns=${NS}`, { headers: { Authorization: 'Bearer owner' } }).then(r => r.text());
assert.equal(snapshotAfter, snapshotBefore, 'veritabanı değişmemeli');
// kapatma anahtarı
await fetch(`${DB}/meta/mcpDisabled.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: 'true' });
await new Promise(r => setTimeout(r, 31000)); // 30 sn önbellek
const off = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.access_token}` }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
assert.equal(off.status, 503);
console.log('EMULATOR FLOW OK');
