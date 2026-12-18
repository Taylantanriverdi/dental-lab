// DIGICAD bağlantısı — HTTP sunucusu: MCP (Streamable HTTP, JSON yanıt) + OAuth 2.1
// Firebase'e bağımlı değildir; tüm dış işler deps ile verilir (test edilebilir).
'use strict';
const crypto = require('crypto');
const O = require('./oauth');
const { TOOLS, ToolError } = require('./tools');
const { authorizePage, errorPage } = require('./page');

const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SCOPE = 'digicad.read';
const SERVER_INFO = { name: 'digicad', title: 'DIGICAD Dental Lab', version: '1.0.0' };
const INSTRUCTIONS = 'DIGICAD diş laboratuvarının verilerini YALNIZ OKUR. Hasta vakası için search_cases, bir kliniğin devam eden işleri için list_clinic_open_cases, cari/borç için get_clinic_balance, klinik listesi için list_clinics, günün genel durumu için lab_summary kullanın. Klinik ve hasta adları bulanık eşleşir; birden çok aday dönerse kullanıcıya hangisi olduğunu sorun. Para tutarları para birimine (TRY/USD/EUR) göre ayrıdır; birbirine eklemeyin.';

// ── küçük HTTP yardımcıları ────────────────────────────────
function send(res, status, body, headers) {
  res.statusCode = status;
  Object.entries(headers || {}).forEach(([k, v]) => res.setHeader(k, v));
  if (body === undefined || body === null) return res.end();
  if (typeof body === 'string' || Buffer.isBuffer(body)) return res.end(body);
  if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(body));
}
function header(req, name) { const v = req.headers[name.toLowerCase()]; return Array.isArray(v) ? v[0] : v; }

