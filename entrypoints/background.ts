import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { KEYLESS_PROVIDERS, LEARN_KEYS, LIVE_DEFAULTS, getLearn, migrateStyles, type DisplayMode, type LiveSettings } from "../lib/settings";
import { translateBatch, translateWord } from "../lib/translate";
import * as P from "../lib/subparse";
import { fromBase64 } from "../lib/bytes";
import {
  sendToOffscreen, sendToPanel, sendToTab,
  type AnyMessage, type LiveOverlayMessage, type LiveTime, type SubfileInfo, type SubfileTabMessage
} from "../lib/messages";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

let displayMigration: Promise<void> | undefined;
export function legacyDisplayMode(displayMode: DisplayMode | undefined, showOriginal: boolean | undefined): DisplayMode | undefined {
  return displayMode === undefined && showOriginal === false ? "translated" : undefined;
}

function migrateDisplayMode(): Promise<void> {
  return displayMigration ??= (async () => {
    const { displayMode, showOriginal } = await browser.storage.local.get<{
      displayMode?: DisplayMode; showOriginal?: boolean;
    }>(["displayMode", "showOriginal"]);
    const migrated = legacyDisplayMode(displayMode, showOriginal);
    if (migrated) await browser.storage.local.set({ displayMode: migrated });
  })().catch(() => { displayMigration = undefined; });
}

async function liveConfiguration() {
  const [settings, learn] = await Promise.all([
    browser.storage.local.get<LiveSettings>(LIVE_DEFAULTS), getLearn()
  ]);
  if (learn.displayMode === "original") settings.targetLang = "none";
  return { settings, learn };
}

// ================= Live (AI) mode =================
let liveOperation = Promise.resolve();

function changeLive(action: () => Promise<void>): Promise<void> {
  const result = liveOperation.then(action);
  liveOperation = result.catch(() => {});
  return result;
}

async function getActiveTabId(): Promise<number | null> {
  const { activeTabId } = await browser.storage.session.get<{ activeTabId?: number }>("activeTabId");
  return activeTabId ?? null;
}

async function ensureOffscreen() {
  const contexts = await browser.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (contexts.length) return;
  await browser.offscreen.createDocument({
    url: "/offscreen.html",
    reasons: ["USER_MEDIA"],
    justification: "Capture the tab's audio to generate subtitles."
  });
}

async function closeOffscreen() {
  const contexts = await browser.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (contexts.length) await browser.offscreen.closeDocument();
}

// The frame of the live tab that plays the video (videos in embedded players live in iframes).
// Frames report their main video's size every few seconds; the biggest recent one wins.
interface VideoFrame { frameId: number; area: number; at: number }

async function getVideoFrame(tabId: number): Promise<VideoFrame | null> {
  const key = "liveFrame:" + tabId;
  const stored = await browser.storage.session.get<Record<string, VideoFrame | undefined>>(key);
  return stored[key] ?? null;
}

async function reportVideoFrame(tabId: number, frameId: number, area: number) {
  const cur = await getVideoFrame(tabId);
  const now = Date.now();
  const key = "liveFrame:" + tabId;
  if (area <= 0) {
    if (cur?.frameId === frameId) await browser.storage.session.remove(key);
    return;
  }
  if (!cur || cur.frameId === frameId || area > cur.area || now - cur.at > 5000) {
    await browser.storage.session.set({ [key]: { frameId, area, at: now } satisfies VideoFrame });
  }
}

// Live messages go to the video's frame; without one, to the top frame ("remove" goes to all frames)
async function toTab(tabId: number | null, msg: LiveOverlayMessage) {
  if (!tabId) return;
  const frame = msg.type === "remove" ? undefined : (await getVideoFrame(tabId))?.frameId ?? 0;
  await sendToTab(tabId, msg, frame).catch(() => {});
}

async function queryLiveTime(msg: LiveOverlayMessage & { type: "live-time-query" }): Promise<LiveTime | null> {
  const tabId = await getActiveTabId();
  const frame = tabId && (await getVideoFrame(tabId));
  if (!tabId || !frame) return null;
  return (await sendToTab<LiveTime | undefined>(tabId, msg, frame.frameId).catch(() => undefined)) ?? null;
}

