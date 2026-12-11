# Firebase ayarları: Hekim Portalı v2

## 1. Hız için gerekli indeksler (5 dakikalık iş, hemen yapılmalı)

Yeni portal veritabanından **sadece giriş yapan hekime ait** kayıtları ister. Firebase'in bu sorguyu sunucuda yapabilmesi için indeks gerekir. İndeks yoksa portal yine çalışır, ama veri eskisi gibi tamamen indirilir ve tarayıcı konsolunda uyarı çıkar.

Firebase Console → Realtime Database → **Rules** sekmesinde mevcut kuralların içine `db/digicad` için aşağıdakini **ekleyin**. Mevcut `.read` / `.write` satırlarınızı silmeyin:

```json
{
  "rules": {
    "db": {
      "digicad": {
        "jobs":              { ".indexOn": ["drId"] },
        "pendingJobs":       { ".indexOn": ["drId"] },
        "doctorSubmissions": { ".indexOn": ["drId"] },
        "payments":          { ".indexOn": ["drId"] },
        "statementClosures": { ".indexOn": ["drId"] }
      }
    }
  }
}
```

## 2. Güvenlik: bilinmesi gereken durum

Bütün uygulamalar (Yönetim, Gelen İşler, Teknisyen, Hekim Portalı) Firebase'e **anonim** olarak bağlanıyor. Kullanıcı adı ve şifre kontrolü tarayıcıda yapılıyor. Bunun sonucu:

- `db/digicad` altındaki her şey (hekim şifreleri, fiyatlar, tüm hasta kayıtları, yönetim şifresi `pass`) teknik bilgisi olan biri tarafından okunabilir.
- Portalın artık sadece kendi verisini istemesi bu açığı **kapatmaz**. Sadece telefona inen veri miktarını ve sızıntı riskini azaltır.

**Kalıcı çözüm**, tüm uygulamaları birlikte değiştirmeyi gerektirir:

1. Hekimler ve teknisyenler için Firebase Authentication (e-posta/şifre) hesapları açılır. Yönetim paneli hekim eklerken bu hesabı da oluşturur.
2. Şifreler veritabanından tamamen kaldırılır.
3. Kurallar şöyle yazılır: hekim sadece `drId == auth.uid` olan kayıtları okur ve yazar, yönetim sadece admin hesabıyla erişir.

Bu, dört dosyada birden yapılması gereken bir geçiş ve canlı sistemi bir süre etkiler. Ayrı bir çalışma olarak planlanmalı.
