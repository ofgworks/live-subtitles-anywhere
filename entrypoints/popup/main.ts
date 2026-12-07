import "@fontsource-variable/space-grotesk";
import { browser, type Browser } from "wxt/browser";
import * as STYLE from "@/lib/style";
import type { Edge, StyleSettings } from "@/lib/style";
import * as P from "@/lib/subparse";
import {
  KEYLESS_PROVIDERS, PANEL_DEFAULTS, VOCAB_KEY, getLearn, getStyle, getVocab, onLearnChanged, setStyle,
  type LearnSettings, type Mode, type PanelSettings, type Provider, type VocabEntry
} from "@/lib/settings";
import {
  sendToBackground, sendToTab,
  type LoadReply, type ModelProgressMessage, type PanelMessage, type PlayerTime, type Reply, type SubfileInfo, type YtTrack
} from "@/lib/messages";
import { toBase64 } from "@/lib/bytes";
import { captionLines, lineEl } from "@/lib/overlay";
import { browserDownloadPack } from "@/lib/translate-browser";
import { localizePage, message, populateLanguages, showProgress } from "./ui";
import { vocabularyCsv } from "./vocab-csv";

const RANGE_IDS = ["fontSize", "position", "width", "bgOpacity"] as const;
const VALUE_IDS = ["textColor", "bgColor", "origColor", "fontFamily", "edge"] as const;
const LIVE_IDS = ["provider", "apiKey", "sourceLang", "targetLang"] as const;
const LEARN_CHECKBOXES = ["hoverTranslate", "hoverPause", "siteCaptions", "ytCaptions"] as const;
const PRESETS: Record<string, Partial<StyleSettings>> = {
  classic: { textColor: "#ffffff", bgColor: "#000000", bgOpacity: 75, edge: "shadow", bold: true, fontFamily: "system" },
  yellow: { textColor: "#ffe14d", bgColor: "#000000", bgOpacity: 0, edge: "both", bold: true },
  clean: { textColor: "#ffffff", bgOpacity: 0, edge: "outline", bold: true },
  big: { fontSize: 38, position: 8, width: 95 }
};
const SWATCHES = ["#ffffff", "#ffe14d", "#7fe3ff", "#9dff8a", "#ffb0e0", "#ff9a5c"];
const ENCODINGS: [code: string, name: string, messageKey?: string][] = [
  ["auto", "", "encodingAuto"], ["utf-8", "UTF-8"],
  ["windows-1256", "Windows-1256", "encodingArabic"], ["iso-8859-6", "ISO-8859-6", "encodingArabic"],
  ["windows-1252", "Windows-1252", "encodingWestern"], ["windows-1250", "Windows-1250", "encodingCentralEuropean"],
  ["windows-1251", "Windows-1251", "encodingCyrillic"], ["windows-1253", "Windows-1253", "encodingGreek"],
  ["windows-1254", "Windows-1254", "encodingTurkish"], ["windows-1255", "Windows-1255", "encodingHebrew"],
  ["gbk", "GBK", "encodingChineseSimplified"], ["big5", "Big5", "encodingChineseTraditional"],
  ["shift_jis", "Shift_JIS", "encodingJapanese"], ["euc-kr", "EUC-KR", "encodingKorean"], ["utf-16le", "UTF-16"]
];
const SUB_EXT = /\.(srt|vtt|ass|ssa|txt)$/i;

// Elements of popup/index.html (every id used here exists in the markup)
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const field = (id: string) => $<HTMLInputElement | HTMLSelectElement>(id);
const select = (id: string) => $<HTMLSelectElement>(id);
const locale = localizePage();
populateLanguages(locale, select("sourceLang"), select("targetLang"));

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- state ----------
let tab: Browser.tabs.Tab | undefined;                  // the tab the panel is controlling (active tab of this window)
let windowId: number | undefined;
let mode: Mode = "live";
let styleFor: Mode = "live";                             // which style the editor changes
const styles: Record<Mode, StyleSettings> = { live: { ...STYLE.DEFAULTS }, file: { ...STYLE.DEFAULTS } };
let file: SubfileInfo | null = null;                     // subtitle file loaded on this tab
let shownIdx = 0, manualUntil = 0, timeQuery = false;
let statusKey = "";
let switchingLive = false;
let downloadingPack = false;

