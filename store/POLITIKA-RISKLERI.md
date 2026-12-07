# Chrome Web Store politika riskleri

Kaynaklar (okundu, 2026-12-07):
- Program politikaları: https://developer.chrome.com/docs/webstore/program-policies/policies
- Limited Use: https://developer.chrome.com/docs/webstore/program-policies/limited-use
- Gizlilik uygulamaları sekmesi: https://developer.chrome.com/docs/webstore/cws-dashboard-privacy
- İnceleme süreci: https://developer.chrome.com/docs/webstore/review-process
- Yayınlama: https://developer.chrome.com/docs/webstore/publish
- Görseller: https://developer.chrome.com/docs/webstore/images

Not: "ihtimal" değerleri benim tahminimdir, mağazadan gelmiş veri değildir. Politika sayfalarının özetini küçük bir model çıkardı; madde numaraları yayınlamadan önce sayfadan elle teyit edilmeli.

## Özet tablo

| # | Risk | Ret ihtimali (tahmin) |
|---|---|---|
| 1 | `<all_urls>` + `scripting` + `tabCapture` birlikte | %15-25; inceleme uzar |
| 2 | Resmî olmayan Google çeviri uç noktası (gtx) | %5-10 (sonradan kırılma riski daha yüksek) |
| 3 | Hugging Face'ten model indirme, `wasm-unsafe-eval` | %10-20 |
| 3b | Cross-origin isolation (COEP/COOP) | %1-3 |
| 4 | YouTube timedtext yakalama | %3-8 |
| 5 | MAIN dünyasına betik enjeksiyonu (YouTube) | %5-10 |
| 6 | Gizlilik politikası ve veri beyanı tutarsızlığı | %20-30 (en sık ret nedeni) |
| 7 | API anahtarının şifresiz saklanması | %1-3 |

## En büyük 3 risk ve öneri

1. Risk 6, gizlilik uyumu: veri beyanları, gizlilik politikası ve gerçek davranış birebir aynı olmalı. Politika URL'si yayında olmalı ve Limited Use cümlesini içermeli.
2. Risk 1, geniş izinler: ret ihtimali orta, inceleme süresi uzar. Gerekçeleri somut yaz, tek amacı dar tut; şef için öneri: `optional_host_permissions` seçeneğini düşün (kod değişikliği, bu görev dışı).
3. Risk 3, model indirme: "Remote code: No" seç; JS ve WASM paketin içinde, indirilen yalnız veri (ONNX ağırlıkları). Build çıktısında uzak `.js`/`.wasm` adresi olmadığını yayından önce doğrula.

## 1. `<all_urls>`, `tabCapture`, `scripting`

- Politika: "Use of Permissions", madde 1: en dar izni iste. https://developer.chrome.com/docs/webstore/program-policies/policies (Protecting User Privacy > Use of Permissions)
- İnceleme sayfası: `<all_urls>` gibi kalıplar, yeni geliştirici ve yeni eklenti incelemeyi uzatan etkenler olarak anılır. https://developer.chrome.com/docs/webstore/review-process
- Durum: oynatıcılar başka alan adlarındaki iframe'lerde olur (gömülü YouTube, kurs platformları). Altyazı katmanı bu çerçevelere girmeli.
- Öneri:
  - Gerekçeyi somut yaz (`izin-gerekceleri.md`).
  - İçerik betikleri yalnız `<video>` bulunan çerçevede iş yapsın.
  - Şef kararı: `optional_host_permissions` ile ilk kullanımda izin isteme. Bedel: ek tıklama.
  - `activeTab` ile `<all_urls>` birlikte gereksiz görünebilir. `activeTab` kaldırılabilir mi şef teyit etsin (tabCapture için kullanıcı jesti gerekir).

## 2. Resmî olmayan Google çeviri uç noktası (`translate.googleapis.com`, `client=gtx`)

- Politika: doğrudan yasaklayan bir madde bulmadım. İlgili: kullanıcı verisinin üçüncü tarafa aktarımı beyan edilmeli ve yalnız tek amacı desteklemeli. https://developer.chrome.com/docs/webstore/program-policies/limited-use
- Asıl risk: belgesiz uç nokta, Google'ın koşulları ve kota. Haber vermeden sınırlanabilir ya da kapanabilir.
- Öneri:
  - Gizlilik politikasında ve mağaza metninde "altyazı metni Google Çeviri'ye gönderilir" yazsın (yazıldı).
  - Varsayılan sıra: cihaz içi Translator API, sonra gtx. Kullanıcı Google'ı devre dışı bırakabilsin (`translator: "browser"`).
  - Hata/kotada anlaşılır mesaj.

## 3. Hugging Face'ten model indirme: veri mi, kod mu

