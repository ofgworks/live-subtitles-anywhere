import "@fontsource-variable/space-grotesk";
import { browser } from "wxt/browser";
import { LIVE_DEFAULTS, getLearn } from "@/lib/settings";
import type { ChunkAsrEngine } from "@/lib/asr/types";
import { localizePage, message, populateLanguages, showProgress } from "../popup/ui";

const source = document.querySelector<HTMLSelectElement>("#sourceLang")!;
const target = document.querySelector<HTMLSelectElement>("#targetLang")!;
const display = document.querySelector<HTMLSelectElement>("#displayMode")!;
const settingsStatus = document.querySelector<HTMLParagraphElement>("#settingsStatus")!;
const download = document.querySelector<HTMLButtonElement>("#downloadModel")!;
const progress = document.querySelector<HTMLProgressElement>("#modelProgress")!;
const modelStatus = document.querySelector<HTMLParagraphElement>("#modelStatus")!;

populateLanguages(localizePage(), source, target);
source.value = LIVE_DEFAULTS.sourceLang;
target.value = LIVE_DEFAULTS.targetLang;

async function initializePreferences() {
  const preferences = [source, target, display];
  preferences.forEach((field) => { field.disabled = true; });
  try {
    const [languages, learn] = await Promise.all([
      browser.storage.local.get<Pick<typeof LIVE_DEFAULTS, "sourceLang" | "targetLang">>({
        sourceLang: LIVE_DEFAULTS.sourceLang, targetLang: LIVE_DEFAULTS.targetLang
      }),
      getLearn()
    ]);
    source.value = languages.sourceLang;
    target.value = languages.targetLang;
    display.value = learn.displayMode;
  } catch {
    settingsStatus.textContent = message("settingsFailed");
  } finally {
    for (const field of preferences) {
      field.disabled = false;
      field.onchange = async () => {
        try {
          await browser.storage.local.set({ [field.id]: field.value });
          settingsStatus.textContent = "";
        } catch {
          settingsStatus.textContent = message("settingsFailed");
        }
      };
    }
  }
}

download.onclick = async () => {
  download.disabled = true;
  progress.hidden = false;
  modelStatus.classList.remove("err");
  showProgress(progress);
  modelStatus.textContent = message("modelDownloading");

  let engine: ChunkAsrEngine | undefined;
  try {
    const [{ createLocalWhisperEngine }, { localModel }] = await Promise.all([
      import("@/lib/asr/local-whisper"),
      getLearn()
    ]);
    // Use the same model and cache as live capture, without starting audio capture.
    engine = createLocalWhisperEngine(localModel);
    await engine.prepare((loaded, total) => {
      const percent = showProgress(progress, total > 0 ? loaded / total : undefined);
      modelStatus.textContent = percent ? message("modelProgress", percent) : message("modelDownloading");
    });
    showProgress(progress, 1);
    modelStatus.textContent = message("modelReady");
  } catch {
    progress.hidden = true;
    modelStatus.textContent = message("modelFailed");
    modelStatus.classList.add("err");
  } finally {
    engine?.dispose();
    download.disabled = false;
  }
};

void initializePreferences();