function setStatus(key = "", isError = false) {
  statusKey = key;
  $("status").textContent = key ? message(key) : "";
  $("status").className = isError ? "err" : "";
}

function isRestricted(t: Browser.tabs.Tab | undefined) {
  return !t?.url || /^(chrome|edge|brave|about|chrome-extension|devtools|view-source):/.test(t.url)
    || /chromewebstore\.google\.com|chrome\.google\.com\/webstore/.test(t.url);
}

// ================= mode tabs =================
function setMode(m: Mode) {
  mode = m;
  $("tabLive").setAttribute("aria-pressed", String(m === "live"));
  $("tabFile").setAttribute("aria-pressed", String(m === "file"));
  $("live").hidden = m !== "live";
  $("file").hidden = m !== "file";
  setStatus();
  setStyleFor(m); // edit the style of the mode you're looking at
  browser.storage.local.set({ panelMode: m } satisfies Partial<PanelSettings>);
  if (m === "file") attachFileMode();
}
$("tabLive").onclick = () => setMode("live");
$("tabFile").onclick = () => setMode("file");

// ================= the tab being controlled =================
async function refreshTab() {
  [tab] = await browser.tabs.query({ active: true, windowId });
  manualUntil = 0;
  if (mode === "file") attachFileMode();
  await Promise.all([refreshLiveButton(), refreshFile(), refreshSiteTracks()]);
}

browser.tabs.onActivated.addListener((info) => { if (info.windowId === windowId) refreshTab(); });
browser.tabs.onUpdated.addListener((tabId, info) => {
  if (tabId === tab?.id && (info.status === "complete" || info.url)) refreshTab();
});

// ================= live mode =================
function updateProvider() {
  const provider = select("provider").value as Provider;
  $("keyRow").hidden = KEYLESS_PROVIDERS.includes(provider);
  $("localModelRow").hidden = provider !== "local";
  $("modelProgressRow").hidden = !KEYLESS_PROVIDERS.includes(provider) || !$("modelStatus").textContent;
  const link = $<HTMLAnchorElement>("keyLink");
  const openAi = provider === "openai";
  link.href = openAi ? "https://platform.openai.com/api-keys" : "https://console.groq.com/keys";
  link.textContent = message(openAi ? "openAiKeyLink" : "groqKeyLink");
}

function saveLiveSettings(): Promise<void> {
  return browser.storage.local.set({
    provider: select("provider").value as Provider,
    apiKey: input("apiKey").value.trim(),
    sourceLang: field("sourceLang").value,
    targetLang: field("targetLang").value
  } satisfies Partial<PanelSettings>);
}
for (const id of LIVE_IDS) {
  $(id).addEventListener(id === "apiKey" ? "input" : "change", () => {
    updateProvider();
    updateTranslator();
    updatePreview();
    void saveLiveSettings().catch(() => setStatus("settingsFailed", true));
  });
}

function applyLearn(learn: LearnSettings) {
  field("displayMode").value = learn.displayMode;
  field("translator").value = learn.translator;
  field("localModel").value = learn.localModel;
  for (const id of LEARN_CHECKBOXES) input(id).checked = learn[id];
  input("hoverPause").disabled = !learn.hoverTranslate;
  updateTranslator();
  updatePreview();
}

for (const id of LEARN_CHECKBOXES) {
  input(id).onchange = async () => {
    input("hoverPause").disabled = !input("hoverTranslate").checked;
    await browser.storage.local.set({ [id]: input(id).checked });
    if (id === "siteCaptions" || id === "ytCaptions") void refreshSiteTracks();
  };
}
field("displayMode").onchange = () => {
  updatePreview();
  void browser.storage.local.set({ displayMode: field("displayMode").value as LearnSettings["displayMode"] });
};
field("translator").onchange = () => {
  updateTranslator();
  void browser.storage.local.set({ translator: field("translator").value as LearnSettings["translator"] });
};
field("localModel").onchange = () => {
  $("modelStatus").textContent = "";
  updateProvider();
  void browser.storage.local.set({ localModel: field("localModel").value as LearnSettings["localModel"] });
};
onLearnChanged(applyLearn);

