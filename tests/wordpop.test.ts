import { afterEach, describe, expect, it, vi } from "vitest";
import { sendToBackground } from "../lib/messages";
import { CaptionRetry, captionLines, createNativeCaptions, retryDelay, showsTranslation, translateCaptions } from "../lib/overlay";
import { DEFAULTS, dragPosition } from "../lib/style";
import { browserTranslateBatch } from "../lib/translate-browser";
import { videoPriority, visibleVideoArea } from "../lib/video";
import { bubblePosition, hoverPauseAction, wordLanguages, wordParts } from "../lib/wordpop";

vi.mock("../lib/translate-browser", () => ({ browserTranslateBatch: vi.fn() }));
vi.mock("../lib/messages", () => ({ sendToBackground: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("caption display", () => {
  it("selects original, translated and paired lines, and identifies the translation", () => {
    expect(captionLines("Hello", "Merhaba", "both", "tr")).toEqual({
      main: "Merhaba", original: "Hello", mainIsTranslation: true
    });
    expect(captionLines("Hello", "Merhaba", "original", "tr")).toEqual({
      main: "Hello", original: null, mainIsTranslation: false
    });
    expect(captionLines("Hello", "Merhaba", "translated", "tr")).toEqual({
      main: "Merhaba", original: null, mainIsTranslation: true
    });
  });

  it("shows the source while a translation is missing, empty, identical or disabled", () => {
    const original = { main: "Hello", original: null, mainIsTranslation: false };
    expect(captionLines("Hello", undefined, "translated", "tr")).toEqual(original);
    expect(captionLines("Hello", "  ", "translated", "tr")).toEqual(original);
    expect(captionLines("Hello", "Hello", "both", "tr")).toEqual(original);
    for (const mode of ["both", "original", "translated"] as const) {
      expect(captionLines("Hello", "Merhaba", mode, "none")).toEqual(original);
      expect(showsTranslation(mode, "none")).toBe(false);
      expect(showsTranslation(mode, "tr")).toBe(mode !== "original");
    }
  });

  it("creates a finite native fullscreen cue and disables the track on exit", () => {
    vi.stubGlobal("VTTCue", class {
      constructor(public startTime: number, public endTime: number, public text: string) {
        if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) throw new TypeError("Non-finite cue time");
      }
    });
    vi.stubGlobal("CSSStyleSheet", class { replaceSync = vi.fn(); });
    const track = { mode: "disabled", addCue: vi.fn(), removeCue: vi.fn() };
    const root = { adoptedStyleSheets: [] };
    const video = { addTextTrack: () => track, getRootNode: () => root } as unknown as HTMLVideoElement;
    const captions = createNativeCaptions("file");

    captions.set(video, [captionLines("Hello", undefined, "original", "none")], "", DEFAULTS);
    expect(track.mode).toBe("showing");
    const [cue] = track.addCue.mock.calls[0]!;
    expect(cue).toMatchObject({ startTime: 0, text: "<c.live-subs-main>Hello</c>" });
    expect(cue.endTime).toBeGreaterThan(cue.startTime);
    captions.clear();
    expect(track.removeCue).toHaveBeenCalledWith(cue);
    expect(track.mode).toBe("disabled");
  });
});

describe("caption translation", () => {
  it("uses the selected device translator and preserves the source hint", async () => {
    vi.mocked(browserTranslateBatch).mockResolvedValue(["Merhaba"]);
    await expect(translateCaptions(["Hello"], "tr", "auto", "en")).resolves.toEqual(["Merhaba"]);
    expect(browserTranslateBatch).toHaveBeenCalledWith(["Hello"], "tr", "en");
    expect(sendToBackground).not.toHaveBeenCalled();
  });

  it("falls back for missing device results and keeps the cue order", async () => {
    vi.mocked(browserTranslateBatch).mockResolvedValue(["Bir", "", "Üç"]);
    vi.mocked(sendToBackground).mockResolvedValue({ texts: ["İki"] });
    await expect(translateCaptions(["One", "Two", "Three"], "tr", "browser", "auto")).resolves.toEqual(["Bir", "İki", "Üç"]);
    expect(browserTranslateBatch).toHaveBeenCalledWith(["One", "Two", "Three"], "tr", undefined);
    expect(sendToBackground).toHaveBeenCalledWith({ type: "translate-batch", lang: "tr", texts: ["Two"] });
  });

  it("falls back after device failure and leaves failed server results uncached", async () => {
    vi.mocked(browserTranslateBatch).mockRejectedValue(new Error("Device unavailable"));
    vi.mocked(sendToBackground).mockRejectedValue(new Error("Disconnected"));
    await expect(translateCaptions(["Hello"], "tr", "auto")).resolves.toEqual([undefined]);
    expect(sendToBackground).toHaveBeenCalledOnce();
  });

  it("uses only background translation when Google or LLM is selected", async () => {
    vi.mocked(sendToBackground).mockResolvedValue({ texts: ["Merhaba"] });
    for (const provider of ["google", "llm"] as const) {
      await expect(translateCaptions(["Hello"], "tr", provider)).resolves.toEqual(["Merhaba"]);
    }
    expect(browserTranslateBatch).not.toHaveBeenCalled();
  });

  it("passes a stalled device request to background after a bounded wait", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(browserTranslateBatch).mockReturnValue(new Promise(() => {}));
      vi.mocked(sendToBackground).mockResolvedValue({ texts: ["Merhaba"] });
      const translation = translateCaptions(["Hello"], "tr", "auto");
      await vi.advanceTimersByTimeAsync(2500);
      await expect(translation).resolves.toEqual(["Merhaba"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a stalled background batch eligible for retry", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(sendToBackground).mockReturnValue(new Promise(() => {}));
      const translation = translateCaptions(["Hello"], "tr", "google");
      await vi.advanceTimersByTimeAsync(12_000);
      await expect(translation).resolves.toEqual([undefined]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("backs off independently per cue and clears the delay after a success", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    const retry = new CaptionRetry<number>();
    expect(retry.ready(1, 0)).toBe(true);
    retry.record(1, false, 50);
    expect(retry.ready(2, 60)).toBe(true);
    expect(retry.ready(1, 1049)).toBe(false);
    expect(retry.ready(1, 1050)).toBe(true);
    retry.record(1, false, 1050);
    expect(retry.ready(1, 2000)).toBe(false);
    retry.record(1, true, 3050);
    expect(retry.ready(1, 3050)).toBe(true);
  });
});

describe("word hover and placement", () => {
  it.each([
    ["İstanbul’da ışık var.", ["İstanbul’da", "ışık", "var"]],
    ["مرحبًا، كيف حالك؟", ["مرحبًا", "كيف", "حالك"]],
    ["2026 – سلم", ["2026", "سلم"]]
  ])("keeps punctuation, whitespace and RTL text for %s", (text, expected) => {
    const parts = [...wordParts(text)];
    expect(parts.map(([part]) => part).join("")).toBe(text);
    expect(parts.filter(([, isWord]) => isWord).map(([part]) => part)).toEqual(expected);
  });

  it("translates original and translated words in opposite directions", () => {
    expect(wordLanguages(false, "tr", "ar")).toEqual({ source: "ar", target: "tr" });
    expect(wordLanguages(true, "tr", "ar")).toEqual({ source: "tr", target: "ar" });
    expect(wordLanguages(true, "tr", "auto")).toEqual({ source: "tr", target: "en" });
    expect(wordLanguages(false, "none", "en", true)).toEqual({ source: undefined, target: "tr" });
  });

  it("pauses only running videos and resumes only an overlay-owned pause", () => {
    const active = { paused: false, ended: false, isConnected: true };
    const paused = { ...active, paused: true };
    expect(hoverPauseAction(true, true, active, false)).toBe("pause");
    expect(hoverPauseAction(true, false, active, false)).toBeNull();
    expect(hoverPauseAction(true, true, paused, false)).toBeNull();
    expect(hoverPauseAction(false, true, paused, false)).toBeNull();
    expect(hoverPauseAction(false, true, paused, true)).toBe("resume");
    expect(hoverPauseAction(true, false, paused, true)).toBe("resume");
    expect(hoverPauseAction(false, true, { ...paused, isConnected: false }, true)).toBeNull();
    expect(hoverPauseAction(false, true, { ...paused, ended: true }, true)).toBeNull();
  });

  it("keeps a bubble within both sides of the screen and clamps an oversized vertical placement", () => {
    expect(bubblePosition({ left: 0, width: 10 }, { top: 0, bottom: 25 }, 100, 70, 300, 200)).toEqual({ left: 4, top: 25 });
    expect(bubblePosition({ left: 295, width: 10 }, { top: 180, bottom: 200 }, 100, 70, 300, 200)).toEqual({ left: 196, top: 110 });
    expect(bubblePosition({ left: 145, width: 10 }, { top: 80, bottom: 120 }, 100, 192, 300, 200)).toEqual({ left: 100, top: 4 });
  });

  it("moves captions by a percentage and keeps them inside the popup slider range", () => {
    expect(dragPosition(10, -40, 400)).toBe(20);
    expect(dragPosition(10, -80, 800)).toBe(20);
    expect(dragPosition(10, 1000, 400)).toBe(0);
    expect(dragPosition(10, -1000, 400)).toBe(85);
    expect(dragPosition(10, 40, 0)).toBe(10);
  });

  it("ranks visible playback over thumbnails and excludes offscreen geometry", () => {
    const area = visibleVideoArea({ left: -20, top: 50, right: 200, bottom: 180 }, 640, 120);
    expect(area).toBe(14_000);
    expect(visibleVideoArea({ left: 900, top: 50, right: 1000, bottom: 100 }, 640, 120)).toBe(0);
    expect(videoPriority(area, true, true)).toBeGreaterThan(videoPriority(area, false, false));
    expect(videoPriority(area, false, false)).toBeGreaterThan(videoPriority(3000, true, true));
  });
});
