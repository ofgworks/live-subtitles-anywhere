import { beforeEach, describe, expect, it, vi } from "vitest";
import { translateLiveText } from "../lib/asr/live-translation";
import { LEARN_DEFAULTS, LIVE_DEFAULTS } from "../lib/settings";
import { translateTextWith } from "../lib/translate";
import { browserTranslateBatch } from "../lib/translate-browser";

vi.mock("../lib/translate", () => ({ translateTextWith: vi.fn() }));
vi.mock("../lib/translate-browser", () => ({ browserTranslateBatch: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

describe("offscreen translation routing", () => {
  it("skips translation in original mode", async () => {
    await expect(translateLiveText("Hello.", "en", LIVE_DEFAULTS, {
      ...LEARN_DEFAULTS, displayMode: "original"
    })).resolves.toBeNull();
    expect(browserTranslateBatch).not.toHaveBeenCalled();
    expect(translateTextWith).not.toHaveBeenCalled();
  });

  it.each(["auto", "browser"] as const)("uses Chrome first in %s mode and falls back when unavailable", async (translator) => {
    const learn = { ...LEARN_DEFAULTS, translator };
    vi.mocked(browserTranslateBatch).mockResolvedValueOnce(["Merhaba."]).mockRejectedValueOnce(new Error("Unavailable"));
    vi.mocked(translateTextWith).mockResolvedValue("Selam.");
    await expect(translateLiveText("Hello.", "en", LIVE_DEFAULTS, learn)).resolves.toBe("Merhaba.");
    expect(browserTranslateBatch).toHaveBeenCalledWith(["Hello."], "tr", "en");
    expect(translateTextWith).not.toHaveBeenCalled();
    await expect(translateLiveText("Hello.", "en", LIVE_DEFAULTS, learn)).resolves.toBe("Selam.");
    expect(translateTextWith).toHaveBeenCalledWith("Hello.", "tr", expect.objectContaining({ translator }));
  });

  it("passes the provider and key from the message in LLM mode", async () => {
    const settings = { ...LIVE_DEFAULTS, provider: "groq" as const, apiKey: "message-key" };
    vi.mocked(translateTextWith).mockResolvedValue("Merhaba.");
    await expect(translateLiveText("Hello.", undefined, settings, {
      ...LEARN_DEFAULTS, translator: "llm"
    })).resolves.toBe("Merhaba.");
    expect(browserTranslateBatch).not.toHaveBeenCalled();
    expect(translateTextWith).toHaveBeenCalledWith("Hello.", "tr", expect.objectContaining({
      provider: "groq", apiKey: "message-key", translator: "llm"
    }));
  });
});
