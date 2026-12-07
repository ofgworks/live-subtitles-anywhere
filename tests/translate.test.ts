import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { browser } from "wxt/browser";
import { translateBatch, translateText, translateTextWith, translateWord } from "../lib/translate";

vi.mock("wxt/browser", () => ({
  browser: {
    get storage() {
      return (globalThis as typeof globalThis & { chrome?: typeof browser }).chrome?.storage;
    }
  }
}));

const google = (text: string, dictionary?: unknown) => Response.json([[[text]], dictionary]);
const chat = (content: string) => Response.json({ choices: [{ message: { content } }] });

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

function query() {
  return new URL(String(fetchMock.mock.lastCall?.[0])).searchParams;
}

function selectTranslator(translator: string, provider: string, apiKey = "test-key") {
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: vi.fn(async (keys: string[]) => keys.includes("translator")
          ? { translator }
          : { provider, apiKey })
      }
    }
  });
}

function selectLlm(provider: string, apiKey?: string) {
  selectTranslator("llm", provider, apiKey);
}

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected request"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("Google translation", () => {
  it.each(["auto", "browser", "google"])("uses Google from the background in %s mode", async (mode) => {
    selectTranslator(mode, "groq");
    const create = vi.fn();
    vi.stubGlobal("Translator", { create });
    fetchMock.mockResolvedValueOnce(google("bir")).mockResolvedValueOnce(google("iki"));
    await expect(translateText("one", "tr")).resolves.toBe("bir");
    await expect(translateBatch(["two"], "tr")).resolves.toEqual(["iki"]);
    expect(create).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).hostname))
      .toEqual(["translate.googleapis.com", "translate.googleapis.com"]);
  });

  it("falls back to individual translations when the batch loses a line", async () => {
    fetchMock.mockResolvedValueOnce(google("merged"))
      .mockResolvedValueOnce(google("bir"))
      .mockResolvedValueOnce(google("iki"));
    await expect(translateBatch(["one", "two"], "tr")).resolves.toEqual(["bir", "iki"]);
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("q")))
      .toEqual(["one\ntwo", "one", "two"]);
  });

  it("preserves internal line breaks, blank lines and empty cues", async () => {
    fetchMock.mockResolvedValueOnce(google("bir\niki\nüç"));
    await expect(translateBatch(["one\n\ntwo", "", "three"], "tr")).resolves
      .toEqual(["bir\n\niki", "", "üç"]);
    expect(query().get("q")).toBe("one\ntwo\nthree");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("bounds encoded requests including when a single cue exceeds the limit", async () => {
    const texts = ["ş".repeat(1000), "مرحبا".repeat(160), "🙂".repeat(400), "one\n two"];
    fetchMock.mockImplementation(async (input) => {
      const text = new URL(String(input)).searchParams.get("q")!;
      return google(text.trim());
    });
    const translated = await translateBatch(texts, "en");
    expect(translated).toEqual(texts);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(3);
    for (const [input] of fetchMock.mock.calls) expect(String(input).length).toBeLessThanOrEqual(4500);
  });

  it("returns empty strings on batch failure and reports single-text failure", async () => {
    await expect(translateBatch([" one\n ", "two"], "tr")).resolves.toEqual(["", ""]);
    await expect(translateText("one", "tr")).rejects.toThrow("Unexpected request");
  });

  it("distinguishes a failed cue from an unchanged translation in the same batch", async () => {
    fetchMock.mockResolvedValueOnce(google("merged"))
      .mockResolvedValueOnce(google("Paris"))
      .mockResolvedValueOnce(google("bir"))
      .mockResolvedValueOnce(google(" "))
      .mockResolvedValueOnce(google("üç"));
    await expect(translateBatch(["Paris", "one\ntwo", "three", " \n "], "tr"))
      .resolves.toEqual(["Paris", "", "üç", " \n "]);
  });

  it("uses auto detection, dictionary alternatives and the word cache", async () => {
    fetchMock.mockResolvedValueOnce(google("banka", [
      ["noun", ["banka", "kıyı", " KIYI ", "sahil", "bank"]],
      ["verb", ["güvenmek", "yatırmak", "biriktirmek"]]
    ]));
    const expected = { translation: "banka", alts: ["kıyı", "sahil", "bank", "güvenmek", "yatırmak"] };
    await expect(translateWord("bank", "By the river", "tr")).resolves.toEqual(expected);
    expect(query().get("sl")).toBe("auto");
    expect(query().getAll("dt")).toEqual(["t", "bd"]);
    await expect(translateWord("bank", "At the office", "tr")).resolves.toEqual(expected);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("evicts the least recently used word and retries failed lookups", async () => {
    vi.resetModules();
    const { translateWord } = await import("../lib/translate");
    fetchMock.mockRejectedValueOnce(new Error("offline")).mockImplementation(async () => google("translated"));
    const word = (i: number) => translateWord("word" + i, "", "en");
    await expect(word(0)).rejects.toThrow("offline");
    for (let i = 0; i < 500; i++) await word(i);
    await word(0);
    await word(500);
    expect(fetchMock).toHaveBeenCalledTimes(502);
    await word(0);
    expect(fetchMock).toHaveBeenCalledTimes(502);
    await word(1);
    expect(fetchMock).toHaveBeenCalledTimes(503);
  });
});

describe("chat translation", () => {
  it.each([
    ["groq", "https://api.groq.com/openai/v1/chat/completions", "openai/gpt-oss-20b"],
    ["openai", "https://api.openai.com/v1/chat/completions", "gpt-6-luna"]
  ])("sends an ordered JSON batch to %s", async (provider, url, model) => {
    selectLlm(provider);
    fetchMock.mockResolvedValueOnce(chat('["bir\\niki","üç"]'));
    await expect(translateBatch(["one\ntwo", "three"], "tr")).resolves.toEqual(["bir\niki", "üç"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0]!;
    expect(input).toBe(url);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-key");
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe(model);
    expect(body.messages[0].content).toContain("JSON array");
    expect(body.messages[1].content).toContain(JSON.stringify(["one\ntwo", "three"]));
  });

  it.each([
    ["429", () => new Response(null, { status: 429 })],
    ["invalid JSON", () => chat("plain text")],
    ["wrong number of cues", () => chat('["merged"]')],
    ["lost line break", () => chat('["bir iki","üç"]')]
  ])("falls back to Google after %s", async (_reason, response) => {
    vi.resetModules();
    const { translateBatch } = await import("../lib/translate");
    selectLlm("groq");
    fetchMock.mockResolvedValueOnce(response()).mockResolvedValueOnce(google("bir\niki\nüç"));
    await expect(translateBatch(["one\ntwo", "three"], "tr")).resolves.toEqual(["bir\niki", "üç"]);
    expect(query().get("q")).toBe("one\ntwo\nthree");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([["groq", " "], ["local", "unused-key"], ["browser", "unused-key"]])(
    "uses Google when %s has no usable chat settings", async (provider, apiKey) => {
      selectLlm(provider, apiKey);
      fetchMock.mockResolvedValueOnce(google("bir"));
      await expect(translateText("one", "tr")).resolves.toBe("bir");
      expect(query().get("q")).toBe("one");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("uses chat translation for individual live subtitles", async () => {
    selectLlm("openai");
    fetchMock.mockResolvedValueOnce(chat('["bir"]'));
    await expect(translateText("one", "tr")).resolves.toBe("bir");
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "https://api.openai.com/v1/chat/completions", expect.objectContaining({ method: "POST" })
    );
  });

  it("uses the supplied offscreen settings without extension storage", async () => {
    vi.stubGlobal("chrome", undefined);
    fetchMock.mockResolvedValueOnce(chat('["bir"]'));
    await expect(translateTextWith("one", "tr", { translator: "llm", provider: "openai", apiKey: " test-key " }))
      .resolves.toBe("bir");
    const [url, init] = fetchMock.mock.lastCall!;
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-key");
  });

  it("honors explicit Google mode even when storage selects chat", async () => {
    selectLlm("openai");
    fetchMock.mockResolvedValueOnce(google("bir"));
    await expect(translateTextWith("one", "tr", { translator: "google", provider: "openai", apiKey: "test-key" }))
      .resolves.toBe("bir");
    expect(query().get("q")).toBe("one");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends subsequent subtitles directly to Google during a chat rate-limit cooldown", async () => {
    vi.resetModules();
    const { translateText } = await import("../lib/translate");
    selectLlm("groq");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(google("bir"))
      .mockResolvedValueOnce(google("iki"));
    await expect(translateText("one", "tr")).resolves.toBe("bir");
    await expect(translateText("two", "tr")).resolves.toBe("iki");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(query().get("q")).toBe("two");
  });
});
