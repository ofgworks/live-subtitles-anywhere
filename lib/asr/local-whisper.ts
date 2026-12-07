import { browser } from "wxt/browser";
import type { LocalModel } from "../settings";
import type { AsrResult, ChunkAsrEngine } from "./types";

export type WhisperRequest =
  | { type: "prepare"; model: LocalModel; ortPath: string }
  | { type: "transcribe"; pcm: Float32Array; lang: string };

export type WhisperResponse =
  | { type: "progress"; loaded: number; total: number }
  | { type: "prepared" }
  | ({ type: "transcribed" } & AsrResult)
  | { type: "error"; message: string };

type Success = Extract<WhisperResponse, { type: "prepared" | "transcribed" }>;
type Pending = { resolve: (response: Success) => void; reject: (error: Error) => void };

export function createLocalWhisperEngine(model: LocalModel): ChunkAsrEngine {
  let worker: Worker | undefined;
  let pending: Pending | undefined;
  let prepared: Promise<void> | undefined;

  function close(error: Error): void {
    worker?.terminate();
    worker = undefined;
    pending?.reject(error);
    pending = undefined;
  }

  function request(message: WhisperRequest): Promise<Success> {
    if (!worker) return Promise.reject(new Error("The Whisper worker is unavailable."));
    if (pending) return Promise.reject(new Error("Whisper is busy."));
    return new Promise((resolve, reject) => {
      worker!.postMessage(message);
      pending = { resolve, reject };
    });
  }

  return {
    kind: "chunk",
    prepare(onProgress) {
      if (prepared) return prepared;
      worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<WhisperResponse>) => {
        if (data.type === "progress") {
          onProgress?.(data.loaded, data.total);
          return;
        }
        const operation = pending;
        pending = undefined;
        if (data.type === "error") operation?.reject(new Error(data.message));
        else operation?.resolve(data);
      };
      worker.onerror = (error) => close(new Error(error.message || "The Whisper worker could not start."));
      worker.onmessageerror = () => close(new Error("The Whisper worker sent an invalid response."));
      const ortPath = new URL("ort/", browser.runtime.getURL("/offscreen.html")).href;
      prepared = request({ type: "prepare", model, ortPath }).then(() => {});
      return prepared;
    },
    async transcribe(pcm, lang, signal) {
      signal?.throwIfAborted();
      if (!prepared) throw new Error("Whisper is still loading.");
      await prepared;
      signal?.throwIfAborted();
      const result = await request({ type: "transcribe", pcm, lang });
      signal?.throwIfAborted();
      if (result.type !== "transcribed") throw new Error("Unexpected result from Whisper.");
      return { text: result.text, lang: result.lang };
    },
    dispose() {
      close(new DOMException("Whisper was stopped.", "AbortError"));
    }
  };
}