async function injectLiveOverlay(tabId: number) {
  const files = ["/content-scripts/live-overlay.js"] as const;
  try {
    // All frames, so a video inside an embedded player gets its subtitles drawn over it
    await browser.scripting.executeScript({ target: { tabId, allFrames: true }, files: [...files] });
  } catch {
    await browser.scripting.executeScript({ target: { tabId }, files: [...files] });
  }
}

async function start(tabId: number, streamId?: string) {
  await migrateDisplayMode();
  const configuration = await liveConfiguration();
  const { provider, apiKey } = configuration.settings;
  if (!KEYLESS_PROVIDERS.includes(provider) && !apiKey.trim()) throw new Error("Please paste an API key first.");
  if ((await getActiveTabId()) !== null) await stop();
  // A commands shortcut grants activeTab just like clicking the extension action.
  streamId ??= await browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
  // Recorded first: the page may report a muted video (mute takeover) as soon as the overlay runs
  await browser.storage.session.set({ activeTabId: tabId, liveMuted: false });
  try {
    await ensureOffscreen();
    await sendToOffscreen({ target: "offscreen", type: "start", streamId, ...configuration });
    await injectLiveOverlay(tabId);
  } catch (e) {
    // Never leave a capture running behind a failed start: the next Start would be refused
    // ("Cannot capture a tab with an active stream")
    await stop().catch(() => {});
    throw e;
  }
  browser.action.setBadgeText({ text: "ON", tabId });
  browser.action.setBadgeBackgroundColor({ color: "#4f7cff" });
  toTab(tabId, { type: "status", text: "🎧 Listening…" });
}

// Mute the sound but keep capturing it, so the subtitles keep going
async function setLiveMuted(muted: boolean) {
  const tabId = await getActiveTabId();
  if (!tabId) return;
  await browser.storage.session.set({ liveMuted: muted });
  await sendToOffscreen({ target: "offscreen", type: "output", muted }).catch(() => {});
  await toTab(tabId, { type: "live-muted", muted });
}

async function stop() {
  const tabId = await getActiveTabId();
  try { await sendToOffscreen({ target: "offscreen", type: "stop" }); } catch {}
  await closeOffscreen();
  await toTab(tabId, { type: "remove" });
  if (tabId) {
    browser.action.setBadgeText({ text: "", tabId }).catch(() => {});
    await browser.storage.session.remove("liveFrame:" + tabId);
  }
  await browser.storage.session.remove(["activeTabId", "liveMuted"]);
}

// ================= Subtitle-file mode =================
// The loaded file of each tab lives in session storage, so it survives the service worker
// restarting and is put back automatically when the page reloads.
interface StoredFile {
  name: string;
  data: string; // file bytes, base64
  encoding: string; // "auto" or a TextDecoder label
  offset: number; // seconds; positive = subtitles later
  hidden: boolean;
}

type SubOffsets = Record<string, number>;

const fileKey = (tabId: number) => `subfile:${tabId}`;
const parsed = new Map<number, { data: string; encoding: string; cues: P.Cue[] }>();

async function getFile(tabId: number): Promise<StoredFile | null> {
  const key = fileKey(tabId);
  const stored = await browser.storage.session.get<Record<string, StoredFile | undefined>>(key);
  return stored[key] ?? null;
}

function putFile(tabId: number, file: StoredFile) {
  return browser.storage.session.set({ [fileKey(tabId)]: file });
}

async function removeFile(tabId: number) {
  parsed.delete(tabId);
  await browser.storage.session.remove(fileKey(tabId));
}

// Throws if the encoding can't read the file
function decodeCues(data: string, encoding: string): P.Cue[] {
  return P.parse(P.decode(fromBase64(data), encoding));
}

function cuesOf(tabId: number, file: StoredFile): P.Cue[] {
  const hit = parsed.get(tabId);
  if (hit && hit.data === file.data && hit.encoding === file.encoding) return hit.cues;
  const cues = decodeCues(file.data, file.encoding);
  parsed.set(tabId, { data: file.data, encoding: file.encoding, cues });
  return cues;
}

const SUBFILE_SCRIPT = "/content-scripts/subfile.js" as const;

