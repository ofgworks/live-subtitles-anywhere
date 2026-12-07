import type { LiveSettings, LocalModel } from "../settings";
import { createCloudEngine, type CloudAsrEngine, type CloudProvider } from "./cloud";
import { createLocalWhisperEngine } from "./local-whisper";
import type { ChunkAsrEngine, StreamAsrEngine } from "./types";
import { createWebSpeechEngine, webSpeechSupported } from "./web-speech";

export type EngineSelection =
  | { provider: "local"; engine: ChunkAsrEngine }
  | { provider: "browser"; engine: StreamAsrEngine }
  | { provider: CloudProvider; engine: CloudAsrEngine };

export function selectAsrEngine(
  { provider, apiKey }: LiveSettings,
  model: LocalModel,
  lastText: () => string,
  onBrowserFallback: () => void
): EngineSelection {
  switch (provider) {
    case "browser":
      if (webSpeechSupported()) return { provider, engine: createWebSpeechEngine() };
      onBrowserFallback();
      break;
    case "groq":
    case "openai":
      return { provider, engine: createCloudEngine({ provider, apiKey }, lastText) };
  }
  return { provider: "local", engine: createLocalWhisperEngine(model) };
}
