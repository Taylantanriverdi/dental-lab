'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Writable } = require('stream');
const LF = require('./linkfetch');

function resp(status, { headers = {}, body = '', json } = {}) {
  const h = new Headers(headers);
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  return {
    ok: status >= 200 && status < 300, status, headers: h,
    text: async () => typeof body === 'string' ? body : new TextDecoder().decode(body),
    json: async () => { if (json === undefined) throw new Error('no json'); return json; },
    body: new ReadableStream({ start(c) { if (bytes.length) { c.enqueue(bytes.slice(0, Math.ceil(bytes.length / 2))); c.enqueue(bytes.slice(Math.ceil(bytes.length / 2))); } c.close(); } })
  };
}
function sink() {
  const chunks = []; const w = new Writable({ write(c, e, cb) { chunks.push(c); cb(); } });
  w.data = () => Buffer.concat(chunks); return w;
}
function depsWith(routes, writes) {
  const calls = [];
  return {
    calls,
    fetch: async (url, opts = {}) => {
      calls.push({ url, opts });
      for (const [re, fn] of routes) if (re.test(url)) return fn(url, opts);
      throw new Error('unexpected fetch ' + url);
    },
    now: () => 1700000000000,
    createWrite: (path, type, token) => { const w = sink(); writes.push({ path, type, token, w }); return w; }
  };
}

test('classify', () => {
  assert.equal(LF.classify('https://we.tl/t-abc').kind, 'wetransfer');
  assert.equal(LF.classify('https://wetransfer.com/downloads/x/y').kind, 'wetransfer');
  assert.equal(LF.classify('https://drive.google.com/file/d/1AbCdEfGhIjK/view').kind, 'gdrive');
  assert.equal(LF.classify('https://www.dropbox.com/s/abc/x.stl?dl=0').kind, 'dropbox');
  assert.equal(LF.classify('https://1drv.ms/u/s!abc').kind, 'onedrive');
  assert.equal(LF.classify('https://example.com/a.stl').kind, 'direct');
  assert.throws(() => LF.classify('http://example.com/a.stl'), /https/);
  assert.throws(() => LF.classify('https://169.254.169.254/latest'), /desteklenmiyor/);
  assert.throws(() => LF.classify('https://localhost/x'), /desteklenmiyor/);
  assert.throws(() => LF.classify('çöp'), /Geçersiz/);
});

test('parseWeTransferPath', () => {
  assert.deepEqual(LF.parseWeTransferPath('/downloads/abc123/def456'), { transferId: 'abc123', securityHash: 'def456' });
  assert.deepEqual(LF.parseWeTransferPath('/downloads/abc123/rcp9/def456'), { transferId: 'abc123', recipientId: 'rcp9', securityHash: 'def456' });
  assert.equal(LF.parseWeTransferPath('/t-abc'), null);
});

test('WeTransfer short link → redirect → csrf → direct_link → stored', async () => {
  const writes = [];
  const d = depsWith([
    [/^https:\/\/we\.tl\//, () => resp(302, { headers: { location: 'https://wetransfer.com/downloads/TID1234567/HASH99', 'set-cookie': 'a=1; Path=/' } })],
    [/^https:\/\/wetransfer\.com\/$/, () => resp(200, { headers: { 'set-cookie': 'sess=2; Path=/' }, body: '<meta name="csrf-token" content="CSRF42">' })],
    [/api\/v4\/transfers\/TID1234567\/download/, (u, o) => {
      const b = JSON.parse(o.body);
      assert.equal(b.security_hash, 'HASH99'); assert.equal(b.intent, 'entire_transfer');
      assert.equal(o.headers['x-csrf-token'], 'CSRF42'); assert.match(o.headers.cookie, /a=1/); assert.match(o.headers.cookie, /sess=2/);
      return resp(200, { json: { direct_link: 'https://download.wetransfer.com/files/zzz' } });
    }],
    [/download\.wetransfer\.com/, () => resp(200, { headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="Hasta tarama.zip"', 'content-length': '10' }, body: 'PK-zipdata' })]
  ], writes);
  const r = await LF.fetchToStorage('https://we.tl/t-abc', 'linked/digicad/jobs/5', d);
  assert.equal(r.name, 'Hasta tarama.zip');
  assert.equal(r.size, 10);
  assert.equal(r.path, 'linked/digicad/jobs/5/1700000000000_Hasta tarama.zip');
  assert.equal(writes[0].w.data().toString(), 'PK-zipdata');
  assert.match(writes[0].token, /^[0-9a-f-]{36}$/);
});

test('WeTransfer expired', async () => {
  const d = depsWith([
    [/^https:\/\/wetransfer\.com\/$/, () => resp(200, { body: '' })],
    [/api\/v4/, () => resp(404, { json: { message: 'Transfer not found' } })]
  ], []);
  await assert.rejects(LF.fetchToStorage('https://wetransfer.com/downloads/AAA/BBB', 'x', d), e => e.code === 'expired');
});

test('Google Drive file and folder', async () => {
  const writes = [];
  const d = depsWith([[/drive\.usercontent\.google\.com\/download\?id=1AbCdEfGhIjK/, () => resp(200, { headers: { 'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename*=UTF-8''%C3%BCst%20%C3%A7ene.stl" }, body: 'solid x' })]], writes);
  const r = await LF.fetchToStorage('https://drive.google.com/file/d/1AbCdEfGhIjK/view?usp=sharing', 'p', d);
  assert.equal(r.name, 'üst çene.stl');
  await assert.rejects(LF.fetchToStorage('https://drive.google.com/drive/folders/1xyz', 'p', d), /klasör/);
});

test('Dropbox dl=1 and HTML page rejected', async () => {
  const d = depsWith([[/dropbox\.com/, (u) => { assert.match(u, /dl=1/); assert.doesNotMatch(u, /dl=0/); return resp(200, { headers: { 'content-type': 'text/html' }, body: '<html>' }); }]], []);
  await assert.rejects(LF.fetchToStorage('https://www.dropbox.com/s/abc/x.stl?dl=0', 'p', d), /web sayfası/);
});

test('OneDrive unsupported with guidance', async () => {
  await assert.rejects(LF.fetchToStorage('https://1drv.ms/u/s!abc', 'p', depsWith([], [])), e => e.code === 'unsupported' && /OneDrive/.test(e.message));
});

test('size limit by content-length', async () => {
  const d = depsWith([[/example\.com/, () => resp(200, { headers: { 'content-type': 'application/zip', 'content-length': String(LF.MAX_BYTES + 1) }, body: 'x' })]], []);
  await assert.rejects(LF.fetchToStorage('https://example.com/big.zip', 'p', d), e => e.code === 'too-large');
});

test('filename sanitised, zip extension added', () => {
  const r = { headers: new Headers({ 'content-disposition': 'attachment; filename="../../etc/pa:ss"', 'content-type': 'application/zip' }) };
  const n = LF.filenameFrom(r, 'x');
  assert.ok(!n.includes('/') && !n.includes(':') && !n.startsWith('.'), n);
  assert.ok(n.endsWith('.zip'), n);
});
