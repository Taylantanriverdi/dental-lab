# DIGICAD — Claude için yalnız okuyan bağlantı

Claude'a "Ayşe Kaya'nın işi ne durumda?", "Ceyodent'in borcu ne kadar?" diye sorduğunuzda, Claude bu bağlantı üzerinden DIGICAD verisini **anında ve şifre sormadan** okur.

## Ne yapar, ne yapmaz

- **Yalnız okur.** Hiçbir kaydı ekleyemez, değiştiremez, silemez. Kodda veritabanına yazan tek satır yoktur; okunabilen bölümler de sınırlıdır (işler, onay bekleyenler, hekim talepleri, hekim listesi, ödemeler, dönem kapanışları). Şifreler, `secrets/`, `roles/` okunmaz; hekim şifresi/kullanıcı adı/e-postası Claude'a hiç verilmez.
- **Mevcut sisteme dokunmaz.** Paneller, kodları, veritabanı kuralları ve diğer sunucu fonksiyonları (`functions/`) değişmez. Bu bağlantı ayrı yüklenir (`mcp/` klasörü, kendi adı `digicadMcp`). Bozulsa bile DIGICAD çalışmaya devam eder.
- **Tek seferlik giriş.** Claude'da bağlantıyı eklerken bir kez Yönetim Sistemi'ne girdiğiniz e-posta ve şifreyle giriş yaparsınız. Şifre bu sunucuya gitmez; yalnız Google'ın giriş servisine gider. Sadece yönetici hesapları (`meta/admins`) izin verebilir.
- **Gizli anahtar kodda yok.** Oturum anahtarı Google Secret Manager'da (`MCP_TOKEN_SECRET`) durur; GitHub'da değildir.
- **Claude'dan başka yere izin verilmez.** Yetki yalnız Claude'un kendi adreslerine (claude.ai / claude.com) ve bilgisayarın kendisine (Claude Code) gönderilir.