function packPair() {
  const source = select("sourceLang").value;
  const target = select("targetLang").value;
  return source && source !== "auto" && target && target !== "none" && source !== target ? { source, target } : null;
}

function updateTranslator() {
  const translator = select("translator").value;
  const showPack = translator === "auto" || translator === "browser";
  const hasPair = !!packPair();
  $("translatorHint").hidden = translator !== "llm";
  $("packRow").hidden = !showPack;
  $("packHint").hidden = hasPair;
  $<HTMLButtonElement>("downloadPack").disabled = !hasPair || downloadingPack;
}

function updatePackProgress(fraction?: number) {
  const percent = showProgress($<HTMLProgressElement>("packProgress"), fraction);
  $("packStatus").textContent = percent ? message("packProgress", percent) : message("packDownloading");
}

for (const id of ["sourceLang", "targetLang"]) {
  $(id).addEventListener("change", () => {
    if (!downloadingPack) $("packStatus").textContent = "";
  });
}

$("downloadPack").onclick = async () => {
  const pair = packPair();
  if (!pair || downloadingPack) return;
  downloadingPack = true;
  updateTranslator();
  $("packProgress").hidden = false;
  $("packStatus").classList.remove("err");
  updatePackProgress();
  try {
    // Call directly from the click so Chrome's Translator API receives user activation.
    await browserDownloadPack(pair.target, pair.source, updatePackProgress);
    const current = packPair();
    $("packStatus").textContent = current?.source === pair.source && current.target === pair.target ? message("packReady") : "";
  } catch {
    $("packStatus").textContent = message("packFailed");
    $("packStatus").classList.add("err");
  } finally {
    $("packProgress").hidden = true;
    downloadingPack = false;
    updateTranslator();
  }
};

async function getActiveTabId(): Promise<number | undefined> {
  const { activeTabId } = await browser.storage.session.get<{ activeTabId?: number }>("activeTabId");
  return activeTabId;
}

async function refreshLiveButton() {
  const activeTabId = await getActiveTabId();
  const { liveMuted = false } = await browser.storage.session.get<{ liveMuted?: boolean }>("liveMuted");
  $("muteRow").hidden = !(activeTabId && activeTabId === tab?.id);
  input("liveMute").checked = liveMuted;
  const btn = $("toggle");
  const stopping = activeTabId !== undefined && activeTabId === tab?.id;
  btn.textContent = message(stopping ? "stopLive" : activeTabId ? "moveLive" : "startLive");
  btn.classList.toggle("stop", stopping);
}
browser.storage.onChanged.addListener((ch, area) => {
  if (area === "session" && (ch.activeTabId || ch.liveMuted)) refreshLiveButton();
});

// Silences what you hear; the audio is still captured, so the subtitles keep going
input("liveMute").onchange = () => {
  sendToBackground({ type: "live-mute", muted: input("liveMute").checked }).catch(() => {});
};

