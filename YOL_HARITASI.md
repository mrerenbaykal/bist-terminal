# Yol haritası

## Tamamlandı (v1.1.0 – v1.1.2)
- Alım-satım geçmişi: tarihli işlemler, komisyon, bedelsiz, satıştan kazanç ve BIST 100 ile karşılaştırmalı gerçek getiri
- Portföy dağılımında hisse ve fonlar için ayrı halka grafikler; yeni EB simgesi, Cinzel ve JetBrains Mono yazı tipleri
- KAP bildirim alarmı (izleme listeleri + portföy, 5 dakikada bir, Mac/Windows bildirimi)
- Portföy performansı (BIST 100, USD/TRY, Gram Altın, TÜFE karşılaştırması, $ ve altın değer modu, pozisyon katkısı, 12 ay temettü & YoC)
- Dolar ($) bazlı mali tablolar ve çeyreklik finansal marj/oran trend kartları
- Sektör rakipleriyle çarpan kıyaslaması ve medyan iskonto/prim analizi (`SEKTÖR`)
- BIST genel nakit temettü ve bedelli/bedelsiz sermaye artırımı takvimi (`TEMETTÜTAKVİM`)
- 2x2 çoklu grafik ekranı (`ÇOKLU`), sekmeli çoklu izleme listesi (`LİSTE`), grafikte Fibonacci ve yüzde/gün cetveli
- Portföy CSV içe/dışa aktarma, tek tıkla JSON veri yedekleme/geri yükleme ve `FONSAT` komutu
- Yeni 100 dolar teması ve simgesi, klavyeyle kullanılan 5 panelli Çalışma Masası, şirket logoları, takvimde ülke bayrakları ve önem etiketleri
- Piyasa ekranında dakikalık yenileme ve yeşil/kırmızı fiyat parlaması
- Özelleştirilebilir ana ekran panelleri (endeks, kur/emtia, fon, hisse)
- AI ile hisse yorumu: Claude, OpenAI, Gemini ya da bilgisayarda çalışan Ollama
- Makro: enflasyon grafiği ve "Yıllık TÜFE · Ay" etiketi düzeltmesi
- Apple / Windows imzalama altyapısı (IMZALAMA.md) ve etiket sürüm senkronizasyonu

## Sıradaki adaylar

### Hızlı kazançlar (birkaç saat)
1. **Telegram alarmı**: fiyat ve KAP alarmları telefona da gelsin. Bot jetonu Yardım sayfasından girilir.
2. **İşlem geçmişi eklentileri**: vergi dökümü, temettü ve bedelli sermaye artırımı kaydı, aracı kurum ekstresinden içe aktarma.
3. **Excel içe/dışa aktarma**: portföy, izleme listesi ve tarama sonuçları .xlsx olarak.
4. **Birden çok izleme listesi**: "Bankalar", "Temettü", "Takip" gibi sekmeler.
5. **Klavye kısayolları**: 1–9 ile sayfalar, ←/→ ile izleme listesinde hisse gezme, `?` ile kısayol listesi.
6. **Başlangıç sayfası seçimi** ve **pencere boyutunu hatırlama**.

### Analiz
7. **Basit geriye dönük test**: RSI / SMA kesişimi / MACD kurallarını bir hissede 1–5 yılda dene,
   al-tut ve BIST 100 ile karşılaştır, işlem listesi ve en büyük düşüş.
8. **Temettü takvimi**: portföy ve izleme listesindeki şirketlerin yaklaşan temettü ve genel kurul tarihleri.
9. **Bilanço karşılaştırma**: 2–4 şirketin oranlarını (F/K, PD/DD, ROE, borç/özsermaye, marj) yan yana.
10. **Sektör ısı haritası detayı**: sektöre tıklayınca üyelerin ısı haritası ve sektör ortalamasına göre değerleme.
11. **Takas / yabancı oranı değişimi**: yabancı payının haftalık değişimi en çok artan/azalan hisseler.
12. **Korelasyon matrisi**: portföydeki varlıkların birbirleriyle ve BIST 100 ile ilişkisi, çeşitlendirme puanı.

### Uygulama deneyimi
13. **Menü çubuğu / tepsi simgesi**: pencere kapalıyken alarmlar çalışmaya devam etsin, simgede BIST 100 değişimi.
14. **Otomatik güncelleme**: şerit yerine tek tıkla indirip kurma (Mac'te Sparkle benzeri, Windows'ta yeniden başlat).
15. **Veri yedekleme**: veriler.json ve alarmlar.json'u tek tıkla dışa aktar / içe al (bilgisayar değiştirirken).
16. **Intel Mac desteği**: universal2 derleme (Python ve tüm kütüphanelerin universal sürümleri gerekir).
17. **Çoklu grafik düzeni**: 2x2 grafik ızgarası, farklı hisseler veya zaman dilimleri yan yana.

### İsteğe bağlı, maliyetli
18. **Yapay zekâ özeti**: KAP bildirimi ve bilançoyu tek paragrafta özetleme. Her kullanıcının kendi API
    anahtarı gerekir; kapalı gelir.
19. **Gerçek zamanlı veri**: lisanslı veri sağlayıcısı (ücretli); şu an fiyatlar ~15 dk gecikmeli.

## Bilinen eksikler
- Dört AI sağlayıcısı da gerçek hesapla (Ollama gerçek modelle) henüz denenmedi.
- Windows sürümü gerçek bir kullanıcı bilgisayarında henüz denenmedi (GitHub'ın Windows makinesinde otomatik açılış kontrolü var).
- Windows bildirimleri PowerShell adına gönderiliyor; tıklanınca ne olduğu denenmedi.
- Çalışma Masası Windows'ta denenmedi.
- İş Yatırım sektör listesi boş dönüyor; Tarama sayfasında sektör filtresi seçeneği çıkmıyor (BIST sektör endeksleri çalışıyor).
- Enflasyon muhasebesi uygulayan şirketlerde tek çeyrek ve dolar değerleri yaklaşıktır.
- doviz.com yedek tahvil kaynağı çalışmıyor (asıl kaynak TradingView çalışıyor).
