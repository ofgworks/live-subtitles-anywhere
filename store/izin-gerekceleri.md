# Web Store formuna yapıştırılacak gerekçeler (İngilizce)

Gizlilik sekmesi: https://developer.chrome.com/docs/webstore/cws-dashboard-privacy
Manifest'te olan izinler (wxt.config.ts, görev yazıldığı sırada): tabCapture, offscreen, storage, activeTab, scripting, host `<all_urls>`. Not: şef manifest'e yeni izin eklerse (ör. `commands` izin istemez; Translator API izin istemez) burası güncellenmeli.

## Single purpose

The extension has one purpose: to show subtitles on videos the user is watching, on any website. Subtitles come from the site's own captions, from a subtitle file the user loads, or from speech recognition of the tab's audio. Translating the subtitles and saving looked-up words are features of that same purpose, since they make the subtitles understandable to the viewer.

## tabCapture

Used only when the user starts live mode on a tab. It captures that tab's audio so speech can be turned into subtitles (on device by default). Capture starts only after the user clicks start, applies only to that tab, stops when the user stops it, and the audio is never recorded to disk.

## offscreen

Chrome service workers cannot use Web Audio or run the speech model. The extension opens one hidden offscreen document, only while live mode is running, to process the captured tab audio and run the local speech recognition model. It does not display anything.

## storage

Stores the user's settings (languages, display mode, subtitle style, chosen engine), an optional API key the user types in for Groq or OpenAI, the saved word list, and per-file subtitle delays. Data stays in the browser's extension storage and is not synced or uploaded.

## activeTab

Lets the extension act on the tab the user is looking at when they click the toolbar icon or press the extension's shortcut, for example to start live mode on that tab's video.

## scripting

Used to inject the subtitle display script into the page and into the frames that contain the video (players are often in iframes), so subtitles can be drawn over the video. It injects only scripts that are packaged inside the extension; no remote code is loaded.

## Host permission: <all_urls>

Videos can be on any website and are often embedded in iframes from a different domain than the page. To draw subtitles over the video and read the site's own caption track, the extension must run in the page and in those frames, so it cannot be limited to a fixed list of sites. The scripts act only on the page's main video element. The extension does not read, collect or transmit page content or browsing history; it reads only the video's caption track (if the site provides one) to display it, and the user's own subtitle file.

## Cross-origin isolation (manifest `cross_origin_embedder_policy: require-corp`, `cross_origin_opener_policy: same-origin`)

These are not permissions and have no form field. They isolate the extension's own pages so the local speech model can use multi-threaded WebAssembly (SharedArrayBuffer), which makes on-device recognition several times faster. They apply to extension pages only, not to the websites the user visits. Mention it in the test instructions if a reviewer asks.

## Remote code

No. All JavaScript and WebAssembly are packaged in the extension. The local speech model is downloaded from Hugging Face as data (model weights), not as code.

## Data usage notes (for the data disclosure form)

- Website content and user activity: subtitle text may be sent to Google Translate (if the user picks Google or the on-device translator is unavailable) or to Groq or OpenAI (if the user picks those and supplies a key). Audio goes to Groq or OpenAI only if the user chooses those engines.
- Saved words store the page URL locally in the browser; nothing is uploaded.
- Not sold, not used for ads, not used for creditworthiness, not used for anything unrelated to the single purpose.
- Privacy policy URL: the hosted PRIVACY.md (see YAYINLAMA.md).
