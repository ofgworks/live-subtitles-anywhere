import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWebSpeechEngine, toBcp47, webSpeechSupported } from "../lib/asr/web-speech";

class FakeRec {
  static instances: FakeRec[] = [];
  static availableStatus = "available";
  static installResult = true;
  static availableCalls: unknown[] = [];
  static installCalls: unknown[] = [];
  static available = vi.fn(async (o: unknown) => { FakeRec.availableCalls.push(o); return FakeRec.availableStatus; });
  static install = vi.fn(async (o: unknown) => { FakeRec.installCalls.push(o); return FakeRec.installResult; });
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  private _pl = false;
  get processLocally() { return this._pl; }
  set processLocally(v: boolean) { this._pl = v; }
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  onstart: (() => void) | null = null;
  startedWith: unknown[] = [];
  stopped = false;
  constructor() { FakeRec.instances.push(this); }
  start(track?: unknown) { this.startedWith.push(track); }
  stop() { this.stopped = true; }
  abort() { this.stopped = true; }
  emit(results: [string, boolean][], resultIndex = 0) {
    const list = results.map(([t, f]) => Object.assign([{ transcript: t }], { isFinal: f }));
    this.onresult?.({ resultIndex, results: list });
  }
}

function inst(i: number): FakeRec {
  const r = FakeRec.instances[i];
  if (!r) throw new Error(`no recognizer ${i}`);
  return r;
}

const track = { kind: "audio", readyState: "live" } as unknown as MediaStreamTrack;
const g = globalThis as Record<string, unknown>;

function reset() {
  FakeRec.instances = [];
  FakeRec.availableStatus = "available";
  FakeRec.installResult = true;
  FakeRec.availableCalls = [];
  FakeRec.installCalls = [];
  g.SpeechRecognition = FakeRec;
  delete g.webkitSpeechRecognition;
}

beforeEach(() => { vi.useFakeTimers(); reset(); });
afterEach(() => { vi.useRealTimers(); delete g.SpeechRecognition; });

describe("toBcp47", () => {
  it("maps short codes and keeps full tags", () => {
    expect(toBcp47("en")).toBe("en-US");
    expect(toBcp47("tr")).toBe("tr-TR");
    expect(toBcp47("ar")).toBe("ar-SA");
    expect(toBcp47("auto")).toBe("en-US");
    expect(toBcp47("pt-PT")).toBe("pt-PT");
  });
});

describe("webSpeechSupported", () => {
  it("is false without the API", () => {
    delete g.SpeechRecognition;
    expect(webSpeechSupported()).toBe(false);
  });
  it("is false for an old Chrome without available()/install()", () => {
    class Old { processLocally = false; }
    g.SpeechRecognition = Old;
    expect(webSpeechSupported()).toBe(false);
  });
  it("is true with on-device support", () => {
    expect(webSpeechSupported()).toBe(true);
  });
});

describe("prepare", () => {
  it("returns without install when the pack is available", async () => {
    await createWebSpeechEngine().prepare("en");
    expect(FakeRec.installCalls).toHaveLength(0);
    expect(FakeRec.availableCalls[0]).toEqual({ langs: ["en-US"], processLocally: true });
  });
  it("installs a downloadable pack", async () => {
    FakeRec.availableStatus = "downloadable";
    const progress = vi.fn();
    await createWebSpeechEngine().prepare("tr", progress);
    expect(FakeRec.installCalls[0]).toEqual({ langs: ["tr-TR"], processLocally: true });
    expect(progress).toHaveBeenCalled();
  });
  it("throws when unsupported or install fails", async () => {
    FakeRec.availableStatus = "unavailable";
    await expect(createWebSpeechEngine().prepare("en")).rejects.toThrow(/does not support/);
    FakeRec.availableStatus = "downloadable";
    FakeRec.installResult = false;
    await expect(createWebSpeechEngine().prepare("en")).rejects.toThrow(/could not be installed/);
  });
});

