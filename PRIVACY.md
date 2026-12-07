# Privacy Policy / Gizlilik Politikası

Live Subtitles Anywhere (Her Yerde Canlı Altyazı)
Last updated / Son güncelleme: 2026-12-07

[English](#english) · [Türkçe](#türkçe)

---

## English

Live Subtitles Anywhere shows subtitles on videos. This policy explains what data the extension handles and where it goes. The short version: by default nothing leaves your computer, there is no analytics, and nothing is sold.

### What goes where

| Feature | What is sent | Where | When |
|---|---|---|---|
| Local speech recognition (default) | Nothing | Stays on your device | Always |
| Chrome speech recognition ("Chrome speech recognition" option) | Nothing. The extension asks Chrome to recognise speech on the device (`processLocally`). A speech language pack is downloaded once by Chrome. If the pack cannot be installed, the extension falls back to local Whisper | Stays on your device | Only if you choose this engine |
| On-device translation (Chrome Translator API) | Nothing | Stays on your device | When your language pair is available |
| Google translation | Subtitle text (and single words you hover) | `translate.googleapis.com` (Google) | When you choose Google, or automatic mode falls back to it |
| Groq speech engine | Audio chunks of the tab you started; with the AI translator also subtitle text | `api.groq.com`, with your own API key | Only if you choose Groq and enter a key |
| OpenAI speech engine | Audio chunks of the tab you started; with the AI translator also subtitle text | `api.openai.com`, with your own API key | Only if you choose OpenAI and enter a key |
| Local model download | A normal download request for the model file (your IP address and the file name are visible to the server) | Hugging Face (`huggingface.co` and its file hosts) | Once per model, when you start the local engine |
| Subtitle files you load | Nothing, unless translation is on, then the text lines go to the chosen translator | Your device, then the translator you chose | When you load a file |

Silent audio is not sent. Audio is captured only from the tab where you pressed start, and only while live mode is on. It is not written to disk.

### What is stored on your device

In the browser's extension storage (`chrome.storage`), never uploaded by us:
- Your settings and subtitle styles.
- Your Groq or OpenAI API key, if you enter one. It is stored unencrypted. Anyone with access to your browser profile could read it. Use a key with limits and remove it on shared computers.
- Your saved word list: the word, its translation, the subtitle line, the page URL and the video time.
- Subtitle delays per file name (last 100 files).

Live subtitle text is kept in memory only while the page is open.
You can delete everything by removing the extension, or clear single items in the popup.

### What we do not do

- No analytics, no tracking, no advertising, no remote logging.
- We do not sell or transfer your data to anyone, except to the services above when you use those features, and only to provide subtitles and translations.
- We do not use data to determine creditworthiness or for any purpose unrelated to showing subtitles.
- We do not collect or send your browsing history. The extension reads a video's own caption track (when the site provides one) only to show it to you.
- No person at the developer reads your data; we do not receive it.

### Third parties

Google, Groq, OpenAI and Hugging Face have their own privacy policies. Check them before sending private lectures, meetings or other people's voices.

### Chrome Web Store User Data Policy

The use of information received from Chrome APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.

### Changes and contact

If this policy changes, the date above changes. Questions: open an issue in the project repository: https://github.com/ofgworks/live-subtitles-anywhere/issues. Contact e-mail: gulecomerfarukk@gmail.com.

---

## Türkçe

Her Yerde Canlı Altyazı (Live Subtitles Anywhere) videolara altyazı gösterir. Bu politika eklentinin hangi veriyi işlediğini ve nereye gittiğini anlatır. Kısaca: varsayılan olarak hiçbir şey bilgisayarınızdan çıkmaz, analitik yoktur ve hiçbir şey satılmaz.

### Hangi veri nereye gider

| Özellik | Ne gönderilir | Nereye | Ne zaman |
|---|---|---|---|
| Yerel ses tanıma (varsayılan) | Hiçbir şey | Cihazınızda kalır | Her zaman |
| Chrome konuşma tanıma ("Chrome konuşma tanıma" seçeneği) | Hiçbir şey. Eklenti Chrome'dan konuşmayı cihazda tanımasını ister (`processLocally`). Konuşma dil paketini Chrome bir kez indirir. Paket kurulamazsa eklenti yerel Whisper'a düşer | Cihazınızda kalır | Yalnız bu motoru seçerseniz |
| Cihaz içi çeviri (Chrome Translator API) | Hiçbir şey | Cihazınızda kalır | Dil çifti uygunsa |
| Google çevirisi | Altyazı metni (ve üstüne geldiğiniz tek kelimeler) | `translate.googleapis.com` (Google) | Google'ı seçerseniz ya da otomatik mod ona dönerse |
| Groq ses motoru | Başlattığınız sekmenin ses parçaları; yapay zekâ çevirmeniyle altyazı metni de | `api.groq.com`, kendi API anahtarınızla | Yalnız Groq'u seçip anahtar girerseniz |
| OpenAI ses motoru | Başlattığınız sekmenin ses parçaları; yapay zekâ çevirmeniyle altyazı metni de | `api.openai.com`, kendi API anahtarınızla | Yalnız OpenAI'yi seçip anahtar girerseniz |
| Yerel model indirme | Model dosyası için sıradan bir indirme isteği (sunucu IP adresinizi ve dosya adını görür) | Hugging Face (`huggingface.co` ve dosya sunucuları) | Model başına bir kez, yerel motoru başlatınca |
| Yüklediğiniz altyazı dosyaları | Çeviri kapalıysa hiçbir şey; açıksa satırlar seçtiğiniz çevirmene | Cihazınız, sonra seçtiğiniz çevirmen | Dosya yüklediğinizde |

Sessiz ses gönderilmez. Ses yalnız başlata bastığınız sekmeden ve yalnız canlı mod açıkken alınır. Diske yazılmaz.

### Cihazınızda saklananlar

Tarayıcının eklenti depolamasında (`chrome.storage`); bizim tarafımızdan hiçbir yere yüklenmez:
- Ayarlarınız ve altyazı stilleri.
- Girdiyseniz Groq ya da OpenAI API anahtarınız. **Şifresiz** saklanır. Tarayıcı profilinize erişen biri okuyabilir. Sınırlı bir anahtar kullanın, ortak bilgisayarda silin.
- Kelime defteriniz: kelime, çevirisi, altyazı satırı, sayfa adresi ve videodaki an.
- Dosya adına göre altyazı gecikmeleri (son 100 dosya).

Canlı altyazı metni yalnız sayfa açıkken bellekte tutulur.
Eklentiyi kaldırarak her şeyi silebilirsiniz; popup'tan tek tek öğeleri de temizleyebilirsiniz.

### Yapmadıklarımız

- Analitik, izleme, reklam ve uzaktan kayıt yok.
- Verinizi satmayız ve kimseye aktarmayız; yalnız yukarıdaki özellikleri kullandığınızda ilgili hizmete, yalnız altyazı ve çeviri sağlamak için gider.
- Veriyi kredi değerlendirmesi ya da altyazı göstermekle ilgisiz bir amaç için kullanmayız.
- Gezinti geçmişinizi toplamayız ya da göndermeyiz. Eklenti, sitenin sunduğu altyazı parçasını yalnız size göstermek için okur.
- Geliştirici verinizi almaz ve okumaz.

### Üçüncü taraflar

Google, Groq, OpenAI ve Hugging Face'in kendi gizlilik politikaları vardır. Özel ders, toplantı ya da başkalarının sesini göndermeden önce onlara bakın.

### Chrome Web Store Kullanıcı Verisi Politikası

Chrome API'lerinden alınan bilginin kullanımı, Limited Use şartları dahil Chrome Web Store User Data Policy'ye uygundur.

### Değişiklik ve iletişim

Politika değişirse yukarıdaki tarih değişir. Sorular için proje deposunda konu açın: https://github.com/ofgworks/live-subtitles-anywhere/issues. İletişim e-postası: gulecomerfarukk@gmail.com.

---

## Hosting suggestion / Barındırma önerisi (not part of the policy / politikanın parçası değil)

The Web Store needs a public URL for the privacy policy. Easiest: put this repository on GitHub and enable GitHub Pages, or link the raw file (`https://raw.githubusercontent.com/<user>/<repo>/main/PRIVACY.md`). Pages is nicer to read. Nothing has been published.
Mağaza gizlilik politikası için herkese açık bir adres ister. En kolayı: depoyu GitHub'a koyup GitHub Pages'i açmak ya da ham dosya bağlantısını kullanmak. Pages daha okunaklıdır. Hiçbir şey yayınlanmadı.
