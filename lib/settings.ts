// All stored settings and their defaults, in one place.
import { browser } from "wxt/browser";
import * as STYLE from "./style";
import type { StyleSettings } from "./style";

// Speech-to-text engine. Zero-cost engines first (no key, nothing leaves the computer):
//   "local"   = Whisper running inside the extension (transformers.js, WebGPU → WASM fallback; model downloaded once)
//   "browser" = Chrome's on-device SpeechRecognition fed with the tab's audio track (when available)
//   "groq" / "openai" = cloud Whisper with the user's own key (Groq has a free tier)
export type Provider = "local" | "browser" | "groq" | "openai";
export const KEYLESS_PROVIDERS: readonly Provider[] = ["local", "browser"];
export type LocalModel = "tiny" | "base" | "small"; // multilingual Whisper sizes for provider "local"

// Live (AI) mode: provider, key and languages. Translation settings are shared with file mode.
export interface LiveSettings {
  provider: Provider;
  apiKey: string;
  sourceLang: string; // "auto" or a language code
  targetLang: string; // "none" or a language code
  showOriginal: boolean;
}

export const LIVE_DEFAULTS: LiveSettings = {
  provider: "local",
  apiKey: "",
  sourceLang: "en",
  targetLang: "tr",
  showOriginal: true
};

export type TranslationSettings = Pick<LiveSettings, "targetLang" | "showOriginal">;

export const TRANSLATION_DEFAULTS: TranslationSettings = {
  targetLang: LIVE_DEFAULTS.targetLang,
  showOriginal: LIVE_DEFAULTS.showOriginal
};

// Everything the popup reads and writes besides the styles
export interface PanelSettings extends LiveSettings {
  panelMode: Mode;
  styleOpen: boolean; // the style section was left open
}

export const PANEL_DEFAULTS: PanelSettings = { ...LIVE_DEFAULTS, panelMode: "live", styleOpen: false };

// ---------- language learning ----------
// Which lines are drawn when a translation exists. Supersedes showOriginal:
//   "both" = translation + original line, "original" = only the video's language, "translated" = only the translation.
export type DisplayMode = "both" | "original" | "translated";
// "auto" = Chrome's on-device Translator API when the language pair is available, else Google (free, no key)
// "browser" = on-device only · "google" = Google only · "llm" = the provider's chat model with the user's key, Google fallback
export type Translator = "auto" | "browser" | "google" | "llm";

export interface LearnSettings {
  displayMode: DisplayMode;
  hoverTranslate: boolean; // hovering a word in the subtitle shows its meaning in targetLang (or "tr" when targetLang is "none")
  hoverPause: boolean;     // the video pauses while the pointer is over the subtitle, and resumes when it leaves
  ytCaptions: boolean;     // on YouTube, load the video's own caption track automatically when one exists
  translator: Translator;
  localModel: LocalModel;  // Whisper size for provider "local"
  siteCaptions: boolean;     // on any site, offer the page's own <track>/textTracks captions as a subtitle source
}

export const LEARN_DEFAULTS: LearnSettings = {
  displayMode: "both",
  hoverTranslate: true,
  hoverPause: true,
  ytCaptions: true,
  translator: "auto",
  localModel: "base",
  siteCaptions: true
};

export const LEARN_KEYS = Object.keys(LEARN_DEFAULTS) as (keyof LearnSettings)[];

export async function getLearn(): Promise<LearnSettings> {
  const stored = await browser.storage.local.get<Partial<LearnSettings>>(LEARN_KEYS);
  return { ...LEARN_DEFAULTS, ...stored };
}

export function onLearnChanged(fn: (learn: LearnSettings) => void): void {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && LEARN_KEYS.some((k) => k in changes)) void getLearn().then(fn);
  });
}

// Saved words (hover popup "save" button); the popup lists and exports them.
export interface VocabEntry {
  word: string;
  translation: string;
  lang: string;     // language of `translation`
  context: string;  // the subtitle line the word came from
  url: string;
  time: number;     // video time in seconds
  added: number;    // Date.now()
}

export const VOCAB_KEY = "vocab";

export async function getVocab(): Promise<VocabEntry[]> {
  const stored = await browser.storage.local.get<Record<string, VocabEntry[] | undefined>>(VOCAB_KEY);
  return stored[VOCAB_KEY] ?? [];
}

export async function addVocab(entry: VocabEntry): Promise<void> {
  const list = (await getVocab()).filter((e) => !(e.word.toLowerCase() === entry.word.toLowerCase() && e.lang === entry.lang));
  list.unshift(entry);
  await browser.storage.local.set({ [VOCAB_KEY]: list.slice(0, 2000) });
}

// ---------- subtitle style: one per mode ----------
export type Mode = "live" | "file";

export const STYLE_KEYS = { live: "liveStyle", file: "fileStyle" } as const satisfies Record<Mode, string>;

export async function getStyle(mode: Mode): Promise<StyleSettings> {
  const key = STYLE_KEYS[mode];
  const stored = await browser.storage.local.get<Record<string, Partial<StyleSettings> | undefined>>(key);
  return { ...STYLE.DEFAULTS, ...stored[key] };
}

export function setStyle(mode: Mode, style: StyleSettings): Promise<void> {
  return browser.storage.local.set({ [STYLE_KEYS[mode]]: style });
}

export function onStyleChanged(mode: Mode, fn: (style: StyleSettings) => void): void {
  browser.storage.onChanged.addListener((changes, area) => {
    const change = changes[STYLE_KEYS[mode]];
    if (area === "local" && change) fn({ ...STYLE.DEFAULTS, ...(change.newValue as Partial<StyleSettings> | undefined) });
  });
}

// Versions up to 1.2 stored one style as top-level keys (fontSize, textColor, …).
// Copy it into both per-mode styles once, then remove the old keys.
export async function migrateStyles(): Promise<void> {
  const stored = await browser.storage.local.get<Record<string, unknown>>(null);
  if (stored[STYLE_KEYS.live] || stored[STYLE_KEYS.file]) return;
  const old: Partial<StyleSettings> = {};
  for (const k of STYLE.keys) if (k in stored) Object.assign(old, { [k]: stored[k] });
  if (!Object.keys(old).length) return;
  const style = { ...STYLE.DEFAULTS, ...old };
  await browser.storage.local.set({ [STYLE_KEYS.live]: style, [STYLE_KEYS.file]: style });
  await browser.storage.local.remove([...STYLE.keys, "popupMode", "styleOpen"]);
}
