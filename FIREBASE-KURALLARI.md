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

## Adım 6: Telefon bildirimleri ve gece yedeği (sunucu fonksiyonları)

Firebase'de çalışan küçük sunucu fonksiyonları (`functions/` klasörü) uygulamalar kapalıyken de şunları yapar:

- **Hekime:** iş aşaması değişince (tasarım → üretim → son kontrol → tamamlandı → teslim) ve siparişi işleme alınınca bildirim.
- **Laboratuvara (yönetici ve personel cihazları):** 📨 yeni sipariş, 🔁 yeniden yapım talebi, 🎨 teknisyen tasarım yükledi.
- **Teknisyene:** 🆕 yeni iş atandı, ✏️ revizyon istendi (not ile).
- **Kazımacılara:** ⚙️ tasarımı onaylanıp üretime geçen her iş (kazıma kuyruğuna düştüğünde).
- **Makyajcılara:** 💄 kazıması biten her iş (makyaj kuyruğuna düştüğünde).
- Sabah özetinde kazımada ve makyajda bekleyen iş sayıları da yer alır.
- **Sabah özeti:** her gün **08:30**'da (İstanbul saati) laboratuvar cihazlarına: bugün teslim, geciken, teslime hazır, onay bekleyen tasarım ve iş, işlenmemiş sipariş, atanmamış iş sayıları. Hepsi sıfırsa bildirim gönderilmez.
- **Bağlantıdan indirme:** hekimin gönderdiği WeTransfer / Google Drive / Dropbox bağlantısında **"⬇ Yazılıma al"**a basınca dosya sunucuda indirilir ve vakanın dosyalarına eklenir (en fazla 2 GB). OneDrive bağlantıları ve Drive klasörleri otomatik indirilemez; bunlar yeni sekmede açılır.
- **Gece yedeği:** her gece **03:00**'te tüm laboratuvar verisinin yedeği Firebase depolamaya alınır, **30 gün** saklanır, eskiler kendiliğinden silinir.

Bir kez kurulur, yaklaşık 15 dakika.

**6.1 — Blaze planı.** Sunucu fonksiyonları yalnız Blaze (kullandıkça öde) planında çalışır. Firebase Console → sol alttaki **Spark** → **Upgrade** → **Blaze**. Kart tanımlanır. Bu kullanım (ayda birkaç bin bildirim ve 30 küçük yedek dosyası) Google'ın ücretsiz kotasının içinde kalır. İçiniz rahat olsun diye kurulumda **bütçe uyarısı**nı 1 $ olarak ayarlayın.

**6.2 — Bildirim anahtarı (VAPID).** Firebase Console → ⚙️ **Proje ayarları** → **Cloud Messaging** sekmesi → aşağıda **Web yapılandırması → Web Push sertifikaları** → **Generate key pair**. Çıkan uzun anahtarı kopyalayın → Yönetim Sistemi → **Ayarlar → 🔔 Telefon bildirimleri** → yapıştırın → **Kaydet**.

**6.3 — Sunucu fonksiyonlarını yükleyin.** https://console.cloud.google.com → üstten **primer-dental** → sağ üstte **>_ (Cloud Shell)**. Alttaki pencerede sırayla:

```
git clone https://github.com/taylantanriverdi/dental-lab.git
cd dental-lab/functions && npm install && cd ..
npx firebase-tools login --no-localhost
npx firebase-tools deploy --only functions:default --project primer-dental
```

`login` adımı bir bağlantı verir: açın, aynı Google hesabıyla izin verin, çıkan kodu pencereye yapıştırın. `deploy` bazı Google servislerini (ör. **Cloud Scheduler**, zamanlanmış görevler için) açmak için onay isteyebilir: **Y** deyin. 3–5 dakika sürer; sonunda 6 fonksiyon listelenir: `hekimIsAsamasi`, `hekimTalepAlindi`, `bekleyenIsAtama`, `sabahOzeti`, `geceYedegi`, `baglantiIndir`.

