# BIST Terminal

Borsa İstanbul için kişisel masaüstü terminali: izleme listesi, ısı haritası, hisse grafikleri (indikatör ve çizim araçlarıyla), temel ve teknik tarama, portföy, alarmlar, kur ve emtia, TEFAS fonları, makro veriler ve ekonomik takvim. Koyu ve açık tema.

Fiyatlar yaklaşık 15 dakika gecikmelidir. Kişisel kullanım içindir, yatırım tavsiyesi değildir.

## İndir

[**Releases**](https://github.com/mrerenbaykal/bist-terminal/releases/latest) sayfasından:

- **Mac** (Apple Silicon, M1 ve sonrası): `BIST-Terminal-mac.zip`. Açın, uygulamayı Uygulamalar klasörüne sürükleyin. İlk açılışta uygulamaya sağ tıklayıp **Aç** deyin (uygulama Apple'a imzalatılmadığı için bir kez gerekir).
- **Windows** 10/11: `BIST Terminal.exe`. SmartScreen uyarısında **Ek bilgi → Yine de çalıştır**.

Yeni sürüm çıktığında uygulama üstte bir şeritle haber verir.

## Geliştirme

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-app.txt
.venv/bin/python app.py      # masaüstü penceresi
.venv/bin/python server.py   # tarayıcıda http://127.0.0.1:8765
```

Paketleme, veri kaynakları ve komutlar için `BENIOKU.txt` dosyasına bakın.

Grafik kütüphanesi: TradingView Lightweight Charts (Apache 2.0).
