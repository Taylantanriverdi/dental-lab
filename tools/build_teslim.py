import re
L=open('/home/claude/dental-lab/GelenIslerPaneli.html',encoding='utf-8').read().split('\n')
def sl(a,b): return '\n'.join(L[a-1:b])   # 1-indexed inclusive
def find(pat,start=1):
    for i in range(start-1,len(L)):
        if re.search(pat,L[i]): return i+1
    raise Exception(pat)
head_end=find(r'^</head>')
head=sl(1,head_end-1)
head=head.replace('<title>Gelen İşler Paneli | DIGICAD Dental Laboratuvar</title>','<title>QR Teslim | DIGICAD Dental Laboratuvar</title>')
head=head.replace('personel.webmanifest','teslim.webmanifest').replace('icons/personel-','icons/teslim-').replace('DIGICAD Personel','DIGICAD Teslim')
lock_a=find(r'^<div id="lock-screen">'); lock_b=find(r'^<div class="header">')-1
lock='\n'.join(L[lock_a-1:lock_b]).replace('Gelen İşler Paneli','QR Teslim').replace("gip_secure_mode","teslim_secure_mode")
# auth js
js_a=find(r'^const firebaseConfig')-0
js_b=find(r'^\(async function bootstrapPanel')
js_b2=js_b
while not L[js_b2-1].startswith('})();'): js_b2+=1
auth=sl(js_a-6 if False else js_a,js_b2)
auth=auth+'\n'+sl(find(r'^async function staffSecureLogin'),find(r'^function lockPanel')-1)
auth=auth.replace("'gelenisler'","'teslim'").replace("dg_remember_gip","dg_remember_teslim").replace("DIGICAD Gelen İşler Paneli","DIGICAD QR Teslim").replace("gip_secure_mode","teslim_secure_mode").replace("gip_lock_msg","teslim_lock_msg")
helpers=sl(find(r'^const escHtml'),find(r'^const escHtml')+3)
misc=sl(find(r'^function fmtDate\('),find(r'^// ── Kilit Ekranı'))  # fmtDate .. toast
lockjs=sl(find(r'^let lockInput'),find(r'^numBackspace') if False else find(r'^function numBackspace')+4)
fmtlocal=sl(find(r'^function fmtLocalDay'),find(r'^function fmtLocalDay')+8)
qrlib=L[find(r'^var qrcode=function')-1]
jsqr='\n'.join(L[find(r'^/\*! jsQR')-1:find(r'^/\*! jsQR')+1])
viewer=sl(find(r'^const Viewer3D = \(\(\) => \{'),find(r'^\}\)\(\);',find(r'^const Viewer3D = \(\(\) => \{')))
v3dfiles=sl(find(r'^function isExtLink'),find(r'^function isExtLink')+0)+'\n'+sl(find(r'^function v3dJobFiles'),find(r'^function v3dJobFiles')+5)
open('/tmp/teslim_parts.txt','w').write('\n'.join([str(len(x)) for x in [head,lock,auth,helpers,misc,lockjs,fmtlocal,qrlib,jsqr,viewer,v3dfiles]]))
app=open('/home/claude/patch/teslim_app.html',encoding='utf-8').read()
appjs=open('/home/claude/patch/teslim_app.js',encoding='utf-8').read()
_g='\n'.join(L); _u=_g.index('// ── Otomatik güncelleme'); UPDATER=_g[_u:_g.index('</script>',_u)].replace("'.modal-overlay.open,","'#ts-job.open, #tq-ov:not([hidden]), .modal-overlay.open,")
assert '#ts-job.open' in UPDATER
APPINFO='''const APP_INFO = {
 "versions": [
  {"v": "2.4.0", "d": "26.12.2026", "t": "Onayı eksik paketler", "items": ["Tasarımda ya da kazımada kalmış görünen iş okutulunca nerede takıldığı yazılır; Paket hazır, teslim et denirse teslim edilir.", "Eksik onay, takıldığı kişinin ekranına belirgin olarak düşer ve sonradan tamamlanır."]},
  {"v": "2.3.1", "d": "24.12.2026", "t": "Geri al düzeltildi", "items": ["Geri al denince kamera donmaz; onay düğmenin üstünde ikinci dokunuşla alınır.", "Geri alınan kart hâlâ kameradaysa kendiliğinden yeniden teslim edilmez.", "Görüntü herhangi bir nedenle durursa kamera kendini yeniden başlatır."]},
  {"v": "2.3.0", "d": "24.12.2026", "t": "Yalnız makyajdaki işler teslim edilir", "items": ["Sırada, tasarımda ve kazımada olan işler QR ile teslim edilemez; okutulunca kırmızı uyarı ve işin aşaması görünür.", "Makyajdaki, son onayı beklenen ve tamamlanmış işler sorusuz teslim edilir."]},
  {"v": "2.2.0", "d": "24.12.2026", "t": "Makyaja gelmemiş işte emin misiniz sorusu", "items": ["Makyajdaki, son onayı beklenen ve tamamlanmış işler okutulunca sorusuz teslim edilir.", "Makyaja gelmemiş iş okutulunca aşaması gösterilir ve emin misiniz diye sorulur; evet denirse teslim edilir."]},
  {"v": "2.1.0", "d": "24.12.2026", "t": "Okutulan her teslim doğrudan geçer", "items": ["Son onayı beklenen ve makyajda olup bitti denen işler de okutulunca doğrudan tamamlandı ve hekime teslim edildi olur; yönetici onayı beklenmez.", "Geri al, işi okutulmadan önceki aşamasına döndürür."]},
  {"v": "2.0.0", "d": "23.12.2026", "t": "Okut, teslim et, sıradakine geç", "items": ["Biten iş QR okutulduğu an teslim edildi olarak kaydedilir; ayrıca düğmeye basmak ve yönetici onayı gerekmez.", "Kamera kapanmaz; kartlar arka arkaya okutulur. Sonuç büyük renkli şeritte, sesle ve titreşimle bildirilir.", "Okutulanlar listede görünür; yanlış okutulan iş Geri al ile düzeltilir.", "Makyajdaki iş okutulunca bitip bitmediği sorulur ve yönetici onayına gider.", "Karanlıkta ışık düğmesi; ekran okuturken kapanmaz."]},
  {"v": "1.1.0", "d": "21.12.2026", "t": "Çok kalemli teslim", "items": ["Aynı siparişin hazır kalemleri tek okutmada birlikte teslim edilir; hazır olmayan kalem varsa uyarır.", "Uygulama yeni sürümü kendisi alır."]},
  {"v": "1.0.0", "d": "18.12.2026", "t": "İlk sürüm", "items": ["QR ile teslim."]}
 ]
};'''
out=head+'\n</head>\n<body>\n'+lock+'\n'+app+'\n<div id="toast"></div>\n<script>\n'+auth+'\n'+helpers+'\n'+misc+'\n'+fmtlocal+'\n'+lockjs+'\n'+v3dfiles+'\n'+viewer+'\n</script>\n<script>\n'+qrlib+'\n</script>\n<script>\n'+jsqr+'\n</script>\n<script>\n'+appjs+'\n</script>\n<script>\n'+APPINFO+'\n</script>\n<script>\n'+UPDATER+'\n</script>\n<script>\nif ("serviceWorker" in navigator) { navigator.serviceWorker.register("./sw.js").catch(() => {}); }\n</script>\n</body>\n</html>\n'
open('/home/claude/dental-lab/TeslimPaneli.html','w',encoding='utf-8').write(out)
print('ok',len(out))
