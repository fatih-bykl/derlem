# Derlem

Spotify çalma listelerinizi yedekleyen ve YouTube'a taşıyan, tamamen tarayıcıda çalışan küçük bir web uygulaması.

- Spotify hesabıyla giriş (PKCE, istemci sırrı gerekmez)
- Bütün listeler ve **Beğenilen Şarkılar** tek ekranda
- Seçili listeleri **JSON** veya **CSV** olarak indirme (şarkı, sanatçı, albüm, süre, ISRC, Spotify bağlantısı, YouTube arama bağlantısı)
- Her şarkı için "YouTube'da ara" bağlantısı
- İsteğe bağlı: listeyi YouTube hesabınızda **özel bir çalma listesi** olarak yeniden oluşturma. Kota dolarsa ilerleme kaydedilir, ertesi gün kaldığı yerden devam edilir.

Derlem müzik dosyası indirmez. Yalnızca liste bilgilerini dışa aktarır ve eşleştirir.

## Dosyalar

| Dosya | Açıklama |
| --- | --- |
| `index.html` | Sayfa |
| `style.css` | internetsihirbazi.com ortak tasarımı (Denk: siyah zemin, Inter, cam kartlar) |
| `derlem.css` | Derlem'e özel stiller |
| `site.js` | Açık/koyu tema düğmesi (ana siteyle aynı `theme` tercihi) |
| `icon.svg` | Simge |
| `app.js` | Spotify, dışa aktarma ve YouTube mantığı |
| `config.js` | Client ID'ler ve yönlendirme adresi |

Derleme adımı yoktur. Dosyaları olduğu gibi herhangi bir statik sunucuya yüklemek yeterlidir.

## Kurulum

### 1. Spotify uygulaması

1. <https://developer.spotify.com/dashboard> → **Create app**
2. **Redirect URI** olarak sayfanın tam adresini girin. Sondaki `/` dahil birebir aynı olmalı:
   - Canlı: `https://www.internetsihirbazi.com/derlem/`
   - Yerel test: `http://127.0.0.1:8000/` (Spotify `localhost` kabul etmiyor, `127.0.0.1` kullanın)
3. API olarak **Web API**'yi seçin.
4. **Client ID**'yi `config.js` içindeki `spotifyClientId` alanına yazın.

> Spotify uygulamaları geliştirme modunda (development mode) başlar. Bu modda yalnızca panelde **User Management** bölümüne eklediğiniz hesaplar giriş yapabilir. Herkese açmak için Spotify'a genişletilmiş erişim (extended quota) başvurusu gerekir.

### 2. YouTube (isteğe bağlı)

1. <https://console.cloud.google.com/> → yeni proje → **YouTube Data API v3**'ü etkinleştirin.
2. **OAuth consent screen**'i yapılandırın. Test aşamasında kendi Google hesabınızı *test user* olarak ekleyin.
3. **Credentials → Create credentials → OAuth client ID → Web application**
   - *Authorized JavaScript origins*: `https://www.internetsihirbazi.com` (yerel test için `http://127.0.0.1:8000`)
4. Client ID'yi `config.js` içindeki `googleClientId` alanına yazın.

**Kota notu:** YouTube Data API'nin günlük varsayılan kotası 10.000 birimdir. Bir arama 100, listeye bir ekleme 50 birim harcar. Bu da günde yaklaşık **65 şarkı** eder. Derlem ilerlemeyi tarayıcıda saklar; kota dolunca ertesi gün aynı düğmeyle kaldığı yerden devam edersiniz. Daha yüksek kota için Google'a başvurabilirsiniz.

### 3. Yayınlama: internetsihirbazi.com/derlem

1. `index.html`, `style.css`, `derlem.css`, `site.js`, `icon.svg`, `app.js`, `config.js` dosyalarını sunucudaki `derlem/` klasörüne yükleyin (FTP, cPanel Dosya Yöneticisi vb.).
2. Adresin `https://www.internetsihirbazi.com/derlem/` olarak açıldığını kontrol edin. Spotify'daki Redirect URI ile aynı olmalı.
3. Kullanıcılar adresi sonunda `/` olmadan açabiliyorsa `config.js` içinde `redirectUri: "https://www.internetsihirbazi.com/derlem/"` değerini açıkça yazın.

HTTPS zorunludur (Spotify ve Google yönlendirmeleri için).

**Ana site tek sayfalık bir uygulamaysa (SPA):** `internetsihirbazi.com` bilinmeyen her adrese kendi `index.html` dosyasını döndürüyor. `derlem/` klasörü yüklendikten sonra hâlâ ana site açılıyorsa, kök dizindeki `.htaccess` dosyasında yönlendirme kuralının mevcut dosya ve klasörleri atladığından emin olun. Atlamıyorsa kuralların en üstüne şunu ekleyin:

```apache
RewriteEngine On
RewriteRule ^derlem(/.*)?$ - [L]
```

### 4. Otomatik yükleme (GitHub Actions → FTP)

`main` dalına yapılan her gönderimde (push) dosyalar FTP ile sunucuya yüklenir (`.github/workflows/deploy.yml`). Actions sekmesindeki **Run workflow** düğmesiyle elle de çalıştırabilirsiniz.

GitHub'da depo → **Settings → Secrets and variables → Actions**:

**Secrets** (gizli, zorunlu):

| Ad | Örnek |
| --- | --- |
| `FTP_SERVER` | `ftp.internetsihirbazi.com` |
| `FTP_USERNAME` | FTP kullanıcı adı |
| `FTP_PASSWORD` | FTP şifresi |

**Variables** (gizli değil, isteğe bağlı):

| Ad | Varsayılan | Açıklama |
| --- | --- | --- |
| `SPOTIFY_CLIENT_ID` | — | Yüklenen `config.js`'e yazılır |
| `GOOGLE_CLIENT_ID` | — | Yüklenen `config.js`'e yazılır |
| `REDIRECT_URI` | — | Örn. `https://www.internetsihirbazi.com/derlem/` |
| `FTP_SERVER_DIR` | `public_html/derlem/` | FTP girişine göre hedef klasör, sonunda `/` olmalı |
| `FTP_PROTOCOL` | `ftps` | Sunucu FTPS desteklemiyorsa `ftp` |
| `FTP_PORT` | `21` | |

Komut satırından da girebilirsiniz (şifre sorulur, ekrana yazılmaz):

```bash
gh secret set FTP_PASSWORD
```

Secret'lar tanımlı değilse iş akışı hata vermez, yalnızca yüklemeyi atlar.

## Yerel test

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Ardından `http://127.0.0.1:8000/` adresini açın.

## Gizlilik

Bütün işlemler kullanıcının tarayıcısında yapılır. Erişim anahtarları ve YouTube aktarım ilerlemesi yalnızca tarayıcının `localStorage` alanında tutulur, hiçbir sunucuya gönderilmez. **Çıkış** düğmesi Spotify oturumunu siler.

## Lisans

MIT