async function readBody(req) {
  const ct = String(header(req, 'content-type') || '').toLowerCase();
  let raw;
  if (req.rawBody != null) raw = Buffer.isBuffer(req.rawBody) ? req.rawBody.toString('utf8') : String(req.rawBody);
  else if (req.body != null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  else if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) raw = String(req.body);
  else {
    raw = await new Promise((resolve, reject) => {
      const chunks = []; let n = 0;
      req.on('data', c => { n += c.length; if (n > 1e6) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }
  if (raw.length > 1e6) throw new Error('too large');
  if (ct.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function createHandler(deps) {
  const extraRedirects = deps.extraRedirects || [];
  let signer = null, signerFor = null;
  async function getSigner() {
    const s = await deps.getSecret();
    if (s !== signerFor) { signer = O.makeSigner(s); signerFor = s; }
    return signer;
  }
  const nowSec = () => Math.floor(deps.now() / 1000);

  function baseUrl(req) {
    if (deps.publicUrl) return deps.publicUrl.replace(/\/+$/, '');
    const host = String(header(req, 'x-forwarded-host') || header(req, 'host') || '').split(',')[0].trim();
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    const proto = local ? (String(header(req, 'x-forwarded-proto') || 'http').split(',')[0].trim()) : 'https';
    const prefix = /cloudfunctions\.net$/.test(host) ? '/' + (deps.functionName || 'digicadMcp') : (deps.pathPrefix || '');
    return `${proto}://${host}${prefix}`;
  }
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id', 'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id' };
  const noStore = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

  function asMeta(base) {
    return {
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      registration_endpoint: `${base}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [SCOPE],
      authorization_response_iss_parameter_supported: true,
      service_documentation: 'https://github.com/taylantanriverdi/dental-lab/blob/main/mcp/README.md'
    };
  }
  function prMeta(base) {
    return { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'], scopes_supported: [SCOPE], resource_name: 'DIGICAD Dental Lab (yalnız okuma)' };
  }

  // ── OAuth: istemci kaydı (RFC 7591) ──
  async function register(req, res) {
    let b; try { b = await readBody(req); } catch (e) { return send(res, 400, { error: 'invalid_client_metadata', error_description: 'Geçersiz istek' }, cors); }
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 5) return send(res, 400, { error: 'invalid_redirect_uri', error_description: 'redirect_uris gerekli' }, cors);
    const bad = uris.find(u => !O.redirectAllowed(u, extraRedirects));
    if (bad) return send(res, 400, { error: 'invalid_redirect_uri', error_description: 'Bu dönüş adresine izin verilmiyor: ' + bad.slice(0, 200) }, cors);
    if (b.token_endpoint_auth_method && b.token_endpoint_auth_method !== 'none') {
      // Gizli anahtarlı istemci istenirse yine de herkese açık istemci olarak kaydederiz (PKCE zorunlu)
    }
    const name = String(b.client_name || 'Claude').slice(0, 80);
    const iat = nowSec();
    const s = await getSigner();
    const client_id = s.sign({ typ: 'client', r: uris, n: name, iat, j: crypto.randomBytes(6).toString('hex') });
    return send(res, 201, {
      client_id, client_id_issued_at: iat, client_name: name, redirect_uris: uris,
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: SCOPE
    }, { ...cors, ...noStore });
  }

  // yetkilendirme parametrelerini denetler; hata varsa { error } döner
  async function checkAuthParams(p, base) {
    const s = await getSigner();
    const client = s.verify(p.client_id, 'client', nowSec());
    if (!client) return { error: 'Bu bağlantı isteği tanınmadı. Claude ayarlarından bağlantıyı yeniden ekleyin.', code: 'invalid_client' };
    if (!p.redirect_uri || !client.r.includes(p.redirect_uri) || !O.redirectAllowed(p.redirect_uri, extraRedirects)) return { error: 'Geçersiz dönüş adresi.', code: 'invalid_request' };
    if (p.response_type !== 'code') return { error: 'Desteklenmeyen istek türü.', code: 'unsupported_response_type', redirectable: true, client };
    if (p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(String(p.code_challenge || ''))) return { error: 'PKCE (S256) gerekli.', code: 'invalid_request', redirectable: true, client };
    if (p.resource && p.resource !== `${base}/mcp` && p.resource !== base) return { error: 'Geçersiz kaynak adresi.', code: 'invalid_target', redirectable: true, client };
    if (p.scope && !String(p.scope).split(/\s+/).every(x => x === SCOPE || x === '')) return { error: 'Desteklenmeyen izin kapsamı.', code: 'invalid_scope', redirectable: true, client };
    return { client };
  }
  function redirectWith(uri, params) {
    const u = new URL(uri);
    Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') u.searchParams.set(k, v); });
    return u.toString();
  }

  async function authorizeGet(req, res, base, query) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const csp = `default-src 'none'; script-src 'nonce-${nonce}' https://www.gstatic.com; style-src 'nonce-${nonce}'; connect-src 'self' ${base.replace(/^(https?:\/\/[^/]+).*$/, '$1')} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; frame-src https://${deps.firebaseConfig.authDomain}; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`;
    const htmlHeaders = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp, 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', ...noStore };
    const p = {
      response_type: query.get('response_type'), client_id: query.get('client_id'), redirect_uri: query.get('redirect_uri'),
      code_challenge: query.get('code_challenge'), code_challenge_method: query.get('code_challenge_method'),
      state: query.get('state'), scope: query.get('scope'), resource: query.get('resource')
    };
    const chk = await checkAuthParams(p, base);
    if (chk.error) {
      if (chk.redirectable && chk.client) return send(res, 302, null, { Location: redirectWith(p.redirect_uri, { error: chk.code, error_description: chk.error, state: p.state, iss: base }) });
      return send(res, 400, errorPage(nonce, 'Bağlantı kurulamadı', chk.error), htmlHeaders);
    }
    if (await deps.isDisabled()) return send(res, 503, errorPage(nonce, 'Bağlantı kapalı', 'DIGICAD bağlantısı yönetici tarafından kapatılmış.'), htmlHeaders);
    const params = {}; Object.entries(p).forEach(([k, v]) => { if (v != null) params[k] = v; });
    return send(res, 200, authorizePage({ nonce, firebaseConfig: deps.firebaseConfig, params, clientName: chk.client.n, postUrl: `${base}/authorize` }), htmlHeaders);
  }

  async function authorizePost(req, res, base) {
    const h = { ...noStore };
    let b; try { b = await readBody(req); } catch (e) { return send(res, 400, { message: 'Geçersiz istek.' }, h); }
    // Yalnız kendi sayfamızdan gelen isteği kabul et
    const origin = header(req, 'origin');
    if (origin && origin !== new URL(base).origin) return send(res, 403, { message: 'İzin verilmeyen kaynak.' }, h);
    const chk = await checkAuthParams(b, base);
    if (chk.error) return send(res, 400, { message: chk.error }, h);
    if (await deps.isDisabled()) return send(res, 503, { message: 'DIGICAD bağlantısı yönetici tarafından kapatılmış.' }, h);
    let tok;
    try { tok = await deps.verifyIdToken(String(b.id_token || '')); } catch (e) { return send(res, 401, { message: 'Giriş doğrulanamadı, tekrar deneyin.' }, h); }
    const provider = tok.firebase && tok.firebase.sign_in_provider;
    if (provider !== 'password') return send(res, 403, { message: 'Yönetici e-posta/şifre girişi gerekli.' }, h);
    if (!tok.auth_time || nowSec() - tok.auth_time > 600) return send(res, 401, { message: 'Giriş süresi doldu, tekrar giriş yapın.' }, h);
    if (!(await deps.isAdmin(tok.uid))) return send(res, 403, { message: 'Bu hesap DIGICAD yöneticisi değil.' }, h);
    const s = await getSigner();
    const code = s.sign({ typ: 'code', c: O.clientRef(b.client_id), r: b.redirect_uri, ch: b.code_challenge, u: tok.uid, aud: `${base}/mcp`, exp: nowSec() + O.TTL.code, j: crypto.randomBytes(8).toString('hex') });
    deps.log && deps.log('yetki verildi', { uid: tok.uid });
    return send(res, 200, { redirect: redirectWith(b.redirect_uri, { code, state: b.state, iss: base }) }, h);
  }

  function tokenErr(res, code, desc, status) { return send(res, status || 400, { error: code, error_description: desc }, { ...cors, ...noStore }); }
  async function issueTokens(res, s, uid, clientRef, aud) {
    const iat = nowSec();
    const access_token = s.sign({ typ: 'access', u: uid, c: clientRef, aud, iat, exp: iat + O.TTL.access });
    const refresh_token = s.sign({ typ: 'refresh', u: uid, c: clientRef, aud, iat, exp: iat + O.TTL.refresh, j: crypto.randomBytes(8).toString('hex') });
    return send(res, 200, { access_token, token_type: 'Bearer', expires_in: O.TTL.access, refresh_token, scope: SCOPE }, { ...cors, ...noStore });
  }

  async function token(req, res, base) {
    let b; try { b = await readBody(req); } catch (e) { return tokenErr(res, 'invalid_request', 'Geçersiz istek'); }
    const s = await getSigner();
    if (await deps.isDisabled()) return tokenErr(res, 'invalid_grant', 'Bağlantı kapalı');
    const client = s.verify(b.client_id, 'client', nowSec());
    if (!client) return tokenErr(res, 'invalid_client', 'İstemci tanınmadı', 401);
    const cref = O.clientRef(b.client_id);
    if (b.resource && b.resource !== `${base}/mcp` && b.resource !== base) return tokenErr(res, 'invalid_target', 'Geçersiz kaynak');
    if (b.grant_type === 'authorization_code') {
      const c = s.verify(b.code, 'code', nowSec());
      if (!c || c.c !== cref || c.r !== b.redirect_uri) return tokenErr(res, 'invalid_grant', 'Kod geçersiz ya da süresi dolmuş');
      if (!O.pkceOk(b.code_verifier, c.ch)) return tokenErr(res, 'invalid_grant', 'PKCE doğrulanamadı');
      if (!(await deps.isAdmin(c.u))) return tokenErr(res, 'invalid_grant', 'Hesap yönetici değil');
      return issueTokens(res, s, c.u, cref, c.aud);
    }
    if (b.grant_type === 'refresh_token') {
      const r = s.verify(b.refresh_token, 'refresh', nowSec());
      if (!r || r.c !== cref) return tokenErr(res, 'invalid_grant', 'Yenileme belirteci geçersiz');
      // Şifre değişti / oturumlar iptal edildi / hesap kapatıldı ya da yöneticilik kalktıysa yenilenmez
      if (!(await deps.isAdmin(r.u)) || !(await deps.userValid(r.u, r.iat))) return tokenErr(res, 'invalid_grant', 'Erişim geri alınmış');
      return issueTokens(res, s, r.u, cref, r.aud);
    }
    return tokenErr(res, 'unsupported_grant_type', 'Desteklenmeyen grant_type');
  }

  // ── MCP ──
  function unauthorized(res, base, err) {
    const parts = [`Bearer realm="digicad"`, `resource_metadata="${base}/.well-known/oauth-protected-resource"`, `scope="${SCOPE}"`];
    if (err) parts.push(`error="invalid_token"`, `error_description="token invalid, expired or revoked"`);
    return send(res, 401, { error: err ? 'invalid_token' : 'unauthorized', error_description: err || 'Giriş gerekli' }, { ...cors, 'WWW-Authenticate': parts.join(', ') });
  }

  async function mcp(req, res, base) {
    const origin = header(req, 'origin');
    if (origin && !/^https:\/\/(claude\.ai|claude\.com|[a-z0-9-]+\.claude\.ai)$/.test(origin) && origin !== new URL(base).origin) return send(res, 403, { error: 'origin_not_allowed' }, cors);
    const m = /^Bearer\s+(.+)$/i.exec(String(header(req, 'authorization') || ''));
    if (!m) return unauthorized(res, base);
    const s = await getSigner();
    const at = s.verify(m[1].trim(), 'access', nowSec());
    if (!at || at.aud !== `${base}/mcp`) return unauthorized(res, base, 'Belirteç geçersiz ya da süresi dolmuş');
    if (await deps.isDisabled()) return send(res, 503, { error: 'disabled', error_description: 'DIGICAD bağlantısı yönetici tarafından kapatılmış' }, cors);
    if (!(await deps.isAdmin(at.u))) return unauthorized(res, base, 'Erişim geri alınmış');
    let body;
    try { body = await readBody(req); } catch (e) { return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, cors); }
    const batch = Array.isArray(body);
    const msgs = batch ? body : [body];
    const out = [];
    for (const msg of msgs) {
      const r = await rpc(msg, at.u);
      if (r) out.push(r);
    }
    if (!out.length) return send(res, 202, null, cors);
    return send(res, 200, batch ? out : out[0], cors);
  }

  async function rpc(msg, uid) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      if (msg && msg.jsonrpc === '2.0' && msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) return null; // istemci yanıtı
      return { jsonrpc: '2.0', id: (msg && msg.id) ?? null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const isNote = msg.id === undefined || msg.id === null;
    const ok = result => isNote ? null : { jsonrpc: '2.0', id: msg.id, result };
    const fail = (code, message) => isNote ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } };
    const p = msg.params || {};
    switch (msg.method) {
      case 'initialize': {
        const want = p.protocolVersion;
        return ok({ protocolVersion: SUPPORTED_PROTOCOLS.includes(want) ? want : SUPPORTED_PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS.map(({ run, ...t }) => t) });
      case 'tools/call': {
        const tool = TOOLS.find(t => t.name === p.name);
        if (!tool) return fail(-32602, `Bilinmeyen araç: ${p.name}`);
        const args = (p.arguments && typeof p.arguments === 'object') ? p.arguments : {};
        try {
          const data = await tool.run(deps.read, deps.ws, args, deps.now());
          deps.log && deps.log('araç', { tool: tool.name, uid });
          return ok({ content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] });
        } catch (e) {
          if (e instanceof ToolError) return ok({ content: [{ type: 'text', text: e.message }], isError: true });
          deps.log && deps.log('araç hatası', { tool: tool.name, err: String(e && e.message || e) });
          return ok({ content: [{ type: 'text', text: 'Veri okunurken bir sorun oldu, biraz sonra tekrar deneyin.' }], isError: true });
        }
      }
      default:
        if (msg.method.startsWith('notifications/')) return null;
        return fail(-32601, 'Method not found');
    }
  }

  return async function handle(req, res) {
    try {
      const url = new URL(req.originalUrl || req.url, 'http://x');
      let path = url.pathname.replace(/\/+$/, '') || '/';
      const fn = '/' + (deps.functionName || 'digicadMcp');
      if (path === fn || path.startsWith(fn + '/')) path = path.slice(fn.length) || '/';
      const base = baseUrl(req);
      const method = req.method;
      if (method === 'OPTIONS') return send(res, 204, null, cors);
      if (method === 'GET' && (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')) return send(res, 200, prMeta(base), { ...cors, 'Cache-Control': 'max-age=300' });
      if (method === 'GET' && (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/openid-configuration')) return send(res, 200, asMeta(base), { ...cors, 'Cache-Control': 'max-age=300' });
      if (path === '/register' && method === 'POST') return register(req, res);
      if (path === '/authorize' && method === 'GET') return authorizeGet(req, res, base, url.searchParams);
      if (path === '/authorize' && method === 'POST') return authorizePost(req, res, base);
      if (path === '/token' && method === 'POST') return token(req, res, base);
      if (path === '/mcp' || path === '/') {
        if (method === 'POST') return mcp(req, res, base);
        if (path === '/' && method === 'GET') return send(res, 200, 'DIGICAD yalnız okuma bağlantısı çalışıyor. Claude bağlantı adresi: ' + base + '/mcp\n', { 'Content-Type': 'text/plain; charset=utf-8' });
        return send(res, 405, { error: 'method_not_allowed' }, { ...cors, Allow: 'POST' });
      }
      return send(res, 404, { error: 'not_found' }, cors);
    } catch (e) {
      deps.log && deps.log('sunucu hatası', { err: String(e && e.message || e) });
      if (!res.headersSent) return send(res, 500, { error: 'server_error' });
    }
  };
}

module.exports = { createHandler, SUPPORTED_PROTOCOLS, SCOPE };