describe("start", () => {
  it("configures the recognizer and streams segments", () => {
    const eng = createWebSpeechEngine();
    const onText = vi.fn();
    void eng.start(track, "ar", onText);
    const r = inst(0);
    expect(r.lang).toBe("ar-SA");
    expect(r.continuous).toBe(true);
    expect(r.interimResults).toBe(true);
    expect(r.processLocally).toBe(true);
    expect(r.startedWith[0]).toBe(track);
    r.emit([["hel", false]]);
    r.emit([["hello world", true]]);
    r.emit([["hello world", true], ["next", false]], 1);
    expect(onText.mock.calls).toEqual([
      [0, "hel", false],
      [0, "hello world", true],
      [1, "next", false]
    ]);
    eng.stop();
  });

  it("restarts after end with growing delay and continues segment numbers", () => {
    const eng = createWebSpeechEngine();
    const onText = vi.fn();
    void eng.start(track, "en", onText);
    inst(0).emit([["a", true], ["b", true]]);
    inst(0).onend?.();
    expect(FakeRec.instances).toHaveLength(1);
    vi.advanceTimersByTime(500);
    expect(FakeRec.instances).toHaveLength(2);
    inst(1).emit([["c", true]]);
    expect(onText).toHaveBeenLastCalledWith(2, "c", true);
    // no result in the next session: delay doubles (failures reset on result, then 500 -> 1000)
    inst(1).onend?.();
    vi.advanceTimersByTime(500);
    expect(FakeRec.instances).toHaveLength(3);
    inst(2).onend?.();
    vi.advanceTimersByTime(999);
    expect(FakeRec.instances).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(FakeRec.instances).toHaveLength(4);
    eng.stop();
  });

  it("limits restarts to 5 per minute", () => {
    const eng = createWebSpeechEngine();
    void eng.start(track, "en", vi.fn());
    for (let i = 0; i < 5; i++) {
      inst(i).onend?.();
      vi.advanceTimersByTime(8000);
    }
    expect(FakeRec.instances).toHaveLength(6);
    inst(5).onend?.();
    vi.advanceTimersByTime(10_000);
    expect(FakeRec.instances).toHaveLength(6); // throttled
    vi.advanceTimersByTime(60_000);
    expect(FakeRec.instances).toHaveLength(7);
    eng.stop();
  });

  it("does not restart after stop() and resolves the start promise", async () => {
    const eng = createWebSpeechEngine();
    const p = eng.start(track, "en", vi.fn());
    const r = inst(0);
    eng.stop();
    r.onend?.();
    vi.advanceTimersByTime(60_000);
    expect(FakeRec.instances).toHaveLength(1);
    expect(r.stopped).toBe(true);
    await expect(p).resolves.toBeUndefined();
  });

  it("restarts silently on no-speech", () => {
    const eng = createWebSpeechEngine();
    const p = eng.start(track, "en", vi.fn());
    const handled = vi.fn();
    p.catch(handled);
    inst(0).onerror?.({ error: "no-speech" });
    inst(0).onend?.();
    vi.advanceTimersByTime(500);
    expect(FakeRec.instances).toHaveLength(2);
    expect(handled).not.toHaveBeenCalled();
    eng.stop();
  });

  it("turns not-allowed and language-not-supported into errors and stops", async () => {
    for (const [code, re] of [["not-allowed", /not allowed/], ["language-not-supported", /does not support language tr-TR/]] as const) {
      reset();
      const eng = createWebSpeechEngine();
      const p = eng.start(track, "tr", vi.fn());
      const check = expect(p).rejects.toThrow(re);
      inst(0).onerror?.({ error: code });
      inst(0).onend?.();
      await check;
      vi.advanceTimersByTime(60_000);
      expect(FakeRec.instances).toHaveLength(1);
    }
  });

  it("rejects when start() throws", async () => {
    FakeRec.prototype.start = function () { throw new Error("InvalidStateError"); };
    const p = createWebSpeechEngine().start(track, "en", vi.fn());
    await expect(p).rejects.toThrow(/InvalidStateError/);
  });
});