async function injectSubfile(tabId: number) {
  try {
    // All frames, so videos inside embedded players (iframes) are covered too
    await browser.scripting.executeScript({ target: { tabId, allFrames: true }, files: [SUBFILE_SCRIPT] });
  } catch {
    await browser.scripting.executeScript({ target: { tabId }, files: [SUBFILE_SCRIPT] });
  }
}

function toFrames(tabId: number, msg: SubfileTabMessage) {
  return sendToTab(tabId, msg).catch(() => {});
}

function pushCues(tabId: number, file: StoredFile) {
  return toFrames(tabId, { type: "subfile-cues", cues: cuesOf(tabId, file), offset: file.offset, hidden: file.hidden });
}

function notifyPanel(tabId: number) {
  sendToPanel({ type: "subfile-changed", tabId }).catch(() => {}); // no popup open is fine
}

async function savedOffset(name: string): Promise<number> {
  const { subOffsets = {} } = await browser.storage.local.get<{ subOffsets?: SubOffsets }>("subOffsets");
  return subOffsets[name] || 0;
}

async function saveOffset(name: string, offset: number) {
  const { subOffsets = {} } = await browser.storage.local.get<{ subOffsets?: SubOffsets }>("subOffsets");
  subOffsets[name] = offset;
  const keys = Object.keys(subOffsets);
  if (keys.length > 100) delete subOffsets[keys[0]!];
  await browser.storage.local.set({ subOffsets });
}

const NO_CUES = "No subtitle lines found. Supported formats: .srt, .vtt, .ass, .ssa";

async function loadFile(tabId: number, name: string, data: string): Promise<number> {
  const cues = decodeCues(data, "auto");
  if (!cues.length) throw new Error(NO_CUES);
  const file: StoredFile = { name, data, encoding: "auto", offset: await savedOffset(name), hidden: false };
  await putFile(tabId, file);
  parsed.set(tabId, { data, encoding: "auto", cues });
  await injectSubfile(tabId);
  await pushCues(tabId, file);
  notifyPanel(tabId);
  return cues.length;
}

async function setEncoding(tabId: number, encoding: string) {
  const file = await getFile(tabId);
  if (!file) return;
  let cues: P.Cue[];
  try { cues = decodeCues(file.data, encoding); } catch { throw new Error("This encoding can't read the file. Try another one."); }
  if (!cues.length) throw new Error(NO_CUES);
  const next = { ...file, encoding };
  await putFile(tabId, next);
  await pushCues(tabId, next);
  notifyPanel(tabId);
}

async function setOffset(tabId: number, offset: number) {
  const file = await getFile(tabId);
  if (!file) return;
  offset = Math.round(offset * 100) / 100;
  await putFile(tabId, { ...file, offset });
  await toFrames(tabId, { type: "subfile-offset", offset });
  await saveOffset(file.name, offset);
  notifyPanel(tabId);
}

async function setHidden(tabId: number, hidden: boolean) {
  const file = await getFile(tabId);
  if (!file) return;
  await putFile(tabId, { ...file, hidden });
  await toFrames(tabId, { type: "subfile-hidden", hidden });
  notifyPanel(tabId);
}

async function closeFile(tabId: number) {
  await removeFile(tabId);
  await toFrames(tabId, { type: "subfile-close" });
  notifyPanel(tabId);
}

async function fileInfo(tabId: number): Promise<SubfileInfo | null> {
  const file = await getFile(tabId);
  if (!file) return null;
  return { name: file.name, encoding: file.encoding, offset: file.offset, hidden: file.hidden, cues: cuesOf(tabId, file) };
}

// Inject the script (for drag & drop) and hand it the loaded file, if any
async function attachSubfile(tabId: number) {
  await injectSubfile(tabId);
  const file = await getFile(tabId);
  if (file) await pushCues(tabId, file);
}

async function openWelcome() {
  const url = new URL("welcome.html", browser.runtime.getURL("/")).href;
  if ((await fetch(url)).ok) await browser.tabs.create({ url });
}

