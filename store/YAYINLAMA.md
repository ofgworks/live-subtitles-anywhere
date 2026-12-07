# Chrome Web Store'a yayınlama (adım adım)

Bu belge hazırlıktır; hiçbir şey yayınlanmadı. Resmî kaynaklar: https://developer.chrome.com/docs/webstore/publish , https://developer.chrome.com/docs/webstore/cws-dashboard-privacy , https://developer.chrome.com/docs/webstore/review-process

## 0. Yayından önce kontrol

- [ ] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` hatasız.
- [ ] Build çıktısında uzaktan `.js` / `.wasm` adresi yok (ör. `.output/chrome-mv3` içinde `cdn.jsdelivr.net`, `unpkg` ara).
- [ ] Anahtarsız yol gerçekten çalışıyor: yeni bir Chrome profilinde eklentiyi kur, anahtar girmeden altyazı al.
- [ ] `PRIVACY.md` herkese açık bir adreste (aşağıda 2. adım). `REPO_URL` ve `CONTACT_EMAIL` yer tutucuları dolduruldu.
- [ ] `store/listing-*.md` içindeki `PRIVACY_POLICY_URL` gerçek adresle değişti.
- [ ] `store/POLITIKA-RISKLERI.md` okundu.

## 1. Geliştirici hesabı

1. https://chrome.google.com/webstore/devconsole adresine Google hesabıyla gir.
2. Geliştirici sözleşmesini kabul et ve tek seferlik kayıt ücretini öde. Ücret 5 ABD doları olarak biliniyor. Resmî belge sayfaları tutarı yazmıyor ("one-time registration fee" diyor); ödeme ekranında tutarı doğrula.
3. Hesabın iki adımlı doğrulaması açık olmalı (mağaza bunu isteyebilir; belge sayfalarında görmedim, panelde teyit et).
4. Yeni geliştirici ve yeni eklenti incelemeyi uzatan etkenler arasında anılır.

## 2. Gizlilik politikasını yayınla (öneri)

1. Projeyi GitHub'a koy (herkese açık depo).
2. Settings > Pages ile yayınla; ya da `https://raw.githubusercontent.com/<kullanıcı>/<depo>/main/PRIVACY.md` bağlantısını kullan.
3. Adresi tarayıcıda aç, çalıştığını gör. Bu adres formdaki "Privacy policy URL" alanına gider.

## 3. Paketi hazırla

```bash
cd live-subtitles-anywhere
npm install
npm run zip
```

- Çıktı `.output/` altında `*-chrome.zip` olur. Dosya adını `ls .output` ile gör.
- `manifest.json` içindeki `version` her yüklemede artmalı (package.json sürümünden gelir; şef yönetir).
- Üst sınır 2 GB. Yerel model pakete konulursa boyutu kontrol et.

## 4. Yükle

1. Geliştirici panelinde **Add new item** (Yeni öğe ekle) > zip dosyasını seç > **Upload**.
2. Manifest geçerliyse öğe düzenleme sayfası açılır.

## 5. Form alanları

Mağaza sayfası (Store listing):
- Ad, kısa açıklama, uzun açıklama: `store/listing-tr.md` ve `store/listing-en.md`. Varsayılan dil seç, diğerini "Add language" ile ekle.
- Kategori: Eğitim.
- Simge: pakettaki 128x128 PNG.
- Ekran görüntüleri: en az 1, tercihen 5 adet, 1280x800 (ya da 640x400), kenarsız. Plan listing dosyalarında. Kaynak: https://developer.chrome.com/docs/webstore/images
- Küçük tanıtım görseli 440x280 (önerilir); marquee 1400x560 (isteğe bağlı). Metinden kaçın.

Gizlilik (Privacy) sekmesi: tüm metinler `store/izin-gerekceleri.md` içinde.
- Single purpose.
- Her izin için gerekçe: tabCapture, offscreen, storage, activeTab, scripting, host izni.
- Remote code: **Hayır**.
- Data usage: toplanan veri türlerini işaretle (web sitesi içeriği, kullanıcı etkinliği; ayrıntı izin-gerekceleri.md sonunda) ve üç onay kutusunu (satılmıyor, ilgisiz amaçla kullanılmıyor, kredi için kullanılmıyor) işaretle.
- Privacy policy URL: 2. adımdaki adres.

Dağıtım (Distribution):
- Fiyat: ücretsiz. Görünürlük: Public (ilk denemede istersen Unlisted ya da Trusted testers).
- Ülkeler: hepsi.

Test talimatları (Test instructions): inceleyiciye şunu yaz:
- "No account or key is needed. Open any video page, click the toolbar icon, pick 'Local' engine, press Start. The speech model downloads once from Hugging Face (data only). Offline site-caption path: open a YouTube video that has captions."
- MAIN dünyası betiği hakkında bir cümle: "On YouTube only, a script wraps the page's fetch to read the caption (timedtext) response."

## 6. Gönder ve bekle

1. **Submit for review**.
2. İnceleme süresi: çoğu eklenti birkaç günde incelenir, birkaç haftaya kadar uzayabilir; üç haftadan uzun beklerse geliştirici desteğine yazılır. `<all_urls>`, yeni geliştirici ve yeni eklenti süreyi uzatır. Kaynak: https://developer.chrome.com/docs/webstore/review-process
3. Ret gelirse e-postadaki ihlal maddesini oku, `POLITIKA-RISKLERI.md` ile eşleştir, düzeltip yeni sürümle tekrar gönder.
4. Yayına çıkınca mağaza adresi gelir; `README.md` içindeki "Install" bölümünü güncelle.

## 7. Ücretsiz kalmanın yolları

- Varsayılan motor yerel Whisper: anahtar yok, kota yok, sunucu maliyeti yok. Model Hugging Face'ten ücretsiz iner.
- Varsayılan çeviri "Otomatik": önce Chrome'un cihaz içi Translator API'si, sonra ücretsiz Google uç noktası.
- Sitenin kendi altyazısı (YouTube parçaları, `<track>`) önceliklidir; ses tanıma çalıştırmadan sıfır maliyetle gösterilir.
- Groq ve OpenAI yalnız isteğe bağlı; kullanıcı kendi anahtarını girer, sizin faturanız yoktur.
- Sunucunuz, veritabanınız ve hesap sisteminiz yok. Bunları eklemeyin.
- Tek maliyet: geliştirici kaydı (bir kez).
- Risk: Google gtx uç noktası belgesiz; kapanırsa çeviri cihaz içi çevirmene ya da kullanıcının LLM anahtarına kalır.
