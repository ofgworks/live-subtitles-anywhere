import type { WhisperRequest, WhisperResponse } from "./local-whisper";
import { prepareWhisper } from "./whisper-pipeline";

let whisper: Awaited<ReturnType<typeof prepareWhisper>> | undefined;

function reply(response: WhisperResponse): void {
  self.postMessage(response);
}

self.addEventListener("message", async ({ data }: MessageEvent<WhisperRequest>) => {
  try {
    if (data.type === "prepare") {
      whisper = await prepareWhisper(data.model, data.ortPath, (loaded, total) => {
        reply({ type: "progress", loaded, total });
      });
      reply({ type: "prepared" });
      return;
    }
    if (!whisper) throw new Error("Whisper is still loading.");
    const lang = data.lang && data.lang !== "auto" ? data.lang.split("-")[0]!.toLowerCase() : undefined;
    const result = await whisper(data.pcm, { task: "transcribe", max_new_tokens: 64, ...(lang && { language: lang }) });
    if (Array.isArray(result)) throw new Error("Unexpected batch result from Whisper.");
    reply({ type: "transcribed", text: result.text, lang });
  } catch (error) {
    reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
});
