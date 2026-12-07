import type { LearnSettings, LiveSettings } from "../settings";
import { translateTextWith } from "../translate";
import { browserTranslateBatch } from "../translate-browser";

export async function translateLiveText(
  text: string,
  lang: string | undefined,
  settings: LiveSettings,
  learn: LearnSettings
): Promise<string | null> {
  const target = settings.targetLang;
  if (learn.displayMode === "original" || !target || target === "none") return null;

  if (learn.translator === "auto" || learn.translator === "browser") {
    try {
      const [translation] = await browserTranslateBatch([text], target, lang);
      if (translation?.trim()) return translation;
    } catch {}
  }
  try {
    return await translateTextWith(text, target, { ...settings, translator: learn.translator });
  } catch {
    return null; // the page can retry
  }
}
