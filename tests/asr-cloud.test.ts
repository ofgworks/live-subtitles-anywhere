import { afterEach, describe, expect, it, vi } from "vitest";
import { createCloudEngine } from "../lib/asr/cloud";

const pcm = new Float32Array([0, 0.5, -0.5]);
afterEach(() => vi.unstubAllGlobals());

describe("cloud Whisper", () => {
  it("sends the Groq model, 16 kHz WAV, source language and context", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ text: "Hello there." }));
    vi.stubGlobal("fetch", fetcher);
    const engine = createCloudEngine({ provider: "groq", apiKey: "test-key" }, () => "Earlier words.");
    await expect(engine.transcribe(pcm, "en-US")).resolves.toEqual({ text: "Hello there." });
    const [url, request] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(request?.headers).toEqual({ Authorization: "Bearer test-key" });
    const body = request?.body as FormData;
    expect(body.get("model")).toBe("whisper-large-v3-turbo");
    expect(body.get("language")).toBe("en");
    expect(body.get("prompt")).toBe("Earlier words.");
    const file = body.get("file") as File;
    expect([file.name, file.type]).toEqual(["audio.wav", "audio/wav"]);
    expect(new DataView(await file.arrayBuffer()).getUint32(24, true)).toBe(16_000);
  });

  it("marks a rejected key as terminal, including OpenAI requests in auto language", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    const engine = createCloudEngine({ provider: "openai", apiKey: "expired" }, () => "");
    await expect(engine.transcribe(pcm, "auto")).rejects.toMatchObject({
      status: 401, report: true, message: expect.stringContaining("API key rejected")
    });
    expect(engine.isBackingOff(Infinity)).toBe(true);
    const [url, request] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    const body = request?.body as FormData;
    expect(body.get("model")).toBe("whisper-1");
    expect(body.has("language")).toBe(false);
  });

  it("backs off 1 s then 2 s after 429, reports one error, and resets on success", async () => {
    const limited = () => new Response(null, { status: 429 });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(Response.json({ text: "Recovered." }))
      .mockResolvedValueOnce(limited());
    vi.stubGlobal("fetch", fetcher);
    let now = 0;
    const engine = createCloudEngine({ provider: "groq", apiKey: "key" }, () => "", () => now);
    await expect(engine.transcribe(pcm, "en")).rejects.toMatchObject({ status: 429, report: true });
    expect(engine.isBackingOff(999)).toBe(true);
    expect(engine.isBackingOff(now = 1000)).toBe(false);
    await expect(engine.transcribe(pcm, "en")).rejects.toMatchObject({ status: 429, report: false });
    expect(engine.isBackingOff(2999)).toBe(true);
    expect(engine.isBackingOff(now = 3000)).toBe(false);
    await expect(engine.transcribe(pcm, "en")).resolves.toEqual({ text: "Recovered." });
    await expect(engine.transcribe(pcm, "en")).rejects.toMatchObject({ status: 429, report: true });
    expect(engine.isBackingOff(3999)).toBe(true);
    expect(engine.isBackingOff(4000)).toBe(false);
  });
});
