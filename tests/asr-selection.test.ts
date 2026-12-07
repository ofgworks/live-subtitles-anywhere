import { describe, expect, it, vi } from "vitest";
import { selectAsrEngine } from "../lib/asr/select";
import type { LiveSettings } from "../lib/settings";
import { webSpeechSupported } from "../lib/asr/web-speech";

vi.mock("../lib/asr/web-speech", () => ({
  webSpeechSupported: vi.fn(),
  createWebSpeechEngine: () => ({ kind: "stream" })
}));

const selection = (provider: LiveSettings["provider"], fallback = vi.fn()) => selectAsrEngine(
  { provider, sourceLang: "en", targetLang: "tr", apiKey: "", showOriginal: true }, "tiny", () => "", fallback
);

describe("ASR provider selection", () => {
  it("selects keyless local Whisper with no cloud budget", () => {
    const local = selection("local");
    expect(local.provider).toBe("local");
    expect(local.engine.kind).toBe("chunk");
    expect(local.engine).not.toHaveProperty("budget");
  });

  it("selects a stream engine when Chrome speech recognition is available", () => {
    vi.mocked(webSpeechSupported).mockReturnValue(true);
    expect(selection("browser")).toMatchObject({ provider: "browser", engine: { kind: "stream" } });
  });

  it("reports browser fallback and selects local Whisper when browser speech is unavailable", () => {
    vi.mocked(webSpeechSupported).mockReturnValue(false);
    const fallback = vi.fn();
    expect(selection("browser", fallback).provider).toBe("local");
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it.each(["groq", "openai"] as const)("attaches a cloud budget to %s", (provider) => {
    const selected = selection(provider);
    expect(selected.provider).toBe(provider);
    expect(selected.engine.kind).toBe("chunk");
    expect(selected.engine).toHaveProperty("budget");
  });
});
