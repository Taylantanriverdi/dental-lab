# DIGICAD: Güvenlik kurulumu

Bu sürümle birlikte dört uygulama (Yönetim Sistemi, Hekim Portalı, Gelen İşler Paneli, Teknisyen Paneli) Firebase Authentication ve sunucu tarafı veritabanı kuralları ile korunuyor. Kurulumu **aşağıdaki sırayla** yapın. Sıra önemli.

## Neden gerekli

Bugüne kadar bütün uygulamalar Firebase'e anonim bağlanıyordu ve şifre kontrolü tarayıcıda yapılıyordu. Veritabanı adresini bilen biri, hiçbir şifre girmeden şunları yapabiliyordu:

- tüm hasta kayıtlarını, fiyatları ve ödemeleri okumak,
- hekim ve teknisyen şifrelerini ve yönetim PIN'ini görmek,
- herhangi bir kaydı değiştirmek ya da silmek.

## Adım 1: Yeni dosyaları yayınlayın

`PrimerLab.html`, `HekimPortali.html`, `GelenIslerPaneli.html` ve `TeknisyenPaneli.html` dosyalarını GitHub Pages'e yükleyin. Kurulum yapılana kadar her şey eskisi gibi çalışır.

## Adım 2: Yönetim Sistemi'nden kurulumu çalıştırın

1. Firebase Console → **Authentication** → Sign-in method → **Email/Password**'ü etkinleştirin.
2. Yönetim Sistemi'ni açın (PIN ile), **DIGICAD** çalışma alanını seçin → **Ayarlar** → **🔐 Güvenlik** kartı.
3. Aşağıdaki bilgileri girin:
   - **gerçek** bir yönetici e-postası,
   - yönetici şifresi (en az 8 karakter),
   - Gelen İşler Paneli için personel şifresi (en az 6 karakter).
4. **Güvenliği Etkinleştir**'e basın ve bitmesini bekleyin. Kurulum şunları yapar:
   - yönetici hesabını açar,
   - her hekim ve teknisyen için **aynı kullanıcı adıyla ama YENİ bir şifreyle** giriş hesabı oluşturur,
   - şifreleri veritabanından siler,
   - diğer uygulamaları güvenli girişe geçirir.

Kurulum sonunda yeni şifrelerin listesi ekranda gösterilir. **🖨️ Yazdır** ile çıktısını alın ve her hekime/teknisyene kendi şifresini iletin. Eski şifreler veritabanında herkese açık durduğu için ele geçirilmiş olabilir; bu yüzden geçerliliklerini yitirir. Şifreleri sonradan Hekimler / Teknisyenler sayfasından görebilir ve değiştirebilirsiniz (en az 6 karakter). Personel, Gelen İşler Paneli'ne artık 4 haneli PIN yerine personel şifresiyle girer. Siz de Yönetim Sistemi'ne PIN yerine e-posta ve şifreyle girersiniz.

## Adım 3: Kuralları yayınlayın

Ayarlar → Güvenlik kartında **"Veritabanı kurallarını kopyala"** ve **"Depolama kurallarını kopyala"** butonları var. Depolama kurallarını **mutlaka bu butondan alın**: içine yönetici e-postanız otomatik eklenir. Depodaki `storage.rules` dosyası yalnızca şablondur.

1. Firebase Console → **Realtime Database** → **Rules**: mevcut içeriği tamamen silin, veritabanı kurallarını yapıştırın → **Publish**.
2. Firebase Console → **Storage** → **Rules**: depolama kurallarını yapıştırın → **Publish**.

> ⚠️ Kuralları **2. adımdan önce** yayınlamayın. Önce yayınlarsanız uygulamalar kurulum yapılamadan kilitlenir.

## Adım 4: Anonim girişi kapatın

Firebase Console → Authentication → Sign-in method → **Anonymous** → **Disable**.

Önerilen ek ayarlar:

- Authentication → Settings → **Email enumeration protection**: açık.
- Authentication → Settings → **Authorized domains**: sadece `taylantanriverdi.github.io` (ve `localhost`) kalsın.
- Google Cloud Console → APIs & Services → Credentials: bu projenin API anahtarına **HTTP referrer** kısıtı olarak `https://taylantanriverdi.github.io/*` ekleyin.