**Daha önce kurduysanız** (güncelleme): Cloud Shell'de tek satır:

```
cd dental-lab && git pull && cd functions && npm install && cd .. && npx firebase-tools deploy --only functions:default --project primer-dental
```

**6.4 — Cihazlarda "🔔 Bildirimleri aç".** Bildirim yalnız bunu açan cihazlara gider:
- **Hekim:** Hekim Portalı'nın üstündeki düğme.
- **Yönetici:** Yönetim Sistemi → Ayarlar → 🔔 Telefon bildirimleri → "Bu cihaz (yönetici)".
- **Personel:** Gelen İşler Paneli üstünde, "📷 QR Okut"un yanındaki düğme.
- **Teknisyen:** Teknisyen Paneli'nde giriş yaptıktan sonra üstteki düğme. Teknisyen yalnız kendi işlerinin bildirimini alır.

Android'de Chrome'da çalışır (uygulamayı "Telefona ekle" ile kurmak önerilir). iPhone'da (iOS 16.4 ve üstü) önce Safari'de **Paylaş → Ana Ekrana Ekle**, sonra uygulamayı ana ekrandaki simgeden açıp "Bildirimleri aç".

**6.5 — Deneme.** Gelen İşler Paneli'nde bir işi "Üretimde"ye alın: birkaç saniye içinde hekimin telefonuna "… üretime alındı" bildirimi gelir. Bir işi bir teknisyene atayın: teknisyenin telefonuna "🆕 Yeni iş" gelir.

**6.6 — Yedekleri görme ve geri yükleme.** Yönetim Sistemi → **Ayarlar → 🗄️ Gece yedekleri (sunucu)** kartında son 30 günün yedekleri tarihleriyle listelenir. Son yedek 1 günden eskiyse kart uyarı verir (fonksiyonlar kurulu değil ya da çalışmıyor demektir).
Geri yüklemek için: istenen günün **⬇ İndir** düğmesiyle dosyayı indirin → aynı sayfadaki **"Yedek yükle"** ile o dosyayı seçin → onaylayın. Hekimler, işler, ödemeler ve teknisyenler o güne döner; program giriş şifreniz değişmez.
Yedek dosyalarını Firebase depolamada yalnız yönetici hesapları açabilir. Bunun geçerli olması için Adım 3'teki gibi hem veritabanı hem depolama kurallarını Yönetim Sistemi'nden bir kez daha kopyalayıp yayınlayın.

Bildirimde hasta adı ve iş türü yer alır. Cihaz adresleri `db/<çalışma alanı>/pushTokens` (hekim), `pushTokensLab` (yönetici ve personel) ve `pushTokensTech` (teknisyen) altında tutulur. Herkes yalnız kendi cihaz kaydını yazabilir, okuyabilen yalnız yöneticidir.

## Adım 7: Kazıma ve Makyaj kuyrukları (kazıma / CAM ve makyaj personeli)

Kazıma personeli, tasarımı onaylanıp **Üretimde**'ye geçen tüm işleri tek ekranda görür. Her işi sırasıyla **Makineye al → Bitti** olarak işaretler; bitince iş kendiliğinden **Makyajda**'ya geçer. Hiçbir iş listeden kaybolmaz, her adım kim / ne zaman / hangi makine olarak kaydedilir.

