# Uzak Ekran kurulumu

## 1. Merkez (yalnız bir bilgisayara)
Hep açık duran bir Windows 10/11 bilgisayar seçin.
1. `UzakEkran-Baslat.bat` dosyasına çift tıklayın. Program GitHub'dan iner, masaüstüne **Uzak Ekran** kısayolu konur ve Windows açılınca kendiliğinden başlar.
2. Açılan sayfada panel şifrenizi belirleyin.
3. Bu bilgisayarın uyku modunu kapatın.

## 2. Merkeze internet adresi (yalnız merkezde, bir kez)
1. `UzakEkran-Internet-Adresi.bat` dosyasına çift tıklayın, yönetici iznini onaylayın. Tailscale kurulur, tarayıcıda hesabınızla giriş yaparsınız.
2. Ekrana yazılan `https://....ts.net` adresi panelinizin adresidir. Çalışmaya başlaması 10 dakikayı bulabilir.
3. Panele bu adresten girip **Ayarlar > Telefon kodu** bölümünden telefon kodunu açın.

Adres herkese açık olduğu için uzun ve başka yerde kullanmadığınız bir şifre seçin.

## 3. Diğer bilgisayarlar
**Dosyayla:** `UzakEkran-Client-Kur.bat` dosyasını çalıştırın, Windows iznini onaylayın, bilgisayara bir ad verip yönetici şifresini yazın. Bir kez yapılır; bilgisayar panele kendiliğinden düşer. Dosya panelde **+ Bilgisayar ekle** penceresinden iner, süresi dolmaz ve içinde şifre yoktur.

**Linkle:** **+ Bilgisayar ekle** penceresindeki linki o bilgisayarda açıp **İndir ve kur** deyin. Şifre sormaz, 7 gün geçerlidir.

Kurulumu başkası yapacaksa yönetici şifrenizi vermeyin: **Ayarlar > Kurulum şifresi** ile yalnız bilgisayar eklemeye yarayan ayrı bir şifre belirleyin.

Bağlanmak için panelde bilgisayarın ekranına tıklayın. Uzak ekranda Ctrl+C ve Ctrl+V iki bilgisayar arasında metin taşır.

## 4. Telefon uygulaması
1. Bilgisayarda panelde **Ayarlar > Telefon uygulaması > Kur** deyin, kareyi telefonla okutun.
2. iPhone: Safari'de **Paylaş > Ana Ekrana Ekle**. Android: Chrome'da **⋮ > Ana ekrana ekle**.
3. Ana ekrandaki simgeden açıp giriş yapın.

Parmak hareketleri (fare modu): kaydır = imleç, dokun = tıkla, iki parmakla dokun = sağ tık, iki parmakla kaydır = sayfa kaydır, iki parmağı aç = yakınlaştır, çift dokunup sürükle = taşı.

Telefon kaybolursa: **Ayarlar > Diğer cihazlar > Çıkış yaptır**, sonra şifreyi değiştirin.

## Otomatik güncelleme
- Merkez 30 dakikada bir GitHub'a bakar ve yeni sürümü kendisi kurar. Diğer bilgisayarlar programı merkezden alır.
- Uzak kontrol veya dosya aktarımı sürerken güncelleme bekler.
- Yeni sürüm açılmaz veya merkeze bağlanamazsa eski sürüme dönülür.
- Yönetici yetkisi olmayan bir Windows hesabında kurulu ajan kendini güncelleyemez; yeni kurulum dosyası gerekir.
- Merkez güncellemeleri bu GitHub hesabından geldiği için hesapta iki adımlı doğrulama açık olmalıdır.

## Antivirüs uyarısı çıkarsa
- İnternetten inen imzasız .exe için Windows "Windows bilgisayarınızı korudu" (SmartScreen) uyarısı verebilir: **Ek bilgi > Yine de çalıştır** deyin.
- Antivirüs dosyayı engellerse kapatmayın; uyarının adını ve ekran görüntüsünü geliştiriciye gönderin.

## Bilinmesi gerekenler
- Kilit ekranı, Windows giriş ekranı ve "Bu uygulamaya izin veriyor musunuz?" penceresi uzaktan görülemez ve tıklanamaz.
- Yeniden başlatılan bilgisayar, Windows oturumu açılınca panele döner.
- Bilgisayarı kullanan kişi simgeden erişimi duraklatabilir veya programı kaldırabilir. Kontrol sırasında simge kırmızı olur.
- Bilgisayarları kullanan çalışanlarınıza ekranın görülebildiğini yazılı olarak bildirin (KVKK).

## Dosyalar
- Merkez verisi: `%LOCALAPPDATA%\UzakEkranMerkez` (`veri.json`, bağlantı kaydı `kayit.log`)
- Şifreyi unutursanız: merkezi kapatın, `veri.json` içinde `"pass"` ve `"totp"` değerlerini `""` yapın, merkezi yeniden açın.
- Ajan: `C:\Program Files\UzakEkran`

## Yeni sürüm yayınlama (geliştirici)
1. `surum/surum.go` içindeki sürümü artırın.
2. `./yayinla.sh "Değişiklik 1" "Değişiklik 2"` çalıştırın (derler, `yayin/` klasörünü yeniler).
3. `main` dalına commit + push edin. Go 1.24+ ve `x86_64-w64-mingw32-windres` gerekir.
