// https://developer.chrome.com/docs/ai/translator-api
// https://developer.chrome.com/docs/ai/language-detection
// Content scripts use the embedding document's permissions policy. Cross-origin frames need
// delegation for translator and, for source detection, language-detector. Offscreen extension
// documents can use installed models when available but cannot receive a direct user gesture.
// create() requires transient user activation for downloadable/downloading models. Chrome may also
// report an installed pair as downloadable until an origin initializes it. Use a popup click to
// prepare packs. The background service worker handles fallback separately.

export type BrowserAvailability = "available" | "downloadable" | "downloading" | "unavailable";

interface LanguagePair {
  sourceLanguage: string;
  targetLanguage: string;
}

interface DeviceTranslator {
  translate(text: string): Promise<string>;
}

interface DeviceLanguageDetector {
  detect(text: string): Promise<{ detectedLanguage: string }[]>;
}

const builtIn = globalThis as typeof globalThis & {
  Translator?: {
    availability(pair: LanguagePair): Promise<BrowserAvailability>;
    create(options: LanguagePair & { monitor?: (monitor: EventTarget) => void }): Promise<DeviceTranslator>;
  };
  LanguageDetector?: {
    availability(): Promise<BrowserAvailability>;
    create(): Promise<DeviceLanguageDetector>;
  };
};

const translators = new Map<string, Promise<DeviceTranslator>>();
let detector: Promise<DeviceLanguageDetector> | undefined;

function getTranslatorApi() {
  if (!builtIn.Translator) throw new Error("On-device translation is unavailable");
  return builtIn.Translator;
}

function languageCode(language: string): string {
  const code = Intl.getCanonicalLocales(language.trim())[0];
  if (!code || code === "none" || code === "auto" || code === "und") throw new Error("Invalid translation language");
  return code;
}

function sourceCode(source?: string): string | undefined {
  const code = source?.trim();
  return code && code.toLowerCase() !== "auto" ? languageCode(code) : undefined;
}

function translatorKey({ sourceLanguage, targetLanguage }: LanguagePair): string {
  return `${sourceLanguage}:${targetLanguage}`;
}

export async function browserTranslateAvailability(target: string, source?: string): Promise<BrowserAvailability> {
  try {
    const api = getTranslatorApi();
    const targetLanguage = languageCode(target);
    const sourceLanguage = sourceCode(source);
    // With automatic detection the pair is unknown until there is text to inspect.
    if (!sourceLanguage) return await builtIn.LanguageDetector?.availability() ?? "unavailable";
    if (sourceLanguage === targetLanguage) return "available";
    return await api.availability({ sourceLanguage, targetLanguage });
  } catch {
    return "unavailable";
  }
}

async function detectLanguage(text: string): Promise<string> {
  const api = builtIn.LanguageDetector;
  if (!api) throw new Error("On-device language detection is unavailable");
  detector ??= api.create().catch((error) => {
    detector = undefined;
    throw error;
  });
  const [best] = await (await detector).detect(text);
  if (!best || best.detectedLanguage === "und") throw new Error("Could not detect the subtitle language");
  return languageCode(best.detectedLanguage);
}

function getTranslator(pair: LanguagePair, onProgress?: (fraction: number) => void): Promise<DeviceTranslator> {
  const api = getTranslatorApi();
  const key = translatorKey(pair);
  const cached = translators.get(key);
  if (cached) return cached;

  const pending = api.create({
    ...pair,
    monitor: onProgress && ((monitor) => {
      monitor.addEventListener("downloadprogress", (event) => {
        const { loaded } = event as ProgressEvent;
        if (Number.isFinite(loaded)) onProgress(Math.max(0, Math.min(1, loaded)));
      });
    })
  }).catch((error) => {
    translators.delete(key);
    throw error;
  });
  translators.set(key, pending);
  return pending;
}

// Errors tell callers to use the background's translate-batch / word-translate fallback.
export async function browserTranslateBatch(texts: string[], target: string, source?: string): Promise<string[]> {
  getTranslatorApi();
  const targetLanguage = languageCode(target);
  const sample = texts.join("\n").trim();
  if (!sample) return texts.slice();
  const sourceLanguage = sourceCode(source) ?? await detectLanguage(sample);
  if (sourceLanguage === targetLanguage) return texts.slice();

  const translator = await getTranslator({ sourceLanguage, targetLanguage });
  return Promise.all(texts.map(async (text) => {
    const parts = text.split(/(\r\n|\r|\n)/u);
    const translated = await Promise.all(parts.map(async (part) => {
      if (!part.trim()) return part;
      const value = (await translator.translate(part.trim())).trim();
      if (!value) throw new Error("Empty on-device translation");
      return part.replace(/\S(?:[\s\S]*\S)?/u, () => value);
    }));
    return translated.join("");
  }));
}

// Call directly from a popup click so asynchronous work does not outlast user activation.
export async function browserDownloadPack(target: string, source: string, onProgress?: (fraction: number) => void): Promise<void> {
  const sourceLanguage = sourceCode(source);
  if (!sourceLanguage) throw new Error("Select a source language to download a translation pack");
  const targetLanguage = languageCode(target);
  if (sourceLanguage !== targetLanguage) {
    let progress = -1;
    await getTranslator({ sourceLanguage, targetLanguage }, onProgress && ((fraction) => {
      if (fraction <= progress) return;
      progress = fraction;
      onProgress(fraction);
    }));
    if (progress === 1) return;
  }
  onProgress?.(1);
}