// A capture that was just stopped can take a moment to be released: try once more before giving up
async function getStreamId(tabId: number): Promise<string> {
  try {
    return await browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (e) {
    if (!/active stream/i.test(errorText(e))) throw e;
    await new Promise((r) => setTimeout(r, 600));
    return browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
  }
}

$("toggle").addEventListener("click", async () => {
  if (switchingLive) return;
  switchingLive = true;
  const button = $<HTMLButtonElement>("toggle");
  button.disabled = true;
  const currentTab = tab;
  let stopping = false;
  try {
    const activeTabId = await getActiveTabId();
    stopping = currentTab?.id !== undefined && activeTabId === currentTab.id;
    if (stopping) {
      const result = await sendToBackground({ type: "stop" });
      setStatus(result && "ok" in result ? "stopped" : "stopFailed", !result || "error" in result);
      return;
    }

    const provider = select("provider").value as Provider;
    if (!KEYLESS_PROVIDERS.includes(provider) && !input("apiKey").value.trim()) return setStatus("missingKey", true);
    if (isRestricted(currentTab) || currentTab?.id === undefined) return setStatus("openVideo", true);

    await saveLiveSettings();
    setStatus("starting");
    // Release any capture still running (another tab, or one left over): Chrome allows one per tab
    await sendToBackground({ type: "stop" }).catch(() => {});
    const streamId = await getStreamId(currentTab.id);
    const res = await sendToBackground({ type: "start", tabId: currentTab.id, streamId });
    if (!res || "error" in res) throw new Error(res?.error);
    setStatus("listening");
  } catch (e) {
    const msg = errorText(e);
    // Chrome only lets an extension capture a tab after you click its icon on that tab
    const key = stopping ? "stopFailed" : /invoked|activeTab/i.test(msg) ? "captureDenied" :
      /active stream/i.test(msg) ? "captureInUse" : "captureFailed";
    setStatus(key, true);
  } finally {
    switchingLive = false;
    button.disabled = false;
  }
});

// ================= subtitle-file mode =================
for (const [code, name, key] of ENCODINGS) {
  select("encoding").add(new Option(key ? message(key, name || undefined) : name, code));
}

// Put the page script in place so files can be dropped onto the video
function attachFileMode() {
  if (tab?.id === undefined || isRestricted(tab)) return;
  sendToBackground({ type: "subfile-attach", tabId: tab.id }).catch(() => {});
}

const ytTracks = select("ytTracks");
let trackList: YtTrack[] = [];
let trackRevision = 0;

async function refreshSiteTracks() {
  const revision = ++trackRevision;
  const current = tab;
  $("ytCaptionsRow").hidden = true;
  trackList = [];
  if (current?.id === undefined || isRestricted(current)) return;
  const tracks = await sendToTab<YtTrack[]>(current.id, { type: "yt-captions-list" }).catch(() => undefined);
  if (revision !== trackRevision || current !== tab || !Array.isArray(tracks) || !tracks.length) return;
  trackList = [...tracks].sort((a, b) => Number(a.auto) - Number(b.auto));
  ytTracks.replaceChildren(new Option(message("trackPick"), ""));
  ytTracks.options[0]!.disabled = true;
  trackList.forEach((track, index) => {
    ytTracks.add(new Option(track.auto ? message("trackAuto", track.name) : track.name, String(index)));
  });
  ytTracks.value = "";
  ytTracks.disabled = false;
  $("ytCaptionsRow").hidden = false;
}

ytTracks.onchange = async () => {
  const revision = trackRevision;
  const track = ytTracks.value ? trackList[Number(ytTracks.value)] : undefined;
  if (!track || tab?.id === undefined) return;
  ytTracks.disabled = true;
  const res = await sendToTab<Reply>(tab.id, {
    type: "yt-captions-load", languageCode: track.languageCode, auto: track.auto
  }).catch(() => undefined);
  if (revision !== trackRevision) return;
  ytTracks.disabled = false;
  if (!res || !("ok" in res)) {
    ytTracks.value = "";
    setStatus("trackFailed", true);
    return;
  }
  setMode("file");
  void refreshFile();
};

async function refreshFile() {
  const current = tab;
  const fetched = current?.id === undefined ? null :
    await sendToBackground<SubfileInfo | null>({ type: "subfile-get", tabId: current.id }).catch(() => null);
  if (tab !== current) return;
  file = fetched;
  $("loaded").hidden = !file;
  if (!file) return;
  $("fileName").textContent = message("fileDetails", [file.name, new Intl.NumberFormat(locale).format(file.cues.length)]);
  const o = file.offset;
  $("offset").textContent = new Intl.NumberFormat(locale, {
    style: "unit", unit: "second", unitDisplay: "short", minimumFractionDigits: 1,
    maximumFractionDigits: 1, signDisplay: "exceptZero"
  }).format(o);
  input("hideSubs").checked = file.hidden;
  field("encoding").value = file.encoding;
  shownIdx = Math.min(shownIdx, file.cues.length - 1);
  drawHelper();
}

browser.runtime.onMessage.addListener((msg: ModelProgressMessage | PanelMessage) => {
  if (msg.type === "subfile-changed" && msg.tabId === tab?.id) void refreshFile();
  if (msg.type === "model-progress") {
    const bar = $<HTMLProgressElement>("modelProgress");
    const percent = showProgress(bar, msg.done ? 1 : msg.total > 0 ? msg.loaded / msg.total : undefined);
    bar.hidden = !!msg.error;
    $("modelStatus").classList.toggle("err", !!msg.error);
    $("modelStatus").textContent = msg.error ? message("modelFailed") : msg.done ? message("modelReady") :
      percent ? message("modelProgress", percent) : message("modelDownloading");
    updateProvider();
  }
});

async function loadFile(f: File) {
  const current = tab;
  if (current?.id === undefined || isRestricted(current)) return setStatus("openVideo", true);
  if (!SUB_EXT.test(f.name)) return setStatus("invalidFile", true);
  setStatus("fileLoading");
  try {
    const data = toBase64(await f.arrayBuffer());
    const res = await sendToBackground<LoadReply>({ type: "subfile-load", tabId: current.id, name: f.name, data });
    if (current !== tab) return;
    if (!res || "error" in res) return setStatus(fileError(res?.error, "fileFailed"), true);
    ytTracks.value = "";
    setStatus("fileLoaded");
  } catch {
    if (current === tab) setStatus("fileFailed", true);
  }
}

$("pickFile").onclick = () => input("fileInput").click();
input("fileInput").onchange = () => {
  const f = input("fileInput").files?.[0];
  if (f) loadFile(f);
  input("fileInput").value = "";
};

// Drop a file onto the popup
document.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  $("dropZone").classList.add("over");
});
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("dropZone").classList.remove("over"); });
document.addEventListener("drop", (e) => {
  e.preventDefault();
  $("dropZone").classList.remove("over");
  const f = e.dataTransfer?.files[0];
  if (f) { setMode("file"); loadFile(f); }
});