// ================= wiring =================
export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(({ reason }) => {
    void migrateStyles().catch(() => {});
    void migrateDisplayMode();
    if (reason === "install") void openWelcome().catch(() => {});
  });
  browser.runtime.onStartup.addListener(() => { void migrateDisplayMode(); });

  browser.commands.onCommand.addListener((command, tab) => {
    const tabId = tab?.id;
    if (command !== "toggle-live" || tabId === undefined) return;
    void changeLive(async () => {
      if ((await getActiveTabId()) === tabId) await stop();
      else await start(tabId);
    }).catch((error) => {
      console.warn("Unable to toggle live subtitles", error);
    });
  });

  browser.runtime.onMessage.addListener((msg: AnyMessage, sender, sendResponse) => {
    if ("target" in msg) return false; // meant for the offscreen document

    // Reply with { ok: true } (plus any extra fields) or { error }
    const reply = (p: Promise<object | void>) => {
      p.then((extra) => sendResponse({ ok: true, ...extra }), (e) => sendResponse({ error: errorText(e) }));
      return true;
    };
    const senderTab = sender.tab?.id;

    switch (msg.type) {
      case "start":
        return reply(changeLive(() => start(msg.tabId, msg.streamId)));
      case "stop":
        return reply(changeLive(stop));
      case "subfile-attach":
        return reply(attachSubfile(msg.tabId));
      case "subfile-load": {
        const tabId = msg.tabId ?? senderTab;
        if (tabId === undefined) return false;
        return reply(loadFile(tabId, msg.name, msg.data).then((count) => ({ count })));
      }
      case "subfile-encoding":
        return reply(setEncoding(msg.tabId, msg.encoding));
      case "subfile-offset": {
        const tabId = msg.tabId ?? senderTab;
        if (tabId === undefined) return false;
        return reply(setOffset(tabId, msg.offset));
      }
      case "subfile-hidden":
        return reply(setHidden(msg.tabId, msg.hidden));
      case "subfile-close": {
        const tabId = msg.tabId ?? senderTab;
        if (tabId === undefined) return false;
        return reply(closeFile(tabId));
      }
      case "subfile-get": {
        const tabId = msg.tabId ?? senderTab;
        if (tabId === undefined) {
          sendResponse(null);
          return false;
        }
        fileInfo(tabId).then(sendResponse, () => sendResponse(null));
        return true;
      }
      case "translate-batch":
        translateBatch(msg.texts, msg.lang).then((texts) => sendResponse({ texts }), (e) => sendResponse({ error: errorText(e) }));
        return true;
      case "word-translate":
        translateWord(msg.word, msg.context, msg.lang).then(sendResponse, (e) => sendResponse({ error: errorText(e) }));
        return true;
      case "live-video-frame":
        if (senderTab !== undefined && sender.frameId !== undefined) reportVideoFrame(senderTab, sender.frameId, msg.area).catch(() => {});
        return false;
      case "live-mute":
        return reply(setLiveMuted(msg.muted));
      case "live-time-query":
        queryLiveTime(msg).then(sendResponse, () => sendResponse(null));
        return true;
      case "model-progress":
        return false;
      // Live-mode messages from the offscreen document → the page
      case "subtitle":
      case "live-covered":
      case "status":
      case "error":
        if (sender.url?.includes("offscreen.html")) getActiveTabId().then((tabId) => toTab(tabId, msg));
        return false;
    }
    return false;
  });

  // Live-apply settings changes while live mode runs
  const liveSettingsKeys = [...Object.keys(LIVE_DEFAULTS), ...LEARN_KEYS];
  let settingsRevision = 0;
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !liveSettingsKeys.some((key) => key in changes)) return;
    const revision = ++settingsRevision;
    void changeLive(async () => {
      if (revision !== settingsRevision || (await getActiveTabId()) === null) return;
      const configuration = await liveConfiguration();
      if (revision === settingsRevision) await sendToOffscreen({ target: "offscreen", type: "settings", ...configuration });
    }).catch(() => {});
  });

  // A reload wipes the page's scripts: put the subtitles back
  browser.tabs.onUpdated.addListener(async (tabId, info) => {
    if (info.status !== "complete") return;
    if (tabId === (await getActiveTabId())) injectLiveOverlay(tabId).catch(() => {});
    const file = await getFile(tabId);
    if (file) attachSubfile(tabId).catch(() => {});
  });

  browser.tabs.onRemoved.addListener(async (tabId) => {
    void changeLive(async () => {
      if (tabId === (await getActiveTabId())) await stop();
    }).catch(() => {});
    removeFile(tabId).catch(() => {});
  });
});