## Adım 5: Dosya erişim izni (3D görüntüleyici ve "Tümünü indir" için)

Telefonda taramaları 3D açmak ve dosyaları toplu indirmek için tarayıcı, dosyayı Firebase Storage'dan doğrudan okur. Bunun için depolamanın sitenizden gelen okumalara izin vermesi gerekir (CORS ayarı). Bir kez yapılır:

1. https://console.cloud.google.com adresine aynı Google hesabıyla girin, üstten **primer-dental** projesini seçin.
2. Sağ üstteki **Cloud Shell** (>_ simgesi) düğmesine basın; altta bir komut penceresi açılır.
3. Şu iki satırı sırayla yapıştırıp Enter'a basın:

```
printf '[{"origin":["https://taylantanriverdi.github.io"],"method":["GET","HEAD"],"responseHeader":["Content-Type","Content-Length","Content-Disposition"],"maxAgeSeconds":3600}]' > cors.json
gsutil cors set cors.json gs://primer-dental.firebasestorage.app
```

4. Kontrol: `gsutil cors get gs://primer-dental.firebasestorage.app` ayarı gösterir.

Bu ayar yalnızca sizin sitenizin (taylantanriverdi.github.io) dosyaları **okumasına** izin verir; dosyaya erişim yine güvenlik kurallarına ve dosya linkine bağlıdır. Aynı ayar depodaki `cors.json` dosyasında da duruyor.

Belirti: bu adım yapılmamışsa 3D görüntüleyici "indirilemedi (… CORS adımı)" der; dosyaya tek tek tıklayıp indirmek ise yine çalışır.

## Adım 6: Hekime otomatik telefon bildirimi (iş aşaması değişince)

İşin aşaması değişince (tasarım → üretim → son kontrol → tamamlandı → teslim) ve hekimin siparişi işleme alınınca, hekimin telefonuna — uygulama kapalıyken de — bildirim gider. Bildirimi Firebase'de çalışan küçük bir sunucu fonksiyonu gönderir (`functions/` klasörü). Bir kez kurulur, yaklaşık 15 dakika.

**6.1 — Blaze planı.** Sunucu fonksiyonları yalnız Blaze (kullandıkça öde) planında çalışır. Firebase Console → sol alttaki **Spark** → **Upgrade** → **Blaze**. Kart tanımlanır; bu kullanım (ayda birkaç bin bildirim) Google'ın ücretsiz kotasının içinde kalır. İçiniz rahat olsun diye kurulumda **bütçe uyarısı**nı 1 $ olarak ayarlayın.

**6.2 — Bildirim anahtarı (VAPID).** Firebase Console → ⚙️ **Proje ayarları** → **Cloud Messaging** sekmesi → aşağıda **Web yapılandırması → Web Push sertifikaları** → **Generate key pair**. Çıkan uzun anahtarı kopyalayın → Yönetim Sistemi → **Ayarlar → 🔔 Hekim bildirimleri** → yapıştırın → **Kaydet**.

**6.3 — Sunucu fonksiyonunu yükleyin.** https://console.cloud.google.com → üstten **primer-dental** → sağ üstte **>_ (Cloud Shell)**. Alttaki pencerede sırayla:

```
git clone https://github.com/taylantanriverdi/dental-lab.git
cd dental-lab/functions && npm install && cd ..
npx firebase-tools login --no-localhost
npx firebase-tools deploy --only functions --project primer-dental
```

`login` adımı bir bağlantı verir: açın, aynı Google hesabıyla izin verin, çıkan kodu pencereye yapıştırın. `deploy` ilk seferde bazı Google servislerini açmak için onay isteyebilir — **Y** deyin. 3–5 dakika sürer; sonunda `hekimIsAsamasi` ve `hekimTalepAlindi` fonksiyonları listelenir.

Güncelleme gelirse: Cloud Shell'de `cd dental-lab && git pull && npx firebase-tools deploy --only functions --project primer-dental`.