function fileError(error: string | undefined, fallback: string) {
  if (error?.startsWith("No subtitle lines found")) return "fileNoCues";
  if (error?.startsWith("This encoding can't read the file")) return "fileBadEncoding";
  return fallback;
}

function fileRequest(p: Promise<Reply>) {
  p.then((res) => {
    if (!res || "error" in res) setStatus(fileError(res?.error, "fileUpdateFailed"), true);
  }, () => setStatus("fileUpdateFailed", true));
}

document.querySelectorAll<HTMLButtonElement>("[data-d]").forEach((b) => {
  b.onclick = () => {
    if (file && tab?.id !== undefined) fileRequest(sendToBackground({ type: "subfile-offset", tabId: tab.id, offset: file.offset + Number(b.dataset.d) }));
  };
});
$("resetDelay").onclick = () => {
  if (file && tab?.id !== undefined) fileRequest(sendToBackground({ type: "subfile-offset", tabId: tab.id, offset: 0 }));
};
input("hideSubs").onchange = () => {
  if (tab?.id !== undefined) fileRequest(sendToBackground({ type: "subfile-hidden", tabId: tab.id, hidden: input("hideSubs").checked }));
};
field("encoding").onchange = () => {
  if (tab?.id !== undefined) fileRequest(sendToBackground({ type: "subfile-encoding", tabId: tab.id, encoding: field("encoding").value }));
};
$("removeFile").onclick = () => {
  if (tab?.id !== undefined) fileRequest(sendToBackground({ type: "subfile-close", tabId: tab.id }));
  ytTracks.value = "";
  setStatus();
};

