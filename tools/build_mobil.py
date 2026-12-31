import re,json
R='/home/claude/dental-lab/'
S=open(R+'PrimerLab.html',encoding='utf-8').read(); L=S.split('\n')
def fn(name):
    for i,l in enumerate(L):
        if re.match(r'(async )?function '+re.escape(name)+r'\b',l):
            if l.rstrip().endswith('}') and l.count('{')==l.count('}'): return l
            j=i
            while L[j]!='}': j+=1
            return '\n'.join(L[i:j+1])
    raise Exception('yok: '+name)
def line(pat,n=1):
    for i,l in enumerate(L):
        if re.match(pat,l): return '\n'.join(L[i:i+n])
    raise Exception('yok: '+pat)
def block(a,b):
    i=next(k for k,l in enumerate(L) if re.match(a,l)); j=next(k for k in range(i,len(L)) if re.match(b,L[k])); return '\n'.join(L[i:j+1])
cfg=block(r'const firebaseConfig',r'\};')
esc=line(r'const escHtml',1) if any(re.match(r'const escHtml',l) for l in L) else fn('escHtml')
if esc.count('(')!=esc.count(')') or not esc.rstrip().endswith(';') and esc.startswith('const'): esc=block(r'const escHtml',r'.*;\s*$')
core=['localDateOf','today','qtyOf','getJobIncomeDate','jobArrivalDate','parseRate','monthQuarters','jobStageInfo','syncStageOnStatus','setJobStatusClean','_designApprovalFields','applyTechAssignment','settleDelivery','missedInfo','approvePendingJob','approveCancelRequest','rejectCancelRequest','submissionInUse','syncOrderFormArchive','resolveThreadInfo','v3dJobFiles','askAsistanServer']
arrs='\n'.join([line(r'const fxRates'),line(r'const toArr'),line(r'const drArr',3),line(r'const jobArr'),line(r'const payArr'),line(r'const techArr'),line(r'const pendingArr'),block(r'const EXPENSE_TYPES',r'.*\};\s*$')])
v=block(r'const Viewer3D = \(\(\) => \{',r'\}\)\(\);')
v=v.replace('Döndür: sol tuş · Kaydır: sağ / orta tuş · Yakınlaştır: tekerlek / iki parmak','Tek parmak döndürür, iki parmak yakınlaştırır'); assert 'Tek parmak döndürür' in v
push=block(r'function LAB_PUSH_TARGET',r"try \{ rtdb\.ref\('public/fcmVapidKey'\).*_lpVapid")
stf=block(r'function installStorageFallback',r'const fbStorage'); usp=line(r'function userStoragePath')
u=S.index('// ── Otomatik güncelleme'); UPD=S[u:S.index('</script>',u)].replace("'.modal-overlay.open,","'.sheet, .modal-overlay.open,"); assert "'.sheet," in UPD
assert UPD.count("bottom:calc(16px")==1; UPD=UPD.replace("bottom:calc(16px","bottom:calc(84px")
v3css=S[S.index('/* 🦷 3D'):] ; v3css=v3css[:v3css.index('</style>')]
APP='''const APP_INFO = {
 "versions": [
  {"v": "1.8.0", "d": "31.12.2026", "t": "Ciro grafiği yenilendi", "items": ["Kısa özet yazısı, ay sonu tahmini, aylık hedef, son 12 ay, hekime ve iş türüne göre süzme.", "Değişimin nedeni ve işi kesilen hekimler listelenir. Resmî tatiller işaretlidir, günlere not yazılır, grafik PDF olur.", "Euro ve dolar kuru her gün kendiliğinden güncellenir."]},
  {"v": "1.7.0", "d": "31.12.2026", "t": "Yıl ortalamasına göre grafik", "items": ["Günlük ciro grafiğinde Hafta görünümü ve Yıl ortalamasına göre düğmesi: seçtiğiniz dönem yıl ortalamasının üstünde mi altında mı görünür."]},
  {"v": "1.6.0", "d": "31.12.2026", "t": "Grafikte son 30 gün ve tarih seçimi", "items": ["Günlük ciro grafiğinde Ay ay, Son 30 gün ve Tarih seç düğmeleriyle dönem değiştirilir."]},
  {"v": "1.5.0", "d": "30.12.2026", "t": "Döviz kuru", "items": ["Euro ve dolarlı işler girdiğiniz kurla TL ye çevrilip günlük ciro grafiğine eklenir. Kur Menü den ya da grafiğin altından değiştirilir."]},
  {"v": "1.4.0", "d": "30.12.2026", "t": "Günlük ciro grafiği", "items": ["Özette ayın 1 inden son gününe günlük grafik: ay yükselişte mi düşüşte mi bir bakışta görünür.", "Güne dokununca o günün cirosu, iş ve üye sayısı çıkar; İşleri gör o günün listesini açar.", "Ciro, İş ve Üye arasında geçilir, oklarla önceki aylara bakılır."]},
  {"v": "1.3.0", "d": "29.12.2026", "t": "Her bilgiye tek dokunuş", "items": ["Üstteki büyüteçle her yerde arama: hasta, hekim, teknisyen, iş türü, renk, telefon, iş no.", "Özette 7 günlük teslim takvimi, gelen işler ve ciro (bugün, bu hafta, 15 gün, bu ay), kimde kaç iş olduğu.", "Sayılara dokununca o işlerin listesi açılır; fiyatı olmayan işlere listeden fiyat girilir.", "İş ayrıntısında geliş zamanı, dişler, işin geçmişi ve hastanın diğer işleri.", "Hekimde ay ay işler, bütün tahsilatlar, fiyat listesi, kapanan dönemler. Teknisyen ve tahsilat sayfaları eklendi.", "İşler listesinde teknisyene göre süzme."]},
  {"v": "1.2.0", "d": "26.12.2026", "t": "Onayı eksik teslimler", "items": ["Paketlenip teslim edilmiş ama bir onayı atlanmış işler Onaylar ekranının en üstünde görünür; kalan onayları buradan tamamlayabilirsiniz."]},
  {"v": "1.1.1", "d": "24.12.2026", "t": "Kazıma aşaması: Sinterde", "items": ["Özetteki Makinede bölümü Sinterde oldu; en uzun bekleyen üstte."]},
  {"v": "1.1.0", "d": "24.12.2026", "t": "Ekran düzeltmesi, aylık rapor, giderler", "items": ["Alt çubuk ve başlık artık hep yerinde durur; klavye açılınca yazılan yer ve Kaydet düğmesi görünür kalır.", "Aylık rapor: biten iş, tutar, gider, kalan, tahsilat; hekimlere ve iş türlerine göre. Gider ekleme, düzeltme, silme.", "Biten ama teslim edilmeyen işler ayrı listede; tek dokunuşla teslim edildi yapılır.", "Tahsilat düzeltilebilir ve silinebilir. Hekim talebi silinebilir.", "Mesajlarda fotoğraf ve dosya gönderilir; yazarken gelen mesaj hemen görünür.", "Kaydedilmemiş formdan çıkarken sorar. İnternet yokken boş ekran yerine uyarı çıkar."]},
  {"v": "1.0.1", "d": "23.12.2026", "t": "İş türü listesi", "items": ["Yeni iş ve düzenlemede İş türü kutusuna dokununca bütün türler listelenir."]},
  {"v": "1.0.0", "d": "22.12.2026", "t": "İlk sürüm", "items": ["Telefona özel yönetici uygulaması: özet, işler, onaylar, hekim hesapları, tahsilat, mesajlar ve asistan.", "Yönetim Sistemi ile aynı canlı veriyi ve aynı kuralları kullanır."]}
 ]
};'''
head='''<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>DIGICAD Yönetici</title>
<meta name="theme-color" content="#172A2E">
<meta name="robots" content="noindex">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="DIGICAD Yönetici">
<link rel="manifest" href="yonetici.webmanifest">
<link rel="icon" href="icons/yonetim-32.png" sizes="32x32"><link rel="apple-touch-icon" href="icons/yonetim-180.png">
'''+'\n'.join(f'<script src="https://www.gstatic.com/firebasejs/10.8.0/firebase-{m}-compat.js"></script>' for m in ('app','database','storage','auth','messaging'))+'''
<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700;800&display=swap" rel="stylesheet">
'''
P='/home/claude/patch/'
base=cfg+"\nconst fbApp = firebase.initializeApp(firebaseConfig, 'yoneticimobil');\nconst rtdb = fbApp.database();\nconst _workspace = 'digicad', dbRoot = 'db/digicad';\nfunction dbPath(s) { return dbRoot + (s ? '/' + s : ''); }\n"+stf+'\n'+usp+"\nconst fbAuth = fbApp.auth();\nlet _swRegistration = null, _asistanOff = false;\n"
core_js='\n'.join(fn(c) for c in core)
ICHJ=S[S.index('/*ICH-JS*/'):S.index('/*ICH-JS-SON*/')]; i=S.index('<style id="ich-css">'); ICHC=S[i:S.index('</style>',i)+9]
out=head+ICHC+'<style>\n'+v3css+'\n'+open(P+'mobil.css').read()+'\n</style>\n</head>\n<body>\n'+open(P+'mobil.html').read()+'\n<script>\n'+APP+'\n'+base+esc+'\n// ── Yönetim Sistemi ile ORTAK kurallar (PrimerLab.html ile aynı) ──\n'+arrs+'\n'+core_js+'\n'+ICHJ+'\n'+v+'\n</script>\n<script>\n'+open(P+'mobil_app.js').read()+'\n'+push+'\n</script>\n<script>\n'+UPD+'\n</script>\n<script>\nif ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").then(r => { _swRegistration = r; }).catch(() => {});\n</script>\n'+open(R+'tools/combo.html').read()+'</body>\n</html>\n'
open(R+'YoneticiMobil.html','w',encoding='utf-8').write(out); print('ok',len(out))
m=json.load(open(R+'teslim.webmanifest')); m.update(name='DIGICAD Yönetici',short_name='DIGICAD Yönetici',description='Telefondan laboratuvar yönetimi: işler, onaylar, hesaplar.',id='./YoneticiMobil.html',start_url='./YoneticiMobil.html',scope='./YoneticiMobil.html')
for i in m['icons']: i['src']=i['src'].replace('teslim-','yonetim-')
json.dump(m,open(R+'yonetici.webmanifest','w'),ensure_ascii=False,indent=2)
