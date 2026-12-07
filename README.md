<div align="center">

<img src="public/icons/icon-128.png" width="96" alt="Live Subtitles Anywhere icon">

# Live Subtitles Anywhere

**Subtitles and translations for any video on the web — free, private, on-device.**

![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)
![Chrome Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4f7cff)
![Latest release](https://img.shields.io/github/v/release/ofgworks/live-subtitles-anywhere?color=0a7c66)

<img src="docs/screenshots/popup-en.png" height="420" alt="The extension popup"> &nbsp; <img src="docs/screenshots/welcome-en.png" height="420" alt="The welcome page">

</div>

If a video plays in Chrome, it can have subtitles in the language you want: YouTube, course platforms, news sites,
embedded players. The extension uses the site's own captions when there are any, loads your `.srt` / `.vtt` / `.ass`
files, or transcribes the audio live with Whisper running **on your computer**. No account, no API key, no cost by default.

Türkçe kullanım kılavuzu: **[KULLANIM.md](KULLANIM.md)** · Privacy policy: **[PRIVACY.md](PRIVACY.md)**

---

## Contents

**For users**
[Features](#features) · [Install](#install) · [Quick start](#quick-start) · [Supported languages](#supported-languages) ·
[Using the popup](#using-the-popup) · [Keyboard shortcuts](#keyboard-shortcuts) · [Troubleshooting](#troubleshooting--faq) ·
[Privacy & permissions](#privacy--permissions) · [Known limitations](#known-limitations)

**For developers**
[Tech stack](#tech-stack) · [Getting started](#getting-started) · [Project structure](#project-structure) ·
[Architecture](#architecture) · [How live mode works](#how-live-mode-works) · [How subtitle-file mode works](#how-subtitle-file-mode-works) ·
[Debugging](#debugging) · [Conventions](#conventions) · [Roadmap](#roadmap) · [Contributing](#contributing) · [Credits](#credits) · [License](#license)

---

# For users

## Features

### Free and private by default
- **Local Whisper** is the default speech engine. It runs in an offscreen extension page via
  [transformers.js](https://github.com/huggingface/transformers.js), on **WebGPU** when available and on multithreaded
  **WebAssembly** otherwise. The audio never leaves your device. Model sizes: `tiny`, `base` (default), `small`
  (`onnx-community/whisper-*`). The model downloads once from Hugging Face on first use, then comes from the cache.
  **On a slow computer choose `tiny`.**
- **Chrome speech recognition** is a second keyless engine. It always runs on the device (`processLocally`, Chrome 139+).
  Chrome downloads a language pack once; if it can't be installed, the extension falls back to local Whisper.
- **Cloud engines (optional):** Whisper through **Groq** or **OpenAI**, with your own API key.
- **The site's own captions come first**: YouTube captions (read from the player's own caption request) and any
  `<track>` / text track on any site load with exact timing and no speech recognition.
- A first-run **welcome page** and an **English / Turkish interface** (follows Chrome's language).

### Live subtitles
- Listens to the tab's audio and writes subtitles as the video plays.
- **Translates** into any of the languages in the popup, or keeps the original language.
- **One subtitle at a time**: each new line replaces the previous one.
- **Remembers what it heard** while the page is open: rewind and the subtitles reappear in sync, without transcribing again.
- **Works while muted**: mute the player or lower its volume, subtitles keep going.
- Works in **embedded players** (iframes) and in most **fullscreen** players.

### Your own subtitle file
- Load **.srt, .vtt, .ass or .ssa** from the popup or **drag it onto the video**.
- Stays in sync when you pause, seek or change speed. Reloading the page restores it.
- **Fix timing** with delay buttons, **G / H** keys, or **Quick sync**. The delay is remembered per file name.
- **Automatic encoding detection** (including Turkish Windows-1254, Arabic, Cyrillic, Greek, Hebrew), or pick one by hand.
- Can **translate the file** as the video plays.

### Language learning
- **Display mode**: both lines, original only, or translation only (popup, or **Alt + Shift + D** on the page).
  The default language pair is English → Turkish.
- **Hover a word** in the subtitle to see its translation and alternatives. The video pauses while the pointer is over the
  subtitle (can be turned off). **Save** adds the word to your vocabulary list; **export it as CSV** (for Anki or any flashcard tool).
- **Translator**: *Automatic* (Chrome's on-device Translator API, Google as fallback), *On-device*, *Google* (free, no key)
  or *AI* (your Groq/OpenAI key; uses earlier lines as context, falls back to Google on failure).
- **Hallucination filter** for Turkish and Arabic: drops phantom phrases Whisper invents in silence or noise.

### Styling
- Separate styles for live subtitles and file subtitles: size, height, width, text/background colors, opacity, font,
  outline/shadow, bold, presets. Changes show on the video immediately.

## Install

Requires a desktop Chromium browser, **Chrome 138 or newer** (Edge and Brave work too).

**1. Chrome Web Store** — coming soon.

**2. Download a release (no build needed)**
1. Download `live-subtitles-anywhere-<version>-chrome.zip` from the
   [latest release](https://github.com/ofgworks/live-subtitles-anywhere/releases/latest).
2. Unzip it to a **permanent folder** (Chrome loads the extension from there, so don't delete it afterwards).
3. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the unzipped folder.
4. Pin the extension from the puzzle-piece menu. A welcome page opens on first install.

**3. Build from source**
```bash
git clone https://github.com/ofgworks/live-subtitles-anywhere.git
cd live-subtitles-anywhere
npm install
npm run build
```
Then load `.output/chrome-mv3` with **Load unpacked** as above (Node.js 22+ required).

**Updating:** replace the folder with the new release (or rebuild), then click the reload icon on the extension's card in `chrome://extensions`.

## Quick start

### Subtitle file
1. Open the page with the video, click the extension icon → **Subtitle file** tab → **Choose subtitle file…**
   (or drag the file onto the video).
2. Play the video.

### Live subtitles (free, no key)
1. Open the page with the video and click the extension icon.
2. If the site has its own captions, pick them in the popup (they may load automatically).
3. Otherwise keep the **Local (free, no key)** engine, choose **Show subtitles in**, and press **Start**.
   The first start downloads the speech model (a progress bar shows); later starts are fast.
   **Alt + Shift + L** starts / stops live mode.

### Live subtitles with a cloud engine (optional)
1. Get a key: **Groq** ([console.groq.com/keys](https://console.groq.com/keys), has a free tier) or **OpenAI**
   ([platform.openai.com/api-keys](https://platform.openai.com/api-keys), paid). Limits and prices change; see
   [Groq rate limits](https://console.groq.com/docs/rate-limits) and [OpenAI pricing](https://openai.com/api/pricing).
2. In the **Live (AI)** tab choose the **Speech engine**, paste the key, pick **Show subtitles in**, press **Start**.

## Supported languages

The popup offers 55 target languages (see [`lib/languages.ts`](lib/languages.ts)), among them English, Turkish, Arabic,
Spanish, German, French, Italian, Portuguese, Russian, Persian, Urdu, Hindi, Chinese (Simplified/Traditional), Japanese,
Korean, Dutch, Polish and Ukrainian. The video language can be set or detected automatically. Which pairs actually work
depends on the engine: Whisper is multilingual (accuracy varies by language and model size), and Chrome's on-device
Translator and speech recognition support only the language pairs / packs Chrome provides. Google and the optional AI
translator cover the rest.

## Using the popup

Click the toolbar icon. The popup controls the tab you're on; the video keeps playing. (Like any popup, it closes when you click the page.)

| Tab / control | What it does |
|---|---|
| **Live (AI)**: Speech engine, local model size, API key | Pick Local Whisper, Chrome speech, Groq or OpenAI; the key is stored in your browser, **not encrypted**. |
| **Live (AI)**: Video language | *Detect automatically*, or set the spoken language for better accuracy. |
| **Start / Stop on this tab** | Starts or stops listening. If another tab is live, offers to move subtitles here. |
| **Mute the video's sound** | Silences the video but keeps subtitles going (while live). |
| **Subtitle file**: Choose / Remove / Hide | Load a .srt / .vtt / .ass / .ssa onto the tab, remove it, or hide it. |
| **Subtitle file**: Delay, Quick sync | Shift subtitles earlier/later; or pick a line and press the target button the moment you hear it. |
| **Subtitle file**: Text encoding | *Automatic*; pick one if letters look broken. |
| **Show subtitles in**, **Display mode**, **Translator** | Target language, both / original / translation, and translation engine. |
| **Hover to translate**, **Pause on hover** | Word popup on hover; pause the video while the pointer is over the subtitle. |
| **YouTube / site captions** | Use the video's own captions when present, or pick a track by hand. |
| **Word list** | Saved words; **Download CSV**. |
| **Subtitle style** | Style for live or file subtitles, with presets. |

## Keyboard shortcuts

| Key | Action |
|---|---|
| **Alt + Shift + L** | Start / stop live mode on this tab (Chrome command; rebind at `chrome://extensions/shortcuts`) |
| **Alt + Shift + S** | Show / hide subtitles |
| **Alt + Shift + D** | Cycle display mode: both / original only / translation only |
| **G / H** | Subtitle file 0.1 s earlier / later (**Shift + G / H**: 1 s) |

The on-page keys are ignored while you type in a text box. G / H apply only when a subtitle file is loaded.

## Troubleshooting / FAQ

#### The first live start is slow
The speech model (about 40–150 MB depending on size) downloads once. Without WebGPU, Whisper runs on WebAssembly and is slower:
choose `tiny` in the popup on slow computers.

#### Why are cloud subtitles a few seconds late?
Audio is heard only as the video plays it and is sent in short pieces cut at pauses, so lines arrive about 2–3 s after the words.
On Groq's free tier the extension paces requests to stay under the rate limit (closer to 5 s during non-stop speech).
Rewinding over a part already heard shows its subtitles instantly.

#### Do subtitles keep working if I mute the video?
Yes. Lowering the player's volume is compensated. If you mute the player, the extension takes over the mute (so it can still hear
the audio) and shows a chip on the video; click it to get the sound back. Muting your speakers never affects subtitles.

#### "Cannot capture a tab with an active stream"
Another extension, or tab sharing in Meet / Zoom / Discord, is already capturing that tab's audio. Stop it and press **Start** again.

#### "Chrome didn't allow capturing this tab"
Chrome only allows capture after you open the extension on that tab. Close the popup, click the icon again on the video's tab, press **Start**.

#### "API key rejected" / "Rate limit reached"
Check the key and that the **Speech engine** matches it. Rate limits are handled automatically with back-off.

#### Subtitle file letters look broken (e.g. `ÇáÓáÇã`)
Open **Text encoding** and pick the file's language, e.g. *Arabic (Windows-1256)*.

#### No subtitles in fullscreen
Most players are supported. On sites that make the bare `<video>` element fullscreen, file subtitles use Chrome's built-in
subtitle display; live subtitles only show in normal/theater mode there.

#### The popup closed when I clicked "Choose subtitle file…"
On some systems Chrome closes popups when a file dialog opens. Drag the file onto the video instead.

#### It doesn't work on some pages
Extensions can't run on `chrome://` pages, the Chrome Web Store or other extensions' pages. DRM-protected services
(e.g. Netflix, Disney+) may block audio capture and expose no captions to the page.

## Privacy & permissions

Full policy: **[PRIVACY.md](PRIVACY.md)**. In short:

- With the defaults (**local Whisper**, **on-device translation**) audio and transcripts stay on your device. The only
  network use is the one-time model download from Hugging Face. The onnxruntime WebAssembly files are bundled in the
  extension; no remote code is executed.
- **Translation text** may go to Google's public translate endpoint (`translate.googleapis.com`) when the on-device
  Translator can't handle the language pair, and for hovered words. With the **AI translator**, text goes to your
  Groq/OpenAI provider instead.
- **Cloud engines** (optional) send audio, only from the tab you started, only to the provider you chose. Silent parts are not sent.
- **Your API key** is stored in `chrome.storage.local`, **unencrypted**. Use a dedicated key with limits and clear it on shared computers.
- **Subtitle files** never leave your computer (unless you ask to translate them: then the lines are translated as above).
- **Saved words** stay in your browser. Live transcripts are kept in memory only while the page is open.
- No analytics.

| Permission | Why it's needed |
|---|---|
| `tabCapture` | Hear the tab's audio for live subtitles. |
| `offscreen` | Run audio capture and Whisper in a hidden extension page (service workers can't). |
| `activeTab`, `scripting` | Draw subtitles on the page you're watching. |
| `storage` | Remember settings, styles, saved words and per-file delays. |
| `<all_urls>` (host access) | Players are often embedded from other sites (iframes); drawing subtitles and reading the site's own tracks needs access to those frames. |

## Known limitations
- Live mode only hears audio as it plays; it can't show subtitles before the words are spoken on a first watch.
- Only one tab can have live subtitles at a time.
- DRM streaming services (Netflix, Disney+ …) may block audio capture and captions.
- The first live start downloads the Whisper model (about 40–150 MB). Without WebGPU, transcription is slower: use `tiny` on slow PCs.
- The *Google* translator uses a free, unofficial public endpoint and may occasionally rate-limit.
- Cloud engines need an internet connection and are subject to your provider's quotas.
- Installed unpacked, Chrome may show a "developer mode extensions" notice at startup until the Web Store release.
- Desktop Chromium browsers only (Chrome 138+, Edge, Brave). Firefox and Safari aren't supported.

---

# For developers

## Tech stack
- **[WXT](https://wxt.dev)** (Vite-based): builds the Manifest V3 extension and generates the manifest.
- **TypeScript**, strict mode with `noUncheckedIndexedAccess`; **ESLint**; **Vitest**; **Puppeteer** for end-to-end tests.
- **[@huggingface/transformers](https://github.com/huggingface/transformers.js)** (the only runtime dependency) runs Whisper in a
  worker with onnxruntime-web. The wasm files are bundled in `public/ort`, and a build plugin in `wxt.config.ts` rewrites the
  default CDN URL, so nothing remote is executed.
- No UI framework: plain DOM, Web Audio (`AudioWorklet`), inline-styled overlays.
- Extension pages are cross-origin isolated (COOP/COEP) so the WASM fallback can use several threads.

## Getting started
```bash
npm install          # also runs `wxt prepare`
npm run dev          # opens Chrome with the extension loaded; reloads on save
npm run build        # production build -> .output/chrome-mv3
npm run zip          # build + zip
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm test             # vitest (142 tests)
node e2e/run.mjs     # end-to-end run in Chrome for Testing (puppeteer); builds first, --no-build to skip
```
Requires Node.js **22+**.

## Project structure
```
entrypoints/
├─ background.ts              service worker: routing, live start/stop, Alt+Shift+L command, per-tab subtitle-file state
├─ offscreen/                 hidden page: tab audio capture -> chunks -> speech engine -> translation
├─ popup/                     toolbar popup (main.ts, ui.ts, popup.css; vocab-csv.ts = word-list CSV export)
├─ welcome/                   first-run welcome page
├─ youtube-cc.content.ts      YouTube caption tracks (list + load), isolated world
├─ youtube-cc-main.content.ts YouTube, MAIN world: captures the player's timedtext request
├─ sitecc.content.ts          any site: the video's <track> / textTracks as a caption source
├─ live-overlay.content.ts    every frame: draws live subtitles, keeps the video timeline
└─ subfile.content.ts         every frame: draws file subtitles, drag & drop, G/H keys
lib/
├─ asr/                       speech engines behind one interface
│  ├─ types.ts                ChunkAsrEngine, StreamAsrEngine, AsrResult
│  ├─ select.ts               picks the engine from settings, falls back to local Whisper
│  ├─ local-whisper.ts        local engine (talks to the worker)
│  ├─ whisper.worker.ts       worker running transformers.js (WebGPU, else WASM)
│  ├─ whisper-pipeline.ts     model load + download progress
│  ├─ web-speech.ts           Chrome on-device speech recognition
│  ├─ cloud.ts                Groq / OpenAI Whisper
│  ├─ queue.ts                ordered, time-bounded job queue
│  └─ live-translation.ts     translation of live lines
├─ messages.ts                typed union of every runtime message + send helpers
├─ settings.ts                settings, defaults, styles, migration
├─ translate.ts               translateText / translateBatch / translateWord (auto -> on-device -> Google -> LLM)
├─ translate-browser.ts       Chrome Translator API: availability, batch, language-pack download
├─ ytcaptions.ts              YouTube caption tracks and timedtext parsing
├─ sitecaptions.ts            site <track> / textTracks sources
├─ wordpop.ts                 hover-to-translate popup and save button
├─ style.ts, overlay.ts, video.ts, subparse.ts (encodings, SRT/VTT/ASS), timeline.ts,
│  chunker.ts, budget.ts, hallucination.ts, wav.ts, bytes.ts, languages.ts
public/                       pcm-worklet.js (AudioWorklet), ort/ (onnxruntime wasm), icons/, _locales/ (en, tr)
tests/                        Vitest unit tests
e2e/                          Puppeteer end-to-end run (run.mjs, server.mjs, fixtures/)
store/                        Chrome Web Store listing material
wxt.config.ts                 manifest (permissions, COOP/COEP, commands, minimum_chrome_version 138)
```

## Architecture

Contexts talk only through typed messages (`lib/messages.ts`). Engines: local Whisper (default), Chrome on-device speech,
Groq / OpenAI (optional).

```mermaid
flowchart LR
  subgraph Extension
    P[Popup]
    B[Background<br/>service worker]
    O[Offscreen page<br/>audio + Whisper]
  end
  subgraph "Web page (every frame)"
    L[live-overlay<br/>content script]
    F[subfile<br/>content script]
    S[sitecc / youtube-cc<br/>caption sources]
  end
  API[(Groq / OpenAI<br/>optional)]
  HF[(Hugging Face<br/>model download)]
  GT[(Google<br/>Translate)]

  P --> B
  B --> O
  O --> B
  B --> L
  L --> B
  B --> F
  F --> B
  P --> F
  P --> S
  O --> API
  O -.-> HF
  O --> GT
  B --> GT
```

- **Background** owns state that must outlive the popup: which tab is live, which frame plays its video, and each tab's
  loaded subtitle file (bytes, encoding, delay).
- **Offscreen document** exists only during live mode (service workers can't use `getUserMedia` / Web Audio).
- **Content scripts** are injected with `chrome.scripting` into **all frames**, because players are often cross-origin iframes.
  Only the frame whose `<video>` is the main one draws.

## How live mode works

```
tab audio -> AudioWorklet -> Chunker -> WAV 16 kHz -> ASR engine -> translate -> subtitle {source, translated, timing}
              (PCM blocks)   (cuts at pauses)        (local / cloud)                         |
                                                       page: Timeline (by video time) -> one line on screen
```

1. **Capture**: the popup gets a stream id (`tabCapture.getMediaStreamId`); the offscreen page opens it and re-plays it
   through a `GainNode` (capturing silences the tab otherwise; the gain is also how "mute, keep subtitles" works).
2. **Chunking**: `public/pcm-worklet.js` posts raw PCM; `Chunker` cuts at pauses. Silent chunks are skipped.
3. **Engine** (`lib/asr/select.ts`): local Whisper in a worker (WebGPU, else WASM), Chrome on-device recognition fed with the
   audio track, or Groq / OpenAI. Cloud requests are paced by `RateBudget` (token bucket per provider).
4. **Video time**: for each chunk the offscreen page asks the video's frame for time, pause state, rate and volume. Chunks
   recorded across a seek/pause are dropped; ranges already covered are skipped (rewinds cost no work).
5. **Timeline**: the page stores cues per video (`lib/timeline.ts`) and draws the newest line only. Language changes re-translate
   remembered lines lazily.
6. **Translation**: Chrome's Translator API when the pair is available, else Google; optionally the LLM translator.
7. **Errors**: auth errors stop capture; rate limit / network errors back off and are reported once per streak.

## How subtitle-file mode works
- The popup (or a drop on the page) sends the file's bytes (base64) to the background, which decodes them
  (`subparse`, scoring legacy code pages by letter frequency), parses SRT / VTT / ASS, stores them per tab and broadcasts the cues.
- Each frame renders on `requestAnimationFrame`, looking up active cues by binary search, and touches the DOM only when the text
  changes. When the bare `<video>` is fullscreen it switches to a native `TextTrack` with `::cue` styling.
- Delay changes (buttons, G/H, Quick sync) go through the background, which saves them per file name (last 100 files).

## Debugging
| Context | Where to look |
|---|---|
| Background | `chrome://extensions` -> the extension -> **service worker** |
| Offscreen (audio, Whisper, network) | same card -> *Inspect views* -> **offscreen.html** (only while live mode runs) |
| Popup | right-click the popup -> **Inspect** |
| Content scripts | the page's DevTools console (pick the frame for iframes) |

## Conventions
- Messages are typed in `lib/messages.ts`; send through the typed helpers.
- Settings and defaults live only in `lib/settings.ts`.
- Keep `lib/` modules free of extension APIs where possible, so they're unit-testable.
- Use `textContent`, never `innerHTML`, for anything that came from a file, an API or a translation.
- Commits follow Conventional Commits (`feat:`, `fix:`, `refactor:` ...).

## Roadmap
- [x] Local Whisper, Chrome on-device speech, on-device translation
- [x] Site captions (YouTube and `<track>`), hover translation, vocabulary export, welcome page, en/tr interface
- [x] Unit tests and an end-to-end run
- [ ] Chrome Web Store release
- [ ] CI that runs the tests on every push
- [ ] More languages in the hallucination filter
- [ ] Export the live transcript as `.srt`
- [ ] Popup in more languages (`_locales`)

## Contributing
Issues and pull requests are welcome at [github.com/ofgworks/live-subtitles-anywhere](https://github.com/ofgworks/live-subtitles-anywhere).
Before opening a PR run:
```bash
npm run typecheck && npm run lint && npm test && npm run build
```
and describe how you tested it in the browser (site, mode, what you checked).

## Credits
- Based on [live-subtitles](https://github.com/lamiaagebriel/live-subtitles) by Lamiaa Gebriel (MIT). Version 2 is a large rewrite.
- Speech recognition: [Whisper](https://github.com/openai/whisper) by OpenAI.
- In-browser inference: [transformers.js](https://github.com/huggingface/transformers.js) by Hugging Face and
  [onnxruntime-web](https://github.com/microsoft/onnxruntime).
- Built with [WXT](https://wxt.dev).
- Türkçe kullanım kılavuzu: [KULLANIM.md](KULLANIM.md). Privacy policy: [PRIVACY.md](PRIVACY.md).

## License
[MIT](LICENSE). Maintained by Ömer Faruk Güleç ([@ofgworks](https://github.com/ofgworks)); portions © Lamiaa Gebriel.