// ---------- quick sync ----------
function moveHelper(d: number) {
  if (!file?.cues.length) return;
  shownIdx = Math.max(0, Math.min(file.cues.length - 1, shownIdx + d));
  manualUntil = performance.now() + 10000;
  drawHelper();
}
$("prevCue").onclick = () => moveHelper(-1);
$("nextCue").onclick = () => moveHelper(1);
$("syncNow").onclick = () => {
  if (tab?.id !== undefined) sendToTab(tab.id, { type: "subfile-sync-now", index: shownIdx }).catch(() => {});
  manualUntil = 0;
};

function drawHelper() {
  const c = file?.cues[shownIdx];
  const el = $("cueText");
  el.textContent = c ? `${P.fmt(c.start)}  ${c.text.replace(/\n/g, " ")}` : "…";
  el.title = c?.text ?? "";
}

// Follow the video: show the line playing now (unless you're picking one with ◀ ▶)
async function updateHelper() {
  if (!file?.cues.length || tab?.id === undefined || mode !== "file" || document.hidden || timeQuery) return;
  timeQuery = true;
  const current = tab;
  const now = await sendToTab<PlayerTime | undefined>(tab.id, { type: "subfile-time-query" }).catch(() => undefined);
  timeQuery = false;
  if (!file || tab !== current) return;
  if (!now) {
    if (!statusKey || statusKey === "fileLoaded") setStatus("missingVideo", true);
    return;
  }
  if (statusKey === "missingVideo") setStatus();
  if (performance.now() > manualUntil) {
    const t = now.t - file.offset;
    const n = P.activeAt(file.cues, t)[0] ?? P.nextIndex(file.cues, t);
    shownIdx = n >= 0 ? n : file.cues.length - 1;
  }
  drawHelper();
}
setInterval(updateHelper, 250);

// ================= vocabulary =================
let vocabRevision = 0;
let changingVocab = false;

async function refreshVocab() {
  const revision = ++vocabRevision;
  const vocab = await getVocab();
  if (revision !== vocabRevision) return;
  $("vocabCount").textContent = new Intl.NumberFormat(locale).format(vocab.length);
  $("vocabEmpty").hidden = vocab.length > 0;
  $("vocabActions").hidden = vocab.length === 0;
  $("vocabList").replaceChildren(...vocab.slice(0, 20).map((entry) => {
    const item = document.createElement("li");
    const text = document.createElement("span");
    const word = document.createElement("bdi");
    const translation = document.createElement("bdi");
    word.textContent = entry.word;
    translation.textContent = entry.translation;
    text.append(word, " → ", translation);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = message("vocabDelete");
    remove.setAttribute("aria-label", message("vocabDeleteWord", entry.word));
    remove.onclick = () => void deleteVocab(entry);
    item.append(text, remove);
    return item;
  }));
}

async function deleteVocab(entry?: VocabEntry) {
  if (changingVocab) return;
  changingVocab = true;
  $("vocabStatus").textContent = "";
  try {
    const remaining = entry ? (await getVocab()).filter((e) =>
      e.word !== entry.word || e.lang !== entry.lang || e.added !== entry.added) : [];
    await browser.storage.local.set({ [VOCAB_KEY]: remaining });
  } catch {
    $("vocabStatus").textContent = message("vocabDeleteFailed");
  } finally {
    changingVocab = false;
  }
}

const clearDialog = $<HTMLDialogElement>("clearVocabDialog");
$("clearVocab").onclick = () => {
  if (changingVocab || clearDialog.open) return;
  clearDialog.showModal();
};
$("cancelClearVocab").onclick = () => clearDialog.close();
$("confirmClearVocab").onclick = () => {
  clearDialog.close();
  void deleteVocab();
};
$("exportVocab").onclick = async () => {
  try {
    const rows = (await getVocab()).map(({ word, translation, context }) => [word, translation, context]);
    const header = ["csvWord", "csvTranslation", "csvContext"].map((key) => message(key));
    const url = URL.createObjectURL(new Blob([vocabularyCsv(header, rows)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "live-subtitles-vocabulary.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    $("vocabStatus").textContent = message("vocabExportFailed");
  }
};
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && VOCAB_KEY in changes) void refreshVocab();
});

