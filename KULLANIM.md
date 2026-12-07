# Live Subtitles Anywhere: Türkçe Kullanım Kılavuzu

Bu eklenti, Chrome'da oynayan her videoya altyazı ekler. YouTube dersleri, film ve diziler için uygundur.
İngilizce ve Arapça öğrenirken altyazıdaki bilmediğiniz kelimenin Türkçesini görebilirsiniz.

İngilizce teknik belge için: [README.md](README.md)

## İçindekiler
1. [Kurulum](#1-kurulum)
2. [Groq ücretsiz anahtarı alma (isteğe bağlı)](#2-groq-ücretsiz-anahtarı-alma-isteğe-bağlı)
3. [Kullanım senaryoları](#3-kullanım-senaryoları)
4. [Görünüm modları ve kısayol](#4-görünüm-modları-ve-kısayol)
5. [Kelime öğrenme](#5-kelime-öğrenme)
6. [Arapça öğrenme örneği](#6-arapça-öğrenme-örneği)
7. [Sorun giderme](#7-sorun-giderme)
8. [Gizlilik özeti](#8-gizlilik-özeti)
9. [Sınırlar](#9-sınırlar)

## 1. Kurulum

Eklenti henüz Chrome Web Store'da yok (yakında). Şimdilik GitHub'dan indirilip elle yüklenir. Chrome 138 ve üstü, Edge ve Brave'de çalışır.

1. [Releases sayfasından](https://github.com/ofgworks/live-subtitles-anywhere/releases/latest) `live-subtitles-anywhere-…-chrome.zip` dosyasını indirin ve kalıcı bir klasöre çıkarın (sağ tık → Tümünü ayıkla). Bu klasörü silmeyin.
2. Chrome'u açın ve adres çubuğuna `chrome://extensions` yazın (Edge'de `edge://extensions`).
3. Sağ üstteki **Geliştirici modu** düğmesini açın.
4. **Paketlenmemiş öğe yükle** düğmesine basın.
5. Zip'i çıkardığınız klasörü (içinde `manifest.json` olan) seçin.
6. Araç çubuğundaki yapboz simgesine basın ve eklentiyi sabitleyin. Böylece 🎬 simgesi hep görünür.
7. İlk kurulumda bir karşılama sayfası açılır. Oradaki adımları izleyin; anahtar girmeniz gerekmez.

Arayüz Chrome'un diliyle açılır: Chrome Türkçe ise Türkçe, değilse İngilizce görünür. (Metinlerde küçük farklar olabilir; bu kılavuzdaki düğme adları İngilizce arayüzdekilerdir, Türkçe karşılıkları yanlarında anılmıştır.)

Varsayılan kurulum **ücretsizdir ve anahtar istemez**: ses tanıma cihazınızda çalışır (yerel Whisper), çeviri önce Chrome'un cihaz içi çevirmeniyle yapılır.

Not: Geliştirici modu açıkken Chrome her açılışta "geliştirici modundaki eklentileri devre dışı bırak" gibi bir uyarı gösterebilir.
Uyarıyı kapatın. Eklenti çalışmaya devam eder.

Klasörü silmeyin ya da taşımayın. Taşırsanız eklentiyi yeniden yüklemeniz gerekir.

## 2. Groq ücretsiz anahtarı alma (isteğe bağlı)

**Bu bölümü atlayabilirsiniz.** Varsayılan **Yerel (ücretsiz, anahtarsız)** motor anahtar istemez. Groq anahtarı yalnız şu durumlarda işinize yarar: bilgisayarınız yerel modeli yavaş çalıştırıyorsa ya da bulut Whisper'ın hızını ve doğruluğunu istiyorsanız. Kendi `.srt` dosyanızı ya da sitenin kendi altyazısını kullanacaksanız da anahtar gerekmez.

1. [console.groq.com/keys](https://console.groq.com/keys) adresine gidin.
2. Google ya da e-posta ile kayıt olun.
3. **Create API Key** düğmesine basın.
4. Anahtara bir ad verin (ör. `altyazi`) ve oluşturun.
5. Anahtarı hemen kopyalayın. Sonra tekrar göremezsiniz.
6. Tarayıcıda 🎬 simgesine basın, **Live (AI)** sekmesini açın.
7. **Speech engine** olarak Groq'u seçin ve anahtarı **API key** kutusuna yapıştırın.

Anahtarı kimseyle paylaşmayın. Ücretsiz katmanın günlük ve saatlik sınırları vardır (bkz. [Sınırlar](#9-sınırlar)).

## 3. Kullanım senaryoları

### A. Videonun kendi altyazısı var (YouTube ya da başka site)
1. Videoyu açın.
2. 🎬 simgesine basın.
3. Videonun kendi altyazısı varsa eklenti onu otomatik yükler. Anahtar gerekmez. YouTube dışındaki sitelerde de, site altyazıyı standart bir altyazı parçası (`<track>`) olarak veriyorsa bu çalışır.
4. Otomatik yüklenmezse popup'taki **sitenin altyazısı** bölümünden bir altyazı dilini kendiniz seçin. Listede bir şey yoksa o videoda yakalanabilir altyazı yoktur.
5. **Show subtitles in** (Altyazı dili) kutusundan **Türkçe**'yi seçin. Altyazı çevrilerek gösterilir.

### B. Altyazı yok: canlı altyazı (ücretsiz, anahtarsız)
1. Videoyu açın ve 🎬 > **Live (AI)** sekmesine gidin (canlı / sesi yazıya çevir bölümü).
2. Motor olarak **Yerel (ücretsiz, anahtarsız)** seçili kalsın. İlk kullanımda ses modeli bir kez iner; bir ilerleme çubuğu görürsünüz. Model boyutları: tiny (en hızlı), base (önerilen), small (en doğru, daha yavaş).
3. Çeviri için **Otomatik** çevirmen önerilir. Chrome'un cihaz içi çevirmeni için bir kez dil paketi indirmeniz istenebilir (popup'taki düğme).
4. İsterseniz Chrome konuşma tanıma motorunu da deneyebilirsiniz (ücretsiz; ses cihazdan çıkmaz, Chrome konuşma dil paketini bir kez indirir; paket kurulamazsa yerel Whisper'a düşülür). Groq ya da OpenAI isteğe bağlıdır; anahtar için [bölüm 2](#2-groq-ücretsiz-anahtarı-alma-isteğe-bağlı).
5. **Alt + Shift + L** kısayolu canlı modu başlatır ya da durdurur.

Sonra ortak ayarlar:
1. **Video language** kutusundan videodaki konuşma dilini seçin (ör. İngilizce). Otomatik algılama da çalışır, ama dili söylemek doğruluğu artırır.
2. **Show subtitles in** kutusundan Türkçe'yi seçin.
3. **Start subtitles on this tab** düğmesine basın ve videoyu oynatın.
4. İlk altyazı birkaç saniye içinde gelir. İşiniz bitince **Stop subtitles** düğmesine basın.

Geri sararsanız daha önce duyulan yerlerin altyazısı hemen, tekrar ses göndermeden gelir.
Videoyu sessize alsanız da altyazı sürer.

### C. Film ve dizi sitesi
1. Filmi açın. Sayfa Chrome'da oynatılan sıradan bir video sitesi olmalı.
2. Sitenin kendi Türkçe altyazısı yoksa **Live (AI)** sekmesinden canlı altyazıyı başlatın (yukarıdaki B adımları).
3. Netflix, Disney+ gibi korumalı (DRM) servislerde ses yakalama engellenebilir. Bu durumda `.srt` dosyası kullanın (bkz. D).
4. Aynı anda yalnız bir sekmede canlı altyazı çalışır.

### D. Kendi `.srt` dosyanız
Bu yolda anahtar gerekmez.
1. Videonun olduğu sayfayı açın.
2. 🎬 > **Subtitle file** sekmesi > **Choose subtitle file…** düğmesine basın.
3. `.srt`, `.vtt`, `.ass` ya da `.ssa` dosyanızı seçin. Dosyayı doğrudan videonun üstüne sürükleyip bırakabilirsiniz.
4. Altyazı videoyla birlikte durur, ilerler, geri sarar.
5. Kayma varsa **Delay** düğmeleriyle ya da **G / H** tuşlarıyla düzeltin. **G** altyazıyı 0,1 sn erkene, **H** 0,1 sn geriye alır. **Shift + G / H** 1 sn kaydırır.
6. Türkçe karakterler bozuksa **Text encoding** menüsünden Türkçe (Windows-1254) seçin.

Dosya seçince popup kapanırsa dosyayı videonun üstüne sürükleyin.

## 4. Görünüm modları ve kısayol

Çeviri açıkken üç görünüm vardır:

| Mod | Ne gösterir |
|---|---|
| İkisi birlikte | Çeviri ve altına küçük orijinal satır |
| Yalnız orijinal | Videonun kendi dilindeki metin |
| Yalnız çeviri | Sadece Türkçe (ya da seçtiğiniz hedef dil) |

- Modu popup'tan seçersiniz.
- Video sayfasındayken **Alt + Shift + D** tuşlarıyla modlar arasında geçersiniz.
- **Alt + Shift + S**: altyazıyı gösterir ya da gizler. (D ve S sayfada bir yazı kutusu odaktayken çalışmaz.)
- **Alt + Shift + L**: canlı modu başlatır ya da durdurur. Tuşu `chrome://extensions/shortcuts` sayfasından değiştirebilirsiniz.
- **G / H**: altyazı dosyası yüklüyken altyazıyı 0,1 sn erkene / geriye alır (Shift ile 1 sn).
- Varsayılan dil çifti İngilizce > Türkçe'dir.
- İngilizce öğrenirken "ikisi birlikte" modu önerilir: Türkçeye bakıp İngilizceyi okursunuz.

Çeviri için dört seçenek vardır:
- **Otomatik** (önerilen, varsayılan): önce Chrome'un cihaz içi çevirmeni; dil çifti yoksa Google.
- **Cihaz içi**: metin bilgisayarınızdan çıkmaz. Dil paketi bir kez iner.
- **Google**: ücretsiz, anahtar gerekmez.
- **Yapay zekâ**: Groq ya da OpenAI anahtarınızla çalışır, önceki satırları da dikkate alır. Hata olursa Google'a döner.

## 5. Kelime öğrenme

1. Altyazıdaki bir kelimenin üstüne gelin ve bekleyin.
2. Kelimenin karşılığı ve eş anlamlıları küçük bir kutuda çıkar.
3. Kelimeyi saklamak için **Kaydet ★** düğmesine basın.
4. İsterseniz popup'tan "fare altyazıdayken videoyu durdur" seçeneğini açın. Fare altyazıdan çekilince video devam eder.
5. 🎬 popup'ında **kelime defterini** açarsınız. Kaydettiğiniz kelimeler, çevirisi ve geçtiği cümle orada durur.
6. **CSV indir** düğmesiyle defteri indirin.

Anki'ye aktarma:
1. Anki'yi açın, **Dosya > İçe Aktar** deyin.
2. İndirdiğiniz CSV dosyasını seçin.
3. Alanları eşleştirin (ön yüz: kelime, arka yüz: çeviri) ve aktarın.

## 6. Arapça öğrenme örneği

Amaç: Arapça bir videoyu Arapça altyazıyla izleyip bilmediğiniz kelimenin Türkçesini görmek.

1. Motor olarak yerel (anahtarsız) motoru bırakın. İsterseniz Groq anahtarı girin.
2. Videoyu açın, 🎬 > **Live (AI)** sekmesine gidin.
3. **Video language** (kaynak dil): **العربية (Arapça)**.
4. **Show subtitles in** (hedef dil): **Türkçe**.
5. Görünüm modunu **İkisi birlikte** yapın. Üstte Türkçe, altta Arapça orijinal görünür.
6. **Start subtitles on this tab** düğmesine basıp videoyu oynatın.
7. Bilmediğiniz Arapça kelimenin üstüne gelin, Türkçesini okuyun ve **Kaydet ★** ile deftere ekleyin.

Sadece Arapça metni görmek isterseniz **Yalnız orijinal** modunu seçin. Arapçada kelime kökü bulmak zor olabilir: kutudaki eş anlamlılara ve örnek cümleye bakın.

## 7. Sorun giderme

**Ses gelmiyor ya da altyazı hiç çıkmıyor**
- Popup'ı videonun olduğu sekmede açın ve **Start subtitles on this tab** düğmesine orada basın.
- Başka bir sekmede canlı altyazı açıksa durdurun. Aynı anda tek sekme çalışır.
- "Cannot capture a tab with an active stream" hatası: o sekmenin sesini başka bir eklenti ya da Meet/Zoom/Discord paylaşımı yakalıyor. Onu kapatıp tekrar deneyin.
- "Chrome didn't allow capturing this tab" hatası: popup'ı kapatın, videonun sekmesindeyken 🎬 simgesine yeniden basın, sonra **Start**'a basın.
- Video durmuşsa ya da ses yoksa altyazı çıkmaz. Videoyu oynatın.

**Altyazı gecikiyor**
- Eklenti sesi video oynadıkça duyar, Whisper de bir an düşünür. Normal konuşmada gecikme yaklaşık 2-3 saniyedir.
- Aralıksız konuşmada Groq ücretsiz katmanında gecikme yaklaşık 5 saniyeye çıkabilir. Bu, istek sınırından kaynaklanır.
- `.srt` dosyası kullanıyorsanız **Delay** ya da **G / H** ile kaydırın.

**429 / "Rate limit reached" uyarısı**
- Sağlayıcının istek ya da süre sınırına takıldınız. Eklenti kendiliğinden yavaşlar ve bir süre sonra devam eder.
- Çok sık görüyorsanız bir süre bekleyin. Günlük sınırı dolduysa ertesi gün deneyin ya da ücretli planı değerlendirin.

**"API key rejected"**
- Anahtarı yeniden kopyalayıp yapıştırın. **Speech engine** (Groq ya da OpenAI) anahtarla eşleşmeli.

**Netflix, Disney+ gibi sitelerde çalışmıyor**
- DRM'li servisler ses yakalamayı engelleyebilir. Bu sitelerde canlı altyazı çalışmayabilir. Kendi `.srt` dosyanızı kullanın.
- Chrome'un `chrome://` sayfalarında ve Chrome Web Store'da eklentiler çalışmaz.

**Türkçe karakterler bozuk (ý, þ, ð gibi ya da ÇáÓáÇã)**
- Bu durum `.srt` dosyasında olur. **Subtitle file** sekmesinde **Text encoding** menüsünü açın.
- Türkçe dosya için **Turkish (Windows-1254)** seçin. Arapça dosya için Arabic (Windows-1256) seçin.
- Altyazı yazı tipini de değiştirmeyi deneyin. Bazı yazı tipleri İ, ı, ğ, ş harflerini göstermez.

**Altyazı tam ekranda görünmüyor**
- YouTube ve çoğu oynatıcıda görünür. Bazı sitelerde canlı altyazı yalnızca normal ya da sinema modunda görünür. Dosya altyazısı ise Chrome'un yerleşik altyazısıyla gösterilir.

**Popup kapanıyor**
- Sayfaya tıklayınca Chrome popup'ı kapatır. 🎬 simgesine yeniden basın, ayarlarınız kaybolmaz.

## 8. Gizlilik özeti

- **Varsayılan ayarlarda** (yerel Whisper ve cihaz içi çeviri) hiçbir şey bilgisayarınızdan çıkmaz. Tek istisna: ses modeli ilk kullanımda Hugging Face'ten bir kez indirilir. Tam metin: [PRIVACY.md](PRIVACY.md).
- **Ses**: yalnız canlı modda, yalnız başlattığınız sekmeden alınır. Groq ya da OpenAI'yi kendiniz seçerseniz o sağlayıcıya gider; yerel motorda gitmez. Sessiz bölümler gönderilmez.
- **Çeviri metni**: Google çevirisinde altyazı metni Google'a gider. Yapay zekâ çevirisini seçerseniz metin Groq/OpenAI'ye gider (hata olursa Google'a).
- **Fareyle çevirdiğiniz kelime** de aynı çeviri hizmetine gider.
- **API anahtarı**: tarayıcınızda **şifresiz** saklanır. Ortak bilgisayarlarda kullanmayın. Yalnız bu iş için oluşturulmuş ayrı bir anahtar kullanın.
- **`.srt` dosyaları** bilgisayarınızdan çıkmaz. Dosya çevirisini açarsanız satırlar çeviri hizmetine gider.
- **Kelime defteriniz** tarayıcınızda durur, hiçbir yere yüklenmez.
- Canlı altyazı metni diske yazılmaz. Ayarlarınız, anahtarınız, kelime defteriniz ve dosya gecikmeleri tarayıcıda saklanır.
- Analitik ya da izleme yoktur.
- Özel ders, toplantı ya da başkalarının sesi geçen videolarda Groq ve OpenAI'nin veri saklama koşullarına bakın.

## 9. Sınırlar

- **İnternet**: yerel motorda ses modeli bir kez indirildikten sonra tanıma internetsiz çalışır. Çeviri için Google ya da bulut motorları internet ister; cihaz içi çeviri dil paketi indikten sonra istemez. `.srt` göstermek çeviri dışında internet istemez.
- **Yerel model hızı**: WebGPU'su olmayan bilgisayarlarda yerel Whisper yavaş olabilir; o zaman **tiny** modelini ya da Chrome konuşma tanımayı deneyin. Ölçüm (GPU kapalı): tiny ilk hazırlık ~38 sn, parça başına ~3,5 sn; base ilk hazırlık ~72 sn, parça başına 5-7 sn. Model bir kez iner, sonra önbellekten gelir. WebGPU varsa daha hızlıdır. Yavaş bilgisayarlarda **tiny** önerilir.
- **Kotalar**: Groq ve OpenAI'nin dakika, saat ve gün başına istek ya da ses süresi sınırları vardır. Saatlerce süren derslerde ücretsiz katman yetmeyebilir. Güncel değerler için:
  [Groq sınırları](https://console.groq.com/docs/rate-limits), [Groq fiyatlar](https://groq.com/pricing), [OpenAI fiyatlar](https://openai.com/api/pricing).
- Canlı modda altyazı, konuşma duyulduktan sonra çıkar. İlk izlemede konuşmadan önce gösterilemez.
- Aynı anda tek sekmede canlı altyazı çalışır.
- Whisper gürültülü sesde ya da sessizlikte uydurma cümle üretebilir. Türkçe ve Arapça için bunları süzen bir filtre vardır, ama her zaman yakalamaz.
- Google çeviri ücretsiz ve resmî olmayan bir uç noktadır. Arada sınıra takılabilir.
- DRM'li servislerde (Netflix, Disney+ vb.) ses yakalama engellenebilir.
- Yalnız masaüstü Chrome, Edge ve Brave desteklenir. Firefox ve Safari desteklenmez.
