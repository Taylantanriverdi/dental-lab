// DIGICAD bağlantısı — OAuth 2.1 yardımcıları (durumsuz, imzalı belirteçler)
// Hiçbir şey veritabanına yazılmaz: istemci kaydı, yetki kodu, erişim ve
// yenileme belirteçleri gizli anahtarla (Secret Manager → MCP_TOKEN_SECRET)
// imzalanmış kısa metinlerdir. Gizli anahtar değiştirilirse tüm bağlantılar
// anında geçersiz olur.
'use strict';
const crypto = require('crypto');

const b64u = buf => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const fromB64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const sha256 = s => crypto.createHash('sha256').update(s).digest();

const TTL = { code: 300, access: 3600, refresh: 30 * 24 * 3600 };

// Claude'un OAuth dönüş adresleri. Başka bir adrese yetki kodu gönderilmez,
// böylece biri sizi kandırıp kendi uygulamasına yetki aldıramaz.
const DEFAULT_REDIRECTS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];

function redirectAllowed(uri, extra) {
  let u;
  try { u = new URL(uri); } catch (e) { return false; }
  if (u.hash) return false;
  const allowed = DEFAULT_REDIRECTS.concat(extra || []);
  if (allowed.includes(uri)) return true;
  // Claude Code / masaüstü: yalnız bu bilgisayarın kendisine (loopback) dönüş
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && !u.username && !u.password;
}

function makeSigner(secret) {
  if (!secret || String(secret).length < 32) throw new Error('MCP_TOKEN_SECRET en az 32 karakter olmalı');
  const key = sha256('digicad-mcp-v1:' + secret);
  const mac = data => b64u(crypto.createHmac('sha256', key).update(data).digest());
  return {
    sign(payload) { const body = b64u(JSON.stringify(payload)); return `${body}.${mac('v1.' + body)}`; },
    verify(token, typ, nowSec) {
      if (typeof token !== 'string' || token.length > 4096) return null;
      const i = token.indexOf('.');
      if (i < 1 || token.indexOf('.', i + 1) !== -1) return null;
      const body = token.slice(0, i), sig = token.slice(i + 1);
      const want = mac('v1.' + body);
      if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
      let p; try { p = JSON.parse(fromB64u(body).toString('utf8')); } catch (e) { return null; }
      if (!p || p.typ !== typ) return null;
      if (p.exp != null && nowSec >= p.exp) return null;
      return p;
    }
  };
}

function pkceOk(verifier, challenge) {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const got = b64u(sha256(verifier));
  return typeof challenge === 'string' && got.length === challenge.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(challenge));
}

const clientRef = clientId => b64u(sha256(String(clientId))).slice(0, 22);

module.exports = { b64u, sha256, TTL, DEFAULT_REDIRECTS, redirectAllowed, makeSigner, pkceOk, clientRef };
