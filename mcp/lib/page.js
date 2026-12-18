// DIGICAD bağlantısı — "Claude'a izin ver" giriş sayfası
// Şifre yalnız tarayıcıdan Google'ın Firebase giriş servisine gider; bu sunucu
// şifreyi hiç görmez, yalnız Firebase'in verdiği kısa ömürlü kimlik kanıtını alır.
'use strict';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jsonForScript = o => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const SDK = 'https://www.gstatic.com/firebasejs/10.8.0';

function authorizePage({ nonce, firebaseConfig, params, clientName, postUrl }) {
  return `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>DIGICAD — Claude bağlantısı</title>
<style nonce="${nonce}">
  :root{--bg:#EEF1EF;--steel:#172A2E;--main:#0E6B6B;--gum:#C4506A;--warn:#C8963E;--ok:#2E7D5B;--err:#B83A32}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);font-family:Onest,system-ui,sans-serif;color:var(--steel);padding:16px}
  .card{background:#fff;border-radius:16px;box-shadow:0 8px 30px rgba(23,42,46,.12);max-width:400px;width:100%;padding:28px}
  h1{font-size:20px;margin:0 0 6px}
  .vita{height:5px;border-radius:3px;margin:-28px -28px 22px;background:linear-gradient(90deg,#f3ead8,#eadcc0,#e2cfa6,#d9c18e,#cfb37a)}
  p{font-size:14px;line-height:1.5;color:#43575b;margin:0 0 14px}
  ul{font-size:13px;color:#43575b;padding-left:18px;margin:0 0 18px;line-height:1.6}
  label{display:block;font-size:12px;font-weight:600;margin:12px 0 4px}
  input{width:100%;padding:11px 12px;border:1px solid #c9d3d0;border-radius:10px;font:inherit;font-size:15px}
  input:focus{outline:2px solid var(--main);border-color:transparent}
  button{margin-top:18px;width:100%;padding:12px;border:0;border-radius:10px;background:var(--main);color:#fff;font:inherit;font-weight:600;font-size:15px;cursor:pointer}
  button:disabled{opacity:.6;cursor:wait}
  .msg{min-height:20px;font-size:13px;margin-top:12px;color:var(--err)}
  .msg.ok{color:var(--ok)}
  .small{font-size:11px;color:#6b7d80;margin-top:16px;line-height:1.5}
</style></head>
<body><main class="card">
  <div class="vita"></div>
  <h1>Claude'a DIGICAD erişimi</h1>
  <p><b>${esc(clientName || 'Claude')}</b>, DIGICAD verilerinizi <b>yalnız okumak</b> için izin istiyor.</p>
  <ul>
    <li>Vaka durumu, klinik işleri ve cari bakiyeleri okuyabilir.</li>
    <li>Hiçbir kaydı ekleyemez, değiştiremez, silemez.</li>
    <li>İzni istediğiniz zaman geri alabilirsiniz.</li>
  </ul>
  <form id="f" autocomplete="on">
    <label for="email">Yönetici e-postası</label>
    <input id="email" type="email" autocomplete="username" required>
    <label for="pw">Şifre</label>
    <input id="pw" type="password" autocomplete="current-password" required>
    <button id="btn" type="submit">Giriş yap ve izin ver</button>
    <div id="msg" class="msg" role="status"></div>
  </form>
  <p class="small">Yönetim Sistemi'ne girdiğiniz hesapla giriş yapın. Şifreniz bu sunucuya gönderilmez; yalnız Google'ın giriş servisine gider.</p>
</main>
<script nonce="${nonce}" src="${SDK}/firebase-app-compat.js"></script>
<script nonce="${nonce}" src="${SDK}/firebase-auth-compat.js"></script>
<script nonce="${nonce}">
(function(){
  var CFG = ${jsonForScript(firebaseConfig)};
  var PARAMS = ${jsonForScript(params)};
  var POST_URL = ${jsonForScript(postUrl)};
  var app = firebase.initializeApp(CFG, 'digicad-mcp-auth');
  var auth = app.auth();
  var msg = document.getElementById('msg'), btn = document.getElementById('btn');
  function say(t, ok){ msg.textContent = t; msg.className = 'msg' + (ok ? ' ok' : ''); }
  document.getElementById('f').addEventListener('submit', async function(e){
    e.preventDefault();
    btn.disabled = true; say('Giriş yapılıyor…', true);
    try {
      await auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
      var cred = await auth.signInWithEmailAndPassword(document.getElementById('email').value.trim(), document.getElementById('pw').value);
      document.getElementById('pw').value = '';
      var idToken = await cred.user.getIdToken(true);
      var r = await fetch(POST_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ id_token: idToken }, PARAMS)) });
      var data = await r.json().catch(function(){ return {}; });
      try { await auth.signOut(); } catch (x) {}
      if (!r.ok || !data.redirect) { say(data.message || 'İzin verilemedi.'); btn.disabled = false; return; }
      say('İzin verildi, Claude\\'a dönülüyor…', true);
      window.location.replace(data.redirect);
    } catch (err) {
      var c = err && err.code || '';
      say(c === 'auth/too-many-requests' ? 'Çok fazla hatalı deneme. Birkaç dakika bekleyin.'
        : c === 'auth/network-request-failed' ? 'İnternet bağlantısı yok.'
        : 'E-posta veya şifre hatalı.');
      btn.disabled = false;
    }
  });
  setTimeout(function(){ document.getElementById('email').focus(); }, 50);
})();
</script>
</body></html>`;
}

function errorPage(nonce, title, text) {
  return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DIGICAD</title>
<style nonce="${nonce}">body{font-family:system-ui,sans-serif;background:#EEF1EF;color:#172A2E;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px}.c{background:#fff;border-radius:16px;padding:28px;max-width:420px}h1{font-size:18px;margin:0 0 8px;color:#B83A32}p{font-size:14px;line-height:1.5;margin:0}</style></head>
<body><div class="c"><h1>${esc(title)}</h1><p>${esc(text)}</p></div></body></html>`;
}

module.exports = { authorizePage, errorPage, esc };
