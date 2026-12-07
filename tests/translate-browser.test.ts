import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as BrowserTranslation from "../lib/translate-browser";

let api: typeof BrowserTranslation;

beforeEach(async () => {
  vi.resetModules();
  api = await import("../lib/translate-browser");
});

afterEach(() => vi.unstubAllGlobals());

function mockTranslator() {
  const availability = vi.fn(async () => "available");
  const translate = vi.fn(async (text: string) => `TR ${text}`);
  const create = vi.fn(async () => ({ translate }));
  vi.stubGlobal("Translator", { availability, create });
  return { availability, create, translate };
}

describe("on-device translation", () => {
  it("checks availability and caches an in-flight translator by canonical language pair", async () => {
    const { availability, create } = mockTranslator();
    const pair = { sourceLanguage: "en", targetLanguage: "tr" };
    await expect(api.browserTranslateAvailability("TR", "en")).resolves.toBe("available");
    expect(availability).toHaveBeenCalledExactlyOnceWith(pair);
    await expect(Promise.all([
      api.browserTranslateBatch(["one", " two\r\n\r\nthree ", ""], "tr", "EN"),
      api.browserTranslateBatch(["four"], "TR", "en")
    ])).resolves.toEqual([["TR one", " TR two\r\n\r\nTR three ", ""], ["TR four"]]);
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(pair));
    await api.browserTranslateBatch(["one"], "es", "en");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("determines the source from the text and reuses the detector", async () => {
    const { create } = mockTranslator();
    const detect = vi.fn(async () => [{ detectedLanguage: "ar", confidence: 0.99 }]);
    const createDetector = vi.fn(async () => ({ detect }));
    vi.stubGlobal("LanguageDetector", { availability: async () => "available", create: createDetector });
    await expect(api.browserTranslateAvailability("tr")).resolves.toBe("available");
    await expect(api.browserTranslateBatch(["أهلاً", "وسهلاً"], "tr")).resolves.toEqual(["TR أهلاً", "TR وسهلاً"]);
    await expect(api.browserTranslateBatch(["مرحبا"], "tr", "auto")).resolves.toEqual(["TR مرحبا"]);
    expect(detect).toHaveBeenNthCalledWith(1, "أهلاً\nوسهلاً");
    expect(createDetector).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceLanguage: "ar" }));
  });

  it("reports download progress and reuses the prepared translator", async () => {
    const translate = vi.fn(async () => "merhaba");
    const create = vi.fn(async ({ monitor }: { monitor: (target: EventTarget) => void }) => {
      const target = new EventTarget();
      monitor(target);
      target.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: 0.4 }));
      target.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: 1 }));
      return { translate };
    });
    const progress = vi.fn();
    vi.stubGlobal("Translator", { create });
    await api.browserDownloadPack("tr", "en", progress);
    expect(progress.mock.calls).toEqual([[0.4], [1]]);
    await expect(api.browserTranslateBatch(["hello"], "tr", "en")).resolves.toEqual(["merhaba"]);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("allows a new attempt after create fails", async () => {
    const { create } = mockTranslator();
    create.mockRejectedValueOnce(new DOMException("Requires user activation", "NotAllowedError"));
    await expect(api.browserTranslateBatch(["one"], "tr", "en")).rejects.toHaveProperty("name", "NotAllowedError");
    await expect(api.browserTranslateBatch(["one"], "tr", "en")).resolves.toEqual(["TR one"]);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("reports unavailable and throws when the Translator global is absent", async () => {
    vi.stubGlobal("Translator", undefined);
    await expect(api.browserTranslateAvailability("tr", "en")).resolves.toBe("unavailable");
    await expect(api.browserTranslateBatch(["one"], "tr", "en")).rejects.toThrow("unavailable");
    await expect(api.browserDownloadPack("tr", "en")).rejects.toThrow("unavailable");
  });

  it("reports an unknown detected source as a fallback error", async () => {
    const { create } = mockTranslator();
    vi.stubGlobal("LanguageDetector", { create: async () => ({ detect: async () => [{ detectedLanguage: "und" }] }) });
    await expect(api.browserTranslateBatch(["1"], "tr")).rejects.toThrow("Could not detect");
    expect(create).not.toHaveBeenCalled();
  });
});