**6.4 — Hekim tarafı.** Hekim, Hekim Portalı'nda üstte çıkan **"🔔 Bildirimleri aç"**a basıp izin verir.
- Android: Chrome'da çalışır (portalı "Telefona ekle" ile kurmak önerilir).
- iPhone (iOS 16.4 ve üstü): önce Safari'de **Paylaş → Ana Ekrana Ekle**, sonra portalı ana ekrandaki simgeden açıp "Bildirimleri aç".

**6.5 — Deneme.** Gelen İşler Paneli'nde (ya da QR istasyonunda) o hekimin bir işini "Üretimde"ye alın → birkaç saniye içinde hekimin telefonuna "… üretime alındı" bildirimi gelir; dokununca portalda o iş açılır. Ayarlar → Hekim bildirimleri kartında kaç hekimin bildirimleri açtığı görünür.

Bildirimde hasta adı ve iş türü yer alır; bildirim yalnızca o hekimin kendi cihazlarına gider. Cihaz adresleri `db/<çalışma alanı>/pushTokens` altında tutulur; her hekim yalnız kendi kaydını yazabilir, okuyabilen yalnız yöneticidir.

## Kurulumdan sonra kim neye erişebilir

| Kim | Okuyabildiği | Yazabildiği |
|---|---|---|
| Giriş yapmamış biri | Hiçbir şey (sadece "güvenli mod açık mı" bilgisi) | Hiçbir şey |
| Hekim | Sadece kendi kaydı, işleri, talepleri, sohbetleri. Cari görünürlüğü açıksa kendi ödemeleri | Sadece kendi yeni talebi. Onay öncesi kendi talebinde hasta adı, not, dosya ve iptal talebi. Kendi iş sohbetine "hekim" olarak mesaj |
| Personel (Gelen İşler Paneli) | İşler, onay bekleyenler, hekim talepleri, hekim listesi (şifresiz), sohbetler, sipariş formları | İşler, onay bekleyenler, talepler, sohbetler |
| Teknisyen | Sadece kendisine atanmış işler ve onların sohbetleri, kendi gönderdiği sipariş formları, hekim listesi (şifresiz) | Kendi işinde durum (Tamamlandı hariç), tasarım dosyaları, implant notu; kendi iş girişi |
| Yönetici | Her şey | Her şey |

Ödemeler, giderler, satışlar, şifreler ve yönetici ayarları **sadece yöneticiye** açık.

## Bilinçli tercihler ve kalan riskler

- **Hekim onay öncesi düzenleme:** Hekim, laboratuvar onaylamadan önce kendi talebinin hasta adını, notunu ve dosyalarını düzenleyebilir. Bu portalda var olan bir özellik. Laboratuvara ait alanları (durum, fiyat, diş, iş türü) değiştiremez.
- **Yönetici şifreleri görebilir:** Hekim ve teknisyen şifreleri, yalnızca yöneticinin okuyabildiği `secrets/` bölümünde tutulur. Böylece yönetici şifreleri görüp değiştirebiliyor; bu bilinçli bir tercih.
- **Dosya bağlantıları:** Firebase depolamadaki dosyalar "indirme bağlantısı" ile paylaşılır. Bağlantıyı bilen kişi dosyayı açabilir; bağlantılar tahmin edilemez uzunlukta.
- **Zayıf hekim şifreleri:** 6 karakterden kısa hekim şifreleri çalışmaya devam eder. Güvenlik kartı bunları listeler; değiştirmeniz önerilir.
- **Teknisyen ve personel fiyatları teknik olarak okuyabilir:** Bu panellerin ekranlarında fiyat görünmez, ama iş kayıtlarındaki fiyat alanını teknik olarak okuyabilirler. Teknisyenler bunu yalnızca kendi işleri için yapabilir. Ayrıca hekim listesini (telefon ve fiyat listesi dahil) okuyabilirler, çünkü iş girişi ekranı buna ihtiyaç duyuyor.
- **"Tamamlandı" onayı:** Teknisyenler artık işi doğrudan "Tamamlandı" yapamaz; "Bitti → Onaya" ile Yönetim Sistemi'ndeki Biten İş Onayı'na gönderir. Bu adım hekimin carisine borç yazar.
- **Dosyalar:** Yeni dosyalar her kullanıcının kendi klasörüne yüklenir. Kimse başkasının dosyasını listeleyemez ya da silemez; yönetici ve personel silebilir.