1. **Rolü verin:** Yönetim Sistemi → Teknisyenler → kişiyi açın → ✏️ Düzenle → **⚙️ Kazımacı** kutusunu işaretleyin → Kaydet. Yeni kişi ekliyorsanız "Uzmanlık" listesinden **⚙️ Kazımacı**'yı seçin. Kişinin kullanıcı adı yoksa ekleyin; ardından Ayarlar → Güvenlik → **Hesapları eşitle**.
2. **Kuralları yeniden yayınlayın** (Adım 3'teki gibi, veritabanı kurallarını kopyalayıp yayınlayın). Kazımacının tüm üretim işlerini okuyabilmesi ve adımları yazabilmesi buna bağlıdır. Yayınlanmazsa Kazıma ekranında "kuyruk okunamadı" uyarısı çıkar.
3. **Sunucu fonksiyonlarını güncelleyin** (Adım 6.3'teki güncelleme satırı) — kazımaya yeni iş düşünce telefon bildirimi için.
4. **Link:** `https://taylantanriverdi.github.io/dental-lab/TeknisyenPaneli.html?mod=kazima` (ana sayfadaki "Kazıma Paneli" kartı). Kazımacı kendi teknisyen kullanıcı adı ve şifresiyle girer, telefonda "Bildirimleri aç"a basar. Masaüstü kısayolu oluşturucu da artık Kazıma Paneli kısayolunu ekler.
5. **QR okuyucu:** USB / el tipi QR okuyucu bilgisayara takılıysa, iş kartındaki QR'ı okutmak yeterli: iş bulunur ve sıradaki adım açılır.

**💄 Makyaj kuyruğu** aynı şekilde çalışır: Teknisyenler'de kişiye **💄 Makyajcı** rolünü verip **Kaydet**'e basın (bu rol önceden işaretliyse de bir kez Kaydet'e basın). Makyajcı, Teknisyen Paneli'nde **💄 Makyaj** sekmesinde kazıması biten tüm işleri görür: **Makyaja başla → Bitti** dediğinde iş **Son kontrol**e (yönetici onayı) gider. Çatlak / uyum sorunu varsa **↩ Kazımaya geri** ile iş sebebiyle birlikte kazıma sırasına döner. Doğrudan link: `TeknisyenPaneli.html?mod=makyaj`.

Kazımacının yetkisi kuralla sınırlıdır: yalnız **Üretimde** olan işlerin kazıma bilgisini yazabilir ve işi yalnız **Makyajda**'ya geçirebilir; fiyat, hekim, teknisyen ataması gibi alanlara dokunamaz, cari / ödeme bilgilerini göremez.

## Adım 8 (isteğe bağlı): Claude'a yalnız okuyan bağlantı

Claude'a vaka durumu ve cari bakiye sorularını şifre girmeden, anında cevaplatmak için `mcp/` klasöründeki ayrı bağlantı kullanılır. Yalnız okur; paneller, kurallar ve yukarıdaki fonksiyonlar değişmez. Kurulum, kapatma ve maliyet: [mcp/README.md](mcp/README.md).

## Kurulumdan sonra kim neye erişebilir

| Kim | Okuyabildiği | Yazabildiği |
|---|---|---|
| Giriş yapmamış biri | Hiçbir şey (sadece "güvenli mod açık mı" bilgisi) | Hiçbir şey |
| Hekim | Sadece kendi kaydı, işleri, talepleri, sohbetleri. Cari görünürlüğü açıksa kendi ödemeleri | Sadece kendi yeni talebi. Onay öncesi kendi talebinde hasta adı, not, dosya ve iptal talebi. Kendi iş sohbetine "hekim" olarak mesaj |
| Personel (Gelen İşler Paneli) | İşler, onay bekleyenler, hekim talepleri, hekim listesi (şifresiz), sohbetler, sipariş formları | İşler, onay bekleyenler, talepler, sohbetler |
| Teknisyen | Sadece kendisine atanmış işler ve onların sohbetleri, kendi gönderdiği sipariş formları, hekim listesi (şifresiz) | Kendi işinde durum (Tamamlandı hariç), tasarım dosyaları, implant notu; kendi iş girişi |
| Makyajcı (💄 rolü olan teknisyen) | Teknisyenin okuyabildikleri + tüm işler (makyaj kuyruğu için) | Yalnız **Makyajda** olan işlerde makyaj adımları; işi Son kontrol'e gönderme ya da kazımaya geri gönderme |
| Kazımacı (⚙️ rolü olan teknisyen) | Teknisyenin okuyabildikleri + tüm işler (kazıma kuyruğu için) | Teknisyenin yazabildikleri + yalnız **Üretimde** olan işlerde kazıma adımları; işi yalnız Makyajda'ya geçirme |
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
