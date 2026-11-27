# Uygulamayı imzalatmak (uyarısız açılması için)

Şu an uygulama "geçici imzalı". Arkadaşların ilk açılışta **sağ tık → Aç** demek zorunda (Mac) ya da
**Ek bilgi → Yine de çalıştır** (Windows). İmzalatınca bu uyarılar kalkar.

Derleme betiği (`paketleme/derle_mac.sh`) ve GitHub iş akışı (`.github/workflows/derle.yml`) hazır:
aşağıdaki bilgiler girildiği anda imza ve noter onayı kendiliğinden yapılır. Girilmezse eskisi gibi derler.

## macOS: Apple Developer ID + noter onayı

**Maliyet:** Apple Developer Program, yıllık 99 $ (Türkiye'de yaklaşık 3.500–4.000 ₺). Bireysel hesap yeterli.

### 1. Hesap aç (bir kez, 1–2 gün sürebilir)
1. https://developer.apple.com/programs/enroll adresinden Apple ID ile **Individual** olarak kaydol, ücreti öde.
2. Onay e-postası gelince https://developer.apple.com/account adresinde **Membership** bölümündeki
   **Team ID** değerini not et (10 karakter, ör. `AB12CD34EF`).

### 2. Sertifika oluştur (Mac'te, bir kez)
1. App Store'dan **Xcode**'u kur ve aç → **Settings → Accounts** → Apple ID'ni ekle.
2. **Manage Certificates… → + → Developer ID Application**.
3. Terminalde sertifikanın tam adını gör:
   ```bash
   security find-identity -v -p codesigning
   ```
   Çıktıdaki `"Developer ID Application: Ad Soyad (AB12CD34EF)"` metni **APPLE_SIGN_ID** olur.

### 3. Noter onayı için uygulamaya özel parola
1. https://account.apple.com → **Giriş ve Güvenlik → Uygulamaya özel parolalar** → yeni parola oluştur
   (ad: `bist-terminal`). Çıkan `abcd-efgh-ijkl-mnop` parolası **APPLE_APP_PASSWORD** olur.
2. Mac'e kaydet (bir kez):
   ```bash
   xcrun notarytool store-credentials bist-noter --apple-id "APPLE_ID_EPOSTAN" --team-id "AB12CD34EF" --password "abcd-efgh-ijkl-mnop"
   ```

### 4. Kendi Mac'inde imzalı derle
```bash
APPLE_SIGN_ID="Developer ID Application: Ad Soyad (AB12CD34EF)" APPLE_NOTARY_PROFILE=bist-noter ./paketleme/derle_mac.sh
```
Noter onayı 2–10 dakika sürer. Çıkan `dist/BIST-Terminal-mac.zip` her Mac'te uyarısız açılır.
Doğrulamak için: `spctl -a -vv "dist/BIST Terminal.app"` → `accepted  source=Notarized Developer ID`.

### 5. GitHub'ın otomatik derlemesine ekle (isteğe bağlı)
1. **Anahtarlık Erişimi** uygulamasında "Developer ID Application" sertifikasına sağ tık → **Dışa Aktar** →
   `sertifika.p12` (bir parola belirle).
2. Base64'e çevirip panoya kopyala:
   ```bash
   base64 -i sertifika.p12 | pbcopy
   ```
3. GitHub → depo → **Settings → Secrets and variables → Actions → New repository secret** ile ekle:

   | Ad | Değer |
   |---|---|
   | `MAC_CERT_P12` | panodaki base64 metni |
   | `MAC_CERT_PASSWORD` | p12 parolası |
   | `APPLE_SIGN_ID` | `Developer ID Application: Ad Soyad (AB12CD34EF)` |
   | `APPLE_ID` | Apple ID e-postan |
   | `APPLE_TEAM_ID` | `AB12CD34EF` |
   | `APPLE_APP_PASSWORD` | uygulamaya özel parola |

   Bundan sonra her `v*` etiketinde Mac sürümü imzalı ve noter onaylı çıkar. `sertifika.p12` dosyasını sil,
   depoya asla ekleme.

## Windows: kod imzalama (isteğe bağlı)

SmartScreen uyarısını kaldırmak için bir kod imzalama sertifikası gerekir:

- **Azure Trusted Signing** (önerilen, en ucuz): aylık ~10 $. Bireysel geliştiriciler için kimlik doğrulaması
  gerekir; ülke uygunluğunu kayıt sırasında kontrol et. GitHub Actions için hazır eylemi var
  (`azure/trusted-signing-action`).
- **Klasik OV sertifikası** (Sectigo, SSL.com vb.): yıllık 200–400 $, donanım anahtarıyla gelir.

İmzasız exe de çalışır; uyarı yalnızca ilk açılışta çıkar ve uygulama yeterince indirildikçe azalır.
Az sayıda arkadaş için bu masrafa gerek olmayabilir.