Araçlar: `search_cases` (hasta adına göre vaka), `list_clinic_open_cases` (kliniğin açık işleri), `get_clinic_balance` (cari bakiye — Yönetim Sistemi'ndeki "Kalan Alacak" ile aynı hesap), `list_clinics` (klinik listesi), `lab_summary` (günlük özet). Klinik ve hasta adları bulanık eşleşir ("Ceyodent" → "Ceyo Dent Diş Kliniği").

## Kurulum (bir kez, ~10 dakika)

Bilgisayardan yapın. Daha önce bildirim fonksiyonlarını yüklediğiniz yöntemle aynı.

**0. Önce faturalandırmanın açık olduğunu kontrol edin.** Sunucu fonksiyonları ve gizli anahtar yalnız ücretli (Blaze) planda çalışır. https://console.cloud.google.com/billing → **primer-dental** projesinin bağlı olduğu faturalandırma hesabı "Etkin" görünmeli. Hesap askıya alınmış ya da kapatılmışsa önce geçerli bir ödeme yöntemiyle yeniden açın ya da projeyi çalışan bir faturalandırma hesabına bağlayın; aksi halde aşağıdaki yükleme hata verir.

**1. Cloud Shell'i açın.** https://console.cloud.google.com → üstten **primer-dental** projesini seçin → sağ üstte **>_** (Cloud Shell) simgesi.

**2. Alttaki pencereye şu satırları sırayla yapıştırın** (her biri bitince sonrakine geçin):

```
cd ~ && (test -d dental-lab || git clone https://github.com/taylantanriverdi/dental-lab.git) && cd dental-lab && git pull
```

```
npx firebase-tools login --no-localhost
```
Bir bağlantı verir: açın, aynı Google hesabıyla izin verin, çıkan kodu pencereye yapıştırın. (Daha önce giriş yaptıysanız "Already logged in" der.)

```
openssl rand -base64 48 | tr -d '\n' | npx firebase-tools functions:secrets:set MCP_TOKEN_SECRET --data-file=- --project primer-dental
```
Rastgele bir gizli anahtar üretip Secret Manager'a koyar. Siz görmezsiniz, bir yere yazmanız gerekmez. "Secret Manager API'yi aç" diye sorarsa **Y** deyin.

```
cd mcp && npm install && cd .. && npx firebase-tools deploy --only functions:mcp --project primer-dental
```
3–5 dakika sürer. Sonunda şuna benzer bir satır çıkar:

```
Function URL (digicadMcp(europe-west1)): https://digicadmcp-xxxxxxxxxx-ew.a.run.app
```

Bu adresi kopyalayın. Görmediyseniz: `gcloud functions describe digicadMcp --region europe-west1 --format='value(serviceConfig.uri)'`

**3. Claude'a bağlantıyı ekleyin.** claude.ai → **Ayarlar** → **Bağlayıcılar (Connectors)** → **Özel bağlayıcı ekle (Add custom connector)**:
- Ad: `DIGICAD`
- Adres: yukarıdaki adresin sonuna `/mcp` ekleyin → `https://digicadmcp-xxxxxxxxxx-ew.a.run.app/mcp`
- Gelişmiş ayarlardaki "Client ID / Secret" alanlarını **boş bırakın**.

**Ekle**'ye, sonra **Bağlan (Connect)**'a basın. DIGICAD giriş sayfası açılır: yönetici e-postanız ve şifrenizle girin. Sayfa kendiliğinden Claude'a döner. Bitti.

Bağlantı 30 gün kullanılmazsa Claude bir kez daha giriş ister.

## Kapatma ve erişimi geri alma

- **Anında durdurmak (geri açılabilir):** Firebase Console → Realtime Database → Veri → kökte **meta** altına `mcpDisabled` = `true` ekleyin. En geç 30 saniyede tüm istekler durur. Açmak için `false` yapın ya da silin.
- **Claude tarafında kesmek:** Claude → Ayarlar → Bağlayıcılar → DIGICAD → **Bağlantıyı kes / Kaldır**.
- **Tüm oturumları sıfırlamak:** Cloud Shell'de anahtar üretme satırını (2. adımdaki `openssl …` satırı) tekrar çalıştırın, ardından `npx firebase-tools deploy --only functions:mcp --project primer-dental`. Önceki tüm bağlantılar geçersiz olur; Claude'da yeniden "Bağlan" demeniz gerekir. Yönetici şifrenizi değiştirmek de 1 saat içinde erişimi keser.
- **Tamamen kaldırmak:** `npx firebase-tools functions:delete digicadMcp --region europe-west1 --project primer-dental`

## Maliyet

Bildirim ve yedek fonksiyonları çalıştığı için proje zaten Blaze planında; ek plan gerekmez.

- **Fonksiyon çalışması (Cloud Run):** ayda 2 milyon istek ücretsiz. Günde yüzlerce soru bile bunun çok altında.
- **Gizli anahtar (Secret Manager):** 6 sürüme kadar ve ayda 10.000 okumaya kadar ücretsiz.
- **Veritabanı indirme:** asıl dikkat edilecek kalem. Bir soru ilgili bölümleri (işler, ödemeler…) bir kez indirir; aynı dakika içindeki sorular 30 saniyelik önbellekten gelir. Blaze'de ayda 10 GB indirme ücretsiz, sonrası GB başına yaklaşık 1 $. Yönetim Sistemi → Ayarlar'daki gece yedeği boyutu birkaç MB ise ayda yüzlerce soru ücretsiz kotada kalır.

Firebase Console → Kullanım ve faturalandırma'da 1 $ bütçe uyarısı (Adım 6.1) zaten kuruluysa sürpriz olmaz.

## Sorun olursa

- **Giriş sayfasında "E-posta veya şifre hatalı" ama doğru yazıyorum:** Google Cloud → API'ler → Kimlik bilgileri'nde "Browser key" için web sitesi kısıtlaması eklenmişse, `*.run.app` adresini de izinli listeye ekleyin.
- **"Bu hesap DIGICAD yöneticisi değil":** Yönetim Sistemi'ne girdiğiniz hesapla giriş yapın.
- **Claude "bağlanamadı" diyor:** adresin sonunda `/mcp` olduğundan ve `run.app` adresini kullandığınızdan emin olun.

## Geliştirici notları

- `lib/tools.js` — araçlar (Firebase'den bağımsız, `read(path)` ile veri alır).
- `lib/server.js` — MCP (Streamable HTTP, JSON yanıt) + OAuth 2.1 (keşif belgeleri, dinamik istemci kaydı, PKCE S256, yenileme). Tüm belirteçler durumsuz, HMAC-SHA256 ile imzalı; veritabanına hiçbir şey yazılmaz.
- `lib/page.js` — giriş sayfası (Firebase Auth JS, CSP nonce, iframe'e gömülemez).
- `index.js` — Firebase bağlantısı: yalnız okuyan `read`, 30 sn önbellek, `meta/mcpDisabled` anahtarı.

### Testler

```
cd mcp && npm install && npm test
```

Firebase emülatöründe uçtan uca (Java gerekir; `firebase.json` emülatör ayarlarıyla geçici bir klasörde, `mcp/.secret.local` içinde `MCP_TOKEN_SECRET=<64 karakter>` ve `mcp/.env.local` içinde `MCP_PUBLIC_URL=http://127.0.0.1:5001/demo-digicad/europe-west1/digicadMcp`):

```
npx firebase-tools emulators:exec --project demo-digicad --only auth,database,functions "node mcp/test/emulator-flow.mjs $PWD/mcp/test/sample-data.js"
```
