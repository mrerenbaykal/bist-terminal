# EB Terminal

Borsa İstanbul için kişisel masaüstü terminali: izleme listesi, ısı haritası, hisse grafikleri (indikatör ve çizim araçlarıyla), temel ve teknik tarama, portföy, alarmlar, kur ve emtia, TEFAS fonları, makro veriler ve ekonomik takvim. Koyu ve açık tema.

Fiyatlar yaklaşık 15 dakika gecikmelidir. Kişisel kullanım içindir, yatırım tavsiyesi değildir.

## İndir

Son sürümün dosyaları ([sürüm notları](https://github.com/mrerenbaykal/eb-terminal/releases/latest)):

- **Mac** (Apple Silicon, M1 ve sonrası): [**EB-Terminal-mac.zip**](https://github.com/mrerenbaykal/eb-terminal/releases/latest/download/EB-Terminal-mac.zip). Açın, uygulamayı Uygulamalar klasörüne sürükleyin. Uygulama Apple'a imzalatılmadığı için ilk açılışta uyarı çıkar: **Sistem Ayarları → Gizlilik ve Güvenlik → Yine de Aç** deyin (eski macOS sürümlerinde sağ tık → **Aç** da olur). Bir kez yeterlidir.
- **Windows** 10/11: [**EB.Terminal.exe**](https://github.com/mrerenbaykal/eb-terminal/releases/latest/download/EB.Terminal.exe). SmartScreen uyarısında **Ek bilgi → Yine de çalıştır**.

Yeni sürüm çıktığında uygulama üstte bir şeritle haber verir.

## Geliştirme

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-app.txt
.venv/bin/python app.py      # masaüstü penceresi
.venv/bin/python server.py   # tarayıcıda http://127.0.0.1:8765
```

Paketleme, veri kaynakları ve komutlar için `BENIOKU.txt` dosyasına bakın.

Grafik kütüphanesi: TradingView Lightweight Charts (Apache 2.0).

## Lisans

Bu projenin kendi kodu [MIT lisansı](LICENSE) ile sunulur. Uygulamayla gelen kütüphaneler kendi lisanslarına tabidir (ör. Lightweight Charts ve borsapy: Apache 2.0, certifi: MPL 2.0; Cinzel ve JetBrains Mono yazı tipleri: SIL OFL 1.1). Tam metinler uygulamada **Yardım → Açık kaynak lisansları** bağlantısındadır.

MIT lisansı piyasa verilerini, haberleri ve şirket bildirimlerini, şirket logolarını ve markaları kapsamaz. Bunların hakları sahiplerine aittir, kullanımları ilgili kaynakların koşullarına bağlıdır.
