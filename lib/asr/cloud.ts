import { PROVIDER_BUDGETS, RateBudget } from "../budget";
import type { LiveSettings } from "../settings";
import { encodeWav } from "../wav";
import type { ChunkAsrEngine } from "./types";

const TRANSCRIPTION_TIMEOUT_MS = 15_000;

export type CloudProvider = keyof typeof PROVIDER_BUDGETS;
export type CloudSettings = Pick<LiveSettings, "apiKey"> & { provider: CloudProvider };

export class CloudAsrError extends Error {
  constructor(message: string, readonly status: number, readonly report: boolean) {
    super(message);
  }
}

export interface CloudAsrEngine extends ChunkAsrEngine {
  readonly budget: RateBudget;
  isBackingOff(now: number): boolean;
}

export function createCloudEngine(
  { provider, apiKey }: CloudSettings,
  lastText: () => string,
  now = () => performance.now()
): CloudAsrEngine {
  const openai = provider === "openai";
  const url = openai
    ? "https://api.openai.com/v1/audio/transcriptions"
    : "https://api.groq.com/openai/v1/audio/transcriptions";
  const model = openai ? "whisper-1" : "whisper-large-v3-turbo";
  const budget = new RateBudget(PROVIDER_BUDGETS[provider], now());
  let backoffMs = 0, backoffUntil = 0, errorShown = false;
  let keyRejected = false;

  function fail(message: string, status: number): never {
    if (status === 401) keyRejected = true;
    if (status === 429 || status >= 500 || status === 0) {
      backoffMs = Math.min(15_000, backoffMs ? backoffMs * 2 : 1000);
      backoffUntil = now() + backoffMs;
    }
    const report = !errorShown || status === 401;
    errorShown = true;
    throw new CloudAsrError(message, status, report);
  }

  return {
    kind: "chunk",
    budget,
    isBackingOff(time) { return keyRejected || time < backoffUntil; },
    async prepare() {},
    dispose() {},
    async transcribe(pcm, lang, signal) {
      signal?.throwIfAborted();
      const body = new FormData();
      body.append("file", new Blob([encodeWav(pcm)], { type: "audio/wav" }), "audio.wav");
      body.append("model", model);
      body.append("response_format", "json");
      body.append("temperature", "0");
      if (lang && lang !== "auto") body.append("language", lang.split("-")[0]!);
      const context = lastText();
      if (context) body.append("prompt", context.slice(-200));

      const timeout = AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { Authorization: "Bearer " + apiKey },
          body,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        });
      } catch {
        signal?.throwIfAborted();
        fail("Can't reach the speech service — check your connection.", 0);
      }
      signal?.throwIfAborted();
      if (res.status === 401) fail("API key rejected — check it in the extension popup.", 401);
      if (res.status === 429) fail("Rate limit reached — slowing down for a moment.", 429);
      if (!res.ok) {
        let detail = "";
        try { detail = ((await res.json()) as { error?: { message?: string } }).error?.message || ""; } catch {}
        signal?.throwIfAborted();
        fail(`Transcription failed (${res.status}) ${detail}`, res.status);
      }
      const { text } = await res.json() as { text?: unknown };
      signal?.throwIfAborted();
      if (typeof text !== "string") fail("Unexpected transcription response.", res.status);
      if (now() >= backoffUntil) {
        backoffMs = 0;
        errorShown = false;
      }
      return { text };
    }
  };
}