// ================= style editor =================
function setStyleFor(m: Mode) {
  styleFor = m;
  $("styleForLive").setAttribute("aria-pressed", String(m === "live"));
  $("styleForFile").setAttribute("aria-pressed", String(m === "file"));
  applyStyleToForm(styles[m]);
}
$("styleForLive").onclick = () => setStyleFor("live");
$("styleForFile").onclick = () => setStyleFor("file");

function applyStyleToForm(s: StyleSettings) {
  for (const id of RANGE_IDS) field(id).value = String(s[id]);
  for (const id of VALUE_IDS) field(id).value = s[id];
  input("bold").checked = !!s.bold;
  updatePreview();
}

function readStyle(): StyleSettings {
  const num = (id: (typeof RANGE_IDS)[number]) => Number(field(id).value);
  return {
    fontSize: num("fontSize"),
    position: num("position"),
    width: num("width"),
    bgOpacity: num("bgOpacity"),
    textColor: field("textColor").value,
    bgColor: field("bgColor").value,
    origColor: field("origColor").value,
    fontFamily: field("fontFamily").value,
    edge: field("edge").value as Edge,
    bold: input("bold").checked
  };
}

function updatePreview() {
  const st = readStyle();
  for (const id of RANGE_IDS) $(id + "Val").textContent = String(st[id]);
  const box = $("previewInner");
  box.replaceChildren();
  const sample = captionLines(message("previewOriginal"),
    message(styleFor === "live" ? "previewLive" : "previewFile"),
    field("displayMode").value as LearnSettings["displayMode"], field("targetLang").value);
  if (sample) {
    box.append(lineEl(sample.main, "main", st));
    if (sample.original) box.append(lineEl(sample.original, "original", st));
  }
  box.style.fontSize = Math.max(8, Math.round(st.fontSize * 0.5)) + "px";
  box.style.width = st.width + "%";
  box.style.bottom = (st.position / 100) * 92 + "px";
}

// Every change is saved at once, and the subtitles on the page update live
function saveStyle() {
  styles[styleFor] = readStyle();
  updatePreview();
  setStyle(styleFor, styles[styleFor]);
}
for (const id of ["bold", ...RANGE_IDS, ...VALUE_IDS]) {
  $(id).addEventListener("input", saveStyle);
  $(id).addEventListener("change", saveStyle);
}

for (const color of SWATCHES) {
  const dot = document.createElement("button");
  dot.type = "button";
  dot.style.background = color;
  dot.title = message("styleSwatch", color);
  dot.setAttribute("aria-label", dot.title);
  dot.onclick = () => { field("textColor").value = color; saveStyle(); };
  $("swatches").appendChild(dot);
}
document.querySelectorAll<HTMLElement>("[data-preset]").forEach((b) => {
  b.onclick = () => { applyStyleToForm({ ...readStyle(), ...PRESETS[b.dataset.preset ?? ""] }); saveStyle(); };
});
$("resetStyle").onclick = () => { applyStyleToForm(STYLE.DEFAULTS); saveStyle(); };

// ================= start =================
async function init() {
  windowId = (await browser.windows.getCurrent()).id;
  const [s, live, fileStyle, learn] = await Promise.all([
    browser.storage.local.get<PanelSettings>(PANEL_DEFAULTS), getStyle("live"), getStyle("file"), getLearn(), refreshVocab()
  ]);
  styles.live = live;
  styles.file = fileStyle;
  field("provider").value = s.provider;
  input("apiKey").value = s.apiKey;
  field("sourceLang").value = s.sourceLang;
  field("targetLang").value = s.targetLang;
  applyLearn(learn);
  $<HTMLDetailsElement>("styleBox").open = s.styleOpen;
  updateProvider();
  setMode(s.panelMode);
  await refreshTab();
}
$("styleBox").addEventListener("toggle", () => {
  browser.storage.local.set({ styleOpen: $<HTMLDetailsElement>("styleBox").open } satisfies Partial<PanelSettings>);
});

void init().catch(() => setStatus("settingsFailed", true));