- Politika: MV3'te uzaktan barındırılan kod yasağı; "eval() ya da uzaktan alınan dizgeyi çalıştıran mekanizma" yasak, mantığın tamamı paket içinde olmalı. https://developer.chrome.com/docs/webstore/program-policies/policies (Technical Requirements > Additional Requirements for Manifest V3). Gizlilik sekmesinde "Remote code" sorusu var; beyan edilmemiş uzak kod ret nedenidir. https://developer.chrome.com/docs/webstore/cws-dashboard-privacy
- Değerlendirme: model dosyaları ONNX ağırlıklarıdır, yani sayısal veri. transformers.js ve onnxruntime-web WASM'ı paketin içindedir. Ağırlıklar çalıştırılacak talimat değil, yorumlayıcının okuduğu veridir. Savunulabilir, ama inceleyici yanlış anlayabilir.
- CSP'deki `'wasm-unsafe-eval'` MV3'te WASM için izinlidir; `'unsafe-eval'` değildir.
- Dikkat:
  - onnxruntime-web varsayılan olarak WASM'ı CDN'den çekebilir; yerel yola ayarlı olmalı (`public/ort/**`, A işçisi). Build çıktısında `cdn.jsdelivr.net` gibi bir adres aranmalı (teyit).
  - İndirme kullanıcı eylemiyle başlasın, ilerleme çubuğu görünsün.
- Öneri: "Remote code" = Hayır. Test talimatına "yerel model ilk kullanımda Hugging Face'ten veri olarak indirilir" yaz. Seçenek: tiny modeli pakete koymak (paket büyür, ürün kararı).

## 3b. Cross-origin isolation (COEP `require-corp` / COOP `same-origin`)

- Manifest'te çok iş parçacıklı WASM (SharedArrayBuffer) için var; yalnız eklenti sayfalarını etkiler, ziyaret edilen siteleri değil. İzin değildir, formda alanı yok; yasaklayan bir politika maddesi görmedim.
- Risk: eklenti sayfası dışarıdan kaynak (ör. Hugging Face model dosyası) yüklerken `require-corp` yüzünden CORP/CORS başlığı gerekir. Hugging Face dosyaları CORS ile servis ediliyor; build sonrası gerçek indirmenin çalıştığı elle denenmeli (teyit).
- Öneri: izin-gerekceleri.md'deki notu koru; inceleyici sorarsa tek cümleyle açıkla.

## 4. YouTube'un timedtext isteğini yakalama

- Politika: Limited Use: web gezinti etkinliğini toplamak yasak; mağaza sayfasında ve arayüzde açıkça anlatılan kullanıcıya dönük özellik hariç. https://developer.chrome.com/docs/webstore/program-policies/limited-use
- Durum: altyazı metni cihazda kalır, yalnız izlenen videonun altyazısını göstermek için kullanılır. Çeviri açıksa metin çeviri servisine gider (beyan edildi).
- Ayrıca YouTube hizmet şartları açısından içerik indirip saklama olmamalı: altyazı yalnız bellekte; `.srt` dışa aktarma eklenirse bu risk artar.
- Öneri: mağaza metninde "videonun kendi altyazısını gösterir" yaz. Kelime defteri sayfa URL'si saklıyor (yerel); veri beyanında bunu dürüstçe işaretle.

## 5. Sayfanın MAIN dünyasına betik enjeksiyonu

- Politika: betik pakette olduğundan uzaktan kod yasağına girmez. İnceleme sayfası hassas yürütme izinlerinin doğrulanabilirliğini vurgular; gizlenmiş kod (obfuscation) yasak, minify serbest. https://developer.chrome.com/docs/webstore/review-process
- Öneri: MAIN betiği yalnız YouTube eşleşmesinde (`YOUTUBE_MATCHES`, `allFrames:false`) kalsın; `<all_urls>` ile MAIN enjeksiyonu yapılmasın. Betiğin ne yaptığı (sayfanın `fetch`'ini sarar, yalnız timedtext yanıtını okur) test talimatında açıklansın.

## 6. Gizlilik politikası ve veri beyanı

- Politika: kullanıcı verisi işleniyorsa yüklemeden önce açık bilgilendirme ve gizlilik politikası şart; veri beyan formu politika ile eşleşmeli. https://developer.chrome.com/docs/webstore/cws-dashboard-privacy
- Ses ve altyazı metni üçüncü taraflara gidebiliyor (yalnız kullanıcı seçerse). Beyan formunda işaretle: "Web sitesi içeriği" ve "Kullanıcı etkinliği/web geçmişi" (kelime defteri URL'si yerelde). Hepsi için "satılmıyor, ilgisiz amaçla kullanılmıyor, kredi amacıyla kullanılmıyor" kutuları.
- Limited Use sayfası: sitede şu tür bir cümle olmalı: "will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements." PRIVACY.md'ye eklendi. https://developer.chrome.com/docs/webstore/program-policies/limited-use

## 7. API anahtarının şifresiz saklanması

- Politika: güvenli işleme (Handling Requirements). Anahtar `chrome.storage.local`'da, TLS ile yalnız ilgili sağlayıcıya gider; kullanıcının kendi anahtarı. Arayüzde ve politikada "şifresiz" uyarısı kalsın.

## Diğer notlar

- Tek amaç: "Videolar için altyazı göstermek." Çeviri, kelime defteri ve stil bu amacın alt özellikleridir. Quality Guidelines madde 1.
- "Ücretsiz, anahtarsız" iddiası doğru olmalı: varsayılan yerel Whisper ve cihaz içi çeviri gerçekten anahtarsız çalışmalı (teyit edilecek). Yanıltıcı iddia "Deceptive" kapsamına girebilir.
- Marka: ad "Live Subtitles Anywhere"; metinde "YouTube ile bağlantılı değildir" notu var.
- Görseller: ekran görüntüsü 1280x800 (en az 1, tercihen 5), küçük tanıtım 440x280, marquee 1400x560; tanıtım görsellerinde metinden kaçın. https://developer.chrome.com/docs/webstore/images
